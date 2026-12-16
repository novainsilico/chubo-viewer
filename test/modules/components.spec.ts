import { test, expect, type ModulePage } from './fixtures.js';
import type { Page } from '@playwright/test';

type EditorModule = typeof import('../../web/editor.ts');
type Harness = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
  blocked: number;
};

async function setup(page: Page, content = 'Before\n\nAfter\n') {
  await page.evaluate(async (content) => {
    const w = window as unknown as Harness;
    const { createDocumentEditor } =
      await w.importModule<EditorModule>('/web/editor.ts');
    const host = document.getElementById('editor-host')!;
    w.blocked = 0;
    host.addEventListener('component-edit-blocked', () => w.blocked++);
    w.editor = await createDocumentEditor(host, content);
    w.editor.setEditable(true);
  }, content);
}

for (const name of ['math', 'inline-math', 'mermaid']) {
  test(`${name} insertion opens and focuses an unapplied source`, async ({
    page,
  }) => {
    await setup(page);
    await page
      .getByRole('textbox', { name: 'Document', exact: true })
      .locator('p')
      .first()
      .click();
    await page.keyboard.press('Home');
    await page.evaluate(
      (name) => (window as unknown as Harness).editor.command(name),
      name,
    );
    const source = page.getByRole('textbox', {
      name: name === 'mermaid' ? 'Diagram source (Mermaid)' : 'Math source',
      exact: true,
    });
    await expect(source).toBeVisible();
    await expect(source).toBeFocused();
    const initial = await source.inputValue();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' + draft');
    await expect(source).toHaveValue(initial + ' + draft');
    expect(
      await page.evaluate(() =>
        (window as unknown as Harness).editor.getMarkdown(),
      ),
    ).not.toContain(' + draft');
  });
}

const mathDocument = 'Before\n\n$$\nx^2\n$$\n\nAfter\n';

test('deleting the document preserves a dirty component and restores draft focus', async ({
  page,
}) => {
  await setup(page, mathDocument);
  await page.getByRole('group', { name: 'Math component' }).click();
  const source = page.getByRole('textbox', {
    name: 'Math source',
    exact: true,
  });
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' + y');
  await page
    .getByRole('textbox', { name: 'Document', exact: true })
    .locator('p')
    .first()
    .click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await expect(
    page.getByRole('group', { name: 'Math component' }),
  ).toBeVisible();
  await expect(source).toHaveValue('x^2 + y');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Harness).blocked))
    .toBeGreaterThan(0);
  await expect(source).toBeFocused();
});

test('read mode hides an open component source', async ({ page }) => {
  await setup(page, mathDocument);
  await page.getByRole('group', { name: 'Math component' }).click();
  await expect(page.locator('.component-editor')).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as Harness).editor.setEditable(false),
  );
  await expect(page.locator('.component-editor')).toBeHidden();
});

test('Apply clears the pending draft and writes its source to Markdown', async ({
  page,
}) => {
  await setup(page, mathDocument);
  await page.getByRole('group', { name: 'Math component' }).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' + y');
  expect(
    await page.evaluate(
      () => (window as unknown as Harness).editor.pendingDrafts().length,
    ),
  ).toBe(1);
  const apply = page.getByRole('button', { name: 'Apply math', exact: true });
  await expect(apply).toBeEnabled();
  await apply.click();
  expect(
    await page.evaluate(
      () => (window as unknown as Harness).editor.pendingDrafts().length,
    ),
  ).toBe(0);
  expect(
    await page.evaluate(() =>
      (window as unknown as Harness).editor.getMarkdown(),
    ),
  ).toContain('x^2 + y');
});

// A component error: its plain summary, the parser text, and the announcement.
function componentError(page: Page, name = 'Math component') {
  const group = page.getByRole('group', { name });
  return {
    group,
    summary: group.locator('.component-error-summary'),
    toggle: group.getByText('Show details', { exact: true }),
    details: group.locator('.component-error-details pre'),
    announcement: group.getByRole('status'),
  };
}

test('an invalid draft names the problem, says the document is safe, and folds the parser text', async ({
  page,
}) => {
  await setup(page, mathDocument);
  const error = componentError(page);
  await error.group.click();
  const source = page.getByRole('textbox', { name: 'Math source' });
  await source.fill('\\frac{');
  await expect(error.summary).toHaveText(
    'The formula has a syntax error at the end. The document keeps the last valid formula.',
  );
  await expect(source).toHaveAttribute('aria-invalid', 'true');
  await expect(source).toHaveAccessibleDescription(
    'The formula has a syntax error at the end. The document keeps the last valid formula.',
  );
  // The parser text stays folded, without the KaTeX prefix.
  await expect(error.details).toBeHidden();
  await error.toggle.click();
  await expect(error.details).toBeVisible();
  await expect(error.details).toHaveText(
    "Unexpected end of input in a macro argument, expected '}' at end of input: \\frac{",
  );
  expect(
    await error.details.evaluate((pre) => {
      const style = getComputedStyle(pre);
      return { space: style.whiteSpace, font: style.fontFamily };
    }),
  ).toEqual({ space: 'pre', font: expect.stringContaining('monospace') });
  // Opening the details does not open or move the source.
  await expect(source).toHaveValue('\\frac{');
  await source.fill('x^2 + y');
  await expect(error.summary).toBeHidden();
  await expect(source).toHaveAttribute('aria-invalid', 'false');
  await expect(source).not.toHaveAttribute('aria-describedby');
});

test('an invalid formula in the document asks to edit its source', async ({
  page,
}) => {
  await setup(page, 'Before\n\n$$\nx^\n$$\n\nAfter\n');
  const error = componentError(page);
  await expect(error.summary).toHaveText(
    'The formula has a syntax error near character 2. Edit the source to fix it.',
  );
  // Nothing was typed: screen readers hear nothing.
  await expect(error.announcement).toHaveText('');
});

test('an invalid diagram names its line and keeps the alignment of the caret line', async ({
  page,
}) => {
  await setup(page, 'Before\n\n```mermaid\ngraph TD\n  A --> B\n```\n');
  const error = componentError(page, 'Diagram component');
  await error.group.click();
  const source = page.getByRole('textbox', {
    name: 'Diagram source (Mermaid)',
    exact: true,
  });
  await source.fill('graph TD\n  A --> B\n  B --> C[');
  await expect(error.summary).toHaveText(
    'Line 3 of the diagram has a syntax error. The document keeps the last valid diagram.',
  );
  await error.toggle.click();
  await expect(error.details).toContainText('Parse error on line 4:');
  // The caret of Mermaid sits under the place that it marks in the excerpt:
  // the spaces of the excerpt are kept.
  const { marked, caret } = await error.details.evaluate((pre) => {
    const text = pre.firstChild!;
    const [, excerpt, caretLine] = text.textContent!.split('\n');
    const start = text.textContent!.indexOf('\n') + 1;
    const column = caretLine!.indexOf('^');
    const box = (offset: number) => {
      const range = document.createRange();
      range.setStart(text, offset);
      range.setEnd(text, offset + 1);
      return range.getBoundingClientRect();
    };
    return {
      marked:
        column < excerpt!.length
          ? box(start + column).left
          : box(start + excerpt!.length - 1).right,
      caret: box(start + excerpt!.length + 1 + column).left,
    };
  });
  expect(Math.abs(marked - caret)).toBeLessThan(1);
});

test('screen readers hear the summary once typing pauses, and again only when it changes', async ({
  page,
}) => {
  await setup(page, mathDocument);
  const error = componentError(page);
  await error.group.click();
  const source = page.getByRole('textbox', { name: 'Math source' });
  // Time passes only when the test says so.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  // Records each text of the live region.
  await error.announcement.evaluate((region) => {
    const w = window as unknown as { announced: string[] };
    w.announced = [];
    new MutationObserver(() => w.announced.push(region.textContent!)).observe(
      region,
      { childList: true, characterData: true, subtree: true },
    );
  });
  const announced = () =>
    page.evaluate(
      () => (window as unknown as { announced: string[] }).announced,
    );
  await source.fill('\\frac{');
  await page.clock.runFor(500);
  await source.press('End');
  await source.pressSequentially('a');
  await page.clock.runFor(799);
  // The visible summary changes at once; the live region waits.
  await expect(error.summary).toContainText('The formula has a syntax error');
  expect(await announced()).toEqual([]);
  await page.clock.runFor(1);
  const summary =
    'The formula has a syntax error at the end. The document keeps the last valid formula.';
  await expect(error.announcement).toHaveText(summary);
  // The same summary after more typing is not announced again.
  await source.pressSequentially('b');
  await page.clock.runFor(1000);
  expect(await announced()).toEqual([summary]);
  // A repaired source clears the live region, after the pause.
  await source.fill('x^3');
  await page.clock.runFor(1000);
  expect(await announced()).toEqual([summary, '']);
  // The details never reach a live region.
  await expect(error.group.locator('[role="status"] pre')).toHaveCount(0);
});

test('the keyboard opens the error details in editing mode without changing the document', async ({
  page,
}) => {
  await setup(page, 'Before\n\n$$\nx^\n$$\n\nAfter\n');
  const error = componentError(page);
  const markdown = () =>
    page.evaluate(() => (window as unknown as Harness).editor.getMarkdown());
  const before = await markdown();
  await error.toggle.focus();
  await page.keyboard.press('Enter');
  await expect(error.details).toBeVisible();
  await page.keyboard.press('Space');
  await expect(error.details).toBeHidden();
  expect(await markdown()).toBe(before);
  await expect(page.locator('.component-editor')).toBeHidden();
});
