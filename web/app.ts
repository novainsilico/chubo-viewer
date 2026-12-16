import './style.css';
import { createDocumentEditor } from './editor.js';
import type { Anchor } from './anchors.js';
import {
  ariaShortcut,
  formattingShortcuts,
  setupKeyboardNavigation,
  shortcutText,
} from './keyboard.js';
import { icon } from './icons.js';
import { setupMediaLibrary } from './media-library.js';
import { resolveComponentDrafts } from './draft-guard.js';
import { confirmDestructive } from './confirm-dialog.ts';
import { createComparisonView } from './comparison-view.ts';
import { createSession } from './session.ts';
import { fetchTransport, requestJson } from './transport.ts';
import { sentence } from './messages.ts';
import { createFrontmatterView } from './frontmatter-view.ts';
import { createPageView, isPage } from './page-view.ts';

const header = document.querySelector<HTMLElement>('.app-header')!;
// The phone layout of style.css sets --phone-header on the header. A change of
// layout always resizes the header, which spans the window.
let phoneHeader = false;
new ResizeObserver(() => {
  document.documentElement.style.setProperty(
    '--header-height',
    `${header.getBoundingClientRect().height}px`,
  );
  layoutFormatting();
  phoneHeader =
    getComputedStyle(header).getPropertyValue('--phone-header').trim() === '1';
  nameSave();
}).observe(header);
window.addEventListener(
  'scroll',
  () => header.classList.toggle('is-scrolled', window.scrollY > 4),
  { passive: true },
);

type DocumentEditor = Awaited<ReturnType<typeof createDocumentEditor>>;
const element = <T extends HTMLElement = HTMLElement>(id: string) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing interface element: ${id}`);
  return node as T;
};
const host = element('editor-host');
const status = element('status');
const error = element('error');
const errorNotice = element('error-notice');
const errorActions = element('error-actions');
const copyButton = element<HTMLButtonElement>('copy');
const editButton = element<HTMLButtonElement>('edit');
const saveButton = element<HTMLButtonElement>('save');
const cancelButton = element<HTMLButtonElement>('cancel');
const editingIndicator = element('editing-indicator');
const diskWarning = element('disk-warning');
const diskActions = element('disk-actions');
const conflictPanel = element('conflict');
const conflictTitle = element('conflict-title');
const conflictActions = conflictPanel.querySelectorAll('button');
const frontmatter = createFrontmatterView();
host.before(frontmatter.element);
let files: string[] = [];
let editor: DocumentEditor | undefined;
let treeSignature = '';
let treeFailed = false;
let renderedError = '';
let renderedSaveFailed = false;
let renderedPath: string | undefined;
// The notice that holds the comparison buttons: the disk-change warning or
// the conflict panel.
let renderedNotice: 'warning' | 'conflict' | undefined;
// The document and the scroll position of the last editor that the session
// destroyed. A new version of the same document keeps the scroll position:
// the host keeps its height until the new editor fills it.
let replaced: { path: string; scroll: number } | undefined;
const session = createSession(
  {
    transport: fetchTransport(),
    async createEditor(body, document, onChange) {
      media.close();
      host.replaceChildren();
      let instance: DocumentEditor;
      try {
        instance = await createDocumentEditor(host, body, {
          documentPath: document.path,
          onAnchors: buildOutline,
          onChange,
          documents: () => files,
        });
      } finally {
        host.style.minBlockSize = '';
      }
      if (replaced?.path === document.path && scrollY !== replaced.scroll)
        window.scrollTo(0, replaced.scroll);
      replaced = undefined;
      editor = instance;
      frontmatter.show(document);
      return {
        getMarkdown: () => instance.getMarkdown(),
        reformats: () => instance.reformats(),
        setEditable: (editable) => instance.setEditable(editable),
        hasPendingDrafts: () => instance.pendingDrafts().length > 0,
        resolvePendingDrafts: (purpose) =>
          resolveComponentDrafts(instance.pendingDrafts(), purpose),
        caret: () => instance.caret(),
        placeCaret: (caret) => instance.placeCaret(caret),
        async destroy() {
          replaced = { path: document.path, scroll: scrollY };
          host.style.minBlockSize = `${host.offsetHeight}px`;
          await instance.destroy();
          editor = undefined;
        },
      };
    },
    confirmDiscard: () =>
      confirmDestructive({
        title: 'Discard your changes?',
        body: 'Your changes have not been saved to disk.',
        confirm: 'Discard changes',
        cancel: 'Keep editing',
      }),
    localTime: () =>
      new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    later(callback, ms) {
      const timer = window.setTimeout(callback, ms);
      return () => window.clearTimeout(timer);
    },
  },
  renderSession,
);
const comparison = createComparisonView({
  load: () => session.compare(),
  copyDraft,
});
conflictPanel.after(comparison.element);
comparison.control(element('compare-warning'));
comparison.control(element('compare-conflict'));
const viewerUrl = (path: string, hash = '') =>
  `?path=${encodeURIComponent(path)}${hash ? `#${encodeURIComponent(hash)}` : ''}`;
// An HTML page of the folder shows in a frame instead of the editor.
const page = createPageView(element('page-view'), {
  onLocation(path, hash) {
    history.replaceState({}, '', viewerUrl(path, hash));
    renderSession();
  },
  onDocumentLink(path, hash, newTab) {
    if (newTab)
      window.open(viewerUrl(path, hash), '_blank', 'noopener,noreferrer');
    else void openDocument(path, hash);
  },
  onTitle: () => renderSession(),
  onError: (text) => showError(text),
});
const openPageLink = element<HTMLAnchorElement>('open-page');
// The path shown: the page in the frame, or the document of the session.
const currentPath = () => page.path() ?? session.state().document?.path;
// Shows an error notice. `offerCopy` adds "Copy draft" to it, when the draft
// exists only in the browser.
function showError(message: string, offerCopy = false) {
  error.textContent = message;
  errorActions.hidden = !offerCopy;
  errorNotice.hidden = false;
}
function clearError() {
  errorNotice.hidden = true;
  errorActions.hidden = true;
  error.textContent = '';
}
function message(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}
// Writes live regions only when their text changes, so that a render does
// not announce the same message again. `announce: false` changes the text
// without an announcement, when another live region already says it.
function setText(node: HTMLElement, value: string, announce = true) {
  if (node.textContent === value) return;
  node.setAttribute('aria-live', announce ? 'polite' : 'off');
  node.textContent = value;
}
// Whether the state label shows a recent event of the session.
let labelShowsRecent = false;
function renderSession() {
  const {
    document: active,
    editing,
    dirty,
    busy,
    saving,
    conflict,
    diskChangedAt,
    status: text,
    recent,
    error: sessionError,
    saveFailed,
  } = session.state();
  // While editing, the state label announces a recent event. The status line
  // shows the same text without a second announcement.
  setText(status, text, !(editing && recent && text === recent));
  if (sessionError !== renderedError || saveFailed !== renderedSaveFailed) {
    if (sessionError) showError(sessionError, saveFailed);
    else clearError();
    renderedError = sessionError;
    renderedSaveFailed = saveFailed;
  }
  const shownPage = page.path();
  if ((shownPage ?? active?.path) !== renderedPath) {
    renderedPath = shownPage ?? active?.path;
    if (renderedPath) {
      element('welcome').hidden = true;
      element('document-path').textContent = renderedPath;
      markCurrent();
    }
  }
  if (shownPage) document.title = `${page.title() || shownPage} · Chūbō Viewer`;
  else if (active)
    document.title = `${dirty ? '• ' : ''}${active.path} · Chūbō Viewer`;
  // A page: the frame takes the place of the editor, and the header keeps
  // Copy source and adds Open in a new tab. Edit and the outline go.
  element('document').classList.toggle('is-page', !!shownPage);
  host.hidden = !!shownPage;
  if (shownPage) frontmatter.element.hidden = true;
  element('outline-panel').hidden = !!shownPage;
  outlineButton.hidden = !!shownPage;
  openPageLink.hidden = !shownPage;
  if (shownPage) openPageLink.href = page.rawUrl(shownPage);
  copyButton.title = shownPage
    ? 'Copy the source of this page'
    : 'Copy the Markdown source of this document';
  editingIndicator.hidden = !editing;
  const label = saving
    ? 'Saving…'
    : dirty
      ? 'Unsaved changes'
      : recent || 'Editing';
  // The return to "Editing" after a recent event is no news.
  setText(editingIndicator, label, !(labelShowsRecent && label === 'Editing'));
  labelShowsRecent = !saving && !dirty && !!recent;
  editingIndicator.classList.toggle('is-dirty', dirty && !saving);
  // On phones, the label shows a recent event for its few seconds.
  editingIndicator.classList.toggle('is-recent', labelShowsRecent);
  saveButton.classList.toggle('is-dirty', dirty && !saving);
  nameSave();
  renderExit(dirty);
  copyButton.disabled = (!active && !shownPage) || busy;
  editButton.hidden = editing || !!shownPage;
  editButton.disabled = !editor || busy || saving;
  saveButton.hidden = !editing;
  cancelButton.hidden = !editing;
  // Save stays enabled while it saves, so that it keeps the focus. A second
  // save waits for the first.
  saveButton.disabled = busy || conflict;
  cancelButton.disabled = busy || saving;
  element('toolbar').hidden = !editing;
  if (!editing) media.close();
  if (!editing)
    document
      .querySelector<HTMLDetailsElement>('#toolbar details')
      ?.removeAttribute('open');
  // The document stays editable during a save, and so does the toolbar.
  element('toolbar')
    .querySelectorAll<HTMLButtonElement>('button')
    .forEach((button) => {
      button.disabled = busy;
    });
  setText(
    diskWarning,
    diskChangedAt && !conflict
      ? `This file changed on disk at ${diskChangedAt}. Your draft is kept. Saving will ask you to resolve the conflict.`
      : '',
  );
  // A comparison belongs to the notice that opened it.
  const notice = conflict ? 'conflict' : diskChangedAt ? 'warning' : undefined;
  if (notice !== renderedNotice) {
    renderedNotice = notice;
    comparison.close();
  }
  diskActions.hidden = notice !== 'warning';
  conflictPanel.hidden = !conflict;
  if (conflict)
    element('conflict-message').textContent =
      `This file changed on disk at ${diskChangedAt}. Your draft has not been saved.`;
  conflictActions.forEach((button) => {
    button.disabled = busy || saving;
  });
  element('document').setAttribute('aria-busy', String(busy || saving));
  host.dataset.editing = String(editing);
  frontmatter.setEditing(editing);
}
// On phones, the Save button carries the unsaved state: a dot (style.css) and
// this accessible name. Wider screens show the "Unsaved changes" label instead.
function nameSave() {
  if (phoneHeader && saveButton.classList.contains('is-dirty'))
    saveButton.setAttribute('aria-label', 'Save, unsaved changes');
  else saveButton.removeAttribute('aria-label');
}
// The exit button reads "Done" with a clean draft and "Discard changes" with
// a dirty one. On phones, the word "changes" is visually hidden: it stays in
// the accessible name.
function renderExit(dirty: boolean) {
  const label = dirty ? 'Discard changes' : 'Done';
  if (cancelButton.textContent === label) return;
  if (dirty) {
    const detail = document.createElement('span');
    detail.className = 'label-detail';
    detail.textContent = 'changes';
    cancelButton.replaceChildren('Discard ', detail);
  } else cancelButton.replaceChildren(label);
}
function markCurrent() {
  document.querySelectorAll<HTMLAnchorElement>('#tree a').forEach((link) => {
    if (link.dataset.path === currentPath()) {
      link.setAttribute('aria-current', 'page');
      let ancestor = link.parentElement;
      while (ancestor && ancestor.id !== 'tree') {
        if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
        ancestor = ancestor.parentElement;
      }
    } else link.removeAttribute('aria-current');
  });
}
async function openDocument(
  path: string,
  hash = '',
  historyMode: 'push' | 'replace' | 'none' = 'push',
  discard = false,
) {
  if (isPage(path)) return openPage(path, hash, historyMode);
  const previousPath = session.state().document?.path;
  clearError();
  if (await session.open(path, { discard })) {
    if (page.path()) {
      page.hide();
      renderSession();
    }
    const data = session.state().document!;
    if (historyMode !== 'none')
      history[historyMode === 'push' ? 'pushState' : 'replaceState'](
        {},
        '',
        viewerUrl(data.path, hash),
      );
    if (hash) jumpToHeading(hash);
    else {
      if (previousPath !== data.path && historyMode !== 'none')
        window.scrollTo(0, 0);
      element('document').focus({ preventScroll: true });
    }
    return true;
  }
  return false;
}
// Shows an HTML page of the folder in the frame. A dirty draft asks for its
// discard first, as a document would.
async function openPage(
  path: string,
  hash = '',
  historyMode: 'push' | 'replace' | 'none' = 'push',
) {
  clearError();
  if (!(await session.close())) return false;
  if (!(await page.show(path, hash))) {
    renderSession();
    return false;
  }
  if (historyMode !== 'none')
    history[historyMode === 'push' ? 'pushState' : 'replaceState'](
      {},
      '',
      viewerUrl(path, hash),
    );
  if (historyMode !== 'none') window.scrollTo(0, 0);
  renderSession();
  page.focus();
  return true;
}
// Saves and keeps the focus where the save started: in the document text, on
// Save, or on another control. A conflict focuses the conflict panel. When
// the control that started the save is gone, such as the overwrite button of
// the conflict panel, the document text takes the focus.
async function saveDocument(save = () => session.save()) {
  const origin = document.activeElement;
  await save();
  if (session.state().conflict) {
    conflictTitle.focus();
    return;
  }
  const focused = document.activeElement;
  if (focused && focused !== document.body) return;
  if (
    origin instanceof HTMLElement &&
    origin !== document.body &&
    origin.isConnected &&
    origin.checkVisibility() &&
    !origin.matches(':disabled')
  )
    origin.focus();
  else if (session.state().editing) editor?.focus();
}
editButton.addEventListener('click', () => {
  clearError();
  session.edit();
  host.querySelector<HTMLElement>('[contenteditable="true"]')?.focus();
});
saveButton.addEventListener('click', () => {
  void saveDocument();
});
async function discardDocument(confirm?: () => Promise<boolean>) {
  if (await session.discard(confirm && { confirm })) {
    history.replaceState({}, '', viewerUrl(session.state().document!.path));
    element('document').focus({ preventScroll: true });
  }
}
cancelButton.addEventListener('click', () => {
  void discardDocument();
});
element('reload').addEventListener('click', () => {
  void discardDocument(() =>
    confirmDestructive({
      title: 'Load the disk version?',
      body: 'Your draft will be lost. The file on disk stays as it is.',
      confirm: 'Discard my draft',
      cancel: 'Keep my draft',
    }),
  );
});
element('overwrite').addEventListener('click', () => {
  const name = session.state().document?.path.split('/').at(-1);
  const overwrite = async () => {
    if (
      !name ||
      !(await confirmDestructive({
        title: `Overwrite ${name}?`,
        body: 'The change on disk will be lost. Your draft replaces the file.',
        confirm: 'Overwrite file',
        cancel: "Don't overwrite",
      }))
    )
      return;
    await saveDocument(() => session.overwrite());
  };
  void overwrite();
});
function copyDraft() {
  if (!editor) return;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(session.draft());
      setText(
        status,
        'Draft copied. You can now paste it into another editor.',
      );
    } catch {
      showError(
        'Unable to copy the draft. Allow clipboard access and try again. Your draft is still here.',
        session.state().saveFailed,
      );
    }
  };
  void copy();
}
element('copy-draft').addEventListener('click', copyDraft);
// Copies the document as it is on disk, or the draft while editing.
copyButton.addEventListener('click', () => {
  const { document: active, editing } = session.state();
  const shownPage = page.path();
  if (!active && !shownPage) return;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        shownPage ? await page.source() : session.source(),
      );
      setText(
        status,
        `${shownPage ? 'Page' : editing ? 'Draft' : 'Document'} copied.`,
      );
    } catch {
      showError(
        `Unable to copy the ${shownPage ? 'page' : 'document'}. Allow clipboard access and try again.`,
        session.state().saveFailed,
      );
    }
  };
  void copy();
});
element('copy-draft-notice').addEventListener('click', copyDraft);
// The toolbar row shows the first four commands as icons. The Insert menu
// lists the others in labeled groups; on narrow screens, its first group also
// takes Heading, Italic, and Link (see layoutFormatting()).
const commands = [
  ['heading', 'Heading', 'toolbar'],
  ['bold', 'Bold', 'toolbar'],
  ['italic', 'Italic', 'toolbar'],
  ['link', 'Link', 'toolbar'],
  ['bullet', 'Bullet list', 'lists'],
  ['ordered', 'Numbered list', 'lists'],
  ['task', 'Task list', 'lists'],
  ['code', 'Code block', 'blocks'],
  ['table', 'Table', 'blocks'],
  ['math', 'Math', 'components'],
  ['inline-math', 'Inline math', 'components'],
  ['mermaid', 'Diagram', 'components'],
  ['image', 'Image', 'media'],
] as const;
const insertMenu = document.createElement('details');
insertMenu.className = 'toolbar-menu';
const insertToggle = document.createElement('summary');
insertToggle.append(icon('plus'), document.createTextNode('Insert'));
const insertCommands = document.createElement('div');
insertCommands.className = 'toolbar-popover';
insertMenu.append(insertToggle, insertCommands);
function menuGroup(key: string, label: string) {
  const group = document.createElement('div');
  group.className = 'menu-group';
  group.setAttribute('role', 'group');
  const title = document.createElement('div');
  title.className = 'menu-group-label';
  title.id = `insert-${key}`;
  title.textContent = label;
  group.setAttribute('aria-labelledby', title.id);
  group.append(title);
  insertCommands.append(group);
  return group;
}
const menuGroups = {
  formatting: menuGroup('formatting', 'Formatting'),
  lists: menuGroup('lists', 'Lists'),
  blocks: menuGroup('blocks', 'Blocks'),
  components: menuGroup('components', 'Math and diagrams'),
  media: menuGroup('media', 'Media'),
};
menuGroups.formatting.hidden = true;
function fitInsertMenu() {
  if (!insertMenu.open) return;
  const anchor = insertToggle.getBoundingClientRect();
  const top = header.getBoundingClientRect().bottom + 8;
  insertCommands.style.position = 'fixed';
  insertCommands.style.inset = 'auto';
  insertCommands.style.top = `${top}px`;
  insertCommands.style.width = `${Math.min(288, innerWidth - 32)}px`;
  const width = insertCommands.getBoundingClientRect().width;
  insertCommands.style.left = `${Math.max(16, Math.min(anchor.right - width, innerWidth - width - 16))}px`;
  insertCommands.style.maxHeight = `${Math.max(0, innerHeight - top - 16)}px`;
}
insertMenu.addEventListener('toggle', fitInsertMenu);
window.addEventListener('resize', fitInsertMenu);
window.addEventListener('scroll', fitInsertMenu, { passive: true });
for (const [name, label, place] of commands) {
  const button = document.createElement('button');
  button.type = 'button';
  // The toolbar row hides the label and the key: its tooltip gives both.
  const text = document.createElement('span');
  text.className = 'command-label';
  text.textContent = label;
  button.append(icon(name), text);
  button.setAttribute('aria-label', label);
  const keys = formattingShortcuts[name];
  button.title = keys ? `${label} (${shortcutText(keys)})` : label;
  if (keys) {
    button.setAttribute('aria-keyshortcuts', ariaShortcut(keys));
    const key = document.createElement('kbd');
    key.className = 'command-shortcut';
    key.textContent = shortcutText(keys);
    button.append(key);
  }
  button.dataset.command = name;
  if (place === 'toolbar') button.className = 'icon-button';
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    try {
      if (name === 'image') media.open();
      else editor?.command(name);
      insertMenu.open = false;
    } catch (reason) {
      showError(
        `Unable to apply ${label.toLowerCase()}: ${sentence(message(reason))} Try again in the document.`,
      );
    }
  });
  (place === 'toolbar' ? element('toolbar') : menuGroups[place]).append(button);
}
element('toolbar').append(insertMenu);
let compactFormatting = false;
function layoutFormatting() {
  const compact =
    innerWidth <=
    parseFloat(getComputedStyle(document.documentElement).fontSize) * 16;
  if (compact === compactFormatting) return;
  compactFormatting = compact;
  for (const name of ['heading', 'italic', 'link']) {
    const button = element('toolbar').querySelector<HTMLButtonElement>(
      `[data-command="${name}"]`,
    )!;
    button.classList.toggle('compact-action', compact);
    if (compact) menuGroups.formatting.append(button);
  }
  menuGroups.formatting.hidden = !compact;
  if (!compact)
    for (const name of ['heading', 'bold', 'italic', 'link']) {
      element('toolbar').insertBefore(
        element('toolbar').querySelector(`[data-command="${name}"]`)!,
        insertMenu,
      );
    }
}
window.addEventListener('resize', layoutFormatting);
document.addEventListener('click', (event) => {
  if (event.target instanceof Node && !insertMenu.contains(event.target))
    insertMenu.open = false;
});

element('find').append(icon('search'));
copyButton.prepend(icon('copy'));
const media = setupMediaLibrary({
  getDocumentPath: () => session.state().document?.path ?? '',
  insert: (path, alt) => editor?.insertImage(path, alt),
});
host.addEventListener('component-edit-blocked', () => {
  showError(
    'Apply or cancel the component draft before deleting or replacing it. Your source changes are still here.',
  );
});
host.addEventListener('formatting-change', () => {
  const activeCommands = editor?.activeCommands() ?? [];
  element('toolbar')
    .querySelectorAll<HTMLButtonElement>('[data-command]')
    .forEach((button) => {
      if (
        ['heading', 'bold', 'italic', 'link'].includes(button.dataset.command!)
      )
        button.setAttribute(
          'aria-pressed',
          String(activeCommands.includes(button.dataset.command!)),
        );
    });
});
host.addEventListener(
  'dragover',
  (event) => {
    if (
      session.state().editing &&
      event.dataTransfer?.types.includes('application/x-chubo-image')
    ) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      event.stopPropagation();
    }
  },
  true,
);
host.addEventListener(
  'drop',
  (event) => {
    if (!session.state().editing) return;
    const payload = event.dataTransfer?.getData('application/x-chubo-image');
    if (!payload) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      const data: unknown = JSON.parse(payload);
      if (
        data &&
        typeof data === 'object' &&
        'path' in data &&
        typeof data.path === 'string' &&
        'alt' in data &&
        typeof data.alt === 'string'
      )
        editor?.insertImage(data.path, data.alt, {
          left: event.clientX,
          top: event.clientY,
        });
    } catch {
      showError(
        'Unable to insert this image. Select it in the media library and try again.',
      );
    }
  },
  true,
);

function buildTree() {
  type Folder = { folders: Map<string, Folder>; files: string[] };
  const root: Folder = { folders: new Map(), files: [] };
  for (const path of files) {
    const parts = path.split('/');
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      if (!folder.folders.has(part))
        folder.folders.set(part, { folders: new Map(), files: [] });
      folder = folder.folders.get(part)!;
    }
    folder.files.push(path);
  }
  const oldOpen = new Set(
    Array.from(
      element('tree').querySelectorAll<HTMLDetailsElement>('details[open]'),
    ).map((node) => node.dataset.folder),
  );
  function list(folder: Folder, parent = '') {
    const ul = document.createElement('ul');
    for (const [name, child] of Array.from(folder.folders).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const li = document.createElement('li');
      const details = document.createElement('details');
      const folderPath = `${parent}${name}/`;
      details.dataset.folder = folderPath;
      details.open =
        oldOpen.has(folderPath) ||
        Boolean(session.state().document?.path.startsWith(folderPath));
      const summary = document.createElement('summary');
      summary.textContent = name;
      details.append(summary, list(child, folderPath));
      li.append(details);
      ul.append(li);
    }
    for (const path of folder.files.sort((a, b) => a.localeCompare(b))) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = viewerUrl(path);
      link.dataset.path = path;
      link.textContent = path.split('/').at(-1)!;
      link.title = path;
      if (isPage(path)) {
        link.dataset.kind = 'page';
        link.prepend(icon('page'));
      }
      link.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        void openDocument(path);
      });
      li.append(link);
      ul.append(li);
    }
    return ul;
  }
  element('tree').replaceChildren(list(root));
  if (!files.length) element('tree').textContent = 'No documents found.';
  markCurrent();
}

function buildOutline(anchors: Anchor[]) {
  const outline = element('outline');
  const list = document.createElement('ul');
  for (const { id, title, level } of anchors) {
    const li = document.createElement('li');
    li.className = `depth-${level}`;
    const link = document.createElement('a');
    link.textContent = title;
    link.href = `#${encodeURIComponent(id)}`;
    link.dataset.anchor = id;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      jumpToHeading(id);
    });
    li.append(link);
    list.append(li);
  }
  outline.replaceChildren(list);
  if (!anchors.length) outline.textContent = 'No headings in this document.';
  if (outlineSheet.open) fillOutlineSheet();
  markedSection = undefined;
  jump = undefined;
  scheduleSection();
}
// On small screens, the header opens "On this page" as a sheet, from any
// scroll position. The sheet lists a copy of the outline links.
const outlineSheet = element<HTMLDialogElement>('outline-sheet');
const outlineButton = element<HTMLButtonElement>('show-outline');
const sheetLinks = element('outline-sheet-links');
outlineButton.append(icon('outline'));
function fillOutlineSheet() {
  sheetLinks.replaceChildren(
    ...Array.from(element('outline').childNodes, (node) =>
      node.cloneNode(true),
    ),
  );
}
outlineButton.addEventListener('click', () => {
  fillOutlineSheet();
  outlineSheet.showModal();
  // Start at the section being read; without one, at the first control.
  sheetLinks.querySelector<HTMLElement>('a[aria-current]')?.focus();
});
sheetLinks.addEventListener('click', (event) => {
  const link = (event.target as Element).closest<HTMLAnchorElement>(
    'a[data-anchor]',
  );
  if (!link) return;
  event.preventDefault();
  outlineSheet.close();
  jumpToHeading(link.dataset.anchor!);
});
element('close-outline').addEventListener('click', () => outlineSheet.close());
outlineSheet.addEventListener('close', () => {
  // A jump has already moved the focus to its heading.
  if (
    document.activeElement === document.body ||
    outlineSheet.contains(document.activeElement)
  )
    outlineButton.focus();
});
// The outline marks the section being read with aria-current="location": the
// last heading above a line just below the header. At the end of a page that
// scrolls, the line moves to the bottom of the window, so that the last
// sections can be marked too. A jump to a heading marks that heading until the
// window scrolls again.
let markedSection: string | undefined;
let jump: { id: string; scrollY: number } | undefined;
let sectionFrame = 0;
function scheduleSection() {
  if (!sectionFrame) sectionFrame = requestAnimationFrame(markSection);
}
function markSection() {
  sectionFrame = 0;
  if (!editor) return;
  const { scrollHeight } = document.documentElement;
  if (jump && jump.scrollY !== scrollY) jump = undefined;
  const end = scrollY > 0 && scrollY + innerHeight >= scrollHeight - 2;
  const id =
    jump?.id ??
    editor.sectionAt(
      end ? innerHeight - 1 : header.getBoundingClientRect().bottom + 40,
    );
  if (id === markedSection) return;
  markedSection = id;
  const links = element('outline').querySelectorAll<HTMLAnchorElement>('a');
  const marked = [...links].find((link) => link.dataset.anchor === id);
  // Keep the marked link in view when the outline scrolls in its rail. Read
  // the layout before the writes below.
  let scroll = 0;
  if (marked && !compact.matches) {
    const link = marked.getBoundingClientRect();
    const rail = readingTools.getBoundingClientRect();
    if (link.top < rail.top || link.bottom > rail.bottom)
      scroll = link.top - rail.top - (rail.height - link.height) / 2;
  }
  links.forEach((link) => {
    if (link === marked) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
  if (scroll) readingTools.scrollTop += scroll;
}
window.addEventListener('scroll', scheduleSection, { passive: true });
window.addEventListener('resize', scheduleSection);
function jumpToHeading(id: string) {
  if (!editor?.reveal(id)) {
    showError(
      `Section “${id}” was not found. Choose a heading from “On this page”.`,
    );
    return;
  }
  jump = { id, scrollY };
  scheduleSection();
  const active = session.state().document;
  if (active) history.replaceState({}, '', viewerUrl(active.path, id));
}

host.addEventListener('click', (event) => {
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
  const { document: active, editing } = session.state();
  if (!link || editing || !active) return;
  const raw = link.getAttribute('href') || '';
  if (/^(https?:|mailto:|\/\/)/i.test(raw.trim())) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return;
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(raw.trim()) || raw.startsWith('//')) {
    event.preventDefault();
    showError(
      'This link uses an unsupported URL. Choose a document from the file list.',
    );
    return;
  }
  event.preventDefault();
  try {
    const base = new URL(
      active.path.split('/').map(encodeURIComponent).join('/'),
      'https://documents.invalid/',
    );
    const destination = new URL(raw, base);
    const path = decodeURIComponent(destination.pathname.slice(1));
    const hash = decodeURIComponent(destination.hash.slice(1));
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      window.open(viewerUrl(path, hash), '_blank', 'noopener,noreferrer');
      return;
    }
    if (raw.startsWith('#') || path === active.path) {
      jumpToHeading(hash);
      return;
    }
    if (!/\.(md|markdown|html)$/i.test(path))
      throw new Error('This link does not point to a document or a page');
    void openDocument(path, hash);
  } catch (reason) {
    showError(
      `${sentence(message(reason))} Choose a document from the file list.`,
    );
  }
});

const finder = element<HTMLDialogElement>('finder');
const query = element<HTMLInputElement>('finder-query');
let finderTrigger: HTMLElement | null = null;
function renderResults() {
  const matches = files.filter((path) =>
    path.toLowerCase().includes(query.value.trim().toLowerCase()),
  );
  const container = element('finder-results');
  container.replaceChildren();
  element('finder-count').textContent = matches.length
    ? `${matches.length} matching documents`
    : 'No matching documents. Try another name or clear the search.';
  for (const path of matches.slice(0, 100)) {
    const link = document.createElement('a');
    link.textContent = path;
    link.href = viewerUrl(path);
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      finder.close();
      void openDocument(path);
    });
    container.append(link);
  }
  if (matches.length > 100)
    element('finder-count').textContent +=
      ' · Showing the first 100. Narrow your search.';
}
function openFinder() {
  if (finder.open) return;
  finderTrigger =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  query.value = '';
  renderResults();
  finder.showModal();
  query.focus();
}
element('find').addEventListener('click', openFinder);
element('choose').addEventListener('click', openFinder);
element('close-finder').addEventListener('click', () => finder.close());
finder.addEventListener('close', () => {
  // Native close restores focus immediately; its queued event must not steal
  // focus from an action the user has already taken since closing the finder.
  if (
    document.activeElement === document.body ||
    finder.contains(document.activeElement)
  )
    finderTrigger?.focus();
});
query.addEventListener('input', renderResults);
finder.addEventListener('keydown', (event) => {
  // One Escape closes the finder. The search field would first clear the query.
  if (event.key === 'Escape' && !event.isComposing) {
    event.preventDefault();
    finder.close();
    return;
  }
  const links = Array.from(
    element('finder-results').querySelectorAll<HTMLAnchorElement>('a'),
  );
  const index = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const next =
      event.key === 'ArrowDown'
        ? Math.min(index + 1, links.length - 1)
        : index <= 0
          ? -1
          : index - 1;
    (next < 0 ? query : links[next])?.focus();
  }
  if (event.key === 'Enter' && document.activeElement === query) {
    event.preventDefault();
    links[0]?.click();
  }
});
setupKeyboardNavigation({
  find: openFinder,
  edit: () => editButton.click(),
  save: () => {
    void saveDocument();
  },
  cancel: () => cancelButton.click(),
  isEditing: () => session.state().editing,
});
window.addEventListener('beforeunload', (event) => {
  if (!session.canLeave()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
window.addEventListener('popstate', () => {
  const path = new URL(location.href).searchParams.get('path');
  if (path)
    void openDocument(
      path,
      decodeURIComponent(location.hash.slice(1)),
      'none',
    ).then((opened) => {
      const active = session.state().document;
      if (!opened && active)
        history.replaceState({}, '', viewerUrl(active.path));
    });
});

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
function applyPreferences() {
  const theme = element<HTMLSelectElement>('theme').value;
  document.documentElement.dataset.theme =
    theme === 'system' ? (systemTheme.matches ? 'dark' : 'light') : theme;
  document.documentElement.style.setProperty(
    '--document-size',
    `${Number(element<HTMLSelectElement>('text-size').value) / 16}rem`,
  );
  document.documentElement.dataset.width =
    element<HTMLSelectElement>('width').value;
}
for (const id of ['theme', 'text-size', 'width']) {
  const control = element<HTMLSelectElement>(id);
  try {
    const value = localStorage.getItem(`chubo-viewer:${id}`);
    if (
      value &&
      Array.from(control.options).some((option) => option.value === value)
    )
      control.value = value;
  } catch {
    /* Preferences remain usable when browser storage is unavailable. */
  }
  control.addEventListener('change', () => {
    applyPreferences();
    try {
      localStorage.setItem(`chubo-viewer:${id}`, control.value);
    } catch {
      setText(
        status,
        'Preference applied for this session. Browser storage is unavailable.',
      );
    }
  });
}
systemTheme.addEventListener('change', applyPreferences);
applyPreferences();
// em follows the browser text size, like the 60rem container query of style.css.
const compact = window.matchMedia('(max-width: 60em)');
const readingTools = document.querySelector<HTMLElement>('.support')!;
function panelLayout() {
  element<HTMLDetailsElement>('navigation-panel').open = !compact.matches;
  element<HTMLDetailsElement>('outline-panel').open = !compact.matches;
  // The reading tools stack above the document on small screens and sit after
  // it on wide screens. Keep the DOM order equal to the visual order, so the
  // reading and focus order follow the screen in both layouts.
  const main = element('document');
  const focused = readingTools.contains(document.activeElement)
    ? document.activeElement
    : null;
  if (compact.matches) main.before(readingTools);
  else main.after(readingTools);
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
}
compact.addEventListener('change', panelLayout);
panelLayout();

async function refreshTree() {
  try {
    const tree = await requestJson<{ files: string[]; rootName: string }>(
      '/api/tree',
    );
    const signature = JSON.stringify(tree);
    if (signature !== treeSignature || treeFailed) {
      files = tree.files;
      treeSignature = signature;
      buildTree();
      element('root-name').textContent = tree.rootName;
      if (!session.state().document && !session.state().busy) {
        element('welcome').hidden = false;
        element('welcome').querySelector('h1')!.textContent = files.length
          ? 'Choose a document'
          : 'No documents';
        element('welcome').querySelector('p')!.textContent = files.length
          ? 'Open a file from the document list, or find it by name or path.'
          : 'Add an .md, .markdown, or .html file to this folder in your editor. The document list refreshes automatically.';
        element('choose').hidden = !files.length;
      }
      if (finder.open) renderResults();
    }
    treeFailed = false;
    return true;
  } catch (reason) {
    treeFailed = true;
    element('tree').textContent =
      `Unable to list documents: ${sentence(message(reason))} Retrying automatically.`;
    return false;
  }
}
async function poll() {
  await refreshTree();
  await page.poll();
  const restoreFocus = host.contains(document.activeElement);
  if ((await session.refresh()) && restoreFocus) editor?.focus();
}
async function start() {
  if (await refreshTree()) {
    const requested = new URL(location.href).searchParams.get('path');
    const initial = requested || files.find((path) => path === 'README.md');
    if (initial)
      await openDocument(
        initial,
        decodeURIComponent(location.hash.slice(1)),
        'replace',
      );
    else {
      element('welcome').hidden = false;
      // The welcome heading says what to do; the visible status repeats nothing.
      setText(status, '');
      if (!files.length) {
        element('welcome').querySelector('h1')!.textContent = 'No documents';
        element('welcome').querySelector('p')!.textContent =
          'Add an .md, .markdown, or .html file to this folder in your editor. The document list refreshes automatically.';
        element('choose').hidden = true;
      }
    }
  } else setText(status, 'Unable to load the document list');
  const tick = async () => {
    try {
      await poll();
    } finally {
      window.setTimeout(() => {
        void tick();
      }, 1000);
    }
  };
  window.setTimeout(() => {
    void tick();
  }, 1000);
}
void start();
