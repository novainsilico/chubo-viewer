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

// Module tests: web modules in a page that Vite serves, without the CLI.
const port = Number(process.env.MODULES_PORT ?? 4174);
export default defineConfig({
  testDir: './test/modules',
  timeout: 30_000,
  fullyParallel: true,
  use: {
    browserName: 'chromium',
    headless: true,
    baseURL: `http://127.0.0.1:${port}`,
    launchOptions: {
      ...(chromium ? { executablePath: chromium } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npx vite --config test/modules/vite.config.ts',
    url: `http://127.0.0.1:${port}/test/modules/index.html`,
    // Never reuse a server: it can belong to another worktree.
    reuseExistingServer: false,
    // Show the Vite output: a stalled server otherwise fails without a trace.
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 60_000,
  },
});
