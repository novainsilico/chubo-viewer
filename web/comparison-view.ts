import type { DiffLine, LineDiff } from './diff.ts';
import type { Comparison } from './session.ts';

export type ComparisonView = {
  // The read-only comparison region. Place it after the notices that hold
  // its buttons.
  element: HTMLElement;
  // Makes a button open the comparison, which loads the disk version each
  // time, and close it again.
  control(button: HTMLButtonElement): void;
  // Hides the comparison and drops a comparison that is still loading.
  close(): void;
};

const tooLarge =
  'The versions differ in too many places to show here. Copy your draft to compare it in another editor.';

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}
function actionButton(label: string, action: () => void) {
  const button = node('button', '', label);
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

// One line of a unified diff: the old and new line numbers, a `−` or `+`
// marker, and the text. Screen readers hear "Removed" or "Added" and the line
// number instead of the columns.
function diffRow(line: DiffLine) {
  const row = node('div', `diff-line is-${line.kind}`);
  const oldNumber = node(
    'span',
    'diff-number',
    line.kind === 'added' ? '' : String(line.oldLine),
  );
  const newNumber = node(
    'span',
    'diff-number',
    line.kind === 'removed' ? '' : String(line.newLine),
  );
  const marker = node(
    'span',
    'diff-marker',
    line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : '',
  );
  for (const column of [oldNumber, newNumber, marker])
    column.setAttribute('aria-hidden', 'true');
  const text = node('span', 'diff-text');
  text.append(
    node(
      'span',
      'sr-only',
      line.kind === 'added'
        ? `Added, line ${line.newLine}: `
        : line.kind === 'removed'
          ? `Removed, line ${line.oldLine}: `
          : `Line ${line.newLine}: `,
    ),
    line.text,
  );
  row.append(oldNumber, newNumber, marker, text);
  return row;
}
function fold(count: number) {
  return node(
    'div',
    'diff-fold',
    `${count} unchanged ${count === 1 ? 'line' : 'lines'}`,
  );
}
function diffList(diff: Extract<LineDiff, { kind: 'changed' }>) {
  const list = node('div', 'diff');
  let last = 0;
  for (const hunk of diff.hunks) {
    if (hunk.foldedBefore) list.append(fold(hunk.foldedBefore));
    for (const line of hunk.lines) {
      list.append(diffRow(line));
      last = Math.max(
        last,
        line.kind === 'added' ? 0 : line.oldLine,
        line.kind === 'removed' ? 0 : line.newLine,
      );
    }
  }
  if (diff.foldedAfter) list.append(fold(diff.foldedAfter));
  // The number columns fit the longest line number.
  list.style.setProperty('--digits', String(String(last).length));
  return list;
}

// Shows the two comparisons of the session under the conflict panel or the
// disk-change warning: "Changed on disk" and "Your changes".
export function createComparisonView({
  load,
  copyDraft,
}: {
  load(): Promise<Comparison>;
  copyDraft(): void;
}): ComparisonView {
  const element = node('section', 'comparison');
  element.id = 'comparison';
  element.hidden = true;
  // The region scrolls in its own area, so keyboard users can reach it.
  element.tabIndex = 0;
  const title = node('h2', '', 'Compare with disk');
  title.id = 'comparison-title';
  element.setAttribute('aria-labelledby', title.id);
  const status = node('p', 'comparison-status');
  status.setAttribute('role', 'status');
  const content = node('div', 'comparison-content');
  element.append(title, status, content);
  const buttons: HTMLButtonElement[] = [];
  let request = 0;

  function section(
    id: string,
    heading: string,
    description: string,
    diff: LineDiff,
    same: string,
  ) {
    const part = node('div', 'comparison-section');
    part.setAttribute('role', 'group');
    part.setAttribute('aria-labelledby', id);
    const title = node('h3', '', heading);
    title.id = id;
    part.append(title);
    if (diff.kind === 'same') part.append(node('p', 'comparison-note', same));
    else if (diff.kind === 'too-large')
      part.append(
        node('p', 'comparison-note', tooLarge),
        actionButton('Copy draft', copyDraft),
      );
    else
      part.append(
        node('p', 'comparison-description', description),
        diffList(diff),
      );
    return part;
  }
  function expand(open: boolean) {
    element.hidden = !open;
    for (const button of buttons) {
      button.setAttribute('aria-expanded', String(open));
      button.textContent = open ? 'Hide comparison' : 'Compare with disk';
    }
  }
  async function open() {
    const current = ++request;
    expand(true);
    content.replaceChildren();
    status.classList.remove('is-error');
    status.textContent = 'Loading the disk version…';
    try {
      const { disk, draft } = await load();
      if (current !== request) return;
      status.textContent = '';
      content.replaceChildren(
        section(
          'comparison-disk',
          'Changed on disk',
          'From the version you opened to the file on disk now.',
          disk,
          'No changes on disk since you opened the file.',
        ),
        section(
          'comparison-draft',
          'Your changes',
          'From the document when you started editing to your draft.',
          draft,
          'You have not changed the document.',
        ),
      );
    } catch (reason) {
      if (current !== request) return;
      const text = (reason instanceof Error ? reason.message : String(reason))
        .trim()
        .replace(/\.$/, '');
      status.classList.add('is-error');
      status.textContent = `Unable to load the disk version: ${text}. Your draft is kept.`;
      content.replaceChildren(
        actionButton('Try again', () => {
          // The button goes away: keep the focus in the region.
          element.focus();
          void open();
        }),
      );
    }
  }
  function close() {
    request++;
    expand(false);
    content.replaceChildren();
    status.textContent = '';
  }
  return {
    element,
    control(button) {
      buttons.push(button);
      button.setAttribute('aria-controls', element.id);
      button.setAttribute('aria-expanded', String(!element.hidden));
      button.addEventListener('click', () => {
        if (element.hidden) void open();
        else close();
      });
    },
    close,
  };
}
