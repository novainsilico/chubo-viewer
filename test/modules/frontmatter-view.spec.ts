import { test, expect, type ModulePage } from './fixtures.js';

type ViewModule = typeof import('../../web/frontmatter-view.ts');
type ViewPage = ModulePage & {
  view: ReturnType<ViewModule['createFrontmatterView']>;
};

test.beforeEach(async ({ page }) => {
  await page.evaluate(async () => {
    const { createFrontmatterView } = await (
      window as unknown as ViewPage
    ).importModule<ViewModule>('/web/frontmatter-view.ts');
    const view = createFrontmatterView();
    document.getElementById('editor-host')!.before(view.element);
    (window as unknown as ViewPage).view = view;
  });
});

test('the frontmatter block stays open while its document refreshes and folds for another document', async ({
  page,
}) => {
  const show = (path: string, content: string) =>
    page.evaluate(
      ([path, content]) =>
        (window as unknown as ViewPage).view.show({ path, content }),
      [path, content] as const,
    );
  const summary = page.locator('summary').filter({ hasText: /^Frontmatter/ });
  const source = page.getByRole('region', { name: 'Frontmatter source' });
  await expect(summary).toHaveCount(0);
  await show('a.md', '---\ntitle: A\n---\n# A\n');
  await expect(summary).toHaveAccessibleName('Frontmatter: title');
  await expect(source).toBeHidden();
  await summary.click();
  await show('a.md', '---\ntitle: A\nowner: team\n---\n# A\n');
  await expect(summary).toHaveAccessibleName('Frontmatter: title, owner');
  await expect(source).toBeVisible();
  expect(await source.textContent()).toBe('title: A\nowner: team');
  await show('b.md', '---\ntitle: B\n---\n# B\n');
  await expect(source).toBeHidden();
  await show('c.md', '# No frontmatter\n');
  await expect(summary).toBeHidden();
});

test('the frontmatter block explains saving while editing and shows empty frontmatter', async ({
  page,
}) => {
  const note = page.getByText('Frontmatter is kept unchanged when you save.', {
    exact: true,
  });
  await page.evaluate(() => {
    const { view } = window as unknown as ViewPage;
    view.show({ path: 'empty.md', content: '---\n---\n# Empty\n' });
    view.setEditing(true);
  });
  const summary = page.locator('summary');
  await expect(summary).toHaveAccessibleName('Frontmatter');
  await summary.click();
  await expect(note).toBeVisible();
  await expect(
    page.getByText('The frontmatter is empty.', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Frontmatter source' }),
  ).toBeHidden();
  await page.evaluate(() =>
    (window as unknown as ViewPage).view.setEditing(false),
  );
  await expect(note).toBeHidden();
});

test('the frontmatter summary cuts the keys only when the line is too short', async ({
  page,
}) => {
  const summary = page.locator('summary');
  const whole = () =>
    summary.evaluate((node) => node.scrollWidth <= node.clientWidth);
  const text = 'Frontmatter: name, description, metadata';
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() =>
    (window as unknown as ViewPage).view.show({
      path: 'a.md',
      content:
        '---\nname: a\ndescription: b\nmetadata:\n  type: issue\n---\n# A\n',
    }),
  );
  expect(await summary.textContent()).toBe(text);
  expect(await summary.innerText()).toBe(text);
  expect(await whole()).toBe(true);
  await page.setViewportSize({ width: 300, height: 900 });
  expect(await whole()).toBe(false);
  // With 200% text, the summary wraps instead of cutting the label.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  expect(await whole()).toBe(true);
  expect(await summary.innerText()).toBe(text);
});
