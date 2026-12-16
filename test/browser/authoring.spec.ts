import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test('keeps the document still when editing and the controls visible when scrolling', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Stable document\n\n' + 'A paragraph to read.\n\n'.repeat(70),
  );
  for (const width of [1440, 768, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url);
    const heading = page.getByRole('heading', { name: 'Stable document' });
    const header = page.locator('.app-header');
    const before = await heading.boundingBox();
    const headerBefore = await header.boundingBox();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    // Small screens add the formatting row to the header only while editing.
    // The document moves with the header, and not otherwise.
    const growth = (await header.boundingBox())!.height - headerBefore!.height;
    if (width === 1440) expect(growth).toBe(0);
    expect((await heading.boundingBox())!.y).toBe(before!.y + growth);
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(
      page.getByRole('button', { name: 'Save', exact: true }),
    ).toBeInViewport();
    await expect(
      page.getByRole('button', { name: 'Bold', exact: true }),
    ).toBeInViewport();
    await expect(page.locator('.app-header')).toHaveClass(/is-scrolled/);
  }
});

test('validates math drafts, preserves them across selection and external changes, and guards Save', async ({
  page,
  url,
  folder,
}) => {
  const file = join(folder, 'README.md');
  await writeFile(file, '# Equations\n\n$$\nx^2\n$$\n\nAnother paragraph.\n');
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByRole('group', { name: 'Math component', exact: true })
    .click();
  const source = page.getByRole('textbox', {
    name: 'Math source',
    exact: true,
  });
  await source.fill('\\frac{');
  await expect(page.getByRole('button', { name: 'Apply math' })).toBeDisabled();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const guard = page.getByRole('dialog', {
    name: 'Apply your formula edit before saving?',
  });
  await expect(guard).toBeVisible();
  await expect(
    guard.getByRole('button', { name: 'Apply and save', exact: true }),
  ).toBeDisabled();
  await expect(guard).toHaveAccessibleDescription(
    'This edit is not in the document yet. You can apply the formula edit once it has no errors.',
  );
  await guard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(source).toHaveValue('\\frac{');
  await page.getByText('Another paragraph.', { exact: true }).click();
  await expect(source).toHaveValue('\\frac{');
  await writeFile(file, '# Externally changed\n\n$$\ny^2\n$$\n');
  await expect(
    page.getByRole('status').filter({ hasText: 'This file changed on disk' }),
  ).toBeVisible();
  await expect(source).toHaveValue('\\frac{');
  await source.fill('z^3');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await guard
    .getByRole('button', { name: 'Apply and save', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Save conflict', exact: true }),
  ).toBeFocused();
  expect(await readFile(file, 'utf8')).toContain('y^2');
});

test('saving with an unapplied diagram edit asks first, and can save without it', async ({
  page,
  url,
  folder,
}) => {
  const file = join(folder, 'README.md');
  await writeFile(
    file,
    '# Flow\n\nFirst paragraph.\n\n```mermaid\ngraph TD\n  A --> B\n```\n',
  );
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByText('First paragraph.', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Edited.');
  await page.getByRole('group', { name: 'Diagram component' }).click();
  await page
    .getByRole('textbox', { name: 'Diagram source (Mermaid)' })
    .fill('graph TD\n  A --> C');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const guard = page.getByRole('dialog', {
    name: 'Apply your diagram edit before saving?',
  });
  await expect(guard).toHaveAccessibleDescription(
    'This edit is not in the document yet.',
  );
  await expect(guard.getByRole('button')).toHaveText([
    'Keep editing',
    'Discard edit and save',
    'Apply and save',
  ]);
  await expect(
    guard.getByRole('button', { name: 'Keep editing' }),
  ).toBeFocused();
  await guard.getByRole('button', { name: 'Discard edit and save' }).click();
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toContain('First paragraph. Edited.');
  const saved = await readFile(file, 'utf8');
  expect(saved).toContain('A --> B');
  expect(saved).not.toContain('A --> C');
});

test('cancels component drafts and applies valid math through the save guard', async ({
  page,
  url,
  folder,
}) => {
  const file = join(folder, 'README.md');
  await writeFile(file, '# Equations\n\n$$\nx^2\n$$\n');
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const component = page.getByRole('group', {
    name: 'Math component',
    exact: true,
  });
  await component.click();
  const source = page.getByRole('textbox', {
    name: 'Math source',
    exact: true,
  });
  await source.fill('z^3');
  await page.getByRole('button', { name: 'Cancel math' }).click();
  await component.click();
  await expect(source).toHaveValue('x^2');
  await source.fill('\\frac{a}{b}');
  await source.press('Control+s');
  await page
    .getByRole('button', { name: 'Apply and save', exact: true })
    .click();
  // Editing goes on after the save.
  await expect(page.locator('#editing-indicator')).toHaveText(/^Saved at /);
  await expect(
    page.getByRole('button', { name: 'Done', exact: true }),
  ).toBeVisible();
  expect(await readFile(file, 'utf8')).toContain('\\frac{a}{b}');
  await page.reload();
  await expect(page.locator('.katex')).toBeVisible();
});

test('edits and removes existing links without a browser prompt', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Links\n\nA [bold **link**](https://example.com "Title") here.\n',
  );
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror a').first().click();
  const dialog = page.getByRole('dialog', { name: 'Edit link', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Link destination').fill('javascript:alert(1)');
  await dialog.getByRole('button', { name: 'Apply link' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Enter an HTTP');
  await dialog.getByLabel('Link destination').fill('https://example.org');
  await dialog.getByRole('button', { name: 'Apply link' }).click();
  await expect(page.locator('.ProseMirror a').first()).toHaveAttribute(
    'href',
    'https://example.org',
  );
  await expect(page.locator('.ProseMirror a').last()).toHaveAttribute(
    'href',
    'https://example.org',
  );
  await expect(page.locator('.ProseMirror strong')).toHaveText('link');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'README.md'), 'utf8'))
    .toContain('https://example.org');
  await page.reload();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror a').last().click();
  await page.getByRole('button', { name: 'Remove link' }).click();
  await expect(page.locator('.ProseMirror a')).toHaveCount(0);
  await expect(page.locator('.ProseMirror strong')).toHaveText('link');
});

test('creates a link at the selection and cancels without changes', async ({
  page,
  url,
}) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New link', exact: true });
  await dialog.getByLabel('Link text').fill('New reference');
  await dialog.getByLabel('Link destination').fill('#getting-started');
  await dialog.getByRole('button', { name: 'Apply link' }).click();
  await expect(page.locator('.ProseMirror a')).toHaveText('New reference');
  await page.locator('.ProseMirror a').click();
  await page.getByLabel('Link destination').fill('https://discard.invalid');
  await page.getByRole('button', { name: 'Cancel link' }).click();
  await expect(page.locator('.ProseMirror a')).toHaveAttribute(
    'href',
    '#getting-started',
  );
});

test('suggests document paths and heading fragments as link destinations', async ({
  page,
  url,
  folder,
}) => {
  await mkdir(join(folder, 'guides', 'advanced'), { recursive: true });
  await writeFile(
    join(folder, 'guides', 'setup.md'),
    '# Setup\n\n## Install\n\n## Install\n\nLink here.\n',
  );
  await writeFile(join(folder, 'guides', 'advanced', 'tips.md'), '# Tips\n');
  await writeFile(join(folder, 'guides', 'my notes.md'), '# Notes\n');
  await writeFile(join(folder, 'other.md'), '# Other\n');
  await page.goto(`${url}?path=guides%2Fsetup.md`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByText('Link here.', { exact: true }).click();
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New link', exact: true });
  const destination = dialog.getByLabel('Link destination');
  const suggestions = await destination.evaluate((input: HTMLInputElement) =>
    [...(input.list?.options ?? [])].map(({ value, label }) => ({
      value,
      label,
    })),
  );
  expect(suggestions).toEqual([
    { value: '#setup', label: 'Setup' },
    { value: '#install', label: 'Install' },
    { value: '#install-1', label: 'Install' },
    { value: '../other.md', label: '' },
    { value: '../README.md', label: '' },
    { value: 'advanced/tips.md', label: '' },
    { value: 'my%20notes.md', label: '' },
  ]);
  await dialog.getByLabel('Link text').fill('Notes');
  await destination.fill('my%20notes.md');
  await dialog.getByRole('button', { name: 'Apply link' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // A link opens its document once editing ends.
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('link', { name: 'Notes', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Notes', exact: true }),
  ).toBeVisible();
});

test('finds local media and inserts a relative image with description', async ({
  page,
  url,
  folder,
}) => {
  await mkdir(join(folder, 'assets'), { recursive: true });
  await mkdir(join(folder, 'notes'), { recursive: true });
  await writeFile(join(folder, 'notes', 'doc.md'), '# Notes\n\nInsert here.\n');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0d8AAAAASUVORK5CYII=',
    'base64',
  );
  await writeFile(join(folder, 'assets', 'sample #1.png'), png);
  await page.goto(`${url}?path=notes%2Fdoc.md`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror p').click();
  await page.locator('#toolbar summary').click();
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  const media = page.getByRole('dialog', { name: 'Image library' });
  await media.getByLabel('Search images').fill('sample');
  await media.locator('button[data-path="assets/sample #1.png"]').click();
  await media.getByLabel('Image description').fill('A sample image');
  await media
    .getByRole('button', { name: 'Insert image', exact: true })
    .click();
  await expect(page.locator('.ProseMirror img[src]')).toHaveAttribute(
    'alt',
    'A sample image',
  );
  await media.getByRole('button', { name: 'Close image library' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'notes', 'doc.md'), 'utf8'))
    .toContain('../assets/sample%20%231.png');
  await page.reload();
  await expect(page.locator('.ProseMirror img[src]')).toBeVisible();
  expect(
    await page
      .locator('.ProseMirror img[src]')
      .evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBe(1);
});
