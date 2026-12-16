import { test, expect, type ModulePage } from './fixtures.js';
import type { Page } from '@playwright/test';

type EditorModule = typeof import('../../web/editor.ts');
type Harness = ModulePage & {
  editor: Awaited<ReturnType<EditorModule['createDocumentEditor']>>;
};

async function setup(page: Page, content: string, editable = false) {
  await page.evaluate(
    async ({ content, editable }) => {
      const w = window as unknown as Harness;
      const { createDocumentEditor } =
        await w.importModule<EditorModule>('/web/editor.ts');
      w.editor = await createDocumentEditor(
        document.getElementById('editor-host')!,
        content,
      );
      w.editor.setEditable(editable);
    },
    { content, editable },
  );
}

// Counts the pixels in the middle of a diagram node whose color differs from
// the node fill. An empty node box has none; a painted label has many.
async function labelPixels(page: Page, node: ReturnType<Page['locator']>) {
  await node.scrollIntoViewIfNeeded();
  const box = await node.boundingBox();
  if (!box) throw new Error('The diagram node has no box');
  const png = await page.screenshot({
    clip: {
      x: box.x + box.width / 4,
      y: box.y + box.height / 4,
      width: box.width / 2,
      height: box.height / 2,
    },
  });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const counts = new Map<number, number>();
    for (let index = 0; index < pixels.length; index += 4) {
      const color =
        (pixels[index]! << 16) | (pixels[index + 1]! << 8) | pixels[index + 2]!;
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
    const fill = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
    let ink = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const distance = Math.max(
        Math.abs(pixels[index]! - ((fill >> 16) & 255)),
        Math.abs(pixels[index + 1]! - ((fill >> 8) & 255)),
        Math.abs(pixels[index + 2]! - (fill & 255)),
      );
      if (distance > 64) ink++;
    }
    return ink;
  }, png.toString('base64'));
}

const diagram = '# Diagram\n\n```mermaid\ngraph TD\n  A --> B\n```\n';

for (const mode of ['reading', 'editing'] as const) {
  test(`diagram node labels are painted in ${mode} mode`, async ({ page }) => {
    await setup(page, diagram, mode === 'editing');
    const component = page.getByRole('group', { name: 'Diagram component' });
    if (mode === 'editing') {
      await component.click();
      await expect(
        page.getByRole('textbox', {
          name: 'Diagram source (Mermaid)',
          exact: true,
        }),
      ).toBeVisible();
    }
    const nodes = component.locator('svg .node');
    await expect(nodes).toHaveCount(2);
    await expect(nodes.locator('text')).toHaveText(['A', 'B']);
    for (const node of await nodes.all())
      expect(await labelPixels(page, node)).toBeGreaterThan(10);
  });
}

// Resolves a color token of the active theme to the rgb() form of computed styles.
function token(page: Page, name: string) {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
}

test('a diagram renders again in the colors of a new theme', async ({
  page,
}) => {
  await setup(page, diagram);
  const label = page.locator('.mermaid-component svg .node text').first();
  const fill = () =>
    label.evaluate((node) => getComputedStyle(node).getPropertyValue('fill'));
  await expect(label).toHaveText('A');
  expect(await fill()).toBe(await token(page, '--text'));
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  const dark = await token(page, '--text');
  await expect.poll(fill).toBe(dark);
  await expect(page.locator('.mermaid-component svg')).toHaveCount(1);
  expect(
    await labelPixels(
      page,
      page.locator('.mermaid-component svg .node').first(),
    ),
  ).toBeGreaterThan(10);
});

test('KaTeX SVGs keep their size in the document', async ({ page }) => {
  await setup(page, '# Math\n\n$$\n\\frac{\\sqrt{\\pi}}{2}\n$$\n');
  const radical = page.locator('.math-component .katex .sqrt svg');
  await expect(radical).toHaveCount(1);
  const size = await radical.evaluate((svg) => ({
    height: svg.getBoundingClientRect().height,
    font: parseFloat(getComputedStyle(svg).fontSize),
  }));
  expect(size.height).toBeGreaterThan(size.font / 2);
});

test('a one-line table row is as tall as one line of text', async ({
  page,
}) => {
  await setup(
    page,
    '# Table\n\n| Metric | Value |\n| --- | --- |\n| Accuracy | 0.93 |\n| Recall | 0.88 |\n',
  );
  const rows = page.locator('#editor-host tr');
  await expect(rows).toHaveCount(3);
  for (const row of await rows.all()) {
    const { height, limit } = await row.evaluate((row) => {
      const cell = getComputedStyle(row.firstElementChild!);
      return {
        height: row.getBoundingClientRect().height,
        // One line, the vertical padding, and the two borders.
        limit:
          parseFloat(cell.lineHeight) +
          parseFloat(cell.paddingTop) +
          parseFloat(cell.paddingBottom) +
          2 * parseFloat(cell.borderTopWidth),
      };
    });
    expect(height).toBeLessThanOrEqual(limit + 0.5);
  }
});

// The text before the formula grows one word at a time, so that the line
// ends at every position inside the formula once.
test('inline math stays on one line where the paragraph wraps', async ({
  page,
}) => {
  const formula = '$a + b + c + d = e + f$';
  const paragraphs = Array.from(
    { length: 16 },
    (_, count) => `${'word '.repeat(count + 1)}${formula} end.`,
  );
  await setup(page, `# Math\n\n${paragraphs.join('\n\n')}\n`);
  await page.locator('#editor-host').evaluate((host) => {
    host.style.width = '16rem';
  });
  const formulas = page.locator('#editor-host span.math-component .katex');
  await expect(formulas).toHaveCount(paragraphs.length);
  const lines = await formulas.evaluateAll((nodes) =>
    nodes.map((node) => node.getClientRects().length),
  );
  expect(lines).toEqual(paragraphs.map(() => 1));
});

test('long display math scrolls in its own region', async ({ page }) => {
  await setup(
    page,
    `# Math\n\n$$\n${Array.from({ length: 30 }, (_, index) => `x_{${index}}`).join(' + ')}\n$$\n`,
  );
  await page.locator('#editor-host').evaluate((host) => {
    host.style.width = '16rem';
  });
  const output = page.locator('#editor-host .math-component .component-output');
  await expect(output.locator('.katex')).toHaveCount(1);
  const sizes = await output.evaluate((output) => ({
    content: output.scrollWidth,
    box: output.clientWidth,
    host: document.getElementById('editor-host')!.scrollWidth,
    hostBox: document.getElementById('editor-host')!.clientWidth,
  }));
  expect(sizes.content).toBeGreaterThan(sizes.box);
  expect(sizes.host).toBeLessThanOrEqual(sizes.hostBox);
});

// Relative luminance and contrast ratio of two rgb() colors, as WCAG defines them.
function contrast(a: string, b: string) {
  const luminance = (color: string) => {
    const [r, g, b] = color
      .match(/\d+(\.\d+)?/g)!
      .slice(0, 3)
      .map((value) => {
        const channel = Number(value) / 255;
        return channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

for (const theme of ['light', 'dark'] as const) {
  test(`pie slices take distinct chart colors with readable text in the ${theme} theme`, async ({
    page,
  }) => {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await setup(
      page,
      '# Pie\n\n```mermaid\npie\n  "A" : 30\n  "B" : 25\n  "C" : 20\n  "D" : 15\n  "E" : 6\n  "F" : 4\n```\n',
    );
    const slices = page.locator('.mermaid-component svg .pieCircle');
    await expect(slices).toHaveCount(6);
    const fills = await slices.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).fill),
    );
    const tokens = [];
    for (let slot = 1; slot <= 6; slot++)
      tokens.push(await token(page, `--chart-${slot}`));
    expect(new Set(fills).size).toBe(6);
    expect([...fills].sort()).toEqual([...tokens].sort());
    const text = await page
      .locator('.mermaid-component svg .slice')
      .first()
      .evaluate((node) => getComputedStyle(node).fill);
    expect(text).toBe(await token(page, '--text'));
    for (const fill of fills)
      expect(contrast(fill, text)).toBeGreaterThanOrEqual(4.5);
  });
}
