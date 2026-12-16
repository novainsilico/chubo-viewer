import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFrontmatter, splitFrontmatter } from '../../web/frontmatter.ts';

test('a document without frontmatter is all body', () => {
  const content = '# Title\n\n---\n\nText.\n';
  assert.deepEqual(splitFrontmatter(content), { prefix: '', body: content });
});

test('frontmatter with LF line endings stays byte for byte in the prefix', () => {
  assert.deepEqual(splitFrontmatter('---\ntitle: Notes\n---\n# Title\n'), {
    prefix: '---\ntitle: Notes\n---\n',
    body: '# Title\n',
  });
});

test('frontmatter keeps CRLF line endings', () => {
  assert.deepEqual(
    splitFrontmatter('---\r\ntitle: Notes\r\n---\r\n# Title\r\n'),
    {
      prefix: '---\r\ntitle: Notes\r\n---\r\n',
      body: '# Title\r\n',
    },
  );
});

test('a byte order mark before the frontmatter stays in the prefix', () => {
  assert.deepEqual(splitFrontmatter('\uFEFF---\ntitle: Notes\n---\nText\n'), {
    prefix: '\uFEFF---\ntitle: Notes\n---\n',
    body: 'Text\n',
  });
});

test('a YAML document end line closes the frontmatter', () => {
  assert.deepEqual(splitFrontmatter('---\ntitle: Notes\n...\nText\n'), {
    prefix: '---\ntitle: Notes\n...\n',
    body: 'Text\n',
  });
});

test('frontmatter at the end of the file has an empty body', () => {
  assert.deepEqual(splitFrontmatter('---\ntitle: Notes\n---'), {
    prefix: '---\ntitle: Notes\n---',
    body: '',
  });
});

test('a document without frontmatter has nothing to show', () => {
  assert.equal(readFrontmatter('# Title\n\n---\n\nText.\n'), undefined);
});

test('the shown frontmatter is the exact YAML source without its fences', () => {
  const source =
    'name: review-notes\ndescription: >-\n  Notes: kept as written.\n\nmetadata:\n  type: issue # nested\n';
  assert.deepEqual(readFrontmatter(`---\n${source}---\n# Title\n`), {
    source: source.slice(0, -1),
    keys: ['name', 'description', 'metadata'],
  });
});

test('the shown frontmatter keeps CRLF lines and drops the byte order mark', () => {
  assert.deepEqual(
    readFrontmatter(
      '\uFEFF---\r\ntitle: Notes\r\ntags: [a]\r\n...\r\nText\r\n',
    ),
    { source: 'title: Notes\r\ntags: [a]', keys: ['title', 'tags'] },
  );
});

test('top-level keys skip nested keys, comments, list items, and repeats', () => {
  assert.deepEqual(
    readFrontmatter(
      '---\n# owner: nobody\nsnake_case-key: 1\n  nested: 2\n- item: 3\n"quoted": 4\nsnake_case-key: 5\n---',
    )?.keys,
    ['snake_case-key'],
  );
});

test('empty frontmatter has an empty source and no keys', () => {
  assert.deepEqual(readFrontmatter('---\n---\nText\n'), {
    source: '',
    keys: [],
  });
});
