import { mkdir, writeFile, readFile, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

async function images(folder: string) {
  await mkdir(join(folder, 'images'), { recursive: true });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0d8AAAAASUVORK5CYII=',
    'base64',
  );
  await writeFile(join(folder, 'images', 'alpha.png'), png);
  await writeFile(join(folder, 'images', 'beta.png'), png);
  await utimes(join(folder, 'images', 'alpha.png'), 100, 100);
}

test('sorts and drags library images to a document position', async ({
  page,
  url,
  folder,
}) => {
  await images(folder);
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#toolbar summary').click();
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  const media = page.getByRole('dialog', { name: 'Image library' });
  const cards = media.locator('.media-library-card');
  await expect(cards.first()).toHaveAttribute('data-path', 'images/alpha.png');
  await media.getByLabel('Sort by').selectOption('date');
  await expect(cards.first()).toHaveAttribute('data-path', 'images/beta.png');
  const target = page.locator('.ProseMirror p').first();
  await cards.first().dragTo(target);
  // A dragged image gets no description from its filename: it is decorative
  // until the author describes it.
  await expect(page.locator('.ProseMirror img[src]')).toHaveAttribute(
    'alt',
    '',
  );
  await page.keyboard.press('Escape');
  await expect(media).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'README.md'), 'utf8'))
    .toContain('images/beta.png');
});

test('mobile image sheet inserts without dragging and is accessible', async ({
  page,
  url,
  folder,
}) => {
  await images(folder);
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#toolbar summary').click();
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  const media = page.getByRole('dialog', { name: 'Image library' });
  await expect(media).toHaveAttribute('aria-modal', 'true');
  await expect(media.getByRole('status')).toHaveText(
    '2 images. Select an image, then choose Insert image.',
  );
  await media.locator('button[data-path="images/alpha.png"]').click();
  await expect(media.getByLabel('Image description')).toHaveValue('');
  await media.getByLabel('Image description').fill('Alpha test pattern');
  const bounds = await media.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await media
    .getByRole('button', { name: 'Insert image', exact: true })
    .click();
  await expect(media).not.toBeVisible();
  await expect(page.locator('.ProseMirror img[src]')).toHaveAttribute(
    'alt',
    'Alpha test pattern',
  );
});

test('empty and unavailable libraries give recovery options', async ({
  page,
  url,
}) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#toolbar summary').click();
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  const media = page.getByRole('dialog', { name: 'Image library' });
  await expect(media.getByRole('status')).toContainText('No images');
  await page.route('**/api/media', (route) =>
    route.fulfill({ status: 503, body: '{}' }),
  );
  await media.getByRole('button', { name: 'Refresh image library' }).click();
  await expect(media.getByRole('status')).toContainText(
    'Could not load images',
  );
  await expect(
    media.getByRole('button', { name: 'Insert image', exact: true }),
  ).toBeDisabled();
});

test('Mermaid validates the latest draft and navigation requires a decision', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Diagram\n\n```mermaid\ngraph TD\n A --> B\n```\n',
  );
  await writeFile(join(folder, 'other.md'), '# Other document\n');
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('group', { name: 'Diagram component' }).click();
  const source = page.getByRole('textbox', {
    name: 'Diagram source (Mermaid)',
  });
  await source.fill('graph TD\n C --> D');
  await source.fill('not a diagram');
  await expect(
    page.getByRole('button', { name: 'Apply diagram' }),
  ).toBeDisabled();
  await expect(page.locator('.component-error')).toContainText(
    'The diagram does not start with a known diagram type, such as graph TD. The document keeps the last valid diagram.',
  );
  await page.locator('#tree a').filter({ hasText: 'other.md' }).click();
  const guard = page.getByRole('dialog', {
    name: 'Discard your diagram edit?',
  });
  await expect(guard).toBeVisible();
  await guard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(source).toHaveValue('not a diagram');
  await source.fill('graph TD\n C --> D');
  await expect(
    page.getByRole('button', { name: 'Apply diagram' }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Apply diagram' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'README.md'), 'utf8'))
    .toContain('C --> D');
  await page.reload();
  await expect(page.locator('.mermaid-component svg')).toContainText('C');
});
