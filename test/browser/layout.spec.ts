import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

// Exercise visible geometry, not the particular CSS layout used to achieve it.
test('keeps finder controls inside the dialog with enlarged and translated text', async ({
  page,
  url,
}, testInfo) => {
  for (const direction of ['ltr', 'rtl']) {
    for (const scale of ['100%', '200%']) {
      for (const title of [
        'Find a document',
        'Dokumentation durchsuchen',
        '[!! Find a documentation document !!]',
      ]) {
        await page.setViewportSize({ width: 320, height: 900 });
        await page.goto(url);
        await page.getByRole('button', { name: 'Edit', exact: true }).waitFor();
        await page.evaluate(
          ({ direction, scale, title }) => {
            document.documentElement.dir = direction;
            document.documentElement.style.fontSize = scale;
            document.getElementById('finder-title')!.textContent = title;
            document.getElementById('close-finder')!.textContent =
              title.startsWith('Dokumentation') ? 'Schließen' : 'Close';
          },
          { direction, scale, title },
        );
        await page.getByRole('button', { name: /Find a document/ }).click();
        const dialog = page.getByRole('dialog');
        const geometry = await dialog.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          return [...node.querySelectorAll('h2, button, input')].map(
            (control) => {
              const rect = control.getBoundingClientRect();
              return {
                text: control.textContent,
                contained:
                  rect.left >= bounds.left && rect.right <= bounds.right,
              };
            },
          );
        });
        expect(
          geometry.every((control) => control.contained),
          JSON.stringify({ direction, scale, title, geometry }),
        ).toBe(true);
        if (scale === '200%' && title.startsWith('Dokumentation')) {
          await page.screenshot({
            path: testInfo.outputPath(`finder-${direction}.png`),
          });
        }
        await dialog.getByRole('button', { name: /Close|Schließen/ }).click();
        await expect(dialog).not.toBeVisible();
      }
    }
  }
});

test('keeps deeply nested file navigation within its panel in both directions', async ({
  page,
  url,
  folder,
}, testInfo) => {
  const segments = Array.from(
    { length: 16 },
    (_, index) => `section-${index + 1}`,
  );
  const directory = join(folder, ...segments);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'deep.md'), '# Deep document\n');
  const path = [...segments, 'deep.md'].join('/');
  for (const direction of ['ltr', 'rtl']) {
    for (const width of [320, 768, 1024, 1440]) {
      for (const scale of ['100%', '200%']) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${url}/?path=${encodeURIComponent(path)}`);
        await expect(
          page.getByRole('heading', { name: 'Deep document', exact: true }),
        ).toBeVisible();
        await page.evaluate(
          ({ direction, scale }) => {
            document.documentElement.dir = direction;
            document.documentElement.style.fontSize = scale;
            (
              document.getElementById('navigation-panel') as HTMLDetailsElement
            ).open = true;
          },
          { direction, scale },
        );
        const navigation = page.getByRole('navigation', {
          name: 'Documents',
          exact: true,
        });
        const geometry = await navigation.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          return [...node.querySelectorAll('summary, a')].map((control) => {
            const rect = control.getBoundingClientRect();
            return {
              text: control.textContent,
              contained: rect.left >= bounds.left && rect.right <= bounds.right,
            };
          });
        });
        expect(
          geometry.every((control) => control.contained),
          JSON.stringify({ direction, width, scale, geometry }),
        ).toBe(true);
        if (width === 320 && scale === '200%') {
          await page.screenshot({
            path: testInfo.outputPath(`deep-tree-${direction}.png`),
            fullPage: true,
          });
        }
        const deep = navigation.getByRole('link', {
          name: 'deep.md',
          exact: true,
        });
        await deep.click();
        await expect(
          page.getByRole('heading', { name: 'Deep document', exact: true }),
        ).toBeVisible();
      }
    }
  }
});
