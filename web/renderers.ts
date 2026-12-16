import katex from 'katex';
import mermaid from 'mermaid';
import 'katex/dist/katex.min.css';
import { RenderError, type Renderer } from './preview';

export type MermaidEngine = {
  render(id: string, source: string): Promise<{ svg: string }>;
};

let appliedTheme = '';
let diagramId = 0;

// Mermaid theme variables and the color tokens of web/style.css that set them.
const themeTokens: Record<string, string> = {
  background: '--surface',
  primaryColor: '--surface-quiet',
  primaryTextColor: '--text',
  primaryBorderColor: '--control-border',
  secondaryColor: '--surface-hover',
  secondaryTextColor: '--text',
  secondaryBorderColor: '--control-border',
  tertiaryColor: '--surface',
  tertiaryTextColor: '--text',
  tertiaryBorderColor: '--border',
  lineColor: '--muted',
  textColor: '--text',
  titleColor: '--text',
  nodeTextColor: '--text',
  edgeLabelBackground: '--surface',
  clusterBkg: '--surface-quiet',
  clusterBorder: '--border',
  noteBkgColor: '--surface-quiet',
  noteTextColor: '--text',
  noteBorderColor: '--control-border',
  errorBkgColor: '--error-surface',
  errorTextColor: '--error',
  // Pie charts: text in the text color, slices separated by the page color.
  pieTitleTextColor: '--text',
  pieSectionTextColor: '--text',
  pieLegendTextColor: '--text',
  pieStrokeColor: '--surface',
  pieOuterStrokeColor: '--border',
  // Mindmaps draw their root in the first git color.
  git0: '--accent',
  gitBranchLabel0: '--accent-text',
};
// The categorical colors of style.css, in order. Mermaid takes 12 pie colors
// and 12 color scale steps; a 7th slice or branch starts the order again.
const chartTokens = [1, 2, 3, 4, 5, 6].map((slot) => `--chart-${slot}`);

// Configures Mermaid with the colors of the active theme when they changed
// since the last diagram. Labels are SVG text, because the sanitizer removes
// the foreignObject elements of HTML labels. Mermaid 12 reads the top-level
// htmlLabels for node labels and ignores flowchart.htmlLabels for them. The
// classic look draws flat shapes: the default look of flowcharts adds a
// gradient border and a shadow that do not follow the theme.
function applyTheme() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const themeVariables: Record<string, string | boolean> = {
    darkMode: root.dataset.theme === 'dark',
    fontFamily: style.fontFamily,
  };
  for (const [variable, token] of Object.entries(themeTokens)) {
    const value = style.getPropertyValue(token).trim();
    if (value) themeVariables[variable] = value;
  }
  // Opaque slices keep the contrast of the text that Mermaid draws on them.
  themeVariables.pieOpacity = '1';
  themeVariables.pieOuterStrokeWidth = '1px';
  const chart = chartTokens
    .map((token) => style.getPropertyValue(token).trim())
    .filter(Boolean);
  const text = style.getPropertyValue('--text').trim();
  if (chart.length)
    for (let step = 0; step < 12; step++) {
      const color = chart[step % chart.length]!;
      themeVariables[`pie${step + 1}`] = color;
      // Mindmap branch n uses step n: step 0 belongs to the root.
      themeVariables[`cScale${step}`] = color;
      if (text) themeVariables[`cScaleLabel${step}`] = text;
    }
  const signature = JSON.stringify(themeVariables);
  if (signature === appliedTheme) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    htmlLabels: false,
    theme: 'base',
    look: 'classic',
    themeVariables,
  });
  appliedTheme = signature;
}

export function katexRenderer(displayMode: boolean): Renderer {
  return (source, target) => {
    try {
      katex.render(source, target, {
        displayMode,
        throwOnError: true,
        trust: false,
        strict: 'error',
        maxExpand: 1000,
      });
    } catch (reason) {
      throw formulaError(source, reason);
    }
  };
}

// Names the problem of a formula in one sentence. The details keep the
// KaTeX message without its "KaTeX parse error:" prefix.
function formulaError(source: string, reason: unknown) {
  const details = (reason instanceof Error ? reason.message : String(reason))
    .replace(/^KaTeX parse error:\s*/, '')
    .trim();
  if (!(reason instanceof katex.ParseError))
    return new RenderError('The formula cannot be rendered.', details);
  // KaTeX counts positions from 0, and gives the length of the source at the
  // end of the input.
  const position: unknown = reason.position;
  const place =
    typeof position !== 'number'
      ? ''
      : position >= source.length
        ? ' at the end'
        : ` near character ${position + 1}`;
  return new RenderError(`The formula has a syntax error${place}.`, details);
}

// Names the problem of a diagram in one sentence. The details keep the
// Mermaid message, with the caret line under the excerpt of the source.
function diagramError(source: string, reason: unknown) {
  const details = (
    reason instanceof Error ? reason.message : String(reason)
  ).trim();
  if (reason instanceof Error && reason.name === 'UnknownDiagramError')
    return new RenderError(
      'The diagram does not start with a known diagram type, such as graph TD.',
      details,
    );
  // Jison parsers report "Parse error on line 3:" or "Lexical error on line
  // 3.", and Langium parsers "Parsing failed: Parse error on line 3, column
  // 5:".
  const reported = /\berror on line (\d+)/i.exec(details);
  if (
    !reported &&
    !/^(?:Parse error|Lexical error|Parsing failed)/.test(details)
  )
    return new RenderError('The diagram cannot be rendered.', details);
  const line = reported && sourceLine(source, Number(reported[1]));
  return new RenderError(
    line
      ? `Line ${line} of the diagram has a syntax error.`
      : 'The diagram has a syntax error.',
    details,
  );
}

// Converts a line number of a Mermaid error into a line of the source.
// Mermaid parses the source without its comment lines and its leading blank
// lines, and adds an empty last line: an error at the end of the input names
// that line. Returns undefined when Mermaid also removes frontmatter.
function sourceLine(source: string, reported: number) {
  const text = source.replace(/\r\n?/g, '\n');
  if (/^\s*---/.test(text)) return undefined;
  // The offsets of the characters that Mermaid parses, as its cleanup of
  // comments and its trimStart() leave them.
  const parsed: number[] = [];
  let cursor = 0;
  for (const comment of text.matchAll(/^\s*%%(?!\{)[^\n]+\n?/gm)) {
    for (; cursor < comment.index; cursor++) parsed.push(cursor);
    cursor = comment.index + comment[0].length;
  }
  for (; cursor < text.length; cursor++) parsed.push(cursor);
  let first = 0;
  while (first < parsed.length && /\s/.test(text[parsed[first]!]!)) first++;
  // The source line of each parsed line, and whether it holds text.
  const lineAt: number[] = [];
  for (let offset = 0, line = 1; offset < text.length; offset++) {
    lineAt.push(line);
    if (text[offset] === '\n') line++;
  }
  const lines: { line: number; blank: boolean }[] = [];
  let starts = true;
  for (const offset of parsed.slice(first)) {
    if (starts) lines.push({ line: lineAt[offset]!, blank: true });
    starts = text[offset] === '\n';
    if (!/\s/.test(text[offset]!)) lines.at(-1)!.blank = false;
  }
  const last = lines.findLastIndex((entry) => !entry.blank) + 1;
  if (reported < 1 || !last) return undefined;
  return lines[Math.min(reported, last) - 1]!.line;
}

export function mermaidRenderer(engine?: MermaidEngine): Renderer {
  return async (source, target) => {
    if (
      /%%\s*\{|(?:https?:|data:|javascript:|file:|\/\/)|<\s*\/?\s*(?:img|image|iframe|script|foreignObject)\b|\b(?:click|image)\s/i.test(
        source,
      )
    ) {
      throw new Error(
        'Links, images, and configuration directives are not allowed in diagrams.',
      );
    }
    if (!engine) applyTheme();
    let svg: string;
    try {
      ({ svg } = await (engine ?? mermaid).render(
        `diagram-${++diagramId}`,
        source,
      ));
    } catch (reason) {
      throw diagramError(source, reason);
    }
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    parsed
      .querySelectorAll('script, foreignObject, image, a')
      .forEach((element) => element.remove());
    parsed.querySelectorAll('*').forEach((element) => {
      for (const attribute of [...element.attributes]) {
        if (/^on/i.test(attribute.name) || /href$/i.test(attribute.name))
          element.removeAttribute(attribute.name);
      }
    });
    target.append(document.importNode(parsed.documentElement, true));
  };
}
