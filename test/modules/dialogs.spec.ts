import type { Page } from '@playwright/test';
import { test, expect, type ModulePage } from './fixtures.js';

type ConfirmModule = typeof import('../../web/confirm-dialog.ts');
type GuardModule = typeof import('../../web/draft-guard.ts');
type DialogPage = ModulePage & { answer?: Promise<boolean> };

// The computed color of a token of style.css, for comparisons.
function token(page: Page, name: string) {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
}

function ask(page: Page) {
  return page.evaluate(async () => {
    const target = window as unknown as DialogPage;
    const { confirmDestructive } = await target.importModule<ConfirmModule>(
      '/web/confirm-dialog.ts',
    );
    target.answer = confirmDestructive({
      title: 'Discard your changes?',
      body: 'Your changes have not been saved to disk.',
      confirm: 'Discard changes',
      cancel: 'Keep editing',
    });
  });
}

const answer = (page: Page) =>
  page.evaluate(() => (window as unknown as DialogPage).answer);

test('a confirmation puts the safe action first, with the focus, and outlines the destructive action', async ({
  page,
}) => {
  await ask(page);
  const dialog = page.getByRole('dialog', { name: 'Discard your changes?' });
  await expect(dialog).toHaveAccessibleDescription(
    'Your changes have not been saved to disk.',
  );
  const actions = dialog.getByRole('button');
  await expect(actions).toHaveText(['Keep editing', 'Discard changes']);
  await expect(actions.first()).toBeFocused();

  // The destructive action is outlined in red on the dialog surface, and
  // fills with red on hover.
  const destructive = actions.last();
  const error = await token(page, '--error');
  const surface = await token(page, '--surface');
  const style = () =>
    destructive.evaluate((node) => {
      const { color, borderTopColor, backgroundColor } = getComputedStyle(node);
      return { color, border: borderTopColor, background: backgroundColor };
    });
  expect(await style()).toEqual({
    color: error,
    border: error,
    background: surface,
  });
  await destructive.hover();
  await expect.poll(async () => (await style()).background).toBe(error);

  await actions.first().click();
  await expect(dialog).toHaveCount(0);
  expect(await answer(page)).toBe(false);
  await ask(page);
  await dialog.getByRole('button', { name: 'Discard changes' }).click();
  expect(await answer(page)).toBe(true);
});

test('the pending-edits dialog has the style of the other confirmations', async ({
  page,
}) => {
  const measure = () =>
    page.getByRole('dialog').evaluate((dialog) => {
      const title = dialog.querySelector('h2')!;
      const box = getComputedStyle(dialog);
      const heading = getComputedStyle(title);
      return {
        width: dialog.getBoundingClientRect().width,
        radius: box.borderTopLeftRadius,
        padding: box.paddingTop,
        size: heading.fontSize,
        weight: heading.fontWeight,
        margin: heading.marginBottom,
      };
    });
  await ask(page);
  const confirmation = await measure();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.evaluate(async () => {
    const target = window as unknown as DialogPage;
    const { resolveComponentDrafts } = await target.importModule<GuardModule>(
      '/web/draft-guard.ts',
    );
    const draft = {
      kind: 'diagram' as const,
      isDirty: () => true,
      isValid: () => true,
      apply: () => true,
      discard: () => undefined,
      focus: () => undefined,
    };
    target.answer = resolveComponentDrafts([draft]);
  });
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await measure()).toEqual(confirmation);
});
