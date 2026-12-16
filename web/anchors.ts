import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, type EditorState } from '@milkdown/kit/prose/state';

export type Anchor = { id: string; title: string; level: number; pos: number };

export function headingAnchors(doc: ProseNode): Anchor[] {
  const anchors: Anchor[] = [];
  const counts = new Map<string, number>();
  doc.descendants((node, pos) => {
    if (node.type.name !== 'heading') return;
    const title = node.textContent.trim() || 'Untitled section';
    const slug =
      title
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-') || 'section';
    const count = counts.get(slug) || 0;
    counts.set(slug, count + 1);
    anchors.push({
      id: count ? `${slug}-${count}` : slug,
      title,
      level: node.attrs.level,
      pos,
    });
  });
  return anchors;
}

function syncIds(state: EditorState) {
  const tr = state.tr;
  for (const { id, pos } of headingAnchors(state.doc)) {
    const node = state.doc.nodeAt(pos)!;
    if (node.attrs.id !== id)
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
  }
  return tr.docChanged ? tr.setMeta('addToHistory', false) : undefined;
}

export function anchorsPlugin(onChange: (anchors: Anchor[]) => void): Plugin {
  return new Plugin({
    appendTransaction(transactions, _oldState, newState) {
      if (transactions.some((tr) => tr.docChanged)) return syncIds(newState);
    },
    view(view) {
      const tr = syncIds(view.state);
      if (tr) view.dispatch(tr);
      let reported = headingAnchors(view.state.doc);
      onChange(reported);
      return {
        update(view, prevState) {
          if (view.state.doc.eq(prevState.doc)) return;
          const anchors = headingAnchors(view.state.doc);
          if (
            anchors.length === reported.length &&
            anchors.every((anchor, index) => {
              const previous = reported[index]!;
              return (
                anchor.id === previous.id &&
                anchor.title === previous.title &&
                anchor.level === previous.level
              );
            })
          )
            return;
          reported = anchors;
          onChange(anchors);
        },
      };
    },
  });
}
