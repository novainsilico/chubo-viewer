import type { Mark, Node as ProseNode } from '@milkdown/kit/prose/model';
import { TextSelection, type Selection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import './link-editor.css';
import type { Draft } from './editor-components';
import { headingAnchors } from './anchors';

interface Target {
  from: number;
  to: number;
  mark: Mark | undefined;
  selection: Selection;
  doc: ProseNode;
  text: string;
  href: string;
}

function getTarget(view: EditorView): Target {
  const { doc, selection, schema } = view.state;
  const { $from, from, to } = selection;
  let start = from;
  let end = to;
  let mark: Mark | undefined;
  const children: { from: number; to: number; mark: Mark | undefined }[] = [];
  if ($from.parent.inlineContent) {
    $from.parent.forEach((node, offset) => {
      const pos = $from.start() + offset;
      children.push({
        from: pos,
        to: pos + node.nodeSize,
        mark: schema.marks.link?.isInSet(node.marks),
      });
    });
    let index = children.findIndex(
      (child) => child.from <= from && child.to > from,
    );
    if (selection.empty && !children[index]?.mark && index !== 0) {
      index = children.findIndex((child) => child.to === from && !!child.mark);
    }
    const child = children[index];
    if (child?.mark) {
      let left = index;
      let right = index;
      while (left > 0 && children[left - 1]?.mark?.eq(child.mark)) left--;
      while (
        right + 1 < children.length &&
        children[right + 1]?.mark?.eq(child.mark)
      )
        right++;
      if (to <= children[right]!.to) {
        start = children[left]!.from;
        end = children[right]!.to;
        mark = child.mark;
      }
    }
  }
  return {
    from: start,
    to: end,
    mark,
    selection,
    doc,
    text: doc.textBetween(start, end, '\n', '\ufffc'),
    href: mark ? String(mark.attrs.href ?? '') : '',
  };
}

function validDestination(value: string): boolean {
  if (!value.trim() || /[\u0000-\u001f\u007f-\u009f\\]/u.test(value))
    return false;
  const href = value.trim();
  const scheme = /^([^/?#]*):/.exec(href);
  if (scheme && !/^(https?|mailto)$/i.test(scheme[1]!)) return false;
  try {
    const url = new URL(href, 'https://relative.invalid/');
    return ['http:', 'https:', 'mailto:'].includes(url.protocol);
  } catch {
    return false;
  }
}

// The destination of `to` from the folder of `from`, both relative to the
// root folder, for example "../README.md" from "guides/setup.md".
function relativePath(from: string, to: string): string {
  const base = from.split('/').slice(0, -1);
  const target = to.split('/');
  let shared = 0;
  while (
    shared < base.length &&
    shared < target.length - 1 &&
    base[shared] === target[shared]
  )
    shared++;
  return [
    ...base.slice(shared).map(() => '..'),
    ...target.slice(shared).map(encodeURIComponent),
  ].join('/');
}

let lists = 0;

export type LinkEditorOptions = {
  // The path of the open document, relative to the root folder.
  documentPath: string;
  // The paths of all documents, relative to the root folder.
  documents: () => string[];
};

export function createLinkEditor(
  view: EditorView,
  { documentPath, documents }: LinkEditorOptions,
): {
  open(anchor?: HTMLElement): void;
  close(): void;
  destroy(): void;
  isDirty(): boolean;
  draft: Draft;
} {
  const document = view.dom.ownerDocument;
  const window = document.defaultView!;
  const dialog = document.createElement('dialog');
  dialog.className = 'link-editor';
  const form = document.createElement('form');
  form.noValidate = true;
  const heading = document.createElement('h2');
  const field = (name: string) => {
    const label = document.createElement('label');
    label.textContent = name;
    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    label.append(input);
    return { label, input };
  };
  const text = field('Link text');
  const destination = field('Link destination');
  destination.input.spellcheck = false;
  destination.input.inputMode = 'url';
  const suggestions = document.createElement('datalist');
  suggestions.id = `link-destinations-${++lists}`;
  destination.input.setAttribute('list', suggestions.id);
  const suggest = () => {
    const option = (value: string, label?: string) => {
      const element = document.createElement('option');
      element.value = value;
      if (label) element.label = label;
      return element;
    };
    suggestions.replaceChildren(
      ...headingAnchors(view.state.doc).map(({ id, title }) =>
        option(`#${id}`, title),
      ),
      ...documents()
        .filter((path) => path !== documentPath)
        .map((path) => relativePath(documentPath, path))
        .sort((a, b) => a.localeCompare(b))
        .map((path) => option(path)),
    );
  };
  const error = document.createElement('p');
  error.className = 'link-editor-error';
  error.setAttribute('role', 'alert');
  // The actions follow the dialog pattern: safe, destructive, primary.
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const button = (label: string, type: 'button' | 'submit' = 'button') => {
    const element = document.createElement('button');
    element.type = type;
    element.textContent = label;
    return element;
  };
  const apply = button('Apply link', 'submit');
  apply.className = 'primary';
  const remove = button('Remove link');
  remove.className = 'destructive';
  const cancel = button('Cancel link');
  actions.append(cancel, remove, apply);
  form.append(
    heading,
    text.label,
    destination.label,
    suggestions,
    error,
    actions,
  );
  dialog.append(form);
  document.body.append(dialog);
  let target: Target | undefined;
  let anchor: HTMLElement | undefined;
  let destroyed = false;

  const position = () => {
    if (!dialog.open || !target || view.isDestroyed) return;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const header =
      document.querySelector('.app-header')?.getBoundingClientRect().bottom ??
      top;
    const minY = Math.min(Math.max(top + 8, header + 8), top + height - 8);
    dialog.style.maxHeight = `${Math.max(0, top + height - minY - 8)}px`;
    dialog.style.width = `${width <= 600 ? width - 16 : Math.min(384, width - 16)}px`;
    const rect = anchor?.isConnected
      ? anchor.getBoundingClientRect()
      : view.coordsAtPos(Math.min(target.from, view.state.doc.content.size));
    const size = dialog.getBoundingClientRect();
    const x = Math.max(
      left + 8,
      Math.min(rect.left, left + width - size.width - 8),
    );
    const below = rect.bottom + 8;
    const y =
      below + size.height <= top + height - 8
        ? below
        : rect.top - size.height - 8;
    dialog.style.left = `${x}px`;
    dialog.style.top = `${Math.max(minY, Math.min(y, top + height - size.height - 8))}px`;
  };
  const listen = (enabled: boolean) => {
    if (enabled) {
      window.addEventListener('resize', position);
      window.addEventListener('scroll', position, true);
      window.visualViewport?.addEventListener('resize', position);
      window.visualViewport?.addEventListener('scroll', position);
    } else {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
    }
  };
  const finish = (restore: boolean) => {
    const saved = target;
    target = undefined;
    anchor = undefined;
    listen(false);
    if (dialog.open) dialog.close();
    if (!view.isDestroyed && saved) {
      if (restore && view.state.doc === saved.doc) {
        view.dispatch(view.state.tr.setSelection(saved.selection));
      }
      view.focus();
    }
  };
  const close = () => finish(true);
  const fail = (message: string, input?: HTMLInputElement) => {
    error.textContent = message;
    input?.setAttribute('aria-invalid', 'true');
    input?.focus();
    position();
  };
  const commit = (unlink: boolean): boolean => {
    if (!target || view.isDestroyed) return false;
    if (view.state.doc !== target.doc) {
      fail('The document changed. Cancel and open the link again.');
      return false;
    }
    const type = view.state.schema.marks.link;
    if (!type || !view.editable) return false;
    const { from, to, mark } = target;
    const tr = view.state.tr;
    if (unlink) {
      tr.removeMark(from, to, type);
      tr.removeStoredMark(type);
    } else {
      const href = destination.input.value;
      if (!validDestination(href)) {
        fail(
          'Enter an HTTP, HTTPS, or mailto link, a relative path, or a #fragment.',
          destination.input,
        );
        return false;
      }
      const changedText = text.input.value !== target.text || from === to;
      if (changedText && !text.input.value.trim()) {
        fail('Enter link text.', text.input);
        return false;
      }
      const link = type.create({
        ...mark?.attrs,
        href: href === target.href ? href : href.trim(),
      });
      if (changedText) {
        const marks = (
          target.doc.nodeAt(from)?.marks ??
          view.state.storedMarks ??
          target.doc.resolve(from).marks()
        ).filter((item) => item.type !== type);
        const node = view.state.schema.text(
          text.input.value,
          link.addToSet(marks),
        );
        tr.replaceWith(from, to, node);
        tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(to))));
      } else {
        tr.removeMark(from, to, type).addMark(from, to, link);
      }
      tr.removeStoredMark(type);
    }
    view.dispatch(tr.scrollIntoView());
    if (tr.docChanged && view.state.doc === target.doc) return false;
    finish(false);
    return true;
  };
  const draft: Draft = {
    kind: 'link',
    isDirty: () =>
      !!target &&
      (text.input.value !== target.text ||
        destination.input.value !== target.href),
    isValid: () =>
      !!target &&
      !view.isDestroyed &&
      view.editable &&
      view.state.doc === target.doc &&
      validDestination(destination.input.value) &&
      ((text.input.value === target.text && target.from !== target.to) ||
        !!text.input.value.trim()),
    apply: () => commit(false),
    discard: close,
    focus: () => {
      if (target && dialog.open) destination.input.focus();
    },
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    commit(false);
  });
  form.addEventListener('input', () => {
    error.textContent = '';
    text.input.removeAttribute('aria-invalid');
    destination.input.removeAttribute('aria-invalid');
  });
  remove.addEventListener('click', () => commit(true));
  cancel.addEventListener('click', close);
  // A click on the backdrop cancels, like the Cancel button. The press must
  // start there too: a text selection that ends outside the dialog keeps it.
  const onBackdrop = (event: MouseEvent) => {
    if (event.target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    );
  };
  let pressedBackdrop = false;
  dialog.addEventListener('pointerdown', (event) => {
    pressedBackdrop = onBackdrop(event);
  });
  dialog.addEventListener('click', (event) => {
    if (pressedBackdrop && onBackdrop(event)) close();
    pressedBackdrop = false;
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open && target) close();
  });

  return {
    open(element) {
      if (
        destroyed ||
        view.isDestroyed ||
        !view.editable ||
        !view.state.schema.marks.link
      )
        return;
      if (dialog.open) return;
      target = getTarget(view);
      anchor = element;
      heading.textContent = target.mark ? 'Edit link' : 'New link';
      dialog.setAttribute('aria-label', heading.textContent);
      text.input.value = target.text;
      destination.input.value = target.href;
      error.textContent = '';
      text.input.removeAttribute('aria-invalid');
      destination.input.removeAttribute('aria-invalid');
      remove.hidden = !target.mark;
      suggest();
      dialog.showModal();
      listen(true);
      position();
      (target.text ? destination.input : text.input).focus();
    },
    close,
    destroy() {
      if (destroyed) return;
      close();
      dialog.remove();
      destroyed = true;
    },
    isDirty: draft.isDirty,
    draft,
  };
}
