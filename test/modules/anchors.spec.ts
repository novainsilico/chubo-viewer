import { test, expect, type ModulePage } from './fixtures.js';
import type { Anchor } from '../../web/anchors.ts';

type EditorModule = typeof import('../../web/editor.ts');
type AnchorsPage = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
  reports: Anchor[][];
};

test.beforeEach(async ({ page }) => {
  await page.evaluate(async () => {
    const target = window as unknown as AnchorsPage;
    const { createDocumentEditor } =
      await target.importModule<EditorModule>('/web/editor.ts');
    target.reports = [];
    target.editor = await createDocumentEditor(
      document.getElementById('editor-host')!,
      "# Install\n\n## Install\n\n## What's next?\n",
      { onAnchors: (anchors) => target.reports.push(anchors) },
    );
  });
});

test('headings have their reported IDs, titles, and levels', async ({
  page,
}) => {
  await expect(page.locator('#editor-host h1, #editor-host h2')).toHaveCount(3);
  expect(
    await page
      .locator('#editor-host h1, #editor-host h2')
      .evaluateAll((headings) => headings.map((heading) => heading.id)),
  ).toEqual(['install', 'install-1', 'whats-next']);
  expect(
    await page.evaluate(() =>
      (window as unknown as AnchorsPage).reports
        .at(-1)
        ?.map(({ id, title, level }) => ({ id, title, level })),
    ),
  ).toEqual([
    { id: 'install', title: 'Install', level: 1 },
    { id: 'install-1', title: 'Install', level: 2 },
    { id: 'whats-next', title: "What's next?", level: 2 },
  ]);
});

test('keyboard edits report the new title and ID', async ({ page }) => {
  await page.evaluate(() => {
    const { editor } = window as unknown as AnchorsPage;
    editor.setEditable(true);
    editor.reveal('install');
  });
  await page.keyboard.type('New ');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as AnchorsPage).reports.at(-1)?.[0],
      ),
    )
    .toMatchObject({ id: 'new-install', title: 'New Install', level: 1 });
  await expect(page.locator('#editor-host h1')).toHaveAttribute(
    'id',
    'new-install',
  );
});

test('revealing in edit mode leaves the DOM and Markdown unchanged', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { editor } = window as unknown as AnchorsPage;
    editor.setEditable(true);
    // Focus before observing so the editor focus class is not counted as a redraw.
    editor.reveal('install');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const before = editor.getMarkdown();
    let mutations = 0;
    const observer = new MutationObserver((records) => {
      mutations += records.length;
    });
    const revealed = editor.reveal('install-1');
    observer.observe(document.querySelector('#editor-host .ProseMirror')!, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    observer.disconnect();
    return { revealed, mutations, before, after: editor.getMarkdown() };
  });
  expect(result.revealed).toBe(true);
  expect(result.mutations).toBe(0);
  expect(result.after).toBe(result.before);
});

test('unknown anchors return false and read mode focuses the heading', async ({
  page,
}) => {
  expect(
    await page.evaluate(() =>
      (window as unknown as AnchorsPage).editor.reveal('missing'),
    ),
  ).toBe(false);
  expect(
    await page.evaluate(() =>
      (window as unknown as AnchorsPage).editor.reveal('whats-next'),
    ),
  ).toBe(true);
  await expect(page.locator('#whats-next')).toBeFocused();
});
