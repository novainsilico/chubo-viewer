import { test as base, expect, type Page } from '@playwright/test';

export type ModulePage = Window & {
  importModule<T = Record<string, unknown>>(path: string): Promise<T>;
};

// Every module test starts on the empty module page, with the app styles loaded.
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    await page.goto('/test/modules/index.html');
    await page.waitForFunction(() => 'importModule' in window);
    await use(page);
  },
});
export { expect };
