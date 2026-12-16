import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { math } from 'micromark-extension-math';
import { mathFromMarkdown } from 'mdast-util-math';
import type { Nodes } from 'mdast';

export type SourceStyle = {
  bullet: '-' | '*' | '+';
  emphasis: '*' | '_';
  strong: '*' | '_';
  fence: '`' | '~';
  rule: '-' | '*' | '_';
  ruleRepetition: number;
  ruleSpaces: boolean;
  tableCellPadding: boolean;
  tablePipeAlign: boolean;
};
export type SourceBlocks = {
  body: string;
  ranges: { start: number; end: number }[];
  before: string;
  separators: string[];
  after: string;
  newline: '\n' | '\r\n';
  style: SourceStyle;
  valid: boolean;
};

// Parse the same GFM and math syntax as the editor, without its schema transforms.
export function sourceBlocks(body: string): SourceBlocks {
  const tree = fromMarkdown(body, {
    extensions: [gfm(), math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  });
  const style: SourceStyle = {
    bullet: '-',
    emphasis: '_',
    strong: '*',
    fence: '`',
    rule: '-',
    ruleRepetition: 3,
    ruleSpaces: false,
    tableCellPadding: true,
    tablePipeAlign: true,
  };
  const seen = new Set<string>();
  function visit(node: Nodes) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    const text = body.slice(start, end);
    if (!seen.has(node.type)) {
      switch (node.type) {
        case 'list':
          if (node.ordered) break;
          style.bullet = text[0] as SourceStyle['bullet'];
          seen.add(node.type);
          break;
        case 'emphasis':
        case 'strong':
          style[node.type] = text[0] as '*' | '_';
          seen.add(node.type);
          break;
        case 'code':
          // An indented code block does not choose the file's fence marker.
          if (!/^[`~]{3}/.test(text)) break;
          style.fence = text[0] as '`' | '~';
          seen.add(node.type);
          break;
        case 'thematicBreak':
          style.rule = text[0] as SourceStyle['rule'];
          seen.add(node.type);
          break;
        case 'table': {
          const rows = text.split(/\r?\n/);
          const cells = rows[0]!.replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
          style.tableCellPadding = /(?:^\s|\s$|\s\||\|\s)/.test(cells);
          const pipes = (row: string) =>
            [...row.matchAll(/(?<!\\)\|/g)]
              .map((match) => match.index)
              .join(',');
          style.tablePipeAlign = rows.every(
            (row) => pipes(row) === pipes(rows[0]!),
          );
          seen.add(node.type);
          break;
        }
      }
    }
    if ('children' in node) node.children.forEach(visit);
  }
  visit(tree);
  let valid = true;
  let end = 0;
  const ranges = tree.children.map((node) => {
    const start = node.position?.start.offset;
    const next = node.position?.end.offset;
    if (
      start === undefined ||
      next === undefined ||
      start < end ||
      next < start ||
      next > body.length
    )
      valid = false;
    end = next ?? end;
    return { start: start ?? 0, end };
  });
  const map: SourceBlocks = {
    body,
    ranges,
    before: body.slice(0, ranges[0]?.start ?? body.length),
    separators: ranges
      .slice(1)
      .map((range, i) => body.slice(ranges[i]!.end, range.start)),
    after: ranges.length ? body.slice(ranges.at(-1)!.end) : '',
    newline: body.includes('\r\n') ? '\r\n' : '\n',
    style,
    valid,
  };
  map.valid &&=
    rebuildBlocks(
      map,
      ranges.map((_, original) => ({ original })),
    ) === body;
  return map;
}

export type OutputBlock = { original: number } | { text: string };

// Only newly serialized text changes line endings. Original slices stay exact.
export function sourceNewlines(
  text: string,
  newline: SourceBlocks['newline'],
): string {
  return text.replace(/\r?\n/g, newline);
}

export function rebuildBlocks(
  map: SourceBlocks,
  blocks: OutputBlock[],
): string {
  const parts = [map.before];
  let previous: number | undefined;
  blocks.forEach((block, i) => {
    const original = 'original' in block ? block.original : undefined;
    if (i) {
      parts.push(
        previous !== undefined && original === previous + 1
          ? map.separators[previous]!
          : map.newline + map.newline,
      );
    }
    if ('original' in block) {
      const range = map.ranges[block.original]!;
      parts.push(map.body.slice(range.start, range.end));
    } else {
      // A serializer adds a final newline to its single-node document.
      parts.push(sourceNewlines(block.text.replace(/\r?\n$/, ''), map.newline));
    }
    previous = original;
  });
  parts.push(map.after);
  return parts.join('');
}

// Match equal blocks in order. Common edges make a one-block edit linear.
// Hirschberg's LCS uses linear memory even when the entire middle changes.
export function alignBlocks<T>(
  before: readonly T[],
  after: readonly T[],
  equal: (a: T, b: T) => boolean = (a, b) => a === b,
): (number | undefined)[] {
  const result: (number | undefined)[] = Array(after.length).fill(undefined);
  let start = 0;
  let aEnd = before.length;
  let bEnd = after.length;
  while (start < aEnd && start < bEnd && equal(before[start]!, after[start]!)) {
    result[start] = start;
    start++;
  }
  while (
    aEnd > start &&
    bEnd > start &&
    equal(before[aEnd - 1]!, after[bEnd - 1]!)
  ) {
    result[--bEnd] = --aEnd;
  }
  function lengths(
    a0: number,
    a1: number,
    b0: number,
    b1: number,
    reverse: boolean,
  ) {
    const row = new Uint32Array(b1 - b0 + 1);
    for (let i = 0; i < a1 - a0; i++) {
      let diagonal = 0;
      for (let j = 1; j <= b1 - b0; j++) {
        const old = row[j]!;
        row[j] = equal(
          before[reverse ? a1 - i - 1 : a0 + i]!,
          after[reverse ? b1 - j : b0 + j - 1]!,
        )
          ? diagonal + 1
          : Math.max(row[j - 1]!, old);
        diagonal = old;
      }
    }
    return row;
  }
  function middle(a0: number, a1: number, b0: number, b1: number) {
    if (a0 === a1 || b0 === b1) return;
    if (a1 - a0 === 1) {
      for (let j = b0; j < b1; j++) {
        if (equal(before[a0]!, after[j]!)) {
          result[j] = a0;
          break;
        }
      }
      return;
    }
    const mid = (a0 + a1) >>> 1;
    const left = lengths(a0, mid, b0, b1, false);
    const right = lengths(mid, a1, b0, b1, true);
    let split = 0;
    let best = -1;
    for (let j = 0; j <= b1 - b0; j++) {
      const length = left[j]! + right[b1 - b0 - j]!;
      if (length > best) {
        best = length;
        split = j;
      }
    }
    middle(a0, mid, b0, b0 + split);
    middle(mid, a1, b0 + split, b1);
  }
  middle(start, aEnd, start, bEnd);
  return result;
}
