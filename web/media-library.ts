import './media-library.css';

type MediaFile = { path: string; size: number; modified: number };
type MediaLibraryOptions = {
  getDocumentPath: () => string;
  insert: (path: string, alt: string) => void;
  onClose?: () => void;
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(text: string) {
  const node = element('button', '', text);
  node.type = 'button';
  return node;
}

function labeled(text: string, control: HTMLElement) {
  const label = element('label', 'media-library-field');
  label.append(element('span', '', text), control);
  return label;
}

function filename(path: string) {
  return path.split('/').pop() || path;
}

async function fetchMedia(signal: AbortSignal): Promise<MediaFile[]> {
  const response = await fetch('/api/media', { signal });
  if (!response.ok) throw new Error('Media request failed');
  const data: unknown = await response.json();
  if (
    !data ||
    typeof data !== 'object' ||
    !('files' in data) ||
    !Array.isArray(data.files)
  ) {
    throw new Error('Invalid media response');
  }
  return data.files.filter(
    (file): file is MediaFile =>
      !!file &&
      typeof file === 'object' &&
      typeof file.path === 'string' &&
      typeof file.size === 'number' &&
      typeof file.modified === 'number',
  );
}

export function setupMediaLibrary(options: MediaLibraryOptions): {
  open(): void;
  close(): void;
} {
  const dialog = element('dialog', 'media-library');
  dialog.setAttribute('aria-label', 'Image library');
  const mobile = window.matchMedia('(max-width: 600px)');
  const header = element('div', 'media-library-header');
  const closeButton = button('Close');
  closeButton.setAttribute('aria-label', 'Close image library');
  header.append(element('h2', '', 'Image library'), closeButton);

  const controls = element('div', 'media-library-controls');
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Filename or path';
  const sort = element('select');
  for (const [value, text] of [
    ['name', 'Name: A to Z'],
    ['date', 'Date: newest first'],
  ] as const) {
    const option = element('option', '', text);
    option.value = value;
    sort.append(option);
  }
  const refresh = button('Refresh');
  refresh.setAttribute('aria-label', 'Refresh image library');
  const row = element('div', 'media-library-row');
  row.append(labeled('Sort by', sort), refresh);
  const folder = element('input');
  folder.type = 'checkbox';
  const folderLabel = element('label', 'media-library-folder');
  folderLabel.append(
    folder,
    document.createTextNode('Current document folder only'),
  );
  controls.append(labeled('Search images', search), row, folderLabel);

  const status = element('p', 'media-library-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const list = element('ul', 'media-library-grid');
  list.setAttribute('aria-label', 'Images');
  const scroller = element('div', 'media-library-results');
  scroller.append(status, list);

  const details = element('div', 'media-library-details');
  const selectedPath = element(
    'p',
    'media-library-selected',
    'Select an image to insert.',
  );
  const description = element('input');
  description.type = 'text';
  description.disabled = true;
  const hint = element(
    'p',
    'media-library-hint',
    'Describe the image for readers. Leave blank for a decorative image.',
  );
  const insertButton = button('Insert image');
  insertButton.className = 'primary';
  insertButton.disabled = true;
  details.append(
    selectedPath,
    labeled('Image description', description),
    hint,
    insertButton,
  );
  dialog.append(header, controls, scroller, details);
  document.body.append(dialog);

  let files: MediaFile[] = [];
  let selected: string | null = null;
  let loading = false;
  let error = false;
  let request: AbortController | undefined;
  let previousFocus: HTMLElement | null = null;
  let shown = 0;

  // The sheet makes the editor inert, so it offers the Insert image action only.
  function countText() {
    const count = `${shown} ${shown === 1 ? 'image' : 'images'}.`;
    return mobile.matches
      ? `${count} Select an image, then choose Insert image.`
      : `${count} Select an image or drag it into the editor.`;
  }

  // The description starts empty: a filename does not describe an image. The
  // hint asks for a real description, and an empty one marks a decorative
  // image.
  function select(path: string | null) {
    if (path !== selected) description.value = '';
    selected = path;
    selectedPath.textContent = path || 'Select an image to insert.';
    description.disabled = !path;
    insertButton.disabled = !path;
    list.querySelectorAll<HTMLButtonElement>('button').forEach((card) => {
      card.setAttribute('aria-pressed', String(card.dataset.path === path));
    });
  }

  function render() {
    list.replaceChildren();
    list.setAttribute('aria-busy', String(loading));
    refresh.disabled = loading;
    if (loading || error) {
      status.textContent = loading
        ? 'Loading images…'
        : 'Could not load images. Select Refresh to try again.';
      return;
    }
    const documentPath = options
      .getDocumentPath()
      .replace(/\\/g, '/')
      .replace(/^\.\//, '');
    const directory = documentPath.includes('/')
      ? documentPath.slice(0, documentPath.lastIndexOf('/') + 1)
      : '';
    const query = search.value.trim().toLocaleLowerCase();
    const visible = files
      .filter(
        (file) =>
          file.path.toLocaleLowerCase().includes(query) &&
          (!folder.checked || file.path.startsWith(directory)),
      )
      .sort((a, b) =>
        sort.value === 'date'
          ? b.modified - a.modified || a.path.localeCompare(b.path)
          : a.path.localeCompare(b.path, undefined, { numeric: true }),
      );
    shown = visible.length;
    status.textContent = !files.length
      ? 'No images in this project.'
      : !visible.length
        ? 'No matching images. Change the search or folder filter.'
        : countText();
    const fragment = document.createDocumentFragment();
    for (const file of visible) {
      const item = element('li');
      const card = button('');
      card.className = 'media-library-card';
      card.dataset.path = file.path;
      card.draggable = true;
      card.title = file.path;

      card.setAttribute('aria-pressed', String(selected === file.path));
      const preview = element('span', 'media-library-preview');
      const image = element('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.draggable = false;
      image.src = `/api/asset?path=${encodeURIComponent(file.path)}`;
      image.addEventListener(
        'error',
        () => {
          preview.replaceChildren(
            element('span', 'media-library-fallback', 'Preview unavailable'),
          );
        },
        { once: true },
      );
      preview.append(image);
      card.append(
        preview,
        element('span', 'media-library-name', filename(file.path)),
        element('span', 'media-library-path', file.path),
      );
      card.addEventListener('click', () => select(file.path));
      card.addEventListener('dragstart', (event) => {
        if (!event.dataTransfer) return;
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData(
          'application/x-chubo-image',
          JSON.stringify({
            path: file.path,
            alt: selected === file.path ? description.value : '',
          }),
        );
      });
      item.append(card);
      fragment.append(item);
    }
    list.append(fragment);
  }

  async function load() {
    request?.abort();
    const current = new AbortController();
    request = current;
    loading = true;
    error = false;
    insertButton.disabled = true;
    render();
    try {
      const result = await fetchMedia(current.signal);
      if (current.signal.aborted) return;
      files = result;
      if (selected && !files.some((file) => file.path === selected))
        select(null);
    } catch {
      if (current.signal.aborted) return;
      error = true;
    } finally {
      if (request === current && !current.signal.aborted) {
        loading = false;
        insertButton.disabled = error || !selected;
        render();
      }
    }
  }

  function close() {
    if (!dialog.open) return;
    request?.abort();
    dialog.close();
    document.removeEventListener('keydown', escape, true);
    if (previousFocus?.isConnected)
      previousFocus.focus({ preventScroll: true });
    options.onClose?.();
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing)
      return;
    if (
      [...document.querySelectorAll('dialog[open]')].some(
        (node) =>
          node !== dialog && node.getAttribute('aria-modal') !== 'false',
      )
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function show() {
    dialog.setAttribute('aria-modal', String(mobile.matches));
    if (mobile.matches) dialog.showModal();
    else dialog.show();
  }

  mobile.addEventListener('change', () => {
    if (!dialog.open) return;
    if (!loading && !error && shown) status.textContent = countText();
    const focused = document.activeElement;
    dialog.close();
    show();
    if (focused instanceof HTMLElement && dialog.contains(focused))
      focused.focus({ preventScroll: true });
    else search.focus({ preventScroll: true });
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  closeButton.addEventListener('click', close);
  refresh.addEventListener('click', () => {
    void load();
  });
  search.addEventListener('input', render);
  sort.addEventListener('change', render);
  folder.addEventListener('change', render);
  insertButton.addEventListener('click', () => {
    if (!selected || loading || error) return;
    options.insert(selected, description.value);
    if (mobile.matches) close();
  });

  return {
    open() {
      if (dialog.open) {
        search.focus();
        return;
      }
      previousFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      show();
      search.focus({ preventScroll: true });
      document.addEventListener('keydown', escape, true);
      void load();
    },
    close,
  };
}
