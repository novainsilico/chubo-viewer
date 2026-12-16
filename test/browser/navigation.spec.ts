import { mkdir, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test('filters the folder tree and finds documents by path with the keyboard', async ({
  page,
  url,
  folder,
}) => {
  await mkdir(join(folder, 'guides'));
  await writeFile(
    join(folder, 'guides', 'setup.markdown'),
    '# Setup guide\n\nA nested document.\n',
  );
  await mkdir(join(folder, 'node_modules'));
  await writeFile(
    join(folder, 'node_modules', 'secret.md'),
    '# Hidden dependency',
  );
  await writeFile(join(folder, '.private.md'), '# Private');
  await writeFile(join(folder, '.gitignore'), 'ignored.md\n');
  await writeFile(join(folder, 'ignored.md'), '# Ignored');
  await symlink('/etc', join(folder, 'external'));
  await page.goto(url);
  const navigation = page.getByRole('navigation', { name: /documents/i });
  await expect(navigation).toContainText('guides');
  await expect(navigation).not.toContainText('secret');
  await expect(navigation).not.toContainText('.private');
  await expect(navigation).not.toContainText('ignored');
  await expect(navigation).not.toContainText('external');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('searchbox').fill('guides/setup');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Setup guide', exact: true }),
  ).toBeVisible();
});

test('opens a different document at its beginning instead of retaining the old scroll position', async ({
  page,
  url,
  folder,
}) => {
  const paragraphs = 'A long documentation paragraph.\n\n'.repeat(100);
  await writeFile(
    join(folder, 'README.md'),
    '# Long introduction\n\n' + paragraphs + '[Next document](guide.md)\n',
  );
  await writeFile(
    join(folder, 'guide.md'),
    '# Guide beginning\n\n' + paragraphs,
  );
  await page.goto(url);
  await page.getByRole('link', { name: 'Next document', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Guide beginning', exact: true }),
  ).toBeInViewport();
});

test('opens protocol-relative external links separately', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Links\n\n[External reference](//example.org/reference)\n',
  );
  await page.goto(url);
  await page.route('http://example.org/**', (route) => route.abort());
  const popupPromise = page.waitForEvent('popup');
  await page
    .getByRole('link', { name: 'External reference', exact: true })
    .click();
  const popup = await popupPromise;
  await expect(
    page.getByRole('heading', { name: 'Links', exact: true }),
  ).toBeVisible();
  await popup.close();
});

test('closes the file finder with one Escape while it has a query', async ({
  page,
  url,
}) => {
  await page.goto(url);
  const find = page.getByRole('button', { name: 'Find a document' });
  await find.click();
  const dialog = page.getByRole('dialog', { name: 'Find a document' });
  await dialog.getByRole('searchbox').fill('getting');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(find).toBeFocused();
  // The next search starts empty.
  await page.keyboard.press('Control+k');
  await expect(dialog.getByRole('searchbox')).toHaveValue('');
});
