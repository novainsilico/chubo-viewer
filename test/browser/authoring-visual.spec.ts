import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

for (const theme of ['light', 'dark']) {
  for (const surface of ['math', 'link', 'media', 'mobile-media']) {
    test(`${theme} ${surface} authoring screenshot`, async ({
      page,
      url,
      folder,
    }) => {
      await mkdir(join(folder, 'images'));
      await writeFile(
        join(folder, 'README.md'),
        '# Working notes\n\nKeep the explanation close to the equation.\n\n$$\n\\frac{a}{b} + x^2\n$$\n\nSee the [reference guide](https://example.com).\n',
      );
      await writeFile(
        join(folder, 'images', 'growth.svg'),
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 120"><rect width="180" height="120" fill="#e8effc"/><path d="M20 100L55 82 95 70 160 20" fill="none" stroke="#245dc1" stroke-width="4"/></svg>',
      );
      await page.setViewportSize({
        width: surface === 'mobile-media' ? 320 : 1440,
        height: 900,
      });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript(
        (theme) => localStorage.setItem('chubo-viewer:theme', theme),
        theme,
      );
      await page.goto(url);
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      if (surface === 'math') {
        await page.getByRole('group', { name: 'Math component' }).click();
        await page
          .getByRole('textbox', { name: 'Math source' })
          .fill('\\frac{a + b}{c} + x^3');
        await expect(
          page.getByRole('button', { name: 'Apply math' }),
        ).toBeEnabled();
      } else if (surface === 'link') {
        await page.locator('.ProseMirror a').click();
        await expect(
          page.getByRole('dialog', { name: 'Edit link' }),
        ).toBeVisible();
      } else {
        await page.locator('#toolbar summary').click();
        await page.getByRole('button', { name: 'Image', exact: true }).click();
        await page.locator('.media-library-card').click();
        await expect(page.locator('.media-library-preview img')).toBeVisible();
      }
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await expect(page).toHaveScreenshot(`${theme}-${surface}.png`, {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.002,
      });
    });
  }
}
