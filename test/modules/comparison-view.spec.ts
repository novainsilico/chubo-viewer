import { test, expect, type ModulePage } from './fixtures.js';

type ViewModule = typeof import('../../web/comparison-view.ts');
type DiffModule = typeof import('../../web/diff.ts');
type Comparison = import('../../web/session.ts').Comparison;
// A side of the comparison: the two texts to compare, or a too-large result.
type Side = [string, string] | 'too-large';
type ViewPage = ModulePage & {
  view: ReturnType<ViewModule['createComparisonView']>;
  loads: number;
  copies: number;
  // Settles the oldest load: with the comparison of two sides, or an error.
  settle(result: { disk: Side; draft: Side } | { error: string }): void;
};

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `Line ${index + 1}\n`).join('');

test.beforeEach(async ({ page }) => {
  await page.evaluate(async () => {
    const harness = window as unknown as ViewPage;
    const { createComparisonView } = await harness.importModule<ViewModule>(
      '/web/comparison-view.ts',
    );
    const { diffLines } =
      await harness.importModule<DiffModule>('/web/diff.ts');
    const pending: {
      resolve(comparison: Comparison): void;
      reject(reason: Error): void;
    }[] = [];
    harness.loads = 0;
    harness.copies = 0;
    harness.settle = (result) => {
      const load = pending.shift()!;
      const side = (value: Side) =>
        value === 'too-large'
          ? ({ kind: 'too-large' } as const)
          : diffLines(...value);
      if ('error' in result) load.reject(new Error(result.error));
      else load.resolve({ disk: side(result.disk), draft: side(result.draft) });
    };
    const view = createComparisonView({
      load() {
        harness.loads++;
        return new Promise((resolve, reject) =>
          pending.push({ resolve, reject }),
        );
      },
      copyDraft() {
        harness.copies++;
      },
    });
    const main = document.getElementById('document')!;
    for (const id of ['warning-button', 'conflict-button']) {
      const button = document.createElement('button');
      button.id = id;
      button.type = 'button';
      button.textContent = 'Compare with disk';
      main.prepend(button);
      view.control(button);
    }
    main.append(view.element);
    harness.view = view;
  });
});

test('a button opens the two comparisons, each line with its numbers, marker, and spoken change', async ({
  page,
}) => {
  const button = page.locator('#warning-button');
  const other = page.locator('#conflict-button');
  const region = page.getByRole('region', { name: 'Compare with disk' });
  await expect(region).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toHaveAttribute('aria-controls', 'comparison');
  await button.click();
  await expect(region).toBeVisible();
  await expect(region.getByRole('status')).toHaveText(
    'Loading the disk version…',
  );
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(button).toHaveText('Hide comparison');
  await expect(other).toHaveText('Hide comparison');
  await page.evaluate(
    ([before, after]) =>
      (window as unknown as ViewPage).settle({
        disk: [before, after],
        draft: ['# Same\n', '# Same\n'],
      }),
    [numbered(20), numbered(20).replace('Line 10\n', 'Changed\n')] as const,
  );
  await expect(region.getByRole('status')).toHaveText('');
  const disk = region.getByRole('group', { name: 'Changed on disk' });
  await expect(disk).toContainText(
    'From the version you opened to the file on disk now.',
  );
  // What a screen reader hears: no number columns or markers, a spoken change.
  await expect(disk).toMatchAriaSnapshot(`
    - group "Changed on disk":
      - heading "Changed on disk" [level=3]
      - paragraph: From the version you opened to the file on disk now.
      - text: "6 unchanged lines Line 7: Line 7 Line 8: Line 8 Line 9: Line 9 Removed, line 10: Line 10 Added, line 10: Changed Line 11: Line 11 Line 12: Line 12 Line 13: Line 13 7 unchanged lines"
  `);
  // What the screen shows: old and new numbers, a marker, and the text.
  const rows = await disk
    .locator('.diff-line')
    .evaluateAll((lines) =>
      lines.map((line) =>
        [...line.children].map((cell) =>
          cell.lastChild?.nodeType === Node.TEXT_NODE
            ? cell.lastChild.textContent
            : cell.textContent,
        ),
      ),
    );
  expect(rows).toEqual([
    ['7', '7', '', 'Line 7'],
    ['8', '8', '', 'Line 8'],
    ['9', '9', '', 'Line 9'],
    ['10', '', '−', 'Line 10'],
    ['', '10', '+', 'Changed'],
    ['11', '11', '', 'Line 11'],
    ['12', '12', '', 'Line 12'],
    ['13', '13', '', 'Line 13'],
  ]);
  await expect(
    region
      .getByRole('group', { name: 'Your changes' })
      .getByText('You have not changed the document.', { exact: true }),
  ).toBeVisible();

  await other.click();
  await expect(region).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toHaveText('Compare with disk');
  // Opening again loads the disk version again.
  await button.click();
  expect(await page.evaluate(() => (window as unknown as ViewPage).loads)).toBe(
    2,
  );
  await page.evaluate(() =>
    (window as unknown as ViewPage).settle({
      disk: ['Same\n', 'Same\n'],
      draft: ['Mine\n', 'Mine\nMore\n'],
    }),
  );
  await expect(
    region.getByText('No changes on disk since you opened the file.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    region.getByRole('group', { name: 'Your changes' }),
  ).toContainText('Added, line 2: More');
});

test('the comparison scrolls in its own focusable region', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#warning-button').click();
  await page.evaluate(
    ([before, after]) =>
      (window as unknown as ViewPage).settle({
        disk: [before, after],
        draft: [before, after],
      }),
    [
      numbered(200),
      numbered(200).replace(/^Line 1(\d)\n/gm, 'New $1\n'),
    ] as const,
  );
  const region = page.getByRole('region', { name: 'Compare with disk' });
  await expect(region.getByRole('group')).toHaveCount(2);
  await expect(region).toHaveAttribute('tabindex', '0');
  const { scrollHeight, clientHeight } = await region.evaluate((node) => ({
    scrollHeight: node.scrollHeight,
    clientHeight: node.clientHeight,
  }));
  expect(scrollHeight).toBeGreaterThan(clientHeight);
  expect(clientHeight).toBeLessThanOrEqual(844 * 0.7);
  await region.focus();
  await page.keyboard.press('End');
  await expect
    .poll(() => region.evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
  // No line makes the page scroll sideways.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test('a failed load shows the error, keeps the region open, and tries again', async ({
  page,
}) => {
  await page.locator('#conflict-button').click();
  const region = page.getByRole('region', { name: 'Compare with disk' });
  await page.evaluate(() =>
    (window as unknown as ViewPage).settle({ error: 'Document not found.' }),
  );
  await expect(region.getByRole('status')).toHaveText(
    'Unable to load the disk version: Document not found. Your draft is kept.',
  );
  await expect(region.getByRole('group')).toHaveCount(0);
  await region.getByRole('button', { name: 'Try again' }).click();
  await expect(region).toBeFocused();
  await expect(region.getByRole('status')).toHaveText(
    'Loading the disk version…',
  );
  await page.evaluate(() =>
    (window as unknown as ViewPage).settle({
      disk: ['Same\n', 'Same\n'],
      draft: ['Same\n', 'Same\n'],
    }),
  );
  await expect(region.getByRole('group')).toHaveCount(2);
  await expect(region.getByRole('status')).toHaveText('');
});

test('a too-large comparison points to Copy draft', async ({ page }) => {
  await page.locator('#warning-button').click();
  await page.evaluate(() =>
    (window as unknown as ViewPage).settle({
      disk: 'too-large',
      draft: ['Same\n', 'Same\n'],
    }),
  );
  const disk = page.getByRole('group', { name: 'Changed on disk' });
  await expect(disk).toContainText(
    'The versions differ in too many places to show here. Copy your draft to compare it in another editor.',
  );
  await disk.getByRole('button', { name: 'Copy draft' }).click();
  expect(
    await page.evaluate(() => (window as unknown as ViewPage).copies),
  ).toBe(1);
});

test('closing drops a comparison that is still loading', async ({ page }) => {
  await page.locator('#warning-button').click();
  await page.evaluate(() => (window as unknown as ViewPage).view.close());
  await page.evaluate(() =>
    (window as unknown as ViewPage).settle({
      disk: ['Old\n', 'New\n'],
      draft: ['Same\n', 'Same\n'],
    }),
  );
  const region = page.locator('#comparison');
  await expect(region).toBeHidden();
  await expect(region.getByRole('group')).toHaveCount(0);
  await expect(page.locator('#warning-button')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});
