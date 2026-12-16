import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test.use({ locale: 'en-GB', timezoneId: 'UTC' });

test('saving one word preserves every other byte, including frontmatter, a list, and a table', async ({
  page,
  folder,
  url,
}) => {
  const file = join(folder, 'README.md');
  const content =
    '---\r\ntitle: Notes\r\n---\r\n\r\n# Notes\r\n\r\nOriginal word.\r\n\r\n- One\r\n- Two\r\n\r\n| Name | Value |\r\n| ---- | ----- |\r\n| One  | Two   |';
  await writeFile(file, content);
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .locator('.ProseMirror p')
    .filter({ hasText: 'Original word.' })
    .click();
  await expect(page.locator('.ProseMirror')).toBeFocused();
  await page.keyboard.press('Home');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const selection = window.getSelection();
        return {
          text: selection?.focusNode?.textContent,
          offset: selection?.focusOffset,
          collapsed: selection?.isCollapsed,
        };
      }),
    )
    .toEqual({ text: 'Original word.', offset: 0, collapsed: true });
  await page.keyboard.press('Control+Shift+ArrowRight');
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('Original');
  await page.keyboard.insertText('Changed');
  await expect(page.locator('.ProseMirror p').first()).toHaveText(
    'Changed word.',
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#editing-indicator')).toHaveText(
    /^Saved at \d{1,2}:\d{2}$/,
  );
  expect(await readFile(file)).toEqual(
    Buffer.from(content.replace('Original', 'Changed')),
  );
});

test('a fallback save reports reformatting in the state label and keeps the short status', async ({
  page,
  folder,
  url,
}) => {
  const file = join(folder, 'README.md');
  await writeFile(
    file,
    '# Notes\n\nA [link][ref].\n\n[ref]: https://example.com\n',
  );
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('#editing-indicator')).toHaveText('Editing');
  await page.locator('.ProseMirror h1').click();
  await expect(page.locator('.ProseMirror')).toBeFocused();
  await page.keyboard.press('End');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const selection = window.getSelection();
        return {
          text: selection?.focusNode?.textContent,
          offset: selection?.focusOffset,
          collapsed: selection?.isCollapsed,
        };
      }),
    )
    .toEqual({ text: 'Notes', offset: 5, collapsed: true });
  await page.keyboard.insertText(' changed');
  await expect(page.locator('.ProseMirror h1')).toHaveText('Notes changed');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#editing-indicator')).toHaveText(
    /^Saved at \d{1,2}:\d{2}\. This save reformatted the file\.$/,
  );
  await expect(page.locator('#status')).toHaveText(/^Saved at \d{1,2}:\d{2}$/);
  expect(await readFile(file, 'utf8')).toBe(
    '# Notes changed\n\nA [link](https://example.com).\n',
  );
});
