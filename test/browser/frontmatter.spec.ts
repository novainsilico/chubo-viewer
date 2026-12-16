import AxeBuilder from '@axe-core/playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

const yaml = [
  'name: review-notes',
  'description: >-',
  '  Notes: kept   exactly as written.',
  'metadata:',
  '  type: issue',
].join('\n');

test('shows the frontmatter folded above the document while reading and editing', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    `---\n${yaml}\n---\n# Review notes\n\nBody text.\n`,
  );
  await writeFile(join(folder, 'plain.md'), '# Plain notes\n\nNo metadata.\n');
  await page.goto(url);
  const heading = page.getByRole('heading', {
    name: 'Review notes',
    exact: true,
  });
  await expect(heading).toBeVisible();
  const summary = page.locator('summary').filter({ hasText: /^Frontmatter/ });
  const source = page.getByRole('region', { name: 'Frontmatter source' });
  const note = page.getByText('Frontmatter is kept unchanged when you save.', {
    exact: true,
  });
  await expect(summary).toHaveAccessibleName(
    'Frontmatter: name, description, metadata',
  );
  expect(await summary.textContent()).toBe(
    'Frontmatter: name, description, metadata',
  );
  expect(await summary.innerText()).toBe(
    'Frontmatter: name, description, metadata',
  );
  await expect(source).toBeHidden();
  expect((await summary.boundingBox())!.y).toBeLessThan(
    (await heading.boundingBox())!.y,
  );
  await expect(page.locator('.ProseMirror')).not.toContainText('review-notes');

  await summary.click();
  await expect(source).toBeVisible();
  expect(await source.textContent()).toBe(yaml);
  await expect(note).toBeHidden();
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(audit.violations).toEqual([]);

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(note).toBeVisible();
  expect(await source.textContent()).toBe(yaml);
  await page.locator('.ProseMirror p').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Reviewed.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'README.md'), 'utf8'))
    .toContain('Body text. Reviewed.');
  expect(
    (await readFile(join(folder, 'README.md'), 'utf8')).startsWith(
      `---\n${yaml}\n---\n`,
    ),
  ).toBe(true);
  // Editing goes on after the save; opening another document ends it.
  await expect(note).toBeVisible();
  expect(await source.textContent()).toBe(yaml);

  await page.getByRole('link', { name: 'plain.md', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Plain notes', exact: true }),
  ).toBeVisible();
  await expect(summary).toBeHidden();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('.ProseMirror')).toHaveAttribute(
    'contenteditable',
    'true',
  );
  await expect(summary).toBeHidden();

  await page.getByRole('link', { name: 'README.md', exact: true }).click();
  await expect(heading).toBeVisible();
  await expect(summary).toBeVisible();
  await expect(source).toBeHidden();
});
