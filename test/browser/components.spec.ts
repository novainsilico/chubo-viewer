import type { Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

async function insert(page: Page, label: string) {
  const button = page
    .locator('#toolbar')
    .getByRole('button', { name: label, exact: true });
  if (!(await button.isVisible()))
    await page.locator('#toolbar summary').click();
  await button.click();
}

const insertions = [
  {
    label: 'Math',
    name: 'Math source',
    typed: ' + y',
    source: 'x^2 + y',
  },
  {
    label: 'Inline math',
    name: 'Math source',
    typed: ' + y',
    source: 'x^2 + y',
  },
  {
    label: 'Diagram',
    name: 'Diagram source (Mermaid)',
    typed: '\n  B --> C',
    source: 'graph TD\n  A --> B\n  B --> C',
  },
];

for (const item of insertions) {
  test(`toolbar ${item.label} opens its source so typing edits the component`, async ({
    page,
    url,
    folder,
  }) => {
    await writeFile(
      join(folder, 'README.md'),
      '# Insert here\n\nFirst paragraph.\n\nLast paragraph.\n',
    );
    await page.goto(url);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.ProseMirror p').first().click();
    await insert(page, item.label);
    const source = page.getByRole('textbox', {
      name: item.name,
      exact: true,
    });
    await expect(source).toBeVisible();
    await expect(source).toBeFocused();
    await page.keyboard.type(item.typed);
    await expect(source).toHaveValue(item.source);
    const prose = await page.locator('.ProseMirror').evaluate((editor) => {
      const copy = editor.cloneNode(true) as HTMLElement;
      copy
        .querySelectorAll('.document-component')
        .forEach((component) => component.remove());
      return copy.textContent;
    });
    expect(prose).not.toContain(item.typed.trim());
  });
}

test('keeps an open component draft while headings surround it', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Before\n\n$$\nx^2\n$$\n\n## After\n',
  );
  await page.goto(url);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByRole('group', { name: 'Math component', exact: true })
    .click();
  const source = page.getByRole('textbox', {
    name: 'Math source',
    exact: true,
  });
  await expect(source).toBeFocused();
  await page.keyboard.press('Backspace');
  // Give the outline time to rebuild after the preview changes.
  await page.waitForTimeout(1000);
  await expect(source).toBeVisible();
  await expect(source).toBeFocused();
  await expect(source).toHaveValue('x^');
});

test('renders and edits math and diagrams offline in the same document surface', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Technical notes\n\nInline $x_1 + y_2$ math.\n\n$$\n\\frac{a_1}{b_2} + x^2\n$$\n\n```mermaid\ngraph TD\n  A --> B\n```\n',
  );
  const remote: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(url) && !request.url().startsWith('data:'))
      remote.push(request.url());
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.goto(url);
  await expect(page.locator('.katex').first()).toBeVisible();
  await expect(
    page
      .getByRole('group', { name: 'Diagram component', exact: true })
      .locator('svg'),
  ).toBeVisible();
  expect(remote).toEqual([]);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByRole('group', { name: 'Math component', exact: true })
    .nth(1)
    .click();
  const source = page.getByRole('textbox', {
    name: 'Math source',
    exact: true,
  });
  await expect(source).toBeVisible();
  await source.fill('z^3');
  await page.getByRole('button', { name: 'Apply math', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'README.md'), 'utf8'))
    .toContain('z^3');
  const saved = await readFile(join(folder, 'README.md'), 'utf8');
  expect(saved).toContain('x_1 + y_2');
  expect(saved).toContain('graph TD');
});

test('keeps malformed component errors local and lets authors repair their source', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'README.md'),
    '# Repair notes\n\n$$\nx^\n$$\n\n```mermaid\nnot a supported diagram\n```\n\nThe rest is readable.\n',
  );
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Repair notes', exact: true }),
  ).toBeVisible();
  // Each error names the problem in plain words, then the way to fix it.
  const formula = page.getByRole('group', {
    name: 'Math component',
    exact: true,
  });
  await expect(formula.locator('.component-error-summary')).toHaveText(
    'The formula has a syntax error near character 2. Edit the source to fix it.',
  );
  await expect(formula).not.toContainText('KaTeX parse error');
  const component = page.getByRole('group', {
    name: 'Diagram component',
    exact: true,
  });
  const summary = component.locator('.component-error-summary');
  await expect(summary).toHaveText(
    'The diagram does not start with a known diagram type, such as graph TD. Edit the source to fix it.',
  );
  await expect(page.locator('.ProseMirror')).toContainText(
    'The rest is readable.',
  );
  // The parser text waits behind a disclosure.
  const details = component.locator('.component-error-details pre');
  await expect(details).toBeHidden();
  await component.getByText('Show details', { exact: true }).click();
  await expect(details).toHaveText(
    'No diagram type detected matching given configuration for text: not a supported diagram',
  );
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await component.focus();
  await component.press('Enter');
  const source = page.getByRole('textbox', {
    name: 'Diagram source (Mermaid)',
    exact: true,
  });
  await expect(source).toBeFocused();
  await source.fill('graph TD\n A --> B');
  await expect(summary).toBeHidden();
  await source.fill('graph TD\n A --> B\n B --> C[');
  await expect(summary).toHaveText(
    'Line 3 of the diagram has a syntax error. The document keeps the earlier diagram.',
  );
  await expect(details).toContainText('Parse error on line 4:');
  await source.fill('graph TD\n A --> B');
  await page
    .getByRole('button', { name: 'Apply diagram', exact: true })
    .click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(join(folder, 'README.md'), 'utf8'))
    .toContain('A --> B');
});

test('loads README and a page with components without console errors', async ({
  page,
  url,
  folder,
}) => {
  await writeFile(
    join(folder, 'components.md'),
    '# Components\n\nInline $x_1$ math.\n\n$$\n\\frac{\\sqrt{\\pi}}{2}\n$$\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n- [x] Done task\n- [ ] Open task\n',
  );
  const messages: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning')
      messages.push(`${message.type()}: ${message.text().slice(0, 160)}`);
  });
  page.on('pageerror', (error) => messages.push(`error: ${error.message}`));
  await page.goto(url);
  await expect(
    page.getByRole('heading', { name: 'Getting started', exact: true }),
  ).toBeVisible();
  await page.goto(`${url}/?path=components.md`);
  await expect(page.locator('.mermaid-component svg')).toBeVisible();
  await expect(page.locator('.katex').first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.ProseMirror p').first().click();
  await page.keyboard.type(' typed');
  await expect(page.locator('.ProseMirror p').first()).toContainText('typed');
  expect(messages).toEqual([]);
  const icon = page.locator('link[rel="icon"]');
  await expect(icon).toHaveCount(1);
  const response = await page.request.get(
    new URL((await icon.getAttribute('href')) ?? '', url).href,
  );
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/svg+xml');
});
