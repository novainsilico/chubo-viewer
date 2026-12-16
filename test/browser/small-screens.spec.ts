import type { Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

// Exercise visible geometry and focus, not the CSS that produces them.
test('stacks folded panels above the document on a phone, in reading and focus order', async ({
  page,
  url,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const heading = page.getByRole('heading', {
    name: 'Getting started',
    exact: true,
  });
  await expect(heading).toBeVisible();
  const panels = [
    /^Documents/,
    /^Preferences$/,
    /^On this page$/,
    /^Frontmatter/,
  ].map((name) => page.locator('summary').filter({ hasText: name }));
  let previous = 0;
  for (const panel of panels) {
    await expect(panel.locator('..')).toHaveJSProperty('open', false);
    const box = (await panel.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(previous);
    previous = box.y + box.height;
  }
  expect(previous).toBeLessThanOrEqual((await heading.boundingBox())!.y);

  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.focus();
  for (const panel of panels) {
    await page.keyboard.press('Tab');
    await expect(panel).toBeFocused();
  }

  await panels[2]!.click();
  const outlineLink = page
    .getByRole('navigation', { name: 'On this page', exact: true })
    .getByRole('link', { name: 'Next steps', exact: true });
  await expect(outlineLink).toBeVisible();
  expect((await outlineLink.boundingBox())!.y).toBeLessThan(
    (await heading.boundingBox())!.y,
  );
});

test('keeps the formatting row out of the small-screen header until editing', async ({
  page,
  url,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const header = page.getByRole('banner').first();
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await expect(edit).toBeEnabled();
  const reading = (await header.boundingBox())!;
  const button = (await edit.boundingBox())!;
  // Only the header padding remains below the actions row.
  expect(reading.y + reading.height - (button.y + button.height)).toBeLessThan(
    16,
  );
  await edit.click();
  const bold = page.getByRole('button', { name: 'Bold' });
  await expect(bold).toBeVisible();
  const editing = (await header.boundingBox())!;
  const boldBox = (await bold.boundingBox())!;
  expect(boldBox.y + boldBox.height).toBeLessThanOrEqual(
    editing.y + editing.height,
  );
  expect(editing.height).toBeGreaterThan(reading.height + 32);
});

test('holds the layout without horizontal scrolling at supported widths and text sizes', async ({
  page,
  url,
}) => {
  for (const width of [320, 390, 768, 1024]) {
    for (const scale of ['100%', '200%']) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await expect(
        page.getByRole('heading', { name: 'Getting started', exact: true }),
      ).toBeVisible();
      await page.evaluate((scale) => {
        document.documentElement.style.fontSize = scale;
        document.querySelectorAll('details').forEach((details) => {
          details.open = true;
        });
      }, scale);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        JSON.stringify({ width, scale }),
      ).toBe(true);
    }
  }
});

test('keeps three columns on wide screens', async ({ page, url }) => {
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url);
    await expect(
      page.getByRole('heading', { name: 'Getting started', exact: true }),
    ).toBeVisible();
    const navigation = (await page
      .getByRole('complementary', { name: 'Folder navigation' })
      .boundingBox())!;
    const main = (await page
      .getByRole('main', { name: 'Document' })
      .boundingBox())!;
    const tools = (await page
      .getByRole('complementary', { name: 'Reading tools' })
      .boundingBox())!;
    expect(navigation.x + navigation.width).toBeLessThanOrEqual(main.x + 1);
    expect(main.x + main.width).toBeLessThanOrEqual(tools.x + 1);
    expect(Math.abs(tools.y - main.y)).toBeLessThan(2);
  }
});

test('keeps the keyboard order equal to the screen order when the layout changes', async ({
  page,
  url,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Getting started', exact: true }),
  ).toBeVisible();
  const shortcuts = page.getByRole('button', { name: /^Keyboard shortcuts/ });
  const summary = (name: RegExp) =>
    page.locator('summary').filter({ hasText: name });
  const frontmatter = summary(/^Frontmatter/);
  const preferences = summary(/^Preferences$/);
  const outline = summary(/^On this page$/);
  // Wide screens: navigation, then the document, then the reading tools.
  const wideOrder = async () => {
    await shortcuts.focus();
    await page.keyboard.press('Tab');
    await expect(frontmatter).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.ProseMirror')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(preferences).toBeFocused();
  };
  await wideOrder();

  // A focused control keeps focus when the layout changes.
  await preferences.click();
  const theme = page.getByLabel('Theme', { exact: true });
  await theme.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => {
      const tools = (await preferences.boundingBox())!;
      const document = (await frontmatter.boundingBox())!;
      return tools.y < document.y;
    })
    .toBe(true);
  await expect(theme).toBeFocused();
  // Small screens: the reading tools come before the document.
  await preferences.click();
  await expect(theme).toBeHidden();
  await preferences.focus();
  await page.keyboard.press('Tab');
  await expect(outline).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(frontmatter).toBeFocused();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(shortcuts).toBeVisible();
  await wideOrder();
});

// The controls of the header row that are on screen, and whether the brand
// shows the whole word "Chūbō".
function headerLayout(page: Page) {
  return page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        '.app-header :is(.brand, #show-outline, #find, #editing-indicator, #copy, #edit, #save, #cancel)',
      ),
    ]
      .filter((node) => node.getBoundingClientRect().width > 1)
      .map((node) => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return { name: node.id || node.className, left, right, top, bottom };
      });
    const brand = document.querySelector<HTMLElement>('.brand')!;
    const word = document.createRange();
    word.selectNodeContents(brand.firstChild!);
    const box = brand.getBoundingClientRect();
    const text = word.getBoundingClientRect();
    return {
      controls,
      brandShown:
        box.width > 0 &&
        text.top >= box.top - 0.5 &&
        text.bottom <= box.bottom + 0.5 &&
        text.right <= box.right + 0.5,
      fontSize: parseFloat(getComputedStyle(document.documentElement).fontSize),
      scrolls: document.documentElement.scrollWidth > innerWidth,
    };
  });
}

test('shows the phone edit state on Save and Discard without overlap', async ({
  page,
  url,
}) => {
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  const brand = page.getByRole('link', { name: /^Chūbō/ });
  const outline = page.getByRole('button', { name: 'On this page' });
  for (const width of [320, 390]) {
    for (const scale of ['100%', '200%']) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await expect(edit).toBeEnabled();
      await page.evaluate((scale) => {
        document.documentElement.style.fontSize = scale;
      }, scale);
      const save = page.getByRole('button', { name: /^Save/ });
      const exit = page.locator('#cancel');
      const widths: Record<string, number> = {};
      for (const state of ['reading', 'editing', 'dirty']) {
        const where = JSON.stringify({ width, scale, state });
        if (state === 'editing') await edit.click();
        if (state === 'dirty') {
          await page.locator('.ProseMirror').focus();
          await page.keyboard.press('Control+End');
          await page.keyboard.type(' draft');
          await expect(save).toHaveAccessibleName('Save, unsaved changes');
          await expect(exit).toHaveAccessibleName('Discard changes');
        } else if (state === 'editing') {
          await expect(save).toHaveAccessibleName('Save');
          await expect(exit).toHaveAccessibleName('Done');
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        const layout = await headerLayout(page);
        expect(layout.scrolls, where).toBe(false);
        // The editing label is for screen readers only on phones.
        expect(
          layout.controls.map(({ name }) => name),
          where,
        ).not.toContain('editing-indicator');
        for (const [index, a] of layout.controls.entries()) {
          expect(a.left, where).toBeGreaterThanOrEqual(0);
          expect(a.right, where).toBeLessThanOrEqual(width);
          for (const b of layout.controls.slice(index + 1)) {
            const apart =
              a.right <= b.left + 0.5 ||
              b.right <= a.left + 0.5 ||
              a.bottom <= b.top + 0.5 ||
              b.bottom <= a.top + 0.5;
            expect(apart, `${where} ${a.name} / ${b.name}`).toBe(true);
          }
        }
        // "Chūbō" shows whole on phones at the default text size, except in
        // the edit row of the narrowest phones. A hidden brand never takes
        // the focus.
        const brandExpected =
          scale === '100%' && (state === 'reading' || width === 390);
        expect(layout.brandShown, where).toBe(brandExpected);
        await page.locator('.skip-link').focus();
        await page.keyboard.press('Tab');
        if (brandExpected) await expect(brand, where).toBeFocused();
        else {
          await expect(brand, where).toHaveCount(0);
          expect(
            await page.evaluate(() =>
              document.activeElement?.closest('.brand'),
            ),
            where,
          ).toBeNull();
        }
        if (state === 'reading') await expect(outline, where).toBeVisible();
        if (state !== 'reading') {
          const box = (await save.boundingBox())!;
          widths[`save-${state}`] = box.width / layout.fontSize;
          widths[`exit-${state}`] =
            (await exit.boundingBox())!.width / layout.fontSize;
        }
      }
      // The dot widens Save. "Discard" stays short; "Done" is shorter.
      expect(widths['save-dirty']).toBeGreaterThan(
        widths['save-editing']! + 0.5,
      );
      expect(widths['exit-editing']).toBeLessThan(widths['exit-dirty']!);
      expect(widths['exit-dirty']).toBeLessThan(6);
    }
  }

  // Wider screens keep the label next to Save and the full exit text.
  await page.setViewportSize({ width: 768, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeVisible();
  expect(
    (await page.locator('#cancel').boundingBox())!.width /
      (await headerLayout(page)).fontSize,
  ).toBeGreaterThan(8);
  const layout = await headerLayout(page);
  expect(layout.brandShown).toBe(true);
  expect(layout.controls.map(({ name }) => name)).toContain(
    'editing-indicator',
  );
});

test('shows a save on the phone header for a few seconds without overlap', async ({
  page,
  url,
}) => {
  await page.clock.install({ time: new Date('2026-10-25T14:02:00Z') });
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  const save = page.getByRole('button', { name: /^Save/ });
  const label = page.locator('#editing-indicator');
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(url);
    await expect(edit).toBeEnabled();
    await page.clock.pauseAt(
      new Date(`2026-10-25T14:0${width === 320 ? 3 : 5}:00Z`),
    );
    await edit.click();
    await page.locator('.ProseMirror').focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' draft');
    await page.clock.runFor(300);
    await expect(save).toHaveAccessibleName('Save, unsaved changes');
    const dirtyWidth = (await save.boundingBox())!.width;
    await page.keyboard.press('Control+s');
    await expect(label).toHaveText(/^Saved at /);
    // The dot clears, and the label shows in the row without overlap, in
    // place of the brand.
    await expect(save).toHaveAccessibleName('Save');
    expect((await save.boundingBox())!.width).toBeLessThan(dirtyWidth - 8);
    await page.evaluate(() => window.scrollTo(0, 0));
    let layout = await headerLayout(page);
    const where = JSON.stringify({ width });
    expect(
      layout.controls.map(({ name }) => name),
      where,
    ).toContain('editing-indicator');
    for (const [index, a] of layout.controls.entries()) {
      expect(a.left, where).toBeGreaterThanOrEqual(0);
      expect(a.right, where).toBeLessThanOrEqual(width);
      for (const b of layout.controls.slice(index + 1)) {
        const apart =
          a.right <= b.left + 0.5 ||
          b.right <= a.left + 0.5 ||
          a.bottom <= b.top + 0.5 ||
          b.bottom <= a.top + 0.5;
        expect(apart, `${where} ${a.name} / ${b.name}`).toBe(true);
      }
    }
    expect(layout.brandShown, where).toBe(false);
    expect(layout.scrolls, where).toBe(false);
    // After a few seconds, the label is for screen readers again, and the
    // brand comes back where it fits.
    await page.clock.runFor(4100);
    await expect(label).toHaveText('Editing');
    layout = await headerLayout(page);
    expect(
      layout.controls.map(({ name }) => name),
      where,
    ).not.toContain('editing-indicator');
    expect(layout.brandShown, where).toBe(width === 390);
  }
});

test('opens the outline from the header of a scrolled phone page', async ({
  page,
  url,
  folder,
}) => {
  const section = 'A paragraph of the section.\n\n'.repeat(12);
  await writeFile(
    join(folder, 'README.md'),
    `# Overview\n\n${section}## Methods\n\n${section}## Results\n\n${section}## Appendix\n\nShort.\n`,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const button = page.getByRole('button', { name: 'On this page' });
  const sheet = page.getByRole('dialog', { name: 'On this page' });
  await expect(
    page.getByRole('heading', { name: 'Overview', exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(button).toBeInViewport();
  await expect(page.locator('#outline a[aria-current]')).toHaveText('Appendix');
  const scroll = () => page.evaluate(() => window.scrollY);
  const bottom = await scroll();

  // The sheet opens on the section being read, without moving the page, and
  // a heading closes it.
  await button.click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Appendix' })).toBeFocused();
  expect(await scroll()).toBe(bottom);
  await sheet.getByRole('link', { name: 'Methods', exact: true }).click();
  await expect(sheet).toBeHidden();
  const methods = page.getByRole('heading', { name: 'Methods', exact: true });
  await expect(methods).toBeFocused();
  await expect(methods).toBeInViewport();
  await expect(page).toHaveURL(/#methods$/);

  // Escape and the close button return the focus to the header button, and
  // the page stays at the heading.
  const reading = await scroll();
  await button.click();
  await expect(sheet.getByRole('link', { name: 'Methods' })).toHaveAttribute(
    'aria-current',
    'location',
  );
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(button).toBeFocused();
  expect(await scroll()).toBe(reading);

  // The outline panel above the document stays, and wide screens show the
  // outline in its rail instead of the header button.
  await expect(
    page.locator('summary').filter({ hasText: /^On this page$/ }),
  ).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(button).toBeHidden();
});
