import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

const explainer = (text: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Explainer page</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<h1 id="top">${text}</h1>
<button id="toggle" type="button" onclick="this.textContent = 'Clicked'">Click me</button>
<p><a id="back" href="../guide.md#next-steps">Back to the guide</a></p>
<p><a id="second" href="second.html">The second page</a></p>
<p style="height: 2000px">Tall</p>
<h2 id="part">A part</h2>
</body>
</html>
`;

async function pages(folder: string) {
  await mkdir(join(folder, 'assets'));
  await writeFile(
    join(folder, 'guide.md'),
    '# Guide\n\nSee [the explainer](assets/explainer.html).\n\n## Next steps\n\nMore.\n',
  );
  await writeFile(join(folder, 'assets', 'explainer.html'), explainer('Hello'));
  await writeFile(
    join(folder, 'assets', 'style.css'),
    'h1 { color: rgb(1, 2, 3); }',
  );
  await writeFile(
    join(folder, 'assets', 'second.html'),
    '<!doctype html><title>Second page</title><h1>Second</h1>',
  );
}

test('opens a page from a Markdown link inside the viewer and follows its links', async ({
  page,
  url,
  folder,
}) => {
  await pages(folder);
  await page.goto(`${url}/?path=guide.md`);
  await page.getByRole('link', { name: 'the explainer' }).click();
  await expect(page).toHaveURL(/\?path=assets%2Fexplainer\.html$/);
  await expect(page).toHaveTitle('Explainer page · Chūbō Viewer');
  const frame = page.frameLocator('iframe.page-frame');
  await expect(frame.getByRole('heading', { name: 'Hello' })).toBeVisible();
  // The page runs its script and loads its sibling stylesheet.
  await frame.getByRole('button', { name: 'Click me' }).click();
  await expect(frame.getByRole('button', { name: 'Clicked' })).toBeVisible();
  await expect(frame.getByRole('heading', { name: 'Hello' })).toHaveCSS(
    'color',
    'rgb(1, 2, 3)',
  );
  // The header offers Copy and Open in a new tab, and no Edit.
  await expect(page.getByRole('button', { name: 'Edit' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeEnabled();
  await expect(
    page.getByRole('link', { name: 'Open in a new tab' }),
  ).toHaveAttribute('href', '/raw/assets/explainer.html');
  // The tree lists the page and marks it.
  const navigation = page.getByRole('navigation', { name: /documents/i });
  await expect(
    navigation.getByRole('link', { name: 'explainer.html' }),
  ).toHaveAttribute('aria-current', 'page');
  // A link to another page navigates the frame and the viewer URL follows.
  await frame.getByRole('link', { name: 'The second page' }).click();
  await expect(page).toHaveURL(/\?path=assets%2Fsecond\.html$/);
  await expect(page).toHaveTitle('Second page · Chūbō Viewer');
  // A link to a Markdown document opens it in the viewer.
  await page.goBack();
  await expect(page).toHaveURL(/\?path=assets%2Fexplainer\.html$/);
  await frame.getByRole('link', { name: 'Back to the guide' }).click();
  await expect(page).toHaveURL(/\?path=guide\.md#next-steps$/);
  await expect(page.getByRole('heading', { name: 'Guide' })).toBeVisible();
  await expect(page.locator('iframe.page-frame')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
  // Back returns to the page.
  await page.goBack();
  await expect(page).toHaveURL(/\?path=assets%2Fexplainer\.html$/);
  await expect(frame.getByRole('heading', { name: 'Hello' })).toBeVisible();
});

test('passes the hash, forwards shortcuts, finds pages, and reloads a changed page', async ({
  page,
  url,
  folder,
}) => {
  await pages(folder);
  await page.goto(`${url}/?path=assets%2Fexplainer.html#part`);
  const frame = page.frameLocator('iframe.page-frame');
  await expect(frame.getByRole('heading', { name: 'A part' })).toBeVisible();
  await expect
    .poll(async () => {
      const inner = page
        .frames()
        .find((candidate) => candidate.url().includes('/raw/assets/'));
      return inner
        ? await inner.evaluate(() => [location.hash, scrollY > 100])
        : null;
    })
    .toEqual(['#part', true]);
  // The finder shortcut works while the frame has the focus.
  await frame.locator('body').click();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Find a document' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('searchbox').fill('second');
  await expect(
    dialog.getByRole('link', { name: 'assets/second.html' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // A change on disk reloads the frame.
  await writeFile(
    join(folder, 'assets', 'explainer.html'),
    explainer('Updated'),
  );
  await expect(frame.getByRole('heading', { name: 'Updated' })).toBeVisible({
    timeout: 10_000,
  });
  // The welcome screen names pages too, and the tree shows the page icon.
  await expect(
    page
      .getByRole('navigation', { name: /documents/i })
      .locator('a[data-kind="page"]'),
  ).toHaveCount(2);
});
