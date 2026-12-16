// Keep the complete frontmatter prefix, including its original line endings.
export function splitFrontmatter(content: string): {
  prefix: string;
  body: string;
} {
  const match =
    /^(?:\uFEFF)?---(?:\r\n|\n)[\s\S]*?^(?:---|\.\.\.)(?:\r\n|\n|$)/m.exec(
      content,
    );
  if (!match || match.index !== 0) return { prefix: '', body: content };
  return { prefix: match[0], body: content.slice(match[0].length) };
}

// The frontmatter as a reader sees it: the YAML source between the fences, and
// the top-level keys (lines at column 0 that start a key). The YAML is never
// parsed. A document without frontmatter returns undefined.
export function readFrontmatter(
  content: string,
): { source: string; keys: string[] } | undefined {
  const { prefix } = splitFrontmatter(content);
  if (!prefix) return undefined;
  const source = prefix
    .replace(/^\uFEFF?---\r?\n/, '')
    .replace(/(?:^|\r?\n)(?:---|\.\.\.)(?:\r?\n)?$/, '');
  const keys = source
    .split(/\r?\n/)
    .flatMap((line) => /^([A-Za-z0-9_-]+):/.exec(line)?.[1] ?? []);
  return { source, keys: [...new Set(keys)] };
}
