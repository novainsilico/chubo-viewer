import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect, initial } from './fixtures.js';

// A 24-hour clock, so that the times read like "14:05", or "9:05" before 10:00.
test.use({ locale: 'en-GB' });
const time = '\\d{1,2}:\\d{2}';

// Fails the test if the app opens a native browser dialog.
function refuseNativeDialogs(page: Page) {
  const messages: string[] = [];
  page.on('dialog', (dialog) => {
    messages.push(dialog.message());
    void dialog.dismiss();
  });
  return messages;
}

// Adds a paragraph after the last paragraph of the document.
async function addDraftParagraph(page: Page) {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror > p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Keep my draft');
}
async function draftUnderExternalChange(
  page: Page,
  folder: string,
  external = '# New external version\n\nMust not be overwritten.\n',
) {
  await addDraftParagraph(page);
  await writeFile(join(folder, 'README.md'), external);
  return external;
}
// The fixture document with one line changed by another tool: line 10.
const otherToolVersion = initial.replace(
  'Read and edit locally.',
  'Read, review, and edit locally.',
);

test('refreshes clean changes but preserves drafts and rejects conflicting saves', async ({
  page,
  url,
  folder,
}) => {
  const native = refuseNativeDialogs(page);
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Getting started', exact: true }),
  ).toBeVisible();
  await writeFile(
    join(folder, 'README.md'),
    '# External update\n\nChanged elsewhere.\n',
  );
  await expect(
    page.getByRole('heading', { name: 'External update', exact: true }),
  ).toBeVisible();
  const status = page.locator('#status');
  await expect(status).toBeVisible();
  await expect(status).toHaveRole('status');
  await expect(status).toHaveText(new RegExp(`^Updated from disk at ${time}$`));
  const external = await draftUnderExternalChange(page, folder);
  const warning = page
    .getByRole('status')
    .filter({ hasText: 'This file changed on disk' });
  await expect(warning).toBeVisible();
  await expect(warning).toHaveText(
    new RegExp(
      `^This file changed on disk at ${time}\\. Your draft is kept\\. Saving will ask you to resolve the conflict\\.$`,
    ),
  );
  await expect(status).toHaveText('');
  await expect(page.locator('.ProseMirror')).toContainText('Keep my draft');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Save conflict' });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole('heading', { name: 'Save conflict', exact: true }),
  ).toBeFocused();
  await expect(panel).toContainText(
    new RegExp(
      `This file changed on disk at ${time}\\. Your draft has not been saved\\.`,
    ),
  );
  await expect(panel.getByRole('button')).toHaveText([
    'Compare with disk',
    'Copy draft',
    'Overwrite with my draft',
    'Discard my draft and load the disk version',
  ]);
  await expect(warning).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(status).toHaveText(new RegExp(`^Not saved at ${time}$`));
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeDisabled();
  await expect(page.locator('.ProseMirror')).toContainText('Keep my draft');
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(external);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await panel.getByRole('button', { name: 'Copy draft', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('Keep my draft');
  const reload = panel.getByRole('button', {
    name: 'Discard my draft and load the disk version',
    exact: true,
  });
  await reload.click();
  const discard = page.getByRole('dialog', { name: 'Load the disk version?' });
  await expect(discard).toContainText(
    'Your draft will be lost. The file on disk stays as it is.',
  );
  // The safe action comes first, then the destructive one.
  await expect(discard.getByRole('button')).toHaveText([
    'Keep my draft',
    'Discard my draft',
  ]);
  await expect(
    discard.getByRole('button', { name: 'Keep my draft' }),
  ).toBeFocused();
  await discard.getByRole('button', { name: 'Keep my draft' }).click();
  await expect(discard).toBeHidden();
  await expect(reload).toBeFocused();
  await expect(page.locator('.ProseMirror')).toContainText('Keep my draft');
  await reload.click();
  await discard
    .getByRole('button', { name: 'Discard my draft', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'New external version', exact: true }),
  ).toBeVisible();
  await expect(panel).toBeHidden();
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(external);
  expect(native).toEqual([]);
});

test('overwrites the file with the draft only after confirmation', async ({
  page,
  url,
  folder,
}) => {
  const native = refuseNativeDialogs(page);
  await page.goto(url);
  const external = await draftUnderExternalChange(page, folder);
  await expect(
    page.getByRole('status').filter({ hasText: 'This file changed on disk' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Save conflict' });
  const overwrite = panel.getByRole('button', {
    name: 'Overwrite with my draft',
  });
  // Both actions that drop a version look destructive.
  const look = (name: string) =>
    panel.getByRole('button', { name }).evaluate((button) => {
      const style = getComputedStyle(button);
      return [style.color, style.backgroundColor, style.borderColor];
    });
  expect(await look('Overwrite with my draft')).toEqual(
    await look('Discard my draft and load the disk version'),
  );
  expect(await look('Overwrite with my draft')).not.toEqual(
    await look('Copy draft'),
  );
  await overwrite.click();
  const dialog = page.getByRole('dialog', { name: 'Overwrite README.md?' });
  await expect(dialog).toContainText(
    'The change on disk will be lost. Your draft replaces the file.',
  );
  await expect(dialog.getByRole('button')).toHaveText([
    "Don't overwrite",
    'Overwrite file',
  ]);
  await expect(
    dialog.getByRole('button', { name: "Don't overwrite" }),
  ).toBeFocused();
  await dialog.getByRole('button', { name: "Don't overwrite" }).click();
  await expect(dialog).toBeHidden();
  await expect(overwrite).toBeFocused();
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(external);
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Overwrite file' }).click();
  await expect(panel).toBeHidden();
  // Editing goes on in the document text, where the draft was.
  await expect(page.locator('.ProseMirror')).toBeFocused();
  await expect(page.locator('.ProseMirror')).toHaveAttribute(
    'contenteditable',
    'true',
  );
  await expect(page.locator('#editing-indicator')).toHaveText(
    new RegExp(`^Saved at ${time}$`),
  );
  await expect(page.locator('#status')).toHaveText(
    new RegExp(`^Saved at ${time}$`),
  );
  const saved = await readFile(join(folder, 'README.md'), 'utf8');
  expect(saved).toContain('Keep my draft');
  expect(saved).toMatch(/^---\ntitle: Keep this metadata\n---\n# Getting/);
  expect(native).toEqual([]);
});

test('compares the change on disk and the draft from the conflict panel', async ({
  page,
  url,
  folder,
}) => {
  const native = refuseNativeDialogs(page);
  await page.goto(url);
  await draftUnderExternalChange(page, folder, otherToolVersion);
  await expect(
    page.getByRole('status').filter({ hasText: 'This file changed on disk' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Save conflict' });
  const compare = panel.getByRole('button', { name: 'Compare with disk' });
  await expect(compare).toHaveAttribute('aria-expanded', 'false');
  await compare.click();
  const comparison = page.getByRole('region', { name: 'Compare with disk' });
  await expect(comparison).toBeVisible();
  const hide = panel.getByRole('button', { name: 'Hide comparison' });
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  // The line that the other tool changed, with its line number in the file.
  const disk = comparison.getByRole('group', { name: 'Changed on disk' });
  await expect(disk).toContainText('Removed, line 10: Read and edit locally.');
  await expect(disk).toContainText(
    'Added, line 10: Read, review, and edit locally.',
  );
  await expect(disk).not.toContainText('Keep my draft');
  // The paragraph that the user added, without the Markdown normalization.
  const draft = comparison.getByRole('group', { name: 'Your changes' });
  await expect(draft).toContainText('Added, line 12: Keep my draft');
  await expect(draft).not.toContainText('Removed');
  await expect(draft).not.toContainText('review');
  // Comparing changes neither the file nor the draft.
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(
    otherToolVersion,
  );
  await expect(page.locator('.ProseMirror')).toContainText('Keep my draft');
  await expect(panel).toBeVisible();
  const preferences = page.getByText('Preferences', { exact: true });
  await preferences.click();
  for (const theme of ['light', 'dark']) {
    await page.getByLabel('Theme', { exact: true }).selectOption(theme);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
  await hide.click();
  await expect(comparison).toBeHidden();
  await expect(compare).toBeFocused();
  await expect(compare).toHaveAttribute('aria-expanded', 'false');
  expect(native).toEqual([]);
});

test('compares from the disk-change warning before saving', async ({
  page,
  url,
  folder,
}) => {
  await page.goto(url);
  await draftUnderExternalChange(page, folder, otherToolVersion);
  const warning = page.locator('#disk-notice');
  await expect(warning).toContainText('This file changed on disk');
  await warning.getByRole('button', { name: 'Compare with disk' }).click();
  const comparison = page.getByRole('region', { name: 'Compare with disk' });
  const disk = comparison.getByRole('group', { name: 'Changed on disk' });
  await expect(disk).toContainText(
    'Added, line 10: Read, review, and edit locally.',
  );
  await expect(
    comparison.getByRole('group', { name: 'Your changes' }),
  ).toContainText('Added, line 12: Keep my draft');
  // Opening the comparison again loads the newest version on disk.
  await warning.getByRole('button', { name: 'Hide comparison' }).click();
  await expect(comparison).toBeHidden();
  await writeFile(
    join(folder, 'README.md'),
    otherToolVersion.replace('# Getting started', '# Getting started fast'),
  );
  await warning.getByRole('button', { name: 'Compare with disk' }).click();
  await expect(disk).toContainText('Added, line 4: # Getting started fast');
  await expect(disk).toContainText(
    'Added, line 10: Read, review, and edit locally.',
  );
  // A refused save replaces the warning with the conflict panel and closes
  // the comparison that the warning opened.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Save conflict' });
  await expect(panel).toBeVisible();
  await expect(comparison).toBeHidden();
  await expect(warning.getByRole('button')).toBeHidden();
  await expect(
    panel.getByRole('button', { name: 'Compare with disk' }),
  ).toHaveAttribute('aria-expanded', 'false');
});

test('refreshes an untouched editing session without turning it into a stale draft', async ({
  page,
  url,
  folder,
}) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await writeFile(
    join(folder, 'README.md'),
    '# Refreshed while editing\n\nCurrent content.\n',
  );
  await expect(
    page.getByRole('heading', { name: 'Refreshed while editing', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.ProseMirror')).toHaveAttribute(
    'contenteditable',
    'true',
  );
  await expect(page.locator('#status')).toHaveText(
    new RegExp(`^Updated from disk at ${time}$`),
  );
});

test('discarding and rejected dirty navigation never write edits and ask in an app dialog', async ({
  page,
  url,
  folder,
}) => {
  const native = refuseNativeDialogs(page);
  await writeFile(join(folder, 'other.md'), '# Another document\n');
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const stop = page.getByRole('button', { name: 'Done', exact: true });
  await expect(stop).toBeVisible();
  await expect(page.locator('#editing-indicator')).toHaveText('Editing');
  expect(await page.title()).toBe('README.md · Chūbō Viewer');
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' unsaved');
  await expect(page.locator('#editing-indicator')).toHaveText(
    'Unsaved changes',
  );
  await expect.poll(() => page.title()).toBe('• README.md · Chūbō Viewer');
  const discardButton = page.getByRole('button', {
    name: 'Discard changes',
    exact: true,
  });
  await expect(discardButton).toBeVisible();
  await expect(stop).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: 'Discard your changes?' });

  // Navigation and Escape ask before they discard the draft.
  await page
    .getByRole('navigation', { name: /documents/i })
    .getByRole('link', { name: 'other.md', exact: true })
    .click();
  await expect(dialog).toContainText(
    'Your changes have not been saved to disk.',
  );
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.ProseMirror')).toContainText('unsaved');
  await discardButton.focus();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('.ProseMirror')).toContainText('unsaved');
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(initial);

  await discardButton.click();
  await dialog.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.locator('.ProseMirror')).not.toContainText('unsaved');
  await expect(
    page.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeVisible();
  expect(await page.title()).toBe('README.md · Chūbō Viewer');
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(initial);

  // A clean draft stops editing without a question.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await stop.click();
  await expect(
    page.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(native).toEqual([]);
});

test('a refused write explains the cause, keeps the draft, and offers Copy draft', async ({
  page,
  url,
  folder,
}) => {
  await chmod(join(folder, 'README.md'), 0o444);
  await page.goto(url);
  await addDraftParagraph(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(
    'Unable to save: You do not have permission to write this file. Your draft is kept. Copy it to keep it elsewhere.',
  );
  await expect(page.locator('#status')).toHaveText(
    new RegExp(`^Not saved at ${time}$`),
  );
  await expect(page.locator('.ProseMirror')).toContainText('Keep my draft');
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(initial);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page
    .locator('#error-notice')
    .getByRole('button', { name: 'Copy draft', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('Keep my draft');
  await expect(page.locator('#status')).toHaveText(
    'Draft copied. You can now paste it into another editor.',
  );
  expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(initial);
});

test('an open error does not end its reason with two periods', async ({
  page,
  url,
}) => {
  await page.goto(`${url}?path=missing.md`);
  await expect(page.getByRole('alert')).toHaveText(
    'Unable to open missing.md: The file or folder no longer exists. Choose another document or try again.',
  );
});
