import { mkdir, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from './fixtures.js';

test('denies excluded paths, symlinks, traversal, oversized documents, and untrusted writes', async ({
  page,
  url,
  folder,
  request,
}) => {
  await writeFile(join(folder, '.secret.md'), '# Secret');
  await symlink('/etc/passwd', join(folder, 'escape.md'));
  await writeFile(join(folder, 'huge.md'), 'x'.repeat(2 * 1024 * 1024 + 1));
  await writeFile(join(folder, '.gitignore'), 'ignored/\n');
  await mkdir(join(folder, 'ignored'));
  await writeFile(join(folder, 'ignored', 'hidden.md'), '# Hidden');
  await page.goto(url);
  for (const path of [
    '.secret.md',
    'escape.md',
    '../outside.md',
    'ignored/hidden.md',
  ]) {
    const response = await request.get(
      `${url}/api/document?path=${encodeURIComponent(path)}`,
    );
    expect(response.ok(), path).toBe(false);
  }
  expect((await request.get(`${url}/api/document?path=huge.md`)).status()).toBe(
    413,
  );
  const doc = await (
    await request.get(`${url}/api/document?path=README.md`)
  ).json();
  for (const origin of ['https://untrusted.example', 'null']) {
    expect(
      (
        await request.put(`${url}/api/document?path=README.md`, {
          headers: { Origin: origin },
          data: { content: '# Bad write', version: doc.version },
        })
      ).status(),
    ).toBe(403);
  }
  const noOrigin = await request.put(`${url}/api/document?path=README.md`, {
    data: { content: '# Bad write', version: doc.version },
  });
  expect(noOrigin.status()).toBe(403);
  const unchanged = await (
    await request.get(`${url}/api/document?path=README.md`)
  ).json();
  expect(unchanged.content).toBe(doc.content);
});

test('does not silently truncate an oversized index', async ({
  page,
  url,
  folder,
}) => {
  await mkdir(join(folder, 'many'));
  // Sequential batches avoid exhausting file descriptors in the test harness.
  for (let start = 0; start < 10000; start += 100) {
    await Promise.all(
      Array.from({ length: 100 }, (_, offset) =>
        writeFile(join(folder, 'many', `${start + offset}.md`), '# Note\n'),
      ),
    );
  }
  await page.goto(url);
  await expect(page.getByText(/10,000 document limit/)).toBeVisible();
});

test('serves files of the folder by path, denies the same escapes, and frames only its own pages', async ({
  page,
  url,
  folder,
  request,
}) => {
  await writeFile(join(folder, 'page.html'), '<title>Page</title><p>Page</p>');
  await writeFile(join(folder, '.secret.html'), '<p>Secret</p>');
  await symlink('/etc/passwd', join(folder, 'escape.html'));
  await writeFile(join(folder, '.gitignore'), 'ignored/\n');
  await mkdir(join(folder, 'ignored'));
  await writeFile(join(folder, 'ignored', 'hidden.html'), '<p>Hidden</p>');
  await mkdir(join(folder, 'node_modules'));
  await writeFile(join(folder, 'node_modules', 'dep.html'), '<p>Dep</p>');
  await writeFile(join(folder, 'huge.bin'), Buffer.alloc(32 * 1024 * 1024 + 1));
  const app = await request.get(url);
  expect(app.headers()['content-security-policy']).toContain(
    "frame-src 'self'",
  );
  expect(app.headers()['content-security-policy']).toContain(
    "frame-ancestors 'none'",
  );
  expect(app.headers()['x-frame-options']).toBe('DENY');
  const raw = await request.get(`${url}/raw/page.html`);
  expect(raw.status()).toBe(200);
  expect(raw.headers()['content-type']).toBe('text/html; charset=utf-8');
  expect(raw.headers()['content-security-policy']).toBe(
    "frame-ancestors 'self'",
  );
  expect(raw.headers()['x-frame-options']).toBeUndefined();
  expect(raw.headers()['x-content-type-options']).toBe('nosniff');
  expect(raw.headers()['etag']).toMatch(/^"[0-9a-f]{64}"$/);
  const unchanged = await request.get(`${url}/raw/page.html`, {
    headers: { 'If-None-Match': raw.headers()['etag']! },
  });
  expect(unchanged.status()).toBe(304);
  for (const path of [
    '.secret.html',
    'escape.html',
    '../outside.html',
    'ignored/hidden.html',
    'node_modules/dep.html',
    'ignored',
    'missing.html',
  ]) {
    const response = await request.get(`${url}/raw/${path}`);
    expect(response.ok(), path).toBe(false);
    expect(response.status(), path).not.toBe(302);
  }
  expect((await request.get(`${url}/raw/huge.bin`)).status()).toBe(413);
  const redirect = await request.get(`${url}/raw/README.md`, {
    maxRedirects: 0,
  });
  expect(redirect.status()).toBe(302);
  expect(redirect.headers()['location']).toBe('/?path=README.md');
  await page.goto(`${url}/?path=page.html`);
  await expect(
    page.frameLocator('iframe.page-frame').getByText('Page'),
  ).toBeVisible();
});
