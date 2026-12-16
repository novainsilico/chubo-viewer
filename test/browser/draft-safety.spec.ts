import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test('history navigation resolves pending link edits instead of losing them', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Links\n\n[Reference](https://example.com)\n',
  );
  await writeFile(join(folder, 'other.md'), '# Other\n');
  await page.goto(`${url}?path=other.md`);
  await page.locator('#tree a').filter({ hasText: 'README.md' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror a').click();
  await page.getByLabel('Link destination').fill('https://example.org');
  await page.evaluate(() => history.back());
  const guard = page.getByRole('dialog', {
    name: 'Discard your link edit?',
  });
  await expect(guard).toBeVisible();
  await guard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByLabel('Link destination')).toHaveValue(
    'https://example.org',
  );
  await expect(
    page.getByRole('heading', { name: 'Links', exact: true }),
  ).toBeAttached();
});

test('protects a component draft against document deletion', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(join(folder, 'README.md'), '# Math\n\n$$\nx^2\n$$\n\nEnd.\n');
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('group', { name: 'Math component' }).click();
  const source = page.getByRole('textbox', { name: 'Math source' });
  await source.fill('x^3');
  await page.locator('.ProseMirror').focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(source).toHaveValue('x^3');
  await expect(page.getByRole('alert')).toContainText('Apply or cancel');
  await page.getByRole('button', { name: 'Cancel math' }).click();
  await page.locator('.ProseMirror').focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(page.getByRole('group', { name: 'Math component' })).toHaveCount(
    0,
  );
  await page.keyboard.press('Control+z');
  await expect(
    page.getByRole('group', { name: 'Math component' }),
  ).toBeVisible();
});

test('changing a link label preserves the linked text formatting', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Link marks\n\nBefore [**Hello**](https://example.com) after.\n',
  );
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror a').click();
  await page.getByLabel('Link text').fill('Goodbye');
  await page.getByRole('button', { name: 'Apply link' }).click();
  await expect(page.locator('.ProseMirror strong')).toHaveText('Goodbye');
  await expect(page.locator('.ProseMirror a')).toHaveText('Goodbye');
});
