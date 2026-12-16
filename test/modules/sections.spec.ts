import { test, expect, type ModulePage } from './fixtures.js';
import type { Page } from '@playwright/test';

type EditorModule = typeof import('../../web/editor.ts');
type SectionsPage = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
};

const text = 'A paragraph that fills the section.\n\n'.repeat(12);

async function setup(page: Page, content: string) {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.evaluate(async (content) => {
    const target = window as unknown as SectionsPage;
    const { createDocumentEditor } =
      await target.importModule<EditorModule>('/web/editor.ts');
    target.editor = await createDocumentEditor(
      document.getElementById('editor-host')!,
      content,
    );
  }, content);
}

// Scrolls the window until the heading starts at the given line.
function scrollHeadingTo(page: Page, id: string, line: number) {
  return page.evaluate(
    ({ id, line }) => {
      const top = document.getElementById(id)!.getBoundingClientRect().top;
      window.scrollBy(0, top - line);
    },
    { id, line },
  );
}

function sectionAt(page: Page, line: number) {
  return page.evaluate(
    (line) => (window as unknown as SectionsPage).editor.sectionAt(line),
    line,
  );
}

for (const editable of [false, true]) {
  test(`reports the section of the last heading above a line, ${editable ? 'while editing' : 'while reading'}`, async ({
    page,
  }) => {
    await setup(
      page,
      `# Introduction\n\n${text}## Methods\n\n${text}### Data\n\n${text}## Results\n\n${text}`,
    );
    await page.evaluate(
      (editable) =>
        (window as unknown as SectionsPage).editor.setEditable(editable),
      editable,
    );
    // Above every heading, the first section is the current one.
    expect(await sectionAt(page, -1000)).toBe('introduction');
    let previous = 'introduction';
    for (const id of ['methods', 'data', 'results']) {
      await scrollHeadingTo(page, id, 100);
      expect(await sectionAt(page, 110)).toBe(id);
      expect(await sectionAt(page, 90)).toBe(previous);
      previous = id;
    }
  });
}

test('reports no section in a document without headings', async ({ page }) => {
  await setup(page, text);
  expect(await sectionAt(page, 100)).toBeUndefined();
});
