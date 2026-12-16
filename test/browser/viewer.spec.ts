import { readFile, writeFile, mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, initial } from './fixtures.js';

test('launches the CLI and reads a document without modifying disk', async ({
  page,
  url,
  folder,
}) => {
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Getting started', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.ProseMirror')).toHaveAttribute(
    'contenteditable',
    'false',
  );
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(initial);
});

test('copies the document source to the clipboard', async ({ page, url }) => {
  await page.goto(url);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copy = page.getByRole('button', { name: 'Copy', exact: true });
  await expect(copy).toBeEnabled();
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(initial);
  await expect(page.locator('#status')).toHaveText('Document copied.');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Draft text.');
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('Draft text.');
});

test('edits and explicitly saves while preserving frontmatter and literal unsupported content', async ({
  page,
  url,
  folder,
}) => {
  const original =
    initial +
    '\n<Widget mode="local" />\n\n<script>window.documentExecuted = true</script>\n';
  await writeFile(join(folder, 'README.md'), original);
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Getting started', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.literal-source')).toContainText([
    '<Widget mode="local" />',
    '<script>window.documentExecuted = true</script>',
  ]);
  expect(await page.evaluate(() => 'documentExecuted' in window)).toBe(false);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.locator('.ProseMirror');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A new local note.');
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(original);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'README.md'), 'utf8'))
    .toContain('A new local note.');
  const saved = await readFile(join(folder, 'README.md'), 'utf8');
  expect(saved).toMatch(/^---\ntitle: Keep this metadata\n---\n/);
  expect(saved).toContain('<Widget mode="local" />');
  expect(saved).toContain('<script>window.documentExecuted = true</script>');
  // Save keeps editing and keeps the focus.
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeFocused();
  await expect(editor).toHaveAttribute('contenteditable', 'true');
});
