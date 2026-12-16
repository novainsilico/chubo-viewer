import { test, expect, type ModulePage } from './fixtures.js';

type MediaModule = typeof import('../../web/media-library.ts');
type MediaPage = ModulePage & {
  library: ReturnType<MediaModule['setupMediaLibrary']>;
  inserted: { path: string; alt: string }[];
};

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0d8AAAAASUVORK5CYII=',
  'base64',
);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/media', (route) =>
    route.fulfill({
      json: {
        files: [
          { path: 'images/growth-chart.png', size: 68, modified: 2 },
          { path: 'images/team_photo.png', size: 68, modified: 1 },
        ],
      },
    }),
  );
  await page.route('**/api/asset**', (route) =>
    route.fulfill({ body: png, contentType: 'image/png' }),
  );
  await page.evaluate(async () => {
    const target = window as unknown as MediaPage;
    const { setupMediaLibrary } = await target.importModule<MediaModule>(
      '/web/media-library.ts',
    );
    target.inserted = [];
    target.library = setupMediaLibrary({
      getDocumentPath: () => 'README.md',
      insert: (path, alt) => target.inserted.push({ path, alt }),
    });
    target.library.open();
  });
});

const inserted = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as MediaPage).inserted);

test('the image description starts empty, and Insert image keeps it empty', async ({
  page,
}) => {
  const library = page.getByRole('dialog', { name: 'Image library' });
  const description = library.getByLabel('Image description');
  await library.getByRole('button', { name: /growth-chart\.png/ }).click();
  await expect(description).toBeEnabled();
  await expect(description).toHaveValue('');
  await expect(
    library.getByText(
      'Describe the image for readers. Leave blank for a decorative image.',
    ),
  ).toBeVisible();
  await library.getByRole('button', { name: 'Insert image' }).click();
  expect(await inserted(page)).toEqual([
    { path: 'images/growth-chart.png', alt: '' },
  ]);
});

test('a typed description applies to its image only', async ({ page }) => {
  const library = page.getByRole('dialog', { name: 'Image library' });
  const description = library.getByLabel('Image description');
  const chart = library.getByRole('button', { name: /growth-chart\.png/ });
  await chart.click();
  await description.fill('Growth of the user base in 2026');
  await chart.click();
  await expect(description).toHaveValue('Growth of the user base in 2026');
  await library.getByRole('button', { name: 'Insert image' }).click();
  await library.getByRole('button', { name: /team_photo\.png/ }).click();
  await expect(description).toHaveValue('');
  await library.getByRole('button', { name: 'Insert image' }).click();
  expect(await inserted(page)).toEqual([
    { path: 'images/growth-chart.png', alt: 'Growth of the user base in 2026' },
    { path: 'images/team_photo.png', alt: '' },
  ]);
});

test('a dragged image carries no description from its filename', async ({
  page,
}) => {
  const library = page.getByRole('dialog', { name: 'Image library' });
  const card = library.getByRole('button', { name: /team_photo\.png/ });
  await expect(card).toBeVisible();
  const payload = await card.evaluate((card) => {
    const data = new DataTransfer();
    card.dispatchEvent(
      new DragEvent('dragstart', { bubbles: true, dataTransfer: data }),
    );
    return JSON.parse(data.getData('application/x-chubo-image'));
  });
  expect(payload).toEqual({ path: 'images/team_photo.png', alt: '' });
});
