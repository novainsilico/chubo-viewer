import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, type ModulePage } from './fixtures.js';
import { splitFrontmatter } from '../../web/frontmatter.ts';

type EditorModule = typeof import('../../web/editor.ts');
type FidelityPage = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
  serializations: number[];
};

async function open(page: Page, body: string) {
  return page.evaluate(async (body) => {
    const target = window as unknown as FidelityPage;
    const { createDocumentEditor } =
      await target.importModule<EditorModule>('/web/editor.ts');
    await target.editor?.destroy();
    const host = document.getElementById('editor-host')!;
    host.replaceChildren();
    target.serializations = [];
    target.editor = await createDocumentEditor(host, body, {
      onSerialize: (blockCount) => target.serializations.push(blockCount),
    });
    target.editor.setEditable(true);
    return {
      markdown: target.editor.getMarkdown(),
      fallback: target.editor.reformats(),
    };
  }, body);
}
const markdown = (page: Page) =>
  page.evaluate(() => (window as unknown as FidelityPage).editor.getMarkdown());
const caret = (page: Page) =>
  page.evaluate(() => (window as unknown as FidelityPage).editor.caret());

async function focusAt(page: Page, block: number) {
  await page.evaluate((block) => {
    const { editor } = window as unknown as FidelityPage;
    editor.placeCaret({ block, offset: 0 });
    editor.focus();
  }, block);
  await expect(page.locator('.ProseMirror')).toBeFocused();
  await expect.poll(() => caret(page)).toEqual({ block, offset: 0 });
  await expect
    .poll(() =>
      page.evaluate((block) => {
        const selection = window.getSelection();
        return (
          !!selection?.isCollapsed &&
          !!document
            .querySelector('.ProseMirror')
            ?.children.item(block)
            ?.contains(selection.anchorNode)
        );
      }, block),
    )
    .toBe(true);
}

async function edit(page: Page, block: number, text = 'Fixed ') {
  await focusAt(page, block);
  await page.keyboard.insertText(text);
  // Browser input and selectionchange reach the editor on separate turns.
  await expect.poll(() => caret(page)).toEqual({ block, offset: text.length });
  return markdown(page);
}

const fixtures: [string, string, boolean?][] = [
  ['dash list', '- One\n- Two'],
  ['star list', '* One\n* Two'],
  ['nested task list', '- [x] Done\n  - Nested\n- [ ] Later'],
  ['padded table', '| Name | Value |\n| ---- | ----- |\n| One  | Two   |'],
  ['unpadded table', '|Name|Value|\n|---|---|\n|One|Two|'],
  ['display and inline math', '$$\nx^2\n$$\n\nInline $x_1$ math.'],
  ['Mermaid', '```mermaid\ngraph TD\n  A --> B\n```'],
  ['literal HTML', '<div>Literal only</div>'],
  ['link references', 'A [link][ref].\n\n[ref]: https://example.com', true],
  ['closing hashes', '## Heading ##'],
  ['setext heading', 'Heading\n======='],
  ['indented code', '    const value = 1;'],
  ['fenced code', '~~~js\nconst value = 1;\n~~~'],
  ['block quote', '> First\n>\n> Second'],
  ['thematic break', '* * *'],
];
for (const [name, block, fallback = false] of fixtures) {
  test(`${name}: round trip and one-block edit`, async ({ page }) => {
    const body = `\nTarget paragraph.\n\n${block}\n\nLast paragraph.\n`;
    const opened = await open(page, body);
    expect(opened.fallback).toBe(fallback);
    if (!fallback) expect(opened.markdown).toBe(body);
    const changed = await edit(page, 0);
    if (!fallback) expect(changed).toBe(body.replace('Target', 'Fixed Target'));
    else expect(changed).toContain('Fixed Target');
  });
}

for (const [name, body] of [
  ['CRLF', '\r\nTarget.\r\n\r\n- One\r\n- Two\r\n'],
  ['no final newline', '\nTarget.\n\n- One\n- Two'],
]) {
  test(`${name} survives an edit`, async ({ page }) => {
    expect(await open(page, body!)).toEqual({
      markdown: body,
      fallback: false,
    });
    expect(await edit(page, 0)).toBe(body!.replace('Target', 'Fixed Target'));
  });
}

test('the session preserves the blank line after frontmatter and compares the saved text', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const target = window as unknown as ModulePage;
    const { createDocumentEditor } =
      await target.importModule<EditorModule>('/web/editor.ts');
    const { createSession } =
      await target.importModule<typeof import('../../web/session.ts')>(
        '/web/session.ts',
      );
    let content = '---\ntitle: Notes\n---\n\nTarget.\n\n- One\n';
    const original = content;
    const session = createSession(
      {
        transport: {
          async load(path) {
            return { path, content, version: '1' };
          },
          async save(path, next) {
            content = next;
            return { path, content, version: '2' };
          },
        },
        async createEditor(body, _data, onChange) {
          const editor = await createDocumentEditor(
            document.getElementById('editor-host')!,
            body,
            { onChange },
          );
          (window as unknown as FidelityPage).editor = editor;
          return {
            ...editor,
            hasPendingDrafts: () => false,
            resolvePendingDrafts: async () => true,
          };
        },
        confirmDiscard: () => true,
        localTime: () => '14:02',
        later: () => () => {},
      },
      () => {},
    );
    await session.open('notes.md');
    session.edit();
    // The module interface provides the caret; the browser performs the input.
    Object.assign(window, { session, savedContent: () => content });
    return { original, draft: session.draft() };
  });
  expect(result.draft).toBe(result.original);
  await edit(page, 0);
  const saved = await page.evaluate(async () => {
    const target = window as unknown as {
      session: import('../../web/session.ts').Session;
      savedContent(): string;
    };
    const comparison = await target.session.compare();
    const draft = target.session.draft();
    await target.session.save();
    return { comparison, draft, content: target.savedContent() };
  });
  expect(saved.comparison.draft.kind).toBe('changed');
  expect(saved.content).toBe(result.original.replace('Target', 'Fixed Target'));
  expect(saved.draft).toBe(saved.content);
});

for (const [name, block, expected] of [
  ['dash', '- One\n- Two', '- Fixed One\n- Two'],
  ['star', '* One\n* Two', '* Fixed One\n* Two'],
  ['plus', '+ One\n+ Two', '+ Fixed One\n+ Two'],
  ['emphasis', '*One* and __two__', '*Fixed One* and __two__'],
  [
    'tilde fence',
    '~~~js\nconst value = 1;\n~~~',
    '~~~js\nFixed const value = 1;\n~~~',
  ],
  [
    'unpadded table',
    '|One|Two|\n|---|---|\n|a|b|',
    '|Fixed One|Two|\n|-|-|\n|a|b|',
  ],
  [
    'padded table',
    '| One | Two |\n| --- | --- |\n| a   | b   |',
    '| Fixed One | Two |\n| --------- | --- |\n| a         | b   |',
  ],
]) {
  test(`a changed ${name} block follows the file style`, async ({ page }) => {
    const body = `Before.\n\n${block}\n\nAfter.`;
    expect((await open(page, body)).fallback).toBe(false);
    expect(await edit(page, 1)).toBe(`Before.\n\n${expected}\n\nAfter.`);
  });
}

test('a new thematic break uses the first marker in the file', async ({
  page,
}) => {
  await open(page, '* * *\n\nReplace me\n\nLast.');
  await focusAt(page, 1);
  await page.keyboard.press('Shift+End');
  // Backspace must see the expanded editor selection, not the old caret at
  // the paragraph start, which would select the preceding thematic break.
  await expect.poll(() => caret(page)).toEqual({ block: 1, offset: 10 });
  await page.keyboard.press('Backspace');
  await expect(page.locator('.ProseMirror > p').first()).toHaveText('');
  await expect.poll(() => caret(page)).toEqual({ block: 1, offset: 0 });
  await page.keyboard.type('---');
  await expect.poll(() => markdown(page)).toBe('* * *\n\n***\n\nLast.');
});

test('insertion, deletion, and undo retain the source of aligned blocks', async ({
  page,
}) => {
  const body = '## First ##\n\nMiddle\n\nLast\n====';
  await open(page, body);
  await focusAt(page, 1);
  await page.keyboard.press('Enter');
  await expect.poll(() => caret(page)).toEqual({ block: 2, offset: 0 });
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => caret(page)).toEqual({ block: 1, offset: 0 });
  await page.keyboard.insertText('Inserted');
  const inserted = body.replace('Middle', 'Inserted\n\nMiddle');
  await expect.poll(() => markdown(page)).toBe(inserted);
  // A separate user action must start a new undo group (500 ms in ProseMirror).
  await page.waitForTimeout(600);
  await page.keyboard.press('Home');
  await expect.poll(() => caret(page)).toEqual({ block: 1, offset: 0 });
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => caret(page)).toEqual({ block: 2, offset: 0 });
  await page.keyboard.press('Backspace');
  await expect.poll(() => markdown(page)).toBe(body);
  await page.keyboard.press('Control+z');
  await expect.poll(() => markdown(page)).toBe(inserted);
});

test('the repository corpus round trips and edits only its first block', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const paths = [
    'README.md',
    ...(await readdir('docs', { recursive: true }))
      .filter((path) => path.endsWith('.md'))
      .map((path) => join('docs', path)),
  ];
  const fallbacks: string[] = [];
  for (const path of paths) {
    const { body } = splitFrontmatter(await readFile(path, 'utf8'));
    const opened = await open(page, body);
    if (opened.fallback) {
      fallbacks.push(path);
      continue;
    }
    expect(opened.markdown, path).toBe(body);
    // Every corpus document starts with a heading. Editing its text must leave
    // the rest of the file, including its separator, unchanged.
    const changed = await edit(page, 0);
    expect(changed, path).toBe(body.replace(/^(\s*#+ )/u, '$1Fixed '));
  }
  console.log(
    `Save fidelity corpus: ${paths.length} documents, ${fallbacks.length} fallbacks`,
    fallbacks,
  );
  expect(fallbacks).toEqual([]);
});

test('a 2 MiB edit serializes only the changed block and caches subsequent reads', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const paragraph =
    'A short paragraph keeps the original source while the user changes another block in this large document.';
  const body =
    Array.from(
      { length: 20_000 },
      (_, i) => `${i.toString().padStart(5, '0')} ${paragraph}`,
    ).join('\n\n') + '\n';
  expect(new TextEncoder().encode(body).length).toBeGreaterThan(
    2 * 1024 * 1024,
  );
  expect((await open(page, body)).fallback).toBe(false);
  const times: number[] = [];
  let prefix = '';
  for (let run = 0; run < 7; run++) {
    await focusAt(page, 10_000);
    const text = `Fix${run} `;
    prefix = text + prefix;
    // No onChange callback calls getMarkdown in this editor. Reading the caret
    // waits for input without populating the Markdown cache before measurement.
    await page.keyboard.insertText(text);
    await expect
      .poll(() => caret(page))
      .toEqual({ block: 10_000, offset: text.length });
    const measured = await page.evaluate(() => {
      const { editor, serializations } = window as unknown as FidelityPage;
      const before = serializations.splice(0);
      const start = performance.now();
      const markdown = editor.getMarkdown();
      const ms = performance.now() - start;
      const first = serializations.splice(0);
      const cached = editor.getMarkdown();
      return {
        ms,
        markdown,
        before,
        first,
        second: serializations.splice(0),
        same: cached === markdown,
      };
    });
    expect(measured.before).toEqual([]);
    expect(measured.first).toEqual([1]);
    expect(measured.second).toEqual([]);
    expect(measured.same).toBe(true);
    expect(measured.markdown).toBe(body.replace('10000 ', `${prefix}10000 `));
    times.push(measured.ms);
  }
  const median = times.toSorted((a, b) => a - b)[3]!;

  // An unused reference definition has no editor node, so it forces the real
  // whole-document fallback path without changing the 20,000 paragraphs.
  expect(
    (await open(page, `${body}\n[unused]: https://example.com\n`)).fallback,
  ).toBe(true);
  await page.evaluate(() => {
    (window as unknown as FidelityPage).serializations.length = 0;
  });
  await focusAt(page, 10_000);
  await page.keyboard.insertText('Fixed ');
  await expect.poll(() => caret(page)).toEqual({ block: 10_000, offset: 6 });
  const whole = await page.evaluate(() => {
    const { editor, serializations } = window as unknown as FidelityPage;
    const before = serializations.splice(0);
    const start = performance.now();
    const markdown = editor.getMarkdown();
    return {
      ms: performance.now() - start,
      markdown,
      before,
      calls: serializations.splice(0),
    };
  });
  expect(whole.before).toEqual([]);
  expect(whole.calls).toEqual([20_000]);
  expect(whole.markdown).toBe(body.replace('10000 ', 'Fixed 10000 '));
  console.log(
    `Save fidelity 2 MiB: median of 7 ${median.toFixed(2)} ms; whole-document serialization ${whole.ms.toFixed(2)} ms; samples ${times.map((ms) => ms.toFixed(2)).join(', ')} ms`,
  );
  // Exact call counts guard the algorithm. The generous median bound tolerates
  // scheduling noise when the module suite runs fully parallel.
  expect(median).toBeLessThan(50);
});
