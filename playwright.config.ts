import { defineConfig } from '@playwright/test';
import { execFileSync } from 'node:child_process';

const chromium =
  process.env.CHROMIUM_PATH ||
  (() => {
    try {
      return execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim();
    } catch {
      return undefined;
    }
  })();

export default defineConfig({
  testDir: './test/browser',
  timeout: 30_000,
  workers: 1,
  use: {
    browserName: 'chromium',
    headless: true,
    launchOptions: {
      ...(chromium ? { executablePath: chromium } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
    trace: 'retain-on-failure',
  },
});
