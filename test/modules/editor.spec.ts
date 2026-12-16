import type { Page } from '@playwright/test';
import { test, expect, type ModulePage } from './fixtures.js';

type EditorModule = typeof import('../../web/editor.ts');

test('the document editor renders math and diagrams and returns their Markdown', async ({
  page,
}) => {
  const markdown = await page.evaluate(async () => {
    const { createDocumentEditor } = await (
      window as unknown as ModulePage
    ).importModule<EditorModule>('/web/editor.ts');
    const editor = await createDocumentEditor(
      document.getElementById('editor-host')!,
      '# Notes\n\nInline $x_1$ math.\n\n$$\nx^2\n$$\n\n```mermaid\ngraph TD\n  A --> B\n```\n',
    );
    return editor.getMarkdown();
  });
  await expect(page.locator('.math-component .katex')).toHaveCount(2);
  await expect(page.locator('.mermaid-component svg')).toBeVisible();
  expect(markdown).toContain('Inline $x_1$ math.');
  expect(markdown).toContain('$$\nx^2\n$$');
  expect(markdown).toContain('```mermaid\ngraph TD\n  A --> B\n```');
});

type CaretPage = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
};

// Opens `content` in a new editable editor, in place of the previous one.
async function open(page: Page, content: string) {
  await page.evaluate(async (content) => {
    const target = window as unknown as CaretPage;
    const { createDocumentEditor } =
      await target.importModule<EditorModule>('/web/editor.ts');
    await target.editor?.destroy();
    const host = document.getElementById('editor-host')!;
    host.replaceChildren();
    target.editor = await createDocumentEditor(host, content);
    target.editor.setEditable(true);
  }, content);
}
const caret = (page: Page) =>
  page.evaluate(() => (window as unknown as CaretPage).editor.caret());
// Places the caret, focuses the editor, and types a mark at the caret.
async function typeAt(page: Page, place: { block: number; offset: number }) {
  await page.evaluate((place) => {
    const { editor } = window as unknown as CaretPage;
    editor.placeCaret(place);
    editor.focus();
  }, place);
  await page.keyboard.type('|');
  return page.evaluate(() =>
    (window as unknown as CaretPage).editor.getMarkdown(),
  );
}

test('the caret is a block and a text offset that a new version restores at the nearest place', async ({
  page,
}) => {
  const content =
    '# Notes\n\nFirst paragraph.\n\n- one\n- two\n\nLast words.\n';
  await open(page, content);
  // A click and End put the caret at the end of the second block.
  await page.getByText('First paragraph.').click();
  await page.keyboard.press('End');
  expect(await caret(page)).toEqual({ block: 1, offset: 16 });
  // The same place in a new version.
  await open(page, content);
  expect(await typeAt(page, { block: 1, offset: 6 })).toContain(
    'First |paragraph.',
  );
  expect(await caret(page)).toEqual({ block: 1, offset: 7 });
  // The offset counts the text of every item of a list.
  await open(page, content);
  expect(await typeAt(page, { block: 2, offset: 5 })).toContain('- tw|o');
  // A shorter block: the end of that block.
  await open(page, content);
  expect(await typeAt(page, { block: 3, offset: 99 })).toContain(
    'Last words.|',
  );
  // A block that no longer exists: the end of the document.
  await open(page, '# Notes\n\nOnly this.\n');
  expect(await typeAt(page, { block: 3, offset: 4 })).toBe(
    '# Notes\n\nOnly this.|\n',
  );
});
