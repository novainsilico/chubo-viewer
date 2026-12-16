import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, type DiffLine } from '../../web/diff.ts';

const numbered = (count: number, name = 'Line') =>
  Array.from({ length: count }, (_, index) => `${name} ${index + 1}\n`).join(
    '',
  );
const same = (line: number, newLine = line): DiffLine => ({
  kind: 'unchanged',
  text: `Line ${line}`,
  oldLine: line,
  newLine,
});

test('identical texts are the same', () => {
  assert.deepEqual(diffLines('# Title\n\nText.\n', '# Title\n\nText.\n'), {
    kind: 'same',
  });
  assert.deepEqual(diffLines('', ''), { kind: 'same' });
});

test('an empty text against a document adds or removes every line', () => {
  assert.deepEqual(diffLines('', 'One\nTwo\n'), {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 0,
        lines: [
          { kind: 'added', text: 'One', newLine: 1 },
          { kind: 'added', text: 'Two', newLine: 2 },
        ],
      },
    ],
    foldedAfter: 0,
  });
  assert.deepEqual(diffLines('One\n', ''), {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 0,
        lines: [{ kind: 'removed', text: 'One', oldLine: 1 }],
      },
    ],
    foldedAfter: 0,
  });
});

test('an insertion keeps the old and new line numbers of the context', () => {
  assert.deepEqual(diffLines(numbered(3), 'Line 1\nLine 2\nNew\nLine 3\n'), {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 0,
        lines: [
          same(1),
          same(2),
          { kind: 'added', text: 'New', newLine: 3 },
          same(3, 4),
        ],
      },
    ],
    foldedAfter: 0,
  });
});

test('a deletion shifts the new line numbers back', () => {
  assert.deepEqual(diffLines(numbered(4), 'Line 1\nLine 3\nLine 4\n'), {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 0,
        lines: [
          same(1),
          { kind: 'removed', text: 'Line 2', oldLine: 2 },
          same(3, 2),
          same(4, 3),
        ],
      },
    ],
    foldedAfter: 0,
  });
});

test('a replacement lists the removed lines before the added lines', () => {
  assert.deepEqual(
    diffLines(
      'Line 1\nOld a\nOld b\nLine 4\n',
      'Line 1\nNew a\nNew b\nLine 4\n',
    ),
    {
      kind: 'changed',
      hunks: [
        {
          foldedBefore: 0,
          lines: [
            same(1),
            { kind: 'removed', text: 'Old a', oldLine: 2 },
            { kind: 'removed', text: 'Old b', oldLine: 3 },
            { kind: 'added', text: 'New a', newLine: 2 },
            { kind: 'added', text: 'New b', newLine: 3 },
            same(4),
          ],
        },
      ],
      foldedAfter: 0,
    },
  );
});

test('CRLF line endings count as LF', () => {
  assert.deepEqual(diffLines('One\r\nTwo\r\n', 'One\nTwo\n'), {
    kind: 'same',
  });
  assert.deepEqual(diffLines('One\r\nTwo\r\n', 'One\nThree'), {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 0,
        lines: [
          { kind: 'unchanged', text: 'One', oldLine: 1, newLine: 1 },
          { kind: 'removed', text: 'Two', oldLine: 2 },
          { kind: 'added', text: 'Three', newLine: 2 },
        ],
      },
    ],
    foldedAfter: 0,
  });
});

test('three lines of context surround a change and the other lines fold', () => {
  const after = numbered(20).replace('Line 10\n', 'Changed\n');
  assert.deepEqual(diffLines(numbered(20), after), {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 6,
        lines: [
          same(7),
          same(8),
          same(9),
          { kind: 'removed', text: 'Line 10', oldLine: 10 },
          { kind: 'added', text: 'Changed', newLine: 10 },
          same(11),
          same(12),
          same(13),
        ],
      },
    ],
    foldedAfter: 7,
  });
});

test('changes close together share a hunk, and a fold never hides one line', () => {
  // Seven unchanged lines between two changes: folding one line saves nothing.
  const close = diffLines(
    numbered(12),
    numbered(12).replace('Line 2\n', 'A\n').replace('Line 10\n', 'B\n'),
  );
  assert.equal(close.kind, 'changed');
  if (close.kind !== 'changed') return;
  assert.equal(close.hunks.length, 1);
  assert.equal(close.hunks[0]!.foldedBefore, 0);
  assert.equal(close.hunks[0]!.lines.length, 14);
  assert.equal(close.foldedAfter, 0);
  // Eight unchanged lines between two changes: two of them fold. The last
  // line would fold alone, so it shows.
  const apart = diffLines(
    numbered(15),
    numbered(15).replace('Line 2\n', 'A\n').replace('Line 11\n', 'B\n'),
  );
  assert.equal(apart.kind, 'changed');
  if (apart.kind !== 'changed') return;
  assert.deepEqual(
    apart.hunks.map((hunk) => [hunk.foldedBefore, hunk.lines.length]),
    [
      [0, 6],
      [2, 9],
    ],
  );
  assert.deepEqual(apart.hunks[1]!.lines[0], same(8));
  assert.deepEqual(apart.hunks[1]!.lines.at(-1), same(15));
  assert.equal(apart.foldedAfter, 0);
});

test('a long document with one change folds quickly', () => {
  const before = numbered(20000);
  const after = before.replace('Line 10000\n', 'Changed\n');
  const started = performance.now();
  const result = diffLines(before, after);
  assert.ok(performance.now() - started < 1000);
  assert.equal(result.kind, 'changed');
  if (result.kind !== 'changed') return;
  assert.equal(result.hunks.length, 1);
  assert.equal(result.hunks[0]!.foldedBefore, 9996);
  assert.equal(result.foldedAfter, 9997);
});

test('the guard refuses a version over 20,000 lines or over 2,000 changed lines', () => {
  assert.deepEqual(diffLines(numbered(20001), numbered(20001)), {
    kind: 'too-large',
  });
  assert.deepEqual(diffLines('', numbered(20001)), { kind: 'too-large' });
  // 1,000 replaced lines are 2,000 changed lines: the limit.
  assert.equal(
    diffLines(numbered(1000, 'Old'), numbered(1000, 'New')).kind,
    'changed',
  );
  assert.deepEqual(diffLines(numbered(1001, 'Old'), numbered(1001, 'New')), {
    kind: 'too-large',
  });
  assert.deepEqual(diffLines('', numbered(2001)), { kind: 'too-large' });
});
