import AxeBuilder from '@axe-core/playwright';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test('follows document links and anchors and loads only permitted local images', async ({
  page,
  url,
  folder,
}) => {
  await mkdir(join(folder, 'guides'));
  await writeFile(
    join(folder, 'guides', 'setup.md'),
    '# Setup\n\n## Install\n\nReady.\n',
  );
  await writeFile(
    join(folder, 'pixel.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1cAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  await writeFile(
    join(folder, 'README.md'),
    '# Start\n\n[Install guide](guides/setup.md#install)\n\n![Local pixel](pixel.png)\n\n![Remote illustration](https://untrusted.example/image.png)\n\n![](missing.png)\n',
  );
  const remote: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith('https://untrusted.example'))
      remote.push(request.url());
  });
  await page.goto(url);
  const image = page.getByRole('img', { name: 'Local pixel', exact: true });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBe(1);
  await expect(
    page.getByText('Blocked image: Remote illustration', { exact: true }),
  ).toBeVisible();
  expect(remote).toEqual([]);
  await expect(page.getByText(/Unable to load image.*Check/)).toBeVisible();
  await page.getByRole('link', { name: 'Install guide', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Setup', exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#install$/);
});

test('resolves images in special-character folders and renders safe local SVG', async ({
  page,
  url,
  folder,
  request,
}) => {
  const directory = 'guide#1?100%';
  await mkdir(join(folder, directory));
  await writeFile(
    join(folder, directory, 'README.md'),
    '# Special paths\n\n![Diagram](drawing.svg)\n',
  );
  await writeFile(
    join(folder, directory, 'drawing.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><script>window.svgExecuted = true</script><rect width="20" height="20" fill="teal"/></svg>',
  );
  await page.goto(
    `${url}/?path=${encodeURIComponent(`${directory}/README.md`)}`,
  );
  const image = page.getByRole('img', { name: 'Diagram', exact: true });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBe(20);
  expect(await page.evaluate(() => 'svgExecuted' in window)).toBe(false);
  const svg = await request.get(
    `${url}/api/asset?path=${encodeURIComponent(`${directory}/drawing.svg`)}`,
  );
  expect(svg.headers()['content-security-policy']).toContain('sandbox');
  expect(svg.headers()['content-security-policy']).toContain(
    "default-src 'none'",
  );
});

test('reflows enlarged text without overlapping editing actions and support panels', async ({
  page,
  url,
}) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(url);
  const before = await page
    .locator('.ProseMirror')
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  const after = await page
    .locator('.ProseMirror')
    .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
  expect(after).toBeGreaterThanOrEqual(before * 2);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  // Editing focuses the document. Measure the layout from the top of the page.
  await page.evaluate(() => window.scrollTo(0, 0));
  const cancel = await page
    .getByRole('button', { name: 'Done', exact: true })
    .boundingBox();
  const support = await page.locator('.support').boundingBox();
  expect(cancel).not.toBeNull();
  expect(support).not.toBeNull();
  expect(
    cancel!.x + cancel!.width <= support!.x ||
      cancel!.y + cancel!.height <= support!.y,
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test('provides accessible reading and editing at supported widths and remembers preferences', async ({
  page,
  url,
}, testInfo) => {
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Getting started', exact: true }),
  ).toBeVisible();
  const controls = page.getByText('Preferences', { exact: true });
  await controls.click();
  await page.getByLabel('Theme', { exact: true }).selectOption('dark');
  await page.reload();
  await controls.click();
  await expect(page.getByLabel('Theme', { exact: true })).toHaveValue('dark');
  for (const theme of ['light', 'dark']) {
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`reading-${width}.png`),
      fullPage: true,
    });
  }
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const editing = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(editing.violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath('editing.png'),
    fullPage: true,
  });
});
