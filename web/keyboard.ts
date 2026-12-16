type ReadingActions = {
  find: () => void;
  edit: () => void;
  save: () => void;
  cancel: () => void;
  isEditing: () => boolean;
};

// Editor shortcuts of the formatting commands, in ProseMirror key notation.
// The toolbar tooltips and the Insert menu show them. The shortcuts dialog in
// index.html lists the same keys.
export const formattingShortcuts: Readonly<Record<string, string>> = {
  heading: 'Mod-Alt-2',
  bold: 'Mod-b',
  italic: 'Mod-i',
  bullet: 'Mod-Alt-8',
  ordered: 'Mod-Alt-7',
  code: 'Mod-Alt-c',
};
const apple = /Mac|iPhone|iPad/.test(navigator.platform);
const split = (keys: string) => {
  const parts = keys.split('-');
  return { modifiers: parts.slice(0, -1), key: parts.at(-1)!.toUpperCase() };
};
// Names a key combination as the platform shows it: "Ctrl+Alt+2" or "⌥⌘2".
export function shortcutText(keys: string) {
  const { modifiers, key } = split(keys);
  if (apple)
    return (
      [
        ['Alt', '⌥'],
        ['Shift', '⇧'],
        ['Mod', '⌘'],
      ]
        .filter(([name]) => modifiers.includes(name!))
        .map(([, symbol]) => symbol)
        .join('') + key
    );
  return [
    ...modifiers.map((name) => (name === 'Mod' ? 'Ctrl' : name)),
    key,
  ].join('+');
}
// The same combination in the aria-keyshortcuts syntax.
export function ariaShortcut(keys: string) {
  const { modifiers, key } = split(keys);
  return [
    ...modifiers.map((name) =>
      name === 'Mod' ? (apple ? 'Meta' : 'Control') : name,
    ),
    key,
  ].join('+');
}

export function setupKeyboardNavigation(actions: ReadingActions) {
  const help = document.getElementById('shortcuts') as HTMLDialogElement;
  const characters = document.getElementById(
    'reading-shortcuts',
  ) as HTMLInputElement;
  try {
    characters.checked =
      localStorage.getItem('chubo-viewer:character-shortcuts') !== 'false';
  } catch {
    /* Keep the preference usable for this session. */
  }
  // Every shortcut shown in the page uses one notation: the platform text of
  // shortcutText(), from the ProseMirror key notation of data-keys.
  document.querySelectorAll<HTMLElement>('kbd[data-keys]').forEach((key) => {
    key.textContent = shortcutText(key.dataset.keys!);
  });
  document.getElementById('find')!.title =
    `Find a document (${shortcutText('Mod-k')})`;
  function updateShortcutHints() {
    const edit = document.getElementById('edit')!;
    const trigger = document.getElementById('show-shortcuts')!;
    if (characters.checked) {
      edit.setAttribute('aria-keyshortcuts', 'e');
      trigger.setAttribute('aria-keyshortcuts', '?');
    } else {
      edit.removeAttribute('aria-keyshortcuts');
      trigger.removeAttribute('aria-keyshortcuts');
    }
    document
      .getElementById('find')!
      .setAttribute(
        'aria-keyshortcuts',
        `Control+k Meta+k${characters.checked ? ' /' : ''}`,
      );
  }
  updateShortcutHints();
  characters.addEventListener('change', () => {
    updateShortcutHints();
    try {
      localStorage.setItem(
        'chubo-viewer:character-shortcuts',
        String(characters.checked),
      );
    } catch {
      /* Session preference still applies. */
    }
  });
  let helpTrigger: HTMLElement | null = null;
  function showHelp() {
    if (help.open) return;
    helpTrigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    help.showModal();
  }
  document
    .getElementById('show-shortcuts')!
    .addEventListener('click', showHelp);
  document
    .getElementById('close-shortcuts')!
    .addEventListener('click', () => help.close());
  help.addEventListener('close', () => helpTrigger?.focus());

  document.getElementById('tree')!.addEventListener('keydown', (event) => {
    if (!(event.target instanceof HTMLElement)) return;
    const current = event.target.closest<HTMLElement>('summary, a');
    if (!current) return;
    const tree = document.getElementById('tree')!;
    const rows = [...tree.querySelectorAll<HTMLElement>('summary, a')].filter(
      (row) => row.getClientRects().length > 0,
    );
    const index = rows.indexOf(current);
    if (index < 0) return;
    const rtl = getComputedStyle(tree).direction === 'rtl';
    const expandKey = rtl ? 'ArrowLeft' : 'ArrowRight';
    const collapseKey = rtl ? 'ArrowRight' : 'ArrowLeft';
    let next: HTMLElement | undefined;
    if (event.key === 'ArrowDown')
      next = rows[Math.min(index + 1, rows.length - 1)];
    else if (event.key === 'ArrowUp') next = rows[Math.max(index - 1, 0)];
    else if (event.key === 'Home') next = rows[0];
    else if (event.key === 'End') next = rows.at(-1);
    else if (event.key === expandKey) {
      const folder = current.parentElement;
      if (
        current.tagName === 'SUMMARY' &&
        folder instanceof HTMLDetailsElement
      ) {
        if (!folder.open) folder.open = true;
        else next = rows[index + 1];
      }
    } else if (event.key === collapseKey) {
      const folder = current.parentElement;
      if (
        current.tagName === 'SUMMARY' &&
        folder instanceof HTMLDetailsElement &&
        folder.open
      )
        folder.open = false;
      else {
        const parentFolder =
          current.tagName === 'SUMMARY'
            ? folder?.parentElement?.closest('details')
            : folder?.closest('details');
        next =
          parentFolder?.querySelector<HTMLElement>(':scope > summary') ??
          undefined;
      }
    } else return;
    event.preventDefault();
    next?.focus();
  });

  document.addEventListener('keydown', (event) => {
    if (event.isComposing || event.defaultPrevented) return;
    const dialog = document.querySelector<HTMLDialogElement>(
      'dialog[open]:not([aria-modal="false"])',
    );
    if (dialog) {
      if (
        dialog.id === 'finder' &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        document.getElementById('finder-query')?.focus();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      actions.find();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      actions.save();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      if (document.querySelector('.media-library[open]')) return;
      const menu = document.querySelector<HTMLDetailsElement>(
        '#toolbar details[open]',
      );
      if (menu) {
        event.preventDefault();
        menu.open = false;
        menu.querySelector<HTMLElement>('summary')?.focus();
      } else if (actions.isEditing()) {
        event.preventDefault();
        actions.cancel();
      }
      return;
    }
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('input, textarea, select, [contenteditable="true"]')
    )
      return;
    if (actions.isEditing() || !characters.checked) return;
    if (event.key === '/') {
      event.preventDefault();
      actions.find();
    } else if (event.key.toLowerCase() === 'e') {
      event.preventDefault();
      actions.edit();
    } else if (event.key === '?') {
      event.preventDefault();
      showHelp();
    }
  });
}
