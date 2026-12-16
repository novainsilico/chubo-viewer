import { test, expect, type ModulePage } from './fixtures.js';
import type { Page } from '@playwright/test';
import type { Draft } from '../../web/editor-components';

type GuardModule = typeof import('../../web/draft-guard.ts');
type FakeDraft = Draft & { valid: boolean; calls: string[] };
type Harness = ModulePage & {
  drafts: FakeDraft[];
  answer?: boolean;
};

// Opens the guard for fake drafts of these kinds. The answer lands in
// window.answer.
async function guard(
  page: Page,
  kinds: Draft['kind'][],
  purpose: 'save' | 'leave',
  valid = true,
) {
  await page.evaluate(
    async ({ kinds, purpose, valid }) => {
      const w = window as unknown as Harness;
      const { resolveComponentDrafts } = await w.importModule<GuardModule>(
        '/web/draft-guard.ts',
      );
      w.drafts = kinds.map((kind) => {
        const calls: string[] = [];
        const draft: FakeDraft = {
          kind,
          valid,
          calls,
          isDirty: () => true,
          isValid: () => draft.valid,
          apply: () => (calls.push('apply'), true),
          discard: () => void calls.push('discard'),
          focus: () => void calls.push('focus'),
        };
        return draft;
      });
      void resolveComponentDrafts(w.drafts, purpose).then((answer) => {
        w.answer = answer;
      });
    },
    { kinds, purpose, valid },
  );
  return page.getByRole('dialog');
}
const calls = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Harness).drafts.map((draft) => draft.calls),
  );
const answer = (page: Page) =>
  page.evaluate(() => (window as unknown as Harness).answer);

for (const [kind, title] of [
  ['diagram', 'Apply your diagram edit before saving?'],
  ['formula', 'Apply your formula edit before saving?'],
  ['link', 'Apply your link edit before saving?'],
] as const) {
  test(`before a save, the dialog names the ${kind} and what each button does`, async ({
    page,
  }) => {
    const dialog = await guard(page, [kind], 'save');
    await expect(dialog).toHaveAccessibleName(title);
    await expect(dialog).toHaveAccessibleDescription(
      'This edit is not in the document yet.',
    );
    await expect(dialog.getByRole('button')).toHaveText([
      'Keep editing',
      'Discard edit and save',
      'Apply and save',
    ]);
    await expect(
      dialog.getByRole('button', { name: 'Keep editing' }),
    ).toBeFocused();
    await expect(
      dialog.getByRole('button', { name: 'Discard edit and save' }),
    ).toHaveClass('destructive');
    await expect(
      dialog.getByRole('button', { name: 'Apply and save' }),
    ).toHaveClass('primary');
    await expect(dialog.locator('.dialog-actions button')).toHaveCount(3);
    await dialog.getByRole('button', { name: 'Apply and save' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await calls(page)).toEqual([['apply']]);
    expect(await answer(page)).toBe(true);
  });
}

test('several edits are counted, and discarding them goes on with the save', async ({
  page,
}) => {
  const dialog = await guard(page, ['diagram', 'formula'], 'save');
  await expect(dialog).toHaveAccessibleName(
    'Apply your 2 edits before saving?',
  );
  await expect(dialog).toHaveAccessibleDescription(
    'These edits are not in the document yet.',
  );
  await dialog.getByRole('button', { name: 'Discard edits and save' }).click();
  expect(await calls(page)).toEqual([['discard'], ['discard']]);
  expect(await answer(page)).toBe(true);
});

test('an invalid edit cannot be applied, and the dialog says why', async ({
  page,
}) => {
  const dialog = await guard(page, ['diagram'], 'save', false);
  const apply = dialog.getByRole('button', { name: 'Apply and save' });
  const reason = 'You can apply the diagram edit once it has no errors.';
  await expect(apply).toBeDisabled();
  await expect(apply).toHaveAccessibleDescription(reason);
  await expect(dialog).toHaveAccessibleDescription(
    `This edit is not in the document yet. ${reason}`,
  );
  await expect(dialog.getByText(reason)).toBeVisible();
  // The edit becomes valid while the dialog is open.
  await page.evaluate(() => {
    (window as unknown as Harness).drafts[0]!.valid = true;
  });
  await expect(apply).toBeEnabled();
  await expect(dialog.getByText(reason)).toBeHidden();
  await expect(dialog).toHaveAccessibleDescription(
    'This edit is not in the document yet.',
  );
});

test('Keep editing and Escape keep the edit and return to it', async ({
  page,
}) => {
  for (const close of ['Keep editing', 'Escape']) {
    const dialog = await guard(page, ['formula'], 'save');
    if (close === 'Escape') await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: close }).click();
    await expect(dialog).toHaveCount(0);
    expect(await calls(page)).toEqual([['focus']]);
    expect(await answer(page)).toBe(false);
  }
});

test('before leaving the draft, the dialog offers only to discard the edit', async ({
  page,
}) => {
  const dialog = await guard(page, ['link'], 'leave', false);
  await expect(dialog).toHaveAccessibleName('Discard your link edit?');
  await expect(dialog).toHaveAccessibleDescription(
    'This edit is not in the document yet.',
  );
  await expect(dialog.getByRole('button')).toHaveText([
    'Keep editing',
    'Discard edit',
  ]);
  await expect(
    dialog.getByRole('button', { name: 'Keep editing' }),
  ).toBeFocused();
  await dialog.getByRole('button', { name: 'Discard edit' }).click();
  expect(await calls(page)).toEqual([['discard']]);
  expect(await answer(page)).toBe(true);
});
