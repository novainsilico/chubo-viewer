import type { Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

const selectedText = 'Format this paragraph.';
const untouchedText = 'Keep this neighboring paragraph intact.';
const initial = `# Toolbar insertion\n\n${selectedText}\n\n${untouchedText}\n`;

type InsertionCase = {
  label: string;
  selector: string;
  markdown: RegExp;
  insert?: boolean;
};

const cases: InsertionCase[] = [
  {
    label: 'Heading',
    selector: 'h2',
    markdown: /^## Format this paragraph\.$/m,
  },
  {
    label: 'Bold',
    selector: 'p > strong',
    markdown: /\*\*Format this paragraph\.\*\*/,
  },
  {
    label: 'Italic',
    selector: 'p > em',
    markdown: /(?:\*Format this paragraph\.\*|_Format this paragraph\._)/,
  },
  {
    label: 'Bullet list',
    selector: 'ul > li',
    markdown: /^\s*[-*+] Format this paragraph\.$/m,
  },
  {
    label: 'Numbered list',
    selector: 'ol > li',
    markdown: /^\s*1[.)] Format this paragraph\.$/m,
  },
  {
    label: 'Task list',
    selector: 'ul > li',
    markdown: /^\s*[-*+] \[ \] Format this paragraph\.$/m,
  },
  {
    label: 'Code block',
    selector: 'pre > code',
    markdown: /```[^\n]*\nFormat this paragraph\.\n```/,
  },
  {
    label: 'Table',
    selector: 'table',
    markdown: /^\|[ :|-]+\|$/m,
    insert: true,
  },
  {
    label: 'Math',
    selector: 'div.math-component',
    markdown: /\$\$\n+x\^2\n+\$\$/,
    insert: true,
  },
  {
    label: 'Inline math',
    selector: 'p > span.math-component',
    markdown: /Format this paragraph\.\$x\^2\$/,
    insert: true,
  },
  {
    label: 'Diagram',
    selector: '.mermaid-component',
    markdown: /```mermaid\ngraph TD\n\s*A --> B\n```/,
    insert: true,
  },
];

async function selectParagraph(page: Page, collapse = false) {
  const paragraph = page
    .locator('.ProseMirror p')
    .filter({ hasText: selectedText });
  await expect(paragraph).toHaveText(selectedText);
  await paragraph.evaluate((node, atEnd) => {
    const editor = node.closest<HTMLElement>('.ProseMirror');
    if (!editor) throw new Error('Document editor is missing');
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    if (atEnd) range.collapse(false);
    const selection = window.getSelection();
    if (!selection) throw new Error('Browser selection is unavailable');
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  }, collapse);
}

async function insert(page: Page, label: string) {
  const button = page
    .locator('#toolbar')
    .getByRole('button', { name: label, exact: true });
  if (!(await button.isVisible()))
    await page.locator('#toolbar summary').click();
  await button.click();
}

async function assertRendered(page: Page, item: InsertionCase) {
  const editor = page.locator('.ProseMirror');
  const node = editor.locator(item.selector);
  await expect(node).toHaveCount(1);
  await expect(node).toBeVisible();
  await expect(editor).toContainText(selectedText);
  await expect(
    editor.locator('p').filter({ hasText: untouchedText }),
  ).toHaveText(untouchedText);
  await expect(editor.locator('h1')).toHaveText('Toolbar insertion');
  if (!item.insert) await expect(node).toHaveText(selectedText);
  if (item.label === 'Table') {
    expect(await node.locator('th').count()).toBeGreaterThan(0);
    expect(await node.locator('tr').count()).toBeGreaterThan(1);
  }
  if (item.label === 'Math' || item.label === 'Inline math') {
    await expect(node.locator('.katex')).toBeVisible();
    await expect(
      node.locator('annotation[encoding="application/x-tex"]'),
    ).toHaveText('x^2');
    await expect(node.locator('.katex-display')).toHaveCount(
      item.label === 'Math' ? 1 : 0,
    );
  }
  if (item.label === 'Diagram') {
    await expect(node.locator('svg')).toBeVisible();
    await expect(node.locator('svg .node')).toHaveCount(2);
    await expect(node.locator('svg')).toContainText('A');
    await expect(node.locator('svg')).toContainText('B');
    await expect(node.locator('svg .flowchart-link')).toHaveCount(1);
  }
}

for (const item of cases) {
  test(`toolbar ${item.label} renders, saves, and reloads`, async ({
    page,
    url,
    folder,
  }) => {
    const path = join(folder, 'README.md');
    await writeFile(path, initial);
    await page.goto(url);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    // Formatting wraps a selection; inserted components use a caret so no text is replaced.
    await selectParagraph(page, item.insert ?? false);
    await insert(page, item.label);
    await assertRendered(page, item);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => readFile(path, 'utf8')).toMatch(item.markdown);
    const saved = await readFile(path, 'utf8');
    expect(saved).toContain(selectedText);
    expect(saved).toContain(untouchedText);
    expect(saved).toContain('# Toolbar insertion');
    await page.reload();
    await assertRendered(page, item);
    expect(await readFile(path, 'utf8')).toBe(saved);
  });
}

test('toolbar formatting supports undo and redo before saving', async ({
  page,
  url,
  folder,
}) => {
  const path = join(folder, 'README.md');
  await writeFile(path, initial);
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await selectParagraph(page);
  await insert(page, 'Bold');
  const editor = page.locator('.ProseMirror');
  await expect(editor.locator('strong')).toHaveText(selectedText);
  await editor.press('ControlOrMeta+z');
  await expect(editor.locator('strong')).toHaveCount(0);
  await expect(
    editor.locator('p').filter({ hasText: selectedText }),
  ).toHaveText(selectedText);
  await editor.press('ControlOrMeta+Shift+z');
  await expect(editor.locator('strong')).toHaveText(selectedText);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(path, 'utf8'))
    .toContain(`**${selectedText}**`);
  expect(await readFile(path, 'utf8')).toContain(untouchedText);
  await page.reload();
  await expect(editor.locator('strong')).toHaveText(selectedText);
  await expect(editor).toContainText(untouchedText);
});

test('the Insert menu groups its commands and shows their shortcuts', async ({
  page,
  url,
}) => {
  const groups: [string, [string, string][]][] = [
    [
      'Lists',
      [
        ['Bullet list', 'Ctrl+Alt+8'],
        ['Numbered list', 'Ctrl+Alt+7'],
        ['Task list', ''],
      ],
    ],
    [
      'Blocks',
      [
        ['Code block', 'Ctrl+Alt+C'],
        ['Table', ''],
      ],
    ],
    [
      'Math and diagrams',
      [
        ['Math', ''],
        ['Inline math', ''],
        ['Diagram', ''],
      ],
    ],
    ['Media', [['Image', '']]],
  ];
  const expectMenu = async (expected: typeof groups) => {
    const menu = page.locator('#toolbar .toolbar-popover');
    const shown = menu.getByRole('group');
    await expect(shown).toHaveCount(expected.length);
    for (const [index, [name, items]] of expected.entries()) {
      const group = shown.nth(index);
      await expect(group).toHaveAccessibleName(name);
      const buttons = group.getByRole('button');
      await expect(buttons).toHaveCount(items.length);
      for (const [position, [label, keys]] of items.entries()) {
        const button = buttons.nth(position);
        await expect(button).toHaveAccessibleName(label);
        await expect(button).toBeVisible();
        const key = button.locator('kbd');
        if (!keys) {
          await expect(key).toHaveCount(0);
          continue;
        }
        // The key uses the notation of the tooltips, at the end of the row.
        await expect(key).toHaveText(keys);
        await expect(button).toHaveAttribute('title', `${label} (${keys})`);
        const row = (await button.boundingBox())!;
        const text = (await button
          .getByText(label, { exact: true })
          .boundingBox())!;
        const box = (await key.boundingBox())!;
        expect(box.x).toBeGreaterThan(text.x + text.width);
        const inset = await button.evaluate((node) => {
          const style = getComputedStyle(node);
          return (
            parseFloat(style.paddingInlineEnd) +
            parseFloat(style.borderInlineEndWidth)
          );
        });
        expect(row.x + row.width - (box.x + box.width)).toBeLessThan(
          inset + 0.5,
        );
      }
    }
  };
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#toolbar summary').click();
  await expectMenu(groups);

  // When the toolbar row is too narrow, the menu also takes the formatting
  // commands, in a first group.
  await page.locator('#toolbar summary').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await expect(page.locator('#toolbar > [data-command="heading"]')).toHaveCount(
    0,
  );
  await page.locator('#toolbar summary').click();
  await expectMenu([
    [
      'Formatting',
      [
        ['Heading', 'Ctrl+Alt+2'],
        ['Italic', 'Ctrl+I'],
        ['Link', ''],
      ],
    ],
    ...groups,
  ]);
});
