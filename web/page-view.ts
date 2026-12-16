// An HTML page of the folder, shown in a frame. The frame loads
// the page from the raw route, with the trust of the folder: no sandbox, no
// styles of the viewer. The view keeps the viewer in step with the frame: its
// URL, its title, links to Markdown documents, keyboard shortcuts, and a
// reload when the file changes on disk.
//
// The frame shares the history of the viewer. A navigation that the viewer
// starts must not add an entry of its own, so the view creates the frame
// when a page opens, moves it with location.replace(), and removes it when
// the page closes. Only the links the reader follows inside the page add
// entries, and Back then returns the frame to the previous page.
export type PageViewPorts = {
  // The frame navigated to another page of the folder.
  onLocation(path: string, hash: string): void;
  // A link inside the page points to a Markdown document of the folder.
  onDocumentLink(path: string, hash: string, newTab: boolean): void;
  onTitle(title: string): void;
  onError(message: string): void;
};
export type PageView = {
  element: HTMLElement;
  // Checks the file, then loads it in the frame. False when the file cannot
  // be served: the error went to the ports.
  show(path: string, hash?: string): Promise<boolean>;
  hide(): void;
  path(): string | undefined;
  title(): string;
  rawUrl(path: string): string;
  // Reloads the frame when the file changed on disk.
  poll(): Promise<void>;
  // The text of the file, to copy.
  source(): Promise<string>;
  focus(): void;
};

export const isPage = (path: string) => /\.html$/i.test(path);
const isDocument = (path: string) => /\.(md|markdown)$/i.test(path);
const rawPrefix = '/raw/';
export function rawUrl(path: string) {
  return rawPrefix + path.split('/').map(encodeURIComponent).join('/');
}
const hashSuffix = (hash: string) =>
  hash ? `#${encodeURIComponent(hash)}` : '';
// The messages of the raw route, which a HEAD request cannot carry.
function statusMessage(status: number) {
  if (status === 404) return 'The file or folder no longer exists.';
  if (status === 403) return 'This path is excluded from the viewer.';
  if (status === 413) return 'File exceeds the 32 MiB file limit.';
  return `The page cannot be served (HTTP ${status}).`;
}
function baseName(path: string) {
  return path.split('/').at(-1) ?? path;
}
// The elements of the frame belong to another realm: `instanceof Element`
// of the viewer is false for them, so the checks go through their methods.
function closest<T extends Element>(
  target: EventTarget | null,
  selector: string,
) {
  const element = target as { closest?: (selector: string) => T | null } | null;
  return typeof element?.closest === 'function'
    ? element.closest(selector)
    : null;
}
function editable(target: EventTarget | null) {
  return !!closest(
    target,
    'input, textarea, select, [contenteditable=""], [contenteditable="true"]',
  );
}
// The path of the folder that a window of the frame shows, or undefined.
function pathOf(win: Window) {
  const { pathname } = win.location;
  if (!pathname.startsWith(rawPrefix)) return undefined;
  return decodeURIComponent(pathname.slice(rawPrefix.length));
}

export function createPageView(
  container: HTMLElement,
  ports: PageViewPorts,
): PageView {
  let frame: HTMLIFrameElement | undefined;
  let current: { path: string; etag: string | undefined } | undefined;
  let title = '';
  // The scroll position to restore after a reload of the same page.
  let pendingScroll: number | undefined;
  let reportedError = '';
  let checking = false;

  const head = (path: string) =>
    fetch(rawUrl(path), { method: 'HEAD', cache: 'no-store' });
  function frameWindow() {
    try {
      const win = frame?.contentWindow;
      if (!win || win.location.origin !== location.origin) return undefined;
      return win;
    } catch {
      return undefined;
    }
  }
  // The viewer resolves the link: a Markdown document opens in the viewer, a
  // page or an asset navigates the frame.
  function interceptLinks(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0) return;
    const anchor = closest<HTMLAnchorElement>(event.target, 'a[href]');
    if (!anchor) return;
    let url: URL;
    try {
      url = new URL(anchor.href);
    } catch {
      return;
    }
    if (url.origin !== location.origin || !url.pathname.startsWith(rawPrefix))
      return;
    const path = decodeURIComponent(url.pathname.slice(rawPrefix.length));
    if (!isDocument(path)) return;
    event.preventDefault();
    event.stopPropagation();
    ports.onDocumentLink(
      path,
      decodeURIComponent(url.hash.slice(1)),
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
    );
  }
  // The shortcuts of the viewer work while the frame has the focus: the key
  // goes to the viewer first, and the page keeps the keys the viewer leaves.
  function forwardKeys(event: KeyboardEvent) {
    if (event.isComposing || editable(event.target)) return;
    const clone = new KeyboardEvent('keydown', {
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      repeat: event.repeat,
      bubbles: true,
      cancelable: true,
    });
    if (!document.dispatchEvent(clone)) event.preventDefault();
  }
  function loaded() {
    const win = frameWindow();
    if (!win || !current) return;
    const path = pathOf(win);
    if (path !== undefined && path !== current.path) {
      current = { path, etag: undefined };
      reportedError = '';
      ports.onLocation(path, decodeURIComponent(win.location.hash.slice(1)));
      void refreshEtag();
    }
    title = win.document.title.trim() || baseName(current.path);
    frame!.title = title;
    ports.onTitle(title);
    win.document.addEventListener('click', interceptLinks, true);
    win.document.addEventListener('keydown', forwardKeys);
    if (pendingScroll !== undefined) {
      win.scrollTo(0, pendingScroll);
      pendingScroll = undefined;
    }
  }
  function mount() {
    frame = document.createElement('iframe');
    frame.className = 'page-frame';
    frame.title = 'Page';
    frame.addEventListener('load', loaded);
    container.append(frame);
    return frame;
  }
  async function refreshEtag() {
    if (!current) return;
    const path = current.path;
    try {
      const response = await head(path);
      if (current?.path === path && response.ok)
        current.etag = response.headers.get('etag') ?? undefined;
    } catch {
      /* The poll reports a server that cannot be reached. */
    }
  }
  return {
    element: container,
    async show(path, hash = '') {
      let response: Response;
      try {
        response = await head(path);
      } catch {
        ports.onError(
          `Unable to open ${path}: the server cannot be reached. Try again.`,
        );
        return false;
      }
      if (!response.ok) {
        ports.onError(
          `Unable to open ${path}: ${statusMessage(response.status)} Choose another document or try again.`,
        );
        return false;
      }
      const etag = response.headers.get('etag') ?? undefined;
      reportedError = '';
      current = { path, etag };
      title = baseName(path);
      container.hidden = false;
      const target = rawUrl(path) + hashSuffix(hash);
      const win = frameWindow();
      if (win && pathOf(win) === path) {
        // The same page, as after Back: move to the anchor without a reload.
        if (hash) win.location.replace(target);
        title = win.document.title.trim() || title;
        return true;
      }
      if (win && pathOf(win) !== undefined) win.location.replace(target);
      else (frame ?? mount()).src = target;
      return true;
    },
    hide() {
      if (!current) return;
      current = undefined;
      title = '';
      pendingScroll = undefined;
      container.hidden = true;
      frame?.remove();
      frame = undefined;
    },
    path: () => current?.path,
    title: () => title,
    rawUrl,
    async poll() {
      if (!current || checking) return;
      checking = true;
      const path = current.path;
      try {
        const response = await fetch(rawUrl(path), {
          method: 'HEAD',
          cache: 'no-store',
          headers: current.etag ? { 'If-None-Match': current.etag } : {},
        });
        if (current?.path !== path) return;
        if (response.status === 304) return;
        if (!response.ok) {
          const message = `${path}: ${statusMessage(response.status)}`;
          if (reportedError !== message) {
            reportedError = message;
            ports.onError(message);
          }
          return;
        }
        const etag = response.headers.get('etag') ?? undefined;
        if (etag === current.etag) return;
        const changed = current.etag !== undefined;
        current.etag = etag;
        if (changed) {
          const win = frameWindow();
          pendingScroll = win?.scrollY;
          if (win) win.location.reload();
          else if (frame) frame.src = rawUrl(path);
        }
      } catch {
        /* The tree poll reports a server that cannot be reached. */
      } finally {
        checking = false;
      }
    },
    async source() {
      if (!current) return '';
      const response = await fetch(rawUrl(current.path), { cache: 'no-store' });
      if (!response.ok) throw new Error(statusMessage(response.status));
      return response.text();
    },
    focus() {
      frame?.focus();
    },
  };
}
