import { test as base, expect } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const initial =
  '---\ntitle: Keep this metadata\n---\n# Getting started\n\nWelcome to your notes.\n\n## Next steps\n\nRead and edit locally.\n';

export const test = base.extend<{ folder: string; url: string }>({
  folder: async ({}, use) => {
    const workspace = await mkdtemp(join(tmpdir(), 'chubo-viewer-'));
    const folder = join(workspace, 'documentation');
    await mkdir(folder);
    await writeFile(join(folder, 'README.md'), initial);
    await use(folder);
    await rm(workspace, { recursive: true, force: true });
  },
  url: async ({ folder }, use) => {
    const installed = process.env.CHUBO_TEST_CLI;
    const child = spawn(
      installed || process.execPath,
      [
        ...(installed
          ? []
          : [fileURLToPath(new URL('../../dist/cli.js', import.meta.url))]),
        folder,
        '--no-open',
        '--port',
        '0',
      ],
      { cwd: folder },
    );
    let errors = '';
    child.stderr.on('data', (data) => {
      errors += data;
    });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`CLI did not start: ${errors}`)),
          10_000,
        );
        child.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.stdout.on('data', (data) => {
          const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
          if (match) {
            clearTimeout(timer);
            resolve(match[0]);
          }
        });
        child.once('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`CLI exited ${code}: ${errors}`));
        });
      });
      await use(url);
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGINT');
        await new Promise<void>((resolve) =>
          child.once('exit', () => resolve()),
        );
      }
    }
  },
});
export { expect };
