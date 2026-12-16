import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, initial } from './fixtures.js';

// A 24-hour clock in UTC, so that the times read like "14:02".
test.use({ locale: 'en-GB', timezoneId: 'UTC' });
const time = '\\d{1,2}:\\d{2}';

const longDocument =
  '# Long notes\n\n' +
  Array.from(
    { length: 40 },
    (_, index) => `Paragraph ${index + 1} of the notes.`,
  ).join('\n\n') +
  '\n';

function controls(page: Page) {
  return {
    editor: page.locator('.ProseMirror'),
    label: page.locator('#editing-indicator'),
    status: page.locator('#status'),
    edit: page.getByRole('button', { name: 'Edit', exact: true }),
    save: page.getByRole('button', { name: 'Save', exact: true }),
    done: page.getByRole('button', { name: 'Done', exact: true }),
  };
}

test('Ctrl+S and Save keep editing, the focus, the caret, the scroll position, and the undo history', async ({
  page,
  url,
  folder,
}) => {
  const file = join(folder, 'README.md');
  await writeFile(file, longDocument);
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto(url);
  const { editor, label, save, done } = controls(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const paragraph = editor.locator('p', { hasText: 'Paragraph 30 of' });
  await paragraph.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' First fix.');
  const scroll = await page.evaluate(() => scrollY);
  expect(scroll).toBeGreaterThan(300);

  await page.keyboard.press('Control+s');
  await expect(label).toHaveText(new RegExp(`^Saved at ${time}$`));
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toContain('Paragraph 30 of the notes. First fix.');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(done).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
  // The caret stays where the typing stopped.
  await page.keyboard.type(' Second fix.');
  await expect(paragraph).toHaveText(
    'Paragraph 30 of the notes. First fix. Second fix.',
  );
  await expect(label).toHaveText('Unsaved changes');

  // The undo history survives a save: an undo makes the draft dirty again.
  await page.keyboard.press('Control+s');
  await expect(label).toHaveText(new RegExp(`^Saved at ${time}$`));
  await page.keyboard.press('Control+z');
  await expect(paragraph).not.toContainText('Second fix.');
  await expect(label).toHaveText('Unsaved changes');
  expect(await readFile(file, 'utf8')).toContain('First fix. Second fix.');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(paragraph).toHaveText(
    'Paragraph 30 of the notes. First fix. Second fix.',
  );
  await expect(label).toHaveText('Editing');

  // A click on Save keeps the focus on Save.
  await page.keyboard.type(' Third fix.');
  await save.click();
  await expect(label).toHaveText(new RegExp(`^Saved at ${time}$`));
  await expect(save).toBeFocused();
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toContain('Second fix. Third fix.');
});

test('the state label shows the save for a few seconds, and screen readers hear it once', async ({
  page,
  url,
}) => {
  await page.clock.install({ time: new Date('2026-10-25T14:02:00Z') });
  await page.goto(url);
  const { editor, label, status, edit } = controls(page);
  await expect(edit).toBeEnabled();
  // The time stands still unless the test moves it.
  await page.clock.pauseAt(new Date('2026-10-25T14:02:10Z'));
  await edit.click();
  await expect(label).toHaveText('Editing');
  await editor.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Fixed.');
  await page.clock.runFor(300);
  await expect(label).toHaveText('Unsaved changes');

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/document?**', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.continue();
  });
  await page.keyboard.press('Control+s');
  await expect(label).toHaveText('Saving…');
  release();
  await expect(label).toHaveText('Saved at 14:02');
  await expect(status).toHaveText('Saved at 14:02');
  // The label announces the save; the status line shows it without a second
  // announcement.
  await expect(label).toHaveAttribute('aria-live', 'polite');
  await expect(status).toHaveAttribute('aria-live', 'off');
  await page.clock.runFor(3900);
  await expect(label).toHaveText('Saved at 14:02');
  await page.clock.runFor(200);
  await expect(label).toHaveText('Editing');
  // The return to "Editing" is no news. The status line keeps the time.
  await expect(label).toHaveAttribute('aria-live', 'off');
  await expect(status).toHaveText('Saved at 14:02');

  // One timer: a new save restarts it.
  await page.keyboard.press('Control+s');
  await expect(label).toHaveText('No changes to save');
  await expect(label).toHaveAttribute('aria-live', 'polite');
  await page.clock.runFor(2000);
  await page.keyboard.press('Control+s');
  await page.clock.runFor(2500);
  await expect(label).toHaveText('No changes to save');
  await page.clock.runFor(1600);
  await expect(label).toHaveText('Editing');
  // A new edit ends the message at once.
  await page.keyboard.press('Control+s');
  await expect(label).toHaveText('No changes to save');
  await page.keyboard.type(' Again.');
  await page.clock.runFor(300);
  await expect(label).toHaveText('Unsaved changes');
});

test('Ctrl+S and Save without changes write nothing and say so', async ({
  page,
  url,
  folder,
}) => {
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT') writes.push(request.url());
  });
  await page.goto(url);
  const { editor, label, save, edit } = controls(page);
  await edit.click();
  await expect(editor).toBeFocused();
  await page.keyboard.press('Control+s');
  await expect(label).toHaveText('No changes to save');
  await expect(editor).toBeFocused();
  // Save stays enabled, so that the button and the shortcut agree.
  await expect(save).toBeEnabled();
  await save.click();
  await expect(label).toHaveText('No changes to save');
  await expect(save).toBeFocused();
  expect(writes).toEqual([]);
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(initial);
});

test('Done and Escape outside the text end a clean editing session without a question', async ({
  page,
  url,
}) => {
  await page.goto(url);
  const { editor, label, status, edit, save, done } = controls(page);
  await edit.click();
  await expect(done).toBeVisible();
  await done.click();
  await expect(edit).toBeVisible();
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await edit.click();
  await editor.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Reviewed.');
  const discard = page.getByRole('button', {
    name: 'Discard changes',
    exact: true,
  });
  await expect(discard).toBeVisible();
  await expect(done).toHaveCount(0);
  await page.keyboard.press('Control+s');
  await expect(label).toHaveText(new RegExp(`^Saved at ${time}$`));
  await expect(done).toBeVisible();
  // Escape in the document text belongs to the editor.
  await page.keyboard.press('Escape');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await save.focus();
  await page.keyboard.press('Escape');
  await expect(edit).toBeVisible();
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Reading shows the saved text, and the status line keeps the save.
  await expect(editor).toContainText('Welcome to your notes. Reviewed.');
  await expect(status).toHaveText(new RegExp(`^Saved at ${time}$`));
});

test('a change on disk under a clean editing session reloads, keeps editing, and restores the caret', async ({
  page,
  url,
  folder,
}) => {
  const file = join(folder, 'README.md');
  await writeFile(file, longDocument);
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto(url);
  const { editor, label, status, edit } = controls(page);
  await edit.click();
  // The 30th paragraph, by place: its text changes below.
  const paragraph = editor.locator(':scope > p').nth(29);
  await paragraph.click();
  await page.keyboard.press('Home');
  for (let step = 0; step < 10; step++) await page.keyboard.press('ArrowRight');
  const scroll = await page.evaluate(() => scrollY);
  await writeFile(
    file,
    longDocument.replace(
      'Paragraph 2 of the notes.',
      'Paragraph 2 of the notes, changed by another tool.',
    ),
  );
  await expect(label).toHaveText(new RegExp(`^Updated from disk at ${time}$`));
  await expect(status).toHaveText(new RegExp(`^Updated from disk at ${time}$`));
  await expect(editor).toContainText('changed by another tool');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(editor).toBeFocused();
  expect(Math.abs((await page.evaluate(() => scrollY)) - scroll)).toBeLessThan(
    2,
  );
  // The caret is back at the same offset of the same paragraph.
  await page.keyboard.type('the ');
  await expect(paragraph).toHaveText('Paragraph the 30 of the notes.');
  await expect(label).toHaveText('Unsaved changes');
});

test('opening another document after a save returns to reading', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(join(folder, 'other.md'), '# Another document\n');
  await page.goto(url);
  const { editor, label, edit } = controls(page);
  await edit.click();
  await editor.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Saved.');
  await page.keyboard.press('Control+s');
  await expect(label).toHaveText(new RegExp(`^Saved at ${time}$`));
  await page
    .getByRole('navigation', { name: 'Documents', exact: true })
    .getByRole('link', { name: 'other.md', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Another document', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(edit).toBeVisible();
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  await expect(label).toBeHidden();
});
