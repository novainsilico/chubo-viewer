import { test, expect, type ModulePage } from './fixtures.js';
import type { Page } from '@playwright/test';
import type { Preview, PreviewStatus } from '../../web/preview';

type PreviewModule = typeof import('../../web/preview');
type RenderersModule = typeof import('../../web/renderers');
type Harness = ModulePage & {
  preview: Preview;
  output: HTMLElement;
  notifications: PreviewStatus[];
  renders: Record<
    string,
    { resolve(): void; reject(reason: unknown): void; done: Promise<void> }
  >;
};

async function setup(page: Page, tag: 'span' | 'div' = 'div') {
  return page.evaluate(async (tag) => {
    const w = window as unknown as Harness;
    const { createPreview } =
      await w.importModule<PreviewModule>('/web/preview.ts');
    w.output = document.createElement(tag);
    document.body.append(w.output);
    w.notifications = [];
    w.renders = {};
    w.preview = createPreview(
      w.output,
      (source, target) => {
        if (target.tagName !== w.output.tagName || target.isConnected)
          throw new Error('Wrong render target');
        return new Promise<void>((resolve, reject) => {
          w.renders[source] = {
            resolve() {
              target.textContent = source;
              resolve();
            },
            reject,
            done: Promise.resolve(),
          };
        });
      },
      (status) => w.notifications.push(status),
    );
    return w.preview.status();
  }, tag);
}
async function start(page: Page, source: string) {
  await page.evaluate((source) => {
    const w = window as unknown as Harness;
    const done = w.preview.update(source);
    w.renders[source]!.done = done;
  }, source);
}
async function settle(page: Page, source: string, failure = false) {
  await page.evaluate(
    async ({ source, failure }) => {
      const w = window as unknown as Harness;
      const render = w.renders[source]!;
      if (failure) render.reject(new Error('Invalid source'));
      else render.resolve();
      await render.done;
    },
    { source, failure },
  );
}
async function snapshot(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as Harness;
    return {
      text: w.output.textContent,
      status: w.preview.status(),
      notifications: w.notifications,
    };
  });
}
const valid = { state: 'valid', error: '', details: '', stale: false };

for (const tag of ['span', 'div'] as const) {
  test(`${tag} keeps the last good output until the next render settles`, async ({
    page,
  }) => {
    expect(await setup(page, tag)).toEqual({
      state: 'pending',
      error: '',
      details: '',
      stale: false,
    });
    await start(page, 'first');
    await settle(page, 'first');
    await start(page, 'second');
    expect(await snapshot(page)).toMatchObject({
      text: 'first',
      status: { state: 'pending', error: '', details: '', stale: false },
    });
    await settle(page, 'second');
    expect(await snapshot(page)).toMatchObject({
      text: 'second',
      status: valid,
    });
  });
}
for (const failure of [false, true]) {
  test(`drops a superseded ${failure ? 'failure' : 'result'}`, async ({
    page,
  }) => {
    await setup(page);
    await start(page, 'A');
    await start(page, 'B');
    await settle(page, 'B');
    const before = await snapshot(page);
    await settle(page, 'A', failure);
    expect(await snapshot(page)).toEqual(before);
    expect(before).toMatchObject({ text: 'B', status: valid });
  });
}
for (const previous of [false, true]) {
  test(`invalid source ${previous ? 'keeps the last good output' : 'leaves the first output empty'}`, async ({
    page,
  }) => {
    await setup(page);
    if (previous) {
      await start(page, 'good');
      await settle(page, 'good');
    }
    await start(page, 'bad');
    await settle(page, 'bad', true);
    expect(await snapshot(page)).toMatchObject({
      text: previous ? 'good' : '',
      status: {
        state: 'invalid',
        error: 'Invalid source',
        details: '',
        stale: previous,
      },
    });
    await start(page, 'repaired');
    expect((await snapshot(page)).status).toEqual({
      state: 'pending',
      error: 'Invalid source',
      details: '',
      stale: false,
    });
    await settle(page, 'repaired');
    expect((await snapshot(page)).status).toEqual(valid);
  });
}
test('a synchronous non-Error throw uses the fallback message', async ({
  page,
}) => {
  const status = await page.evaluate(async () => {
    const { createPreview } = await (
      window as unknown as ModulePage
    ).importModule<PreviewModule>('/web/preview.ts');
    const preview = createPreview(
      document.createElement('div'),
      () => {
        throw 'bad';
      },
      () => {},
    );
    await preview.update('bad');
    return preview.status();
  });
  expect(status).toEqual({
    state: 'invalid',
    error: 'The source cannot be rendered.',
    details: '',
    stale: false,
  });
});
test('a render error gives its summary as the error and its details', async ({
  page,
}) => {
  const statuses = await page.evaluate(async () => {
    const { createPreview, RenderError } = await (
      window as unknown as ModulePage
    ).importModule<PreviewModule>('/web/preview.ts');
    const preview = createPreview(
      document.createElement('div'),
      (source) => {
        if (source === 'bad')
          throw new RenderError(
            'Line 2 of the diagram has a syntax error.',
            'Parse error on line 2:\n  A -->\n------^',
          );
      },
      () => {},
    );
    await preview.update('bad');
    const invalid = preview.status();
    await preview.update('good');
    return [invalid, preview.status()];
  });
  expect(statuses).toEqual([
    {
      state: 'invalid',
      error: 'Line 2 of the diagram has a syntax error.',
      details: 'Parse error on line 2:\n  A -->\n------^',
      stale: false,
    },
    valid,
  ]);
});
for (const failure of [false, true]) {
  test(`destroy ignores a late ${failure ? 'failure' : 'result'} and further updates`, async ({
    page,
  }) => {
    await setup(page);
    await start(page, 'good');
    await settle(page, 'good');
    await start(page, 'late');
    await page.evaluate(() => (window as unknown as Harness).preview.destroy());
    const before = await snapshot(page);
    await settle(page, 'late', failure);
    await page.evaluate(() =>
      (window as unknown as Harness).preview.update('ignored'),
    );
    expect(await snapshot(page)).toEqual(before);
  });
}
test('a synchronous renderer publishes before the next frame', async ({
  page,
}) => {
  const text = await page.evaluate(async () => {
    const { createPreview } = await (
      window as unknown as ModulePage
    ).importModule<PreviewModule>('/web/preview.ts');
    const output = document.createElement('span');
    document.body.append(output);
    const preview = createPreview(
      output,
      (source, target) => {
        target.textContent = source;
      },
      () => {},
    );
    void preview.update('ready');
    return new Promise((resolve) =>
      requestAnimationFrame(() => resolve(output.textContent)),
    );
  });
  expect(text).toBe('ready');
});

test('KaTeX renders display and inline math and rejects malformed source', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { katexRenderer } = await (
      window as unknown as ModulePage
    ).importModule<RenderersModule>('/web/renderers.ts');
    const display = document.createElement('div');
    const inline = document.createElement('span');
    await katexRenderer(true)('x^2', display);
    await katexRenderer(false)('x^2', inline);
    let rejected = false;
    try {
      await katexRenderer(true)('\\frac{', document.createElement('div'));
    } catch {
      rejected = true;
    }
    return {
      display: !!display.querySelector('.katex-display'),
      inline: !!inline.querySelector('.katex'),
      inlineDisplay: !!inline.querySelector('.katex-display'),
      rejected,
    };
  });
  expect(result).toEqual({
    display: true,
    inline: true,
    inlineDisplay: false,
    rejected: true,
  });
});

test('KaTeX errors name the problem and its place, with the KaTeX text as details', async ({
  page,
}) => {
  const errors = await page.evaluate(async () => {
    const { katexRenderer } = await (
      window as unknown as ModulePage
    ).importModule<RenderersModule>('/web/renderers.ts');
    const errors: { message: string; details: string }[] = [];
    for (const source of ['\\frac{', 'x^', '\\def\\a{\\a}\\a'])
      try {
        await katexRenderer(true)(source, document.createElement('div'));
      } catch (error) {
        const { message, details } = error as Error & { details: string };
        errors.push({ message, details });
      }
    return errors;
  });
  expect(errors).toEqual([
    {
      message: 'The formula has a syntax error at the end.',
      details:
        "Unexpected end of input in a macro argument, expected '}' at end of input: \\frac{",
    },
    {
      message: 'The formula has a syntax error near character 2.',
      details: "Expected group after '^' at position 2: x^\u0332",
    },
    {
      message: 'The formula has a syntax error.',
      details:
        'Too many expansions: infinite loop or need to increase maxExpand setting',
    },
  ]);
});

// Mermaid numbers the lines without the comment lines and the leading blank
// lines, and adds an empty last line, where it reports an unfinished source.
for (const { source, thrown, name = 'Error', message } of [
  {
    source: 'graph TD\n  A --> B\n  B --> C[',
    thrown:
      'Parse error on line 4:\n... A --> B  B --> C[\n---------------------^',
    message: 'Line 3 of the diagram has a syntax error.',
  },
  {
    source: '\n%% A comment\ngraph TD\n  %% Another one\n  A --> B[',
    thrown: 'Parse error on line 3:\ngraph TD  A --> B[\n-----------------^',
    message: 'Line 5 of the diagram has a syntax error.',
  },
  {
    source: 'graph TD\n  A --> B))\n  B --> C',
    thrown: 'Lexical error on line 2. Unrecognized text.\n...TD  A --> B))',
    message: 'Line 2 of the diagram has a syntax error.',
  },
  {
    source: 'gitGraph\n  commit\n  foo bar',
    thrown:
      "Parsing failed:  Parse error on line 3, column 3: Expecting token of type 'EOF' but found `foo`.",
    message: 'Line 3 of the diagram has a syntax error.',
  },
  {
    source: '---\ntitle: Notes\n---\ngraph TD\n  A --> B[',
    thrown: 'Parse error on line 3:\ngraph TD  A --> B[\n-----------------^',
    message: 'The diagram has a syntax error.',
  },
  {
    source: 'not a diagram',
    thrown:
      'No diagram type detected matching given configuration for text: not a diagram',
    name: 'UnknownDiagramError',
    message:
      'The diagram does not start with a known diagram type, such as graph TD.',
  },
  {
    source: 'graph TD\n  A --> B',
    thrown: 'Cannot read properties of undefined',
    message: 'The diagram cannot be rendered.',
  },
]) {
  test(`Mermaid names the problem of ${JSON.stringify(source)}`, async ({
    page,
  }) => {
    const error = await page.evaluate(
      async ({ source, thrown, name }) => {
        const { mermaidRenderer } = await (
          window as unknown as ModulePage
        ).importModule<RenderersModule>('/web/renderers.ts');
        try {
          await mermaidRenderer({
            async render() {
              throw Object.assign(new Error(thrown), { name });
            },
          })(source, document.createElement('div'));
        } catch (error) {
          const { message, details } = error as Error & { details: string };
          return { message, details };
        }
      },
      { source, thrown, name },
    );
    expect(error).toEqual({ message, details: thrown });
  });
}
test('the real Mermaid engine names the line of a syntax error', async ({
  page,
}) => {
  const error = await page.evaluate(async () => {
    const { mermaidRenderer } = await (
      window as unknown as ModulePage
    ).importModule<RenderersModule>('/web/renderers.ts');
    try {
      await mermaidRenderer()(
        'graph TD\n  A --> B\n  B --> C[',
        document.createElement('div'),
      );
    } catch (error) {
      const { message, details } = error as Error & { details: string };
      return { message, details };
    }
  });
  expect(error?.message).toBe('Line 3 of the diagram has a syntax error.');
  expect(error?.details).toMatch(/^Parse error on line 4:\n.*\n-+\^\n/);
});

for (const source of [
  '%%{init: {}}%%\ngraph TD\n  A --> B',
  'graph TD\n  A --> B\n  click A callback',
  'graph TD\n  A["http://example.com"]',
  'graph TD\n  A["<img src=x>"]',
  'graph TD\n  A["javascript:alert(1)"]',
]) {
  test(`Mermaid blocks unsafe source: ${source}`, async ({ page }) => {
    const result = await page.evaluate(async (source) => {
      const { mermaidRenderer } = await (
        window as unknown as ModulePage
      ).importModule<RenderersModule>('/web/renderers.ts');
      let calls = 0;
      let message = '';
      const render = mermaidRenderer({
        async render() {
          calls++;
          return { svg: '<svg />' };
        },
      });
      try {
        await render(source, document.createElement('div'));
      } catch (error) {
        message = (error as Error).message;
      }
      return { calls, message };
    }, source);
    expect(result).toEqual({
      calls: 0,
      message:
        'Links, images, and configuration directives are not allowed in diagrams.',
    });
  });
}
test('Mermaid sanitizes SVG and assigns sequential diagram IDs', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { mermaidRenderer } = await (
      window as unknown as ModulePage
    ).importModule<RenderersModule>('/web/renderers.ts');
    const ids: string[] = [];
    const engine = {
      async render(id: string) {
        ids.push(id);
        return {
          svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="x()"><script>x()</script><foreignObject></foreignObject><image href="a.png"></image><a href="https://example.com"><text>link</text></a><g onclick="x()"><text xlink:href="#t">Keep</text></g></svg>',
        };
      },
    };
    const target = document.createElement('div');
    await mermaidRenderer(engine)('graph TD\n  A --> B', target);
    await mermaidRenderer(engine)(
      'graph TD\n  B --> C',
      document.createElement('div'),
    );
    return {
      ids,
      svg: !!target.querySelector('svg'),
      forbidden: target.querySelectorAll('script, foreignObject, image, a')
        .length,
      attributes: [...target.querySelectorAll('*')].flatMap((element) =>
        [...element.attributes]
          .filter(
            (attribute) =>
              /^on/i.test(attribute.name) || /href$/i.test(attribute.name),
          )
          .map((attribute) => attribute.name),
      ),
      text: target.textContent,
    };
  });
  expect(result).toEqual({
    ids: ['diagram-1', 'diagram-2'],
    svg: true,
    forbidden: 0,
    attributes: [],
    text: 'Keep',
  });
});
for (const theme of ['light', 'dark'] as const) {
  test(`the real Mermaid engine draws SVG text labels in the ${theme} theme colors`, async ({
    page,
  }) => {
    const result = await page.evaluate(async (theme) => {
      document.documentElement.dataset.theme = theme;
      const { mermaidRenderer } = await (
        window as unknown as ModulePage
      ).importModule<RenderersModule>('/web/renderers.ts');
      const target = document.createElement('div');
      document.getElementById('editor-host')!.append(target);
      await mermaidRenderer()('graph TD\n  A --> B', target);
      const token = (name: string) => {
        const probe = document.createElement('span');
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      };
      const style = (selector: string, property: string) =>
        getComputedStyle(target.querySelector(selector)!).getPropertyValue(
          property,
        );
      const labels = [...target.querySelectorAll<SVGTextElement>('.node text')];
      return {
        labels: labels.map((label) => label.textContent),
        sized: labels.every((label) => label.getBBox().width > 0),
        colors: {
          label: style('.node text', 'fill'),
          node: style('.node .label-container', 'fill'),
          border: style('.node .label-container', 'stroke'),
          edge: style('.flowchart-link', 'stroke'),
        },
        tokens: {
          label: token('--text'),
          node: token('--surface-quiet'),
          border: token('--control-border'),
          edge: token('--muted'),
        },
      };
    }, theme);
    expect(result.labels).toEqual(['A', 'B']);
    expect(result.sized).toBe(true);
    expect(result.colors).toEqual(result.tokens);
  });
}
