import { createPreview } from './preview';
import { katexRenderer, mermaidRenderer } from './renderers';
import {
  DOMSerializer,
  type Node as ProseNode,
  type NodeType,
} from '@milkdown/kit/prose/model';
import { NodeSelection, Plugin } from '@milkdown/kit/prose/state';
import type {
  EditorView,
  NodeView,
  NodeViewConstructor,
} from '@milkdown/kit/prose/view';

export type Draft = {
  // What the draft edits, as the interface names it.
  kind: 'formula' | 'diagram' | 'link';
  isDirty(): boolean;
  isValid(): boolean;
  apply(): boolean;
  discard(): void;
  focus(): void;
};

export type Components = {
  nodeViews: {
    inline_math: NodeViewConstructor;
    display_math: NodeViewConstructor;
    mermaid: NodeViewConstructor;
  };
  plugin: Plugin;
  insert(view: EditorView, type: NodeType): void;
  pending(): Draft[];
};

type ComponentRecord = {
  draft: Draft;
  position(): number | undefined;
  isApplying(): boolean;
  node(): ProseNode;
  refresh(): void;
  retheme(): void;
  focus(): void;
};

export function createComponents(options: { onBlocked(): void }): Components {
  const registry = new Set<ComponentRecord>();
  let requested: ProseNode | undefined;
  const nodeView = componentView(registry);
  return {
    nodeViews: {
      inline_math: nodeView,
      display_math: nodeView,
      mermaid: nodeView,
    },
    plugin: new Plugin({
      filterTransaction(tr, state) {
        if (!tr.docChanged) return true;
        for (const record of registry) {
          if (!record.draft.isDirty() || record.isApplying()) continue;
          const pos = record.position();
          if (pos === undefined) continue;
          const mapped = tr.mapping.mapResult(pos);
          const original = state.doc.nodeAt(pos);
          const next = tr.doc.nodeAt(mapped.pos);
          if (mapped.deleted || !original || !next?.eq(original)) {
            queueMicrotask(() => {
              options.onBlocked();
              record.focus();
            });
            return false;
          }
        }
        return true;
      },
      view(view) {
        let editable = view.editable;
        // Diagrams take their colors from the theme, so they render again
        // when the application changes it.
        const theme = new MutationObserver(() =>
          registry.forEach((record) => record.retheme()),
        );
        theme.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme'],
        });
        return {
          update(view) {
            if (editable !== view.editable) {
              editable = view.editable;
              registry.forEach((record) => record.refresh());
            }
            if (requested) {
              const record = [...registry].find(
                (record) => record.node() === requested,
              );
              requested = undefined;
              record?.focus();
            }
          },
          destroy: () => theme.disconnect(),
        };
      },
    }),
    insert(view, type) {
      const created = type.create({
        value: type.name === 'mermaid' ? 'graph TD\n  A --> B' : 'x^2',
      });
      const tr = view.state.tr.replaceSelectionWith(created);
      let inserted: number | undefined;
      tr.doc.descendants((node, pos) => {
        if (node === created) inserted = pos;
        return inserted === undefined;
      });
      if (inserted === undefined) return;
      tr.setSelection(NodeSelection.create(tr.doc, inserted)).scrollIntoView();
      requested = created;
      try {
        view.dispatch(tr);
      } finally {
        requested = undefined;
      }
    },
    pending: () =>
      [...registry]
        .map((record) => record.draft)
        .filter((draft) => draft.isDirty()),
  };
}

// Screen readers hear a component error once typing pauses for this long.
const announcementDelay = 800;
let errorIds = 0;

function componentView(registry: Set<ComponentRecord>): NodeViewConstructor {
  return (initial, view, getPos): NodeView => {
    let node = initial;
    let editing = false;
    let disposed = false;
    let applying = false;
    const inline = node.type.name === 'inline_math';
    const diagram = node.type.name === 'mermaid';
    const label = diagram ? 'Diagram' : 'Math';
    // The name of the component in error texts.
    const noun = diagram ? 'diagram' : 'formula';
    const dom: HTMLElement = document.createElement(inline ? 'span' : 'div');
    dom.className = `document-component ${diagram ? 'mermaid-component' : 'math-component'}`;
    dom.contentEditable = 'false';
    dom.tabIndex = 0;
    dom.setAttribute('role', 'group');
    dom.setAttribute('aria-label', `${label} component`);
    const output = document.createElement(inline ? 'span' : 'div');
    output.className = 'component-output component-preview';
    const editor = document.createElement(inline ? 'span' : 'div');
    editor.className = 'component-editor';
    const actions = document.createElement(inline ? 'span' : 'div');
    actions.className = 'component-actions';
    const applyButton = document.createElement('button');
    applyButton.type = 'button';
    applyButton.className = 'primary';
    applyButton.textContent = diagram ? 'Apply diagram' : 'Apply math';
    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.textContent = diagram ? 'Cancel diagram' : 'Cancel math';
    // An error shows a plain summary, and the parser text in a folded
    // disclosure. Only the summary reaches the live region.
    const errorBox = document.createElement(inline ? 'span' : 'div');
    errorBox.className = 'component-error';
    const errorSummary = document.createElement(inline ? 'span' : 'div');
    errorSummary.className = 'component-error-summary';
    errorSummary.id = `component-error-${++errorIds}`;
    const errorDetails = document.createElement('details');
    errorDetails.className = 'component-error-details';
    const detailsToggle = document.createElement('summary');
    detailsToggle.textContent = 'Show details';
    const detailsText = document.createElement('pre');
    errorDetails.append(detailsToggle, detailsText);
    errorBox.append(errorSummary, errorDetails);
    const announcement = document.createElement('span');
    announcement.className = 'sr-only';
    announcement.setAttribute('role', 'status');
    const source = document.createElement('textarea');
    source.className = 'component-source';
    source.setAttribute(
      'aria-label',
      diagram ? 'Diagram source (Mermaid)' : 'Math source',
    );
    source.spellcheck = false;
    source.rows = inline ? 2 : 5;
    source.value = String(node.attrs.value);
    actions.append(applyButton, cancelButton);
    editor.append(source, actions);
    dom.append(output, errorBox, announcement, editor);
    const isDirty = () => source.value !== String(node.attrs.value);
    // Whether the source in the document renders, as its last render showed.
    let documentValid = true;
    // The summary of the error: the problem, then what the document holds.
    const errorText = () => {
      const { error } = preview.status();
      if (!error) return '';
      if (!isDirty()) return `${error} Edit the source to fix it.`;
      return documentValid
        ? `${error} The document keeps the last valid ${noun}.`
        : `${error} The document keeps the earlier ${noun}.`;
    };
    // Screen readers hear the summary once typing pauses, and again only when
    // it changes.
    let announcing = false;
    let pause: ReturnType<typeof setTimeout> | undefined;
    const announce = () => {
      if (preview.status().state === 'pending') return;
      const text = errorText();
      if (announcement.textContent !== text) announcement.textContent = text;
    };
    const refresh = () => {
      const status = preview.status();
      if (status.state !== 'pending' && !isDirty())
        documentValid = status.state === 'valid';
      editor.hidden = !(editing && view.editable);
      applyButton.disabled = !view.editable || status.state !== 'valid';
      output.setAttribute('aria-busy', String(status.state === 'pending'));
      output.classList.toggle('component-stale', status.stale);
      source.setAttribute('aria-invalid', String(status.state === 'invalid'));
      const summary = errorText();
      if (errorSummary.textContent !== summary)
        errorSummary.textContent = summary;
      if (detailsText.textContent !== status.details)
        detailsText.textContent = status.details;
      errorDetails.hidden = !status.details;
      errorBox.hidden = !summary;
      if (summary) source.setAttribute('aria-describedby', errorSummary.id);
      else source.removeAttribute('aria-describedby');
      if (announcing) announce();
      dom.setAttribute(
        'aria-description',
        view.editable
          ? 'Click or press Enter to edit source. Apply to keep changes.'
          : 'Rendered document component',
      );
    };
    const preview = createPreview(
      output,
      diagram ? mermaidRenderer() : katexRenderer(!inline),
      refresh,
    );
    const select = () => {
      if (!view.editable) return;
      const pos = getPos();
      if (pos === undefined) return;
      view.dispatch(
        view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)),
      );
      editing = true;
      refresh();
      source.focus();
    };
    const draft: Draft = {
      kind: noun,
      isDirty,
      isValid: () => !disposed && preview.status().state === 'valid',
      apply() {
        if (disposed || !view.editable || preview.status().state !== 'valid')
          return false;
        const pos = getPos();
        if (pos === undefined) return false;
        if (isDirty()) {
          applying = true;
          try {
            view.dispatch(
              view.state.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                value: source.value,
              }),
            );
          } finally {
            applying = false;
          }
          if (isDirty()) return false;
        }
        editing = false;
        refresh();
        return true;
      },
      discard() {
        if (disposed) return;
        source.value = String(node.attrs.value);
        editing = false;
        void preview.update(source.value);
      },
      focus() {
        if (!disposed) select();
      },
    };
    const apply = () => {
      if (draft.apply()) dom.focus();
    };
    const cancel = () => {
      draft.discard();
      dom.focus();
    };
    const click = (event: Event) => {
      if (
        event.target instanceof Node &&
        !editor.contains(event.target) &&
        !errorDetails.contains(event.target)
      )
        select();
    };
    const keydown = (rawEvent: Event) => {
      if (!(rawEvent instanceof KeyboardEvent)) return;
      const event = rawEvent;
      if (event.target === source) {
        // Save belongs to the application; all other component editing keys
        // stay out of ProseMirror and shell navigation.
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')
          return;
        if (event.key === 'Escape') {
          event.preventDefault();
          dom.focus();
        }
        event.stopPropagation();
      } else if (
        event.target === dom &&
        (event.key === 'Enter' || event.key === ' ') &&
        view.editable
      ) {
        event.preventDefault();
        event.stopPropagation();
        select();
        source.focus();
      }
    };
    const input = () => {
      if (!view.editable || disposed) return;
      announcing = false;
      clearTimeout(pause);
      pause = setTimeout(() => {
        announcing = true;
        announce();
      }, announcementDelay);
      void preview.update(source.value);
    };
    dom.addEventListener('click', click);
    dom.addEventListener('keydown', keydown);
    source.addEventListener('input', input);
    applyButton.addEventListener('click', apply);
    cancelButton.addEventListener('click', cancel);
    const record: ComponentRecord = {
      draft,
      position: () => (disposed ? undefined : getPos()),
      isApplying: () => applying,
      node: () => node,
      refresh,
      retheme() {
        if (diagram && !disposed) void preview.update(source.value);
      },
      focus: () => draft.focus(),
    };
    registry.add(record);
    refresh();
    void preview.update(source.value);
    return {
      dom,
      update(next: ProseNode) {
        if (next.type !== node.type) return false;
        const changed = next.attrs.value !== node.attrs.value;
        const preserveDraft = isDirty();
        node = next;
        if (changed && !preserveDraft) {
          source.value = String(next.attrs.value);
          void preview.update(source.value);
        }
        refresh();
        return true;
      },
      selectNode() {
        dom.classList.add('ProseMirror-selectednode');
        if (view.editable) {
          editing = true;
          refresh();
        }
      },
      deselectNode() {
        dom.classList.remove('ProseMirror-selectednode');
        // Selection changes leave the local editor and its draft intact.
      },
      stopEvent(event) {
        return (
          (event.target instanceof Node &&
            (editor.contains(event.target) ||
              errorDetails.contains(event.target))) ||
          event.type === 'mousedown' ||
          event.type === 'click' ||
          (event.type === 'keydown' && event.target === dom)
        );
      },
      ignoreMutation() {
        return true;
      },
      destroy() {
        disposed = true;
        clearTimeout(pause);
        preview.destroy();
        registry.delete(record);
        applyButton.removeEventListener('click', apply);
        cancelButton.removeEventListener('click', cancel);
        dom.removeEventListener('click', click);
        dom.removeEventListener('keydown', keydown);
        source.removeEventListener('input', input);
      },
    };
  };
}

// A task list item shows a checkbox with its state. The checkbox changes the
// document in editing mode only, through a transaction, so a toggle is a draft
// edit like any other. Other list items keep the DOM of their schema.
export function createTaskItems(): {
  nodeView: NodeViewConstructor;
  plugin: Plugin;
} {
  const refreshers = new Set<() => void>();
  return {
    nodeView: (initial, view, getPos): NodeView => {
      let node = initial;
      const task = node.attrs.checked != null;
      const { dom, contentDOM } = DOMSerializer.renderSpec(
        document,
        node.type.spec.toDOM!(node),
      );
      // A new kind of item or a new attribute other than the state needs a
      // new view.
      const keeps = (next: ProseNode) =>
        next.type === node.type &&
        Object.entries(next.attrs).every(([name, value]) =>
          name === 'checked'
            ? (value != null) === task
            : value === node.attrs[name],
        );
      if (!task)
        return {
          dom,
          contentDOM: contentDOM ?? dom,
          update(next) {
            if (!keeps(next)) return false;
            node = next;
            return true;
          },
        };
      const toggle = document.createElement('span');
      toggle.className = 'task-toggle';
      toggle.contentEditable = 'false';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      toggle.append(checkbox);
      const content = document.createElement('div');
      content.className = 'task-content';
      dom.append(toggle, content);
      const refresh = () => {
        dom.dataset.checked = String(node.attrs.checked);
        checkbox.checked = node.attrs.checked === true;
        checkbox.disabled = !view.editable;
        checkbox.setAttribute(
          'aria-label',
          node.firstChild?.textContent.trim() || 'Task',
        );
      };
      const change = () => {
        const pos = getPos();
        if (view.editable && pos !== undefined)
          view.dispatch(
            view.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              checked: checkbox.checked,
            }),
          );
        refresh();
      };
      checkbox.addEventListener('change', change);
      refreshers.add(refresh);
      refresh();
      return {
        dom,
        contentDOM: content,
        update(next) {
          if (!keeps(next)) return false;
          node = next;
          refresh();
          return true;
        },
        stopEvent: (event) =>
          event.target instanceof Node && toggle.contains(event.target),
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' && !content.contains(mutation.target),
        destroy() {
          refreshers.delete(refresh);
          checkbox.removeEventListener('change', change);
        },
      };
    },
    plugin: new Plugin({
      view(view) {
        let editable = view.editable;
        return {
          update(view) {
            if (editable === view.editable) return;
            editable = view.editable;
            refreshers.forEach((refresh) => refresh());
          },
        };
      },
    }),
  };
}

export function imageView(documentPath: string): NodeViewConstructor {
  return (initial): NodeView => {
    const dom = document.createElement('span');
    const update = (node: ProseNode) => {
      dom.replaceChildren();
      const src = String(node.attrs.src ?? '');
      if (!src || /^(?:[a-z][a-z\d+.-]*:|\/\/|\\)/i.test(src)) {
        dom.textContent = `Blocked image: ${node.attrs.alt || src || 'empty path'}`;
      } else {
        let resolved: URL;
        let path: string;
        try {
          const base = new URL(
            `/root/${documentPath.split('/').map(encodeURIComponent).join('/')}`,
            'http://local.invalid',
          );
          resolved = new URL(src, base);
          path = decodeURIComponent(resolved.pathname.slice(6));
        } catch {
          dom.textContent = 'Blocked image: invalid path';
          return;
        }
        if (!resolved.pathname.startsWith('/root/')) {
          dom.textContent = 'Blocked image: path outside the document folder';
        } else {
          const image = document.createElement('img');
          image.alt = String(node.attrs.alt ?? '');
          image.addEventListener(
            'error',
            () => {
              if (!dom.contains(image)) return;
              dom.textContent = `Unable to load image: ${node.attrs.alt || src}. Check the path and use a supported local image format.`;
            },
            { once: true },
          );
          image.src = `/api/asset?path=${encodeURIComponent(path)}`;
          if (node.attrs.title) image.title = String(node.attrs.title);
          dom.append(image);
        }
      }
    };
    update(initial);
    return {
      dom,
      update(node) {
        if (node.type !== initial.type) return false;
        update(node);
        return true;
      },
      ignoreMutation: () => true,
    };
  };
}
