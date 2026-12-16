import { test, expect, type ModulePage } from './fixtures.js';
import type { Page } from '@playwright/test';

type EditorModule = typeof import('../../web/editor.ts');
type Harness = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
  changes: string[];
};

const tasks =
  '# Tasks\n\n- [x] Done task\n- [ ] Open task\n- Plain item\n\nAfter the list.\n';

async function setup(page: Page, editable: boolean) {
  await page.evaluate(
    async ({ tasks, editable }) => {
      const w = window as unknown as Harness;
      const { createDocumentEditor } =
        await w.importModule<EditorModule>('/web/editor.ts');
      w.changes = [];
      w.editor = await createDocumentEditor(
        document.getElementById('editor-host')!,
        tasks,
        { onChange: (markdown) => w.changes.push(markdown) },
      );
      w.editor.setEditable(editable);
    },
    { tasks, editable },
  );
}
const markdown = (page: Page) =>
  page.evaluate(() => (window as unknown as Harness).editor.getMarkdown());
const changes = (page: Page) =>
  page.evaluate(() => (window as unknown as Harness).changes);

test('a task item shows its state in a checkbox named by its text', async ({
  page,
}) => {
  await setup(page, false);
  const done = page.getByRole('checkbox', { name: 'Done task', exact: true });
  const open = page.getByRole('checkbox', { name: 'Open task', exact: true });
  await expect(done).toBeChecked();
  await expect(open).not.toBeChecked();
  await expect(page.getByRole('checkbox')).toHaveCount(2);
  await expect(page.locator('li').filter({ hasText: 'Plain item' })).toHaveText(
    'Plain item',
  );
});

test('reading mode shows the state without letting it change', async ({
  page,
}) => {
  await setup(page, false);
  const open = page.getByRole('checkbox', { name: 'Open task', exact: true });
  await expect(open).toBeDisabled();
  // Full contrast: a disabled checkbox is not faded.
  expect(await open.evaluate((node) => getComputedStyle(node).opacity)).toBe(
    '1',
  );
  await open.click({ force: true });
  await expect(open).not.toBeChecked();
  expect(await markdown(page)).toMatch(/^[-*+] \[ \] Open task$/m);
});

test('editing mode toggles a task with a click or Space and reports the change', async ({
  page,
}) => {
  await setup(page, true);
  const done = page.getByRole('checkbox', { name: 'Done task', exact: true });
  const open = page.getByRole('checkbox', { name: 'Open task', exact: true });
  await expect(open).toBeEnabled();
  await open.click();
  await expect(open).toBeChecked();
  // The checkbox keeps the focus, so Space toggles it again.
  await expect(open).toBeFocused();
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toMatch(/^[-*+] \[x\] Open task$/m);
  await done.focus();
  await page.keyboard.press('Space');
  await expect(done).not.toBeChecked();
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toMatch(/^[-*+] \[ \] Done task$/m);
  expect(await markdown(page)).toMatch(
    /^[-*+] \[ \] Done task\n[-*+] \[x\] Open task\n[-*+] Plain item\n\nAfter the list\.$/m,
  );
});

test('leaving editing mode disables the checkboxes again', async ({ page }) => {
  await setup(page, true);
  const open = page.getByRole('checkbox', { name: 'Open task', exact: true });
  await expect(open).toBeEnabled();
  await page.evaluate(() =>
    (window as unknown as Harness).editor.setEditable(false),
  );
  await expect(open).toBeDisabled();
});
