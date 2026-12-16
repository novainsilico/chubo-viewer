import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sourceBlocks,
  rebuildBlocks,
  alignBlocks,
} from '../../web/source-blocks.ts';

for (const body of [
  '\n\n# Title ###\n \n\nParagraph\n\n---\n',
  '\r\n# Title\r\n\r\nParagraph\r\n',
  '# No final newline\n\nLast',
  '',
  '\n \n',
  'A [link][ref].\n\n[ref]: https://example.com\n',
  '$$\nx^2\n$$\n\nInline $x$.\n',
]) {
  test(`source ranges rebuild ${JSON.stringify(body)} exactly`, () => {
    const map = sourceBlocks(body);
    assert.equal(map.valid, true);
    assert.equal(
      rebuildBlocks(
        map,
        map.ranges.map((_, original) => ({ original })),
      ),
      body,
    );
  });
}

test('splicing keeps the edges and only the separators of adjacent unchanged blocks', () => {
  const map = sourceBlocks('\nOne\n \n\nTwo\n\n\nThree');
  assert.equal(map.before, '\n');
  assert.deepEqual(map.separators, ['\n \n\n', '\n\n\n']);
  assert.equal(map.after, '');
  assert.equal(
    rebuildBlocks(map, [{ original: 0 }, { original: 1 }, { text: 'New\n' }]),
    '\nOne\n \n\nTwo\n\nNew',
  );
  assert.equal(
    rebuildBlocks(map, [{ original: 0 }, { original: 2 }]),
    '\nOne\n\nThree',
  );
  assert.equal(
    rebuildBlocks(map, [{ text: 'New\n' }, { original: 0 }, { original: 1 }]),
    '\nNew\n\nOne\n \n\nTwo',
  );
});

test('new text follows CRLF while the final newline stays absent', () => {
  const map = sourceBlocks('\r\nOne\r\n\r\nTwo');
  assert.equal(
    rebuildBlocks(map, [{ original: 0 }, { text: '- New\n- List\n' }]),
    '\r\nOne\r\n\r\n- New\r\n- List',
  );
});

test('style defaults match the repository and the first occurrence chooses each option', () => {
  assert.deepEqual(sourceBlocks('Plain').style, {
    bullet: '-',
    emphasis: '_',
    strong: '*',
    fence: '`',
    rule: '-',
    ruleRepetition: 3,
    ruleSpaces: false,
    tableCellPadding: true,
    tablePipeAlign: true,
  });
  const map = sourceBlocks(
    '1. Ordered\n\n+ *Emphasis* and __strong__\n\n- _Later_ **later**\n\n    indented\n\n~~~js\nx\n~~~\n\n```\ny\n```\n\n***\n\n___\n\n| A | B |\n|---|---|\n| long | b |\n',
  );
  assert.deepEqual(map.style, {
    bullet: '+',
    emphasis: '*',
    strong: '_',
    fence: '~',
    rule: '*',
    ruleRepetition: 3,
    ruleSpaces: false,
    tableCellPadding: true,
    tablePipeAlign: false,
  });
  assert.equal(
    sourceBlocks('|A|B|\n|-|-|\n|a|b|').style.tableCellPadding,
    false,
  );
  assert.equal(
    sourceBlocks('Name | Value\n--- | ---\na | b').style.tableCellPadding,
    true,
  );
  assert.equal(
    sourceBlocks('| A   | B   |\n| --- | --- |\n| a   | b   |').style
      .tablePipeAlign,
    true,
  );
});

test('alignment handles unchanged edges, insertions, deletions, duplicates, and moved blocks', () => {
  assert.deepEqual(alignBlocks(['a', 'b', 'c'], ['a', 'x', 'c']), [
    0,
    undefined,
    2,
  ]);
  assert.deepEqual(alignBlocks(['a', 'b'], ['x', 'a', 'b', 'y']), [
    undefined,
    0,
    1,
    undefined,
  ]);
  assert.deepEqual(alignBlocks(['a', 'b', 'c'], ['a', 'c']), [0, 2]);
  assert.deepEqual(alignBlocks(['a', 'b', 'a'], ['a', 'a']), [0, 2]);
  assert.deepEqual(alignBlocks([], ['a']), [undefined]);
  assert.deepEqual(alignBlocks(['a'], []), []);
  const before = ['a', 'b', 'c', 'd'];
  const after = ['b', 'a', 'd', 'c'];
  const match = alignBlocks(before, after);
  assert.equal(match.filter((i) => i !== undefined).length, 2);
  match.forEach((i, j) => {
    if (i !== undefined) assert.equal(before[i], after[j]);
  });
  assert.deepEqual(
    alignBlocks([{ key: 1 }], [{ key: 1 }], (a, b) => a.key === b.key),
    [0],
  );
});
