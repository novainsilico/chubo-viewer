import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test('keeps navigation and outline in place while reading a long document', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Reading room\n\n' +
      'A long document should scroll without losing navigation.\n\n'.repeat(80),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Reading room', exact: true }),
  ).toBeVisible();
  const sidebar = await page.locator('.sidebar').boundingBox();
  const support = await page.locator('.support').boundingBox();
  await page.mouse.move(800, 600);
  await page.mouse.wheel(0, 900);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(500);
  const afterSidebar = await page.locator('.sidebar').boundingBox();
  const afterSupport = await page.locator('.support').boundingBox();
  expect(Math.abs(afterSidebar!.y - sidebar!.y)).toBeLessThan(2);
  expect(Math.abs(afterSupport!.y - support!.y)).toBeLessThan(2);
});

test('keeps the reading position when a header control takes the focus', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Reading room\n\n' + 'A long paragraph to scroll past.\n\n'.repeat(80),
  );
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(url);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const controls = page.locator('.app-header').locator('a, button, summary');
    for (const position of ['middle', 'bottom']) {
      for (const control of await controls.all()) {
        if (!(await control.isVisible())) continue;
        const before = await page.evaluate((position) => {
          (document.activeElement as HTMLElement | null)?.blur();
          window.scrollTo(
            0,
            position === 'bottom' ? document.body.scrollHeight : 900,
          );
          return window.scrollY;
        }, position);
        // Keyboard focus and focus restoration both take this path.
        await control.evaluate((node: HTMLElement) => node.focus());
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        expect(
          await page.evaluate(() => window.scrollY),
          `${width} ${position} ${await control.evaluate((node) => node.outerHTML.slice(0, 60))}`,
        ).toBe(before);
      }
    }
  }
});

test('scrolls a long sidebar without moving the document', async ({
  page,
  url,
  folder,
}) => {
  await Promise.all(
    Array.from({ length: 70 }, (_, index) =>
      writeFile(
        join(folder, `note-${String(index).padStart(2, '0')}.md`),
        '# Note\n',
      ),
    ),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await expect(
    page.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeVisible();
  await page.mouse.move(100, 500);
  await page.mouse.wheel(0, 600);
  await expect
    .poll(() => page.locator('.sidebar').evaluate((node) => node.scrollTop))
    .toBeGreaterThan(300);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('keeps insert commands inside a short viewport', async ({ page, url }) => {
  await page.setViewportSize({ width: 320, height: 500 });
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#toolbar summary').click();
  await expect
    .poll(async () => {
      const bounds = await page.locator('.toolbar-popover').boundingBox();
      const header = await page.locator('.app-header').boundingBox();
      return Boolean(
        bounds &&
        header &&
        bounds.y >= header.y + header.height &&
        bounds.y + bounds.height <= 500,
      );
    })
    .toBe(true);
});

test('keeps the editing cue visible at the end of a long document', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Long notes\n\n' + 'Read and edit in place.\n\n'.repeat(100),
  );
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.keyboard.press('Control+End');
  await expect(page.locator('#editing-indicator')).toBeInViewport();
});

test('can disable character shortcuts without disabling the file finder shortcut', async ({
  page,
  url,
}) => {
  await page.goto(url);
  await page.getByText('Preferences', { exact: true }).click();
  await page
    .getByRole('checkbox', { name: 'Single-key shortcuts', exact: true })
    .uncheck();
  await page.locator('#document').focus();
  await page.keyboard.press('e');
  await expect(page.locator('.ProseMirror')).toHaveAttribute(
    'contenteditable',
    'false',
  );
  await page.keyboard.press('Control+k');
  await expect(
    page.getByRole('dialog', { name: 'Find a document', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByText('Preferences', { exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Single-key shortcuts', exact: true }),
  ).not.toBeChecked();
});

test('offers keyboard reading actions without stealing typed text', async ({
  page,
  url,
}) => {
  await page.goto(url);
  await page.locator('#document').focus();
  await page.keyboard.press('/');
  await expect(
    page.getByRole('dialog', { name: 'Find a document', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('e');
  await expect(page.locator('.ProseMirror')).toHaveAttribute(
    'contenteditable',
    'true',
  );
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' e / ? literal text');
  await expect(page.locator('.ProseMirror')).toContainText(
    'e / ? literal text',
  );
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.keyboard.press('Control+s');
  // Saving keeps editing: the shortcut keys still type.
  await expect(page.locator('#editing-indicator')).toHaveText(/^Saved at /);
  await page.keyboard.type(' ?');
  await expect(page.locator('.ProseMirror')).toContainText('literal text ?');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Discard your changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await page.getByRole('button', { name: 'Edit', exact: true }).focus();
  await page.keyboard.press('?');
  await expect(
    page.getByRole('dialog', { name: 'Keyboard shortcuts', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeFocused();
});

test('shows formatting shortcuts in tooltips and in the shortcuts dialog', async ({
  page,
  url,
}) => {
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const bold = page.getByRole('button', { name: 'Bold', exact: true });
  await expect(bold).toHaveAttribute('title', 'Bold (Ctrl+B)');
  await expect(bold).toHaveAttribute('aria-keyshortcuts', 'Control+B');
  await expect(
    page.getByRole('button', { name: 'Heading', exact: true }),
  ).toHaveAttribute('title', 'Heading (Ctrl+Alt+2)');
  await expect(
    page.getByRole('button', { name: 'Link', exact: true }),
  ).toHaveAttribute('title', 'Link');
  await page.locator('.ProseMirror p').first().click();
  await page.keyboard.press('Control+b');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(
    dialog.getByRole('heading', { name: 'Formatting while editing' }),
  ).toBeVisible();
  // The dialog uses the notation of the tooltips.
  await expect(dialog.getByRole('definition')).toContainText([
    'Ctrl+K or /',
    'E',
    'Ctrl+S',
    'Esc',
    'Esc',
    '',
    '?',
    'Ctrl+B',
    'Ctrl+I',
    'Ctrl+E',
    'Ctrl+Alt+1 to Ctrl+Alt+6',
    'Ctrl+Alt+8',
    'Ctrl+Alt+7',
    'Ctrl+Alt+C',
    'Ctrl+Shift+B',
  ]);
  await expect(page.locator('body')).not.toContainText('⌘');
  await expect(
    page.getByRole('button', { name: 'Find a document', exact: true }),
  ).toHaveAttribute('title', 'Find a document (Ctrl+K)');
});

test('navigates folders with arrows and keeps advanced formatting folded', async ({
  page,
  url,
  folder,
}) => {
  await mkdir(join(folder, 'guides'));
  await writeFile(join(folder, 'guides', 'setup.md'), '# Setup\n');
  await page.goto(url);
  const folderToggle = page
    .getByRole('navigation', { name: 'Documents', exact: true })
    .locator('summary')
    .first();
  await folderToggle.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByRole('link', { name: 'setup.md', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Setup', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('e');
  await expect(
    page.getByRole('button', { name: 'Bold', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Math', exact: true }),
  ).not.toBeVisible();
  await page.locator('#toolbar summary').focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Math', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: 'Math', exact: true }),
  ).not.toBeVisible();
});

test('leaves the document still after an edit while the outline updates', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    "# Before\n\nType here.\n\n## What's next?\n\nMore text.\n",
  );
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror p').first().click();
  await page.keyboard.type('x');
  await expect(
    page.locator('#outline').getByRole('link', { name: "What's next?" }),
  ).toBeVisible();
  // The outline rebuilds 150ms after a change; any later DOM change is a redraw loop.
  const changes = await page.locator('.ProseMirror').evaluate(
    (editor) =>
      new Promise<number>((resolve) => {
        setTimeout(() => {
          let count = 0;
          const observer = new MutationObserver((records) => {
            count += records.length;
          });
          observer.observe(editor, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
          setTimeout(() => {
            observer.disconnect();
            resolve(count);
          }, 1000);
        }, 500);
      }),
  );
  expect(changes).toBe(0);
});

test('marks the section being read in the outline', async ({
  page,
  url,
  folder,
}) => {
  const section = 'A paragraph of the section.\n\n'.repeat(14);
  await writeFile(
    join(folder, 'README.md'),
    `# Overview\n\n${section}## Methods\n\n${section}## Results\n\n${section}## Notes\n\nShort.\n\n## Appendix\n\nShort.\n`,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  const outline = page.getByRole('navigation', { name: 'On this page' });
  const current = outline.locator('a[aria-current="location"]');
  await expect(current).toHaveText('Overview');

  // The heading nearest the top of the window marks its section.
  await page
    .getByRole('heading', { name: 'Results', exact: true })
    .evaluate((heading) =>
      window.scrollBy(0, heading.getBoundingClientRect().top - 90),
    );
  await expect(current).toHaveText('Results');
  await expect(current).toHaveCount(1);

  // At the end of the page, the last heading in view marks its section.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(current).toHaveText('Appendix');

  // A jump marks its heading, even when the page cannot scroll to it.
  await outline.getByRole('link', { name: 'Notes', exact: true }).click();
  await expect(current).toHaveText('Notes');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(current).toHaveText('Overview');
});
