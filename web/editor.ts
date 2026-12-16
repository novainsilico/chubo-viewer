import {
  Editor,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  rootCtx,
  serializerCtx,
  remarkStringifyOptionsCtx,
  commandsCtx,
} from '@milkdown/kit/core';
import {
  commonmark,
  remarkPreserveEmptyLinePlugin,
  syncHeadingIdPlugin,
  toggleStrongCommand,
  toggleEmphasisCommand,
  wrapInHeadingCommand,
  wrapInBulletListCommand,
  wrapInOrderedListCommand,
  createCodeBlockCommand,
  insertImageCommand,
  updateImageCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  gfm,
  insertTableCommand,
  remarkGFMPlugin,
} from '@milkdown/kit/preset/gfm';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import {
  sourceBlocks,
  alignBlocks,
  rebuildBlocks,
  sourceNewlines,
} from './source-blocks';
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener';
import { history } from '@milkdown/kit/plugin/history';
import { clipboard } from '@milkdown/kit/plugin/clipboard';
import { $node, $prose, $remark } from '@milkdown/kit/utils';
import { prism } from '@milkdown/plugin-prism';
import remarkMath from 'remark-math';
import {
  createComponents,
  createTaskItems,
  imageView,
} from './editor-components';
import {
  NodeSelection,
  Selection,
  TextSelection,
} from '@milkdown/kit/prose/state';
import { createLinkEditor } from './link-editor';
import { anchorsPlugin, headingAnchors, type Anchor } from './anchors';

interface Ast {
  type: string;
  value?: string | undefined;
  lang?: string | null | undefined;
  children?: Ast[];
}

// Keep unknown HTML as literal source, including lone <br> nodes that the preset
// otherwise consumes as empty-line placeholders. Never hand it to an HTML renderer.
const literal = $node('literal_source', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  attrs: { value: { default: '' } },
  toDOM: (node) => [
    'code',
    { class: 'literal-source' },
    String(node.attrs.value),
  ],
  parseMarkdown: {
    match: (node) => node.type === 'literal_source',
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'literal_source',
    runner: (state, node) => {
      state.addNode('html', undefined, String(node.attrs.value));
    },
  },
}));

function mathNode(name: string, inline: boolean) {
  return $node(name, () => ({
    group: inline ? 'inline' : 'block',
    inline,
    atom: true,
    selectable: true,
    attrs: { value: { default: '' } },
    toDOM: (node) => [
      inline ? 'span' : 'div',
      { 'data-component': name },
      String(node.attrs.value),
    ],
    parseMarkdown: {
      match: (node) => node.type === name,
      runner: (state, node, type) => {
        state.addNode(type, { value: node.value });
      },
    },
    toMarkdown: {
      match: (node) => node.type.name === name,
      runner: (state, node) => {
        const value = String(node.attrs.value);
        if (name === 'mermaid')
          state.addNode('code', undefined, value, { lang: 'mermaid' });
        else state.addNode(inline ? 'inlineMath' : 'math', undefined, value);
      },
    },
  }));
}
const inlineMath = mathNode('inline_math', true);
const displayMath = mathNode('display_math', false);
const diagram = mathNode('mermaid', false);
const mathSyntax = $remark('document-math-syntax', () => remarkMath);
const componentSyntax = $remark('document-components', () => () => (tree) => {
  const walk = (parent: Ast) => {
    if (!parent.children) return;
    parent.children = parent.children.flatMap((node) => {
      if (node.type === 'html')
        return [{ type: 'literal_source', value: node.value }];
      if (node.type === 'code' && node.lang === 'mermaid')
        return [{ type: 'mermaid', value: node.value }];
      if (node.type === 'math')
        return [{ type: 'display_math', value: node.value }];
      if (node.type === 'inlineMath')
        return [{ type: 'inline_math', value: node.value }];
      walk(node);
      return [node];
    });
  };
  walk(tree);
});

// The place of the caret that a new editor of the same document restores
// (`Caret` of web/session.ts).
type Caret = { block: number; offset: number };

export type DocumentEditorOptions = {
  documentPath?: string;
  onChange?: (markdown: string) => void;
  onAnchors?: (anchors: Anchor[]) => void;
  // Observe each serializer call made by getMarkdown, including fallback.
  // The count is the number of top-level blocks passed to that call.
  onSerialize?: (blockCount: number) => void;
  // The paths of all documents, for the link destination suggestions.
  documents?: () => string[];
};

export async function createDocumentEditor(
  host: HTMLElement,
  content: string,
  {
    documentPath = 'README.md',
    onChange,
    onAnchors,
    onSerialize,
    documents = () => [],
  }: DocumentEditorOptions = {},
) {
  const source = sourceBlocks(content);
  let editable = false;
  const components = createComponents({
    onBlocked: () => host.dispatchEvent(new Event('component-edit-blocked')),
  });
  const tasks = createTaskItems();
  let links: ReturnType<typeof createLinkEditor> | undefined;
  const notifySelection = () =>
    queueMicrotask(() => host.dispatchEvent(new Event('formatting-change')));
  const attributes = (): Record<string, string> =>
    editable
      ? {
          role: 'textbox',
          'aria-label': 'Document',
          'aria-multiline': 'true',
          'aria-readonly': 'false',
          tabindex: '0',
        }
      : { role: 'document', 'aria-label': 'Document', tabindex: '0' };
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, host);
      ctx.set(defaultValueCtx, content);
      ctx.update(remarkStringifyOptionsCtx, (options) => ({
        ...options,
        ...source.style,
      }));
      ctx.set(remarkGFMPlugin.options.key, {
        tableCellPadding: source.style.tableCellPadding,
        tablePipeAlign: source.style.tablePipeAlign,
      });
      ctx.update(editorViewOptionsCtx, (previous) => ({
        ...previous,
        editable: () => editable,
        attributes: attributes(),
        nodeViews: {
          ...previous.nodeViews,
          ...components.nodeViews,
          list_item: tasks.nodeView,
          image: imageView(documentPath),
        },
      }));
      ctx
        .get(listenerCtx)
        .updated(() => {
          if (editable) onChange?.(getMarkdown());
          notifySelection();
        })
        .selectionUpdated(notifySelection);
    })
    .use(
      commonmark.filter(
        (plugin) =>
          plugin !== remarkPreserveEmptyLinePlugin.plugin &&
          plugin !== remarkPreserveEmptyLinePlugin.options &&
          plugin !== syncHeadingIdPlugin,
      ),
    )
    .use($prose(() => anchorsPlugin((anchors) => onAnchors?.(anchors))))
    .use(gfm)
    .use(history)
    .use(clipboard)
    .use(listener)
    .use(prism)
    .use(mathSyntax)
    .use(literal)
    .use(inlineMath)
    .use(displayMath)
    .use(diagram)
    .use(componentSyntax)
    .use($prose(() => components.plugin))
    .use($prose(() => tasks.plugin));
  await editor.create();
  // Milkdown applies role=textbox after constructing the view; correct its
  // initial read-only semantics after that lifecycle hook has completed.
  editor.action((ctx) =>
    ctx.get(editorViewCtx).dom.setAttribute('role', 'document'),
  );
  links = editor.action((ctx) =>
    createLinkEditor(ctx.get(editorViewCtx), { documentPath, documents }),
  );
  const editLink = (event: MouseEvent) => {
    const anchor =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href]')
        : null;
    if (!editable || !anchor) return;
    event.preventDefault();
    event.stopPropagation();
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const pos = view.posAtDOM(anchor, 0);
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)),
      );
      links?.open(anchor);
    });
  };
  host.addEventListener('click', editLink, true);
  const opened = editor.action((ctx) => ctx.get(editorViewCtx).state.doc);
  const original: ProseNode[] = [];
  opened.forEach((node) => original.push(node));
  const fallback = !source.valid || original.length !== source.ranges.length;
  const serialized = new WeakMap<ProseNode, string>();
  let cachedDoc: ProseNode | undefined;
  let cachedMarkdown = '';
  function getMarkdown(): string {
    return editor.action((ctx) => {
      const doc = ctx.get(editorViewCtx).state.doc;
      if (doc === cachedDoc) return cachedMarkdown;
      const serialize = (document: ProseNode) => {
        onSerialize?.(document.childCount);
        return ctx.get(serializerCtx)(document);
      };
      if (fallback)
        cachedMarkdown = sourceNewlines(serialize(doc), source.newline);
      else {
        const nodes: ProseNode[] = [];
        doc.forEach((node) => nodes.push(node));
        const alignment = alignBlocks(original, nodes, (a, b) => a.eq(b));
        cachedMarkdown = rebuildBlocks(
          source,
          nodes.map((node, i) => {
            const original = alignment[i];
            if (original !== undefined) return { original };
            let text = serialized.get(node);
            if (text === undefined) {
              text = serialize(doc.type.create(doc.attrs, node));
              serialized.set(node, text);
            }
            return { text };
          }),
        );
      }
      cachedDoc = doc;
      return cachedMarkdown;
    });
  }
  return {
    // The place of the caret: the index of its top-level block and its offset
    // in the text of that block. A node selection counts as its start.
    caret(): Caret {
      return editor.action((ctx) => {
        const { doc, selection } = ctx.get(editorViewCtx).state;
        const $pos = doc.resolve(
          selection instanceof TextSelection ? selection.head : selection.from,
        );
        if (!$pos.depth) return { block: $pos.index(0), offset: 0 };
        // Text nodes only, like placeCaret(): leaves such as breaks count 0.
        return {
          block: $pos.index(0),
          offset: doc.textBetween($pos.start(1), $pos.pos, undefined, () => '')
            .length,
        };
      });
    },
    // Puts the caret at the same text offset of the same top-level block, or
    // at the nearest valid place: the end of the block when its text is
    // shorter, and the end of the document when the block is gone.
    placeCaret({ block, offset }: Caret) {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const { doc } = view.state;
        if (!doc.childCount) return;
        const index = Math.min(block, doc.childCount - 1);
        let start = 0;
        for (let child = 0; child < index; child++)
          start += doc.child(child).nodeSize;
        const node = doc.child(index);
        let pos = start + node.nodeSize - 1;
        if (block < doc.childCount) {
          let remaining = offset;
          let found = false;
          node.descendants((child, childPos) => {
            if (found) return false;
            if (child.isText) {
              if (remaining <= child.text!.length) {
                pos = start + 1 + childPos + remaining;
                found = true;
                return false;
              }
              remaining -= child.text!.length;
            }
            return true;
          });
        }
        view.dispatch(
          view.state.tr.setSelection(Selection.near(doc.resolve(pos), -1)),
        );
      });
    },
    // Focuses the document with its selection, without a scroll.
    focus() {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        if (editable) view.focus();
        else view.dom.focus({ preventScroll: true });
      });
    },
    reveal(id: string): boolean {
      return editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const anchor = headingAnchors(view.state.doc).find(
          (anchor) => anchor.id === id,
        );
        if (!anchor) return false;
        const heading = view.nodeDOM(anchor.pos);
        if (editable) {
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(view.state.doc, anchor.pos + 1),
            ),
          );
          view.focus();
          if (heading instanceof HTMLElement)
            heading.scrollIntoView({ block: 'start' });
        } else if (heading instanceof HTMLElement) {
          heading.scrollIntoView({ block: 'start' });
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
        return true;
      });
    },
    // The anchor of the section at a line of the viewport, in pixels from its
    // top: the last heading that starts at or above the line, or the first
    // heading when none does. It only reads the layout, so a scroll handler
    // can call it once a frame.
    sectionAt(line: number): string | undefined {
      return editor.action((ctx) => {
        let section: string | undefined;
        for (const heading of ctx
          .get(editorViewCtx)
          .dom.querySelectorAll<HTMLElement>(
            ':is(h1, h2, h3, h4, h5, h6)[id]',
          )) {
          if (
            section !== undefined &&
            heading.getBoundingClientRect().top > line
          )
            break;
          section = heading.id;
        }
        return section;
      });
    },
    pendingDrafts() {
      return [...(links ? [links.draft] : []), ...components.pending()].filter(
        (draft) => draft.isDirty(),
      );
    },
    activeCommands(): string[] {
      return editor.action((ctx) => {
        const { selection, storedMarks } = ctx.get(editorViewCtx).state;
        const marks = storedMarks ?? selection.$from.marks();
        const names: string[] = [];
        for (const mark of marks) {
          const name = (
            { strong: 'bold', emphasis: 'italic', link: 'link' } as Record<
              string,
              string
            >
          )[mark.type.name];
          if (name) names.push(name);
        }
        for (let depth = 1; depth <= selection.$from.depth; depth++) {
          const name = (
            {
              heading: 'heading',
              bullet_list: 'bullet',
              ordered_list: 'ordered_list',
              code_block: 'code',
            } as Record<string, string>
          )[selection.$from.node(depth).type.name];
          if (name) names.push(name);
        }
        return names;
      });
    },
    insertImage(
      path: string,
      alt: string,
      point?: { left: number; top: number },
    ) {
      if (
        !editable ||
        !path ||
        path
          .split('/')
          .some((part) => !part || part === '.' || part === '..') ||
        /[\\\\\u0000-\u001f]/.test(path) ||
        /^[a-z][a-z\d+.-]*:/i.test(path)
      )
        return;
      const documentParts = documentPath.split('/').slice(0, -1);
      const target = path.split('/');
      while (documentParts.length && documentParts[0] === target[0]) {
        documentParts.shift();
        target.shift();
      }
      const src =
        '../'.repeat(documentParts.length) +
        target.map(encodeURIComponent).join('/');
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        if (point) {
          const position = view.posAtCoords(point);
          if (!position) return;
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.near(view.state.doc.resolve(position.pos)),
            ),
          );
        }
        const selected =
          view.state.selection instanceof NodeSelection
            ? view.state.selection.node
            : undefined;
        ctx
          .get(commandsCtx)
          .call(
            !point && selected?.type.name === 'image'
              ? updateImageCommand.key
              : insertImageCommand.key,
            { src, alt },
          );
        view.focus();
      });
    },
    setEditable(value: boolean) {
      editable = value;
      editor.action((ctx) =>
        ctx
          .get(editorViewCtx)
          .setProps({ editable: () => editable, attributes: attributes() }),
      );
      if (!value) links?.close();
      notifySelection();
    },
    getMarkdown,
    reformats: () => fallback,
    async destroy() {
      host.removeEventListener('click', editLink, true);
      links?.destroy();
      await editor.destroy();
    },
    command(name: string) {
      if (!editable) return;
      editor.action((ctx) => {
        const commands = ctx.get(commandsCtx);
        const view = ctx.get(editorViewCtx);
        switch (name) {
          case 'heading':
            commands.call(wrapInHeadingCommand.key, 2);
            break;
          case 'bold':
            commands.call(toggleStrongCommand.key);
            break;
          case 'italic':
            commands.call(toggleEmphasisCommand.key);
            break;
          case 'bullet':
            commands.call(wrapInBulletListCommand.key);
            break;
          case 'ordered':
            commands.call(wrapInOrderedListCommand.key);
            break;
          case 'code':
            commands.call(createCodeBlockCommand.key);
            break;
          case 'table':
            commands.call(insertTableCommand.key);
            break;
          case 'link': {
            links?.open();
            return;
          }
          case 'task': {
            commands.call(wrapInBulletListCommand.key);
            const { $from } = view.state.selection;
            for (let depth = $from.depth; depth > 0; depth--) {
              const node = $from.node(depth);
              if (node.type.name === 'list_item') {
                view.dispatch(
                  view.state.tr.setNodeMarkup($from.before(depth), undefined, {
                    ...node.attrs,
                    checked: false,
                  }),
                );
                break;
              }
            }
            break;
          }
          case 'math':
          case 'inline-math':
          case 'mermaid': {
            const type =
              name === 'inline-math'
                ? inlineMath.type(ctx)
                : name === 'math'
                  ? displayMath.type(ctx)
                  : diagram.type(ctx);
            components.insert(view, type);
            return;
          }
        }
        view.focus();
      });
    },
  };
}
