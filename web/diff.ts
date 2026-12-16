// A line diff between two versions of a document, for the comparison that a
// change on disk offers. Pure: no DOM and no browser globals.

export type DiffLine =
  | { kind: 'unchanged'; text: string; oldLine: number; newLine: number }
  | { kind: 'removed'; text: string; oldLine: number }
  | { kind: 'added'; text: string; newLine: number };

// The changed lines of one part of the documents, with their context.
export type DiffHunk = {
  // The number of unchanged lines folded before the hunk.
  foldedBefore: number;
  lines: DiffLine[];
};

export type LineDiff =
  | { kind: 'same' }
  | { kind: 'changed'; hunks: DiffHunk[]; foldedAfter: number }
  // The versions differ too much to show the difference.
  | { kind: 'too-large' };

// Unchanged lines shown around each change.
export const diffContext = 3;
// The guard: more removed and added lines, or a longer version, give a
// too-large result instead of a slow or huge comparison.
export const diffMaxEdits = 2000;
export const diffMaxLines = 20000;

type Step = 'unchanged' | 'removed' | 'added';

// Splits a text into lines. CRLF counts as LF, and a final line break does not
// start an empty line.
function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

// The shortest edit script from `a` to `b` (Myers, O(ND)), or undefined when it
// needs more than `limit` removed and added lines.
function editScript(
  a: string[],
  b: string[],
  limit: number,
): Step[] | undefined {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  // v[offset + k]: the furthest x on diagonal k = x - y.
  const v = new Int32Array(2 * max + 3);
  // trace[d] keeps the diagonals -d - 1 to d + 1 of v before round d.
  const trace: Int32Array[] = [];
  let done = false;
  for (let d = 0; d <= Math.min(max, limit) && !done; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down =
        k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!);
      let x = down ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        done = true;
        break;
      }
    }
  }
  if (!done) return undefined;
  const steps: Step[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const before = trace[d]!;
    const at = (k: number) => before[k + d + 1]!;
    const k = x - y;
    const previous =
      k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const previousX = at(previous);
    const previousY = previousX - previous;
    while (x > previousX && y > previousY) {
      steps.push('unchanged');
      x--;
      y--;
    }
    if (d > 0) steps.push(x === previousX ? 'added' : 'removed');
    x = previousX;
    y = previousY;
  }
  return steps.reverse();
}

// Compares two versions line by line. Each hunk shows `diffContext` unchanged
// lines around its changes; the other unchanged lines fold, but a fold never
// hides a single line.
export function diffLines(before: string, after: string): LineDiff {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length > diffMaxLines || b.length > diffMaxLines)
    return { kind: 'too-large' };
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const middle = editScript(
    a.slice(start, a.length - end),
    b.slice(start, b.length - end),
    diffMaxEdits,
  );
  if (!middle) return { kind: 'too-large' };
  if (!middle.some((step) => step !== 'unchanged')) return { kind: 'same' };
  const steps: Step[] = [
    ...Array<Step>(start).fill('unchanged'),
    ...middle,
    ...Array<Step>(end).fill('unchanged'),
  ];
  // Each run of changes lists its removed lines, then its added lines.
  const lines: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  for (let i = 0; i < steps.length;) {
    if (steps[i] === 'unchanged') {
      lines.push({
        kind: 'unchanged',
        text: a[oldLine]!,
        oldLine: ++oldLine,
        newLine: ++newLine,
      });
      i++;
      continue;
    }
    let removed = 0;
    let added = 0;
    for (; i < steps.length && steps[i] !== 'unchanged'; i++)
      if (steps[i] === 'removed') removed++;
      else added++;
    for (; removed > 0; removed--)
      lines.push({ kind: 'removed', text: a[oldLine]!, oldLine: ++oldLine });
    for (; added > 0; added--)
      lines.push({ kind: 'added', text: b[newLine]!, newLine: ++newLine });
  }
  const shown = lines.map((line) => line.kind !== 'unchanged');
  lines.forEach((line, index) => {
    if (line.kind === 'unchanged') return;
    const last = Math.min(lines.length - 1, index + diffContext);
    for (let near = Math.max(0, index - diffContext); near <= last; near++)
      shown[near] = true;
  });
  // A fold of one line takes the place of the line: show the line instead.
  shown.forEach((visible, index) => {
    if (!visible && shown[index - 1] !== false && shown[index + 1] !== false)
      shown[index] = true;
  });
  const hunks: DiffHunk[] = [];
  let hunk: DiffHunk | undefined;
  let folded = 0;
  lines.forEach((line, index) => {
    if (!shown[index]) {
      folded++;
      hunk = undefined;
      return;
    }
    if (!hunk) {
      hunk = { foldedBefore: folded, lines: [] };
      hunks.push(hunk);
      folded = 0;
    }
    hunk.lines.push(line);
  });
  return { kind: 'changed', hunks, foldedAfter: folded };
}
