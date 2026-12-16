import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@milkdown/kit/prose/model';
import { headingAnchors } from '../../web/anchors.ts';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    heading: {
      group: 'block',
      content: 'text*',
      attrs: { level: { default: 1 }, id: { default: '' } },
    },
    text: {},
  },
});
const heading = (title: string, level = 1) =>
  schema.node('heading', { level }, title ? schema.text(title) : undefined);

test('duplicate headings get consecutive suffixes', () => {
  const doc = schema.node('doc', null, [
    heading('Install'),
    heading('Install'),
    heading('Install'),
  ]);
  assert.deepEqual(
    headingAnchors(doc).map(({ id }) => id),
    ['install', 'install-1', 'install-2'],
  );
});

for (const [text, title, id] of [
  ["What's next?", "What's next?", 'whats-next'],
  ['Café crème', 'Café crème', 'café-crème'],
  ['', 'Untitled section', 'untitled-section'],
  ['!!!', '!!!', 'section'],
  ['Two   spaces', 'Two   spaces', 'two---spaces'],
  ['  Trim me  ', 'Trim me', 'trim-me'],
]) {
  test(`heading slug for ${JSON.stringify(text)}`, () => {
    assert.deepEqual(
      headingAnchors(schema.node('doc', null, [heading(text!)])),
      [{ id, title, level: 1, pos: 0 }],
    );
  });
}

test('anchors preserve document order, levels, and positions and ignore paragraphs', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, schema.text('Intro')),
    heading('First', 2),
    schema.node('paragraph', null, schema.text('Body')),
    heading('Last', 6),
  ]);
  assert.deepEqual(headingAnchors(doc), [
    { id: 'first', title: 'First', level: 2, pos: 7 },
    { id: 'last', title: 'Last', level: 6, pos: 20 },
  ]);
});
