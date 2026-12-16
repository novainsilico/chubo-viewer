import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test('toggles a task only in edit mode and saves its state', async ({
  page,
  url,
  folder,
}) => {
  const path = join(folder, 'README.md');
  await writeFile(path, '# Tasks\n\n- [x] Done task\n- [ ] Open task\n');
  await page.goto(url);
  const done = page.getByRole('checkbox', { name: 'Done task', exact: true });
  const open = page.getByRole('checkbox', { name: 'Open task', exact: true });
  await expect(done).toBeChecked();
  await expect(open).not.toBeChecked();
  await expect(open).toBeDisabled();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await open.click();
  await expect(open).toBeChecked();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(path, 'utf8'))
    .toMatch(/^[-*+] \[x\] Open task$/m);
  expect(await readFile(path, 'utf8')).toMatch(/^[-*+] \[x\] Done task$/m);
});
