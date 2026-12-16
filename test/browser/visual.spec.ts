import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

const document = `# A quieter place to think

Read your documentation, follow an idea, and make a change without leaving the page.

## Start with the essentials

This workspace keeps Markdown as ordinary files. Open a folder, find a document, and start reading. Nothing needs to be imported.

- Navigate with the folder list or **Ctrl / ⌘ K**.
- Press **E** to edit, then **Ctrl / ⌘ S** to save.
- Your files stay on your machine.

## Built for technical notes

Keep examples close to the explanation:

\`\`\`typescript
const workspace = { local: true, format: 'Markdown' };
\`\`\`

Changes are saved explicitly. If another tool changes a file, your draft stays available for recovery.
`;

for (const theme of ['light', 'dark']) {
  for (const view of ['reading', 'editing', 'mobile', 'mobile-editing']) {
    test(`${theme} ${view} screenshot`, async ({ page, url, folder }) => {
      await mkdir(join(folder, 'guides'));
      await writeFile(
        join(folder, 'guides', 'getting-started.md'),
        '# Getting started\n',
      );
      await writeFile(join(folder, 'architecture.md'), '# Architecture\n');
      await writeFile(join(folder, 'README.md'), document);
      await page.setViewportSize({
        width: view.startsWith('mobile') ? 320 : 1440,
        height: 900,
      });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addInitScript(
        (theme) => localStorage.setItem('chubo-viewer:theme', theme),
        theme,
      );
      await page.goto(url);
      await expect(
        page.getByRole('heading', {
          name: 'A quieter place to think',
          exact: true,
        }),
      ).toBeVisible();
      if (view.endsWith('editing'))
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(page).toHaveScreenshot(`${theme}-${view}.png`, {
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixelRatio: 0.002,
      });
    });
  }
}
