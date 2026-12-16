import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  stat,
  symlink,
  truncate,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { request } from 'node:http';

const build = process.env.MEDIA_TEST_BUILD
  ? pathToFileURL(`${process.env.MEDIA_TEST_BUILD}/`)
  : new URL('../dist/', import.meta.url);
const { Storage } = await import(new URL('storage.js', build));
const { startServer } = await import(new URL('server.js', build));

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'chubo-media-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('lists root and nested images with stat metadata, exclusions, and stable path order', async (t) => {
  const root = await fixture(t);
  const outside = await fixture(t);
  for (const dir of ['nested/deep', 'dist', '.hidden', 'ignored'])
    await mkdir(join(root, dir), { recursive: true });
  await writeFile(join(root, '.gitignore'), 'ignored/\n*.gif\n');
  await writeFile(join(root, 'nested/.gitignore'), 'private.png\n!keep.gif\n');
  const expected = [
    'A.PNG',
    'a.svg',
    'nested/deep/x.jpeg',
    'nested/keep.gif',
    'z.avif',
  ];
  for (const path of [
    ...expected,
    'dist/x.png',
    '.hidden/x.png',
    '.secret.png',
    'ignored/x.png',
    'nested/private.png',
    'skip.gif',
    'text.md',
    'nested/note.md',
    'unknown.tiff',
  ])
    await writeFile(join(root, path), path);
  await writeFile(join(outside, 'outside.png'), 'outside');
  await symlink(join(outside, 'outside.png'), join(root, 'outside.png'));
  await symlink(outside, join(root, 'linked-directory'));
  await symlink(join(root, 'A.PNG'), join(root, 'internal.png'));
  const storage = new Storage(root);
  const result = await storage.media();
  assert.deepEqual(
    result.files.map((file) => file.path),
    expected,
  );
  for (const file of result.files) {
    const metadata = await stat(join(root, file.path));
    assert.deepEqual(Object.keys(file).sort(), ['modified', 'path', 'size']);
    assert.equal(typeof file.path, 'string');
    assert.equal(typeof file.size, 'number');
    assert.equal(typeof file.modified, 'number');
    assert.equal(file.size, metadata.size);
    assert.equal(file.modified, metadata.mtimeMs);
  }
  assert.deepEqual(await storage.media(), result);
  assert.deepEqual((await storage.tree()).files, ['nested/note.md', 'text.md']);
  await assert.rejects(new Storage(join(root, 'linked-directory')).media());
});

test('lists every supported extension without reading image contents; serving still validates signatures', async (t) => {
  const root = await fixture(t);
  const storage = new Storage(root);
  for (const extension of [
    'svg',
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'bmp',
    'avif',
    'ico',
  ])
    await writeFile(join(root, `image.${extension}`), 'not an image');
  await truncate(join(root, 'image.png'), 64 * 1024 * 1024);
  const { files } = await storage.media();
  assert.equal(files.length, 9);
  assert.equal(
    files.find((file) => file.path === 'image.png').size,
    64 * 1024 * 1024,
  );
  await assert.rejects(storage.asset('image.jpg'), { status: 415 });
  await assert.rejects(storage.asset('image.png'), { status: 413 });
});

test('media API preserves origin protections and offers no upload method', async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, 'image.svg'), '<svg/>');
  const app = await startServer(root, 0);
  t.after(() => app.stop());
  const response = await fetch(`${app.url}/api/media`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), await new Storage(root).media());
  for (const headers of [
    { Origin: 'https://evil.example' },
    { 'Sec-Fetch-Site': 'cross-site' },
  ])
    assert.equal(
      (await fetch(`${app.url}/api/media`, { headers })).status,
      403,
    );
  const hostStatus = await new Promise((resolve, reject) => {
    const req = request(
      `${app.url}/api/media`,
      { headers: { Host: 'evil.example' } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(hostStatus, 403);
  assert.equal(
    (
      await fetch(`${app.url}/api/media`, {
        method: 'POST',
        headers: { Origin: app.url },
      })
    ).status,
    405,
  );
});

test('accepts 10,000 media entries and returns explicit 413 for overflow', async (t) => {
  const root = await fixture(t);
  for (let start = 0; start < 10000; start += 100)
    await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        writeFile(join(root, `${start + index}.png`), ''),
      ),
    );
  const storage = new Storage(root);
  assert.equal((await storage.media()).files.length, 10000);
  await writeFile(join(root, 'overflow.png'), '');
  await assert.rejects(storage.media(), { status: 413 });
  const app = await startServer(root, 0);
  t.after(() => app.stop());
  const response = await fetch(`${app.url}/api/media`);
  assert.equal(response.status, 413);
  const body = await response.json();
  assert.match(body.error, /10,000 image-file limit/);
  assert.equal(body.files, undefined);
});
