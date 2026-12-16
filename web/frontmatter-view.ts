import './frontmatter-view.css';
import { readFrontmatter } from './frontmatter.ts';

export type FrontmatterView = {
  // A folded disclosure. Place it before the editor host, never inside it.
  element: HTMLDetailsElement;
  // Shows the frontmatter of a document, or hides the block when it has none.
  // The block folds when the path changes and keeps its state otherwise.
  show(document: { path: string; content: string }): void;
  setEditing(editing: boolean): void;
};

// Shows the frontmatter read-only above the document. The session keeps the
// frontmatter itself and saves it unchanged.
export function createFrontmatterView(): FrontmatterView {
  const element = document.createElement('details');
  element.className = 'frontmatter';
  element.hidden = true;
  const summary = document.createElement('summary');
  const label = document.createElement('span');
  label.className = 'frontmatter-label';
  const keys = document.createElement('span');
  keys.className = 'frontmatter-keys';
  summary.append(label, keys);
  const note = document.createElement('p');
  note.className = 'frontmatter-note';
  note.textContent = 'Frontmatter is kept unchanged when you save.';
  note.hidden = true;
  const source = document.createElement('pre');
  source.className = 'frontmatter-source';
  // The source scrolls in its own region, so keyboard users can reach it.
  source.tabIndex = 0;
  source.setAttribute('role', 'region');
  source.setAttribute('aria-label', 'Frontmatter source');
  const code = document.createElement('code');
  source.append(code);
  const empty = document.createElement('p');
  empty.className = 'frontmatter-note';
  empty.textContent = 'The frontmatter is empty.';
  element.append(summary, note, source, empty);
  let shownPath: string | undefined;
  return {
    element,
    show({ path, content }) {
      const frontmatter = readFrontmatter(content);
      if (path !== shownPath) element.open = false;
      shownPath = path;
      element.hidden = !frontmatter;
      if (!frontmatter) return;
      label.textContent = frontmatter.keys.length
        ? 'Frontmatter:'
        : 'Frontmatter';
      keys.textContent = frontmatter.keys.length
        ? ` ${frontmatter.keys.join(', ')}`
        : '';
      code.textContent = frontmatter.source;
      const blank = !frontmatter.source.trim();
      source.hidden = blank;
      empty.hidden = !blank;
    },
    setEditing(editing) {
      note.hidden = !editing;
    },
  };
}
