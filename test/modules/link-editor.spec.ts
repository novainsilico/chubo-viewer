import type { Page } from '@playwright/test';
import { test, expect, type ModulePage } from './fixtures.js';

type EditorModule = typeof import('../../web/editor.ts');
type Harness = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
};

const content = 'See the [reference guide](https://example.com) here.\n';

// The computed color of a token of style.css, for comparisons.
function token(page: Page, name: string) {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(async (content) => {
    const target = window as unknown as Harness;
    const { createDocumentEditor } =
      await target.importModule<EditorModule>('/web/editor.ts');
    target.editor = await createDocumentEditor(
      document.getElementById('editor-host')!,
      content,
    );
    target.editor.setEditable(true);
  }, content);
});

test('the link editor follows the dialog pattern and shows a scrim under it', async ({
  page,
}) => {
  const link = page.getByRole('link', { name: 'reference guide' });
  await link.click();
  const dialog = page.getByRole('dialog', { name: 'Edit link' });
  await expect(dialog).toBeVisible();

  // Safe, destructive, then primary.
  const actions = dialog.getByRole('button');
  await expect(actions).toHaveText([
    'Cancel link',
    'Remove link',
    'Apply link',
  ]);
  const colors = (index: number) =>
    actions.nth(index).evaluate((node) => {
      const { borderTopColor, backgroundColor } = getComputedStyle(node);
      return { border: borderTopColor, background: backgroundColor };
    });
  expect((await colors(1)).border).toBe(await token(page, '--error'));
  expect((await colors(2)).background).toBe(await token(page, '--accent'));

  // The editor stays anchored under its link.
  const anchor = (await link.boundingBox())!;
  const box = (await dialog.boundingBox())!;
  expect(Math.abs(box.y - (anchor.y + anchor.height + 8))).toBeLessThan(2);

  // The scrim of each theme covers the page behind the editor.
  const backdrop = () =>
    dialog.evaluate(
      (node) => getComputedStyle(node, '::backdrop').backgroundColor,
    );
  const light = await backdrop();
  expect(light).toBe(await token(page, '--scrim'));
  expect(light).not.toBe('rgba(0, 0, 0, 0)');
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  const dark = await backdrop();
  expect(dark).toBe(await token(page, '--scrim'));
  expect(dark).not.toBe(light);
});

test('a click on the backdrop cancels the link editor', async ({ page }) => {
  const markdown = () =>
    page.evaluate(() => (window as unknown as Harness).editor.getMarkdown());
  const before = await markdown();
  await page.getByRole('link', { name: 'reference guide' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit link' });
  const destination = dialog.getByLabel('Link destination');
  await destination.fill('https://changed.example');

  // A selection that starts in the field and ends outside keeps the editor.
  const field = (await destination.boundingBox())!;
  await page.mouse.move(field.x + 8, field.y + field.height / 2);
  await page.mouse.down();
  await page.mouse.move(8, 8);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await expect(destination).toHaveValue('https://changed.example');

  await page.mouse.click(8, 8);
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('textbox', { name: 'Document', exact: true }),
  ).toBeFocused();
  expect(await markdown()).toBe(before);
});
