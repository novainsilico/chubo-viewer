import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  mkdtemp,
  writeFile,
  rm,
  mkdir,
  symlink,
  readFile,
  chmod,
  stat,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';

const cli = new URL('../dist/cli.js', import.meta.url);
const metadata = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
/** The environment without the variables that the CLI reads, plus `extra`. */
function cleanEnv(extra = {}) {
  const { PORT, HOST, PORTLESS_URL, ...rest } = process.env;
  return { ...rest, ...extra };
}
function run(...args) {
  return spawnSync(process.execPath, [cli.pathname, ...args], {
    encoding: 'utf8',
    timeout: 5000,
    env: cleanEnv(),
  });
}
for (const flag of ['--help', '-h']) {
  test(`shows help for ${flag}`, () => {
    const result = run(flag);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage: chubo-viewer/);
    assert.match(result.stdout, /--no-open/);
    assert.equal(result.stderr, '');
  });
}
for (const flag of ['--version', '-v']) {
  test(`shows package version for ${flag}`, () => {
    const result = run(flag);
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), metadata.version);
  });
}
for (const args of [
  ['--unknown'],
  ['--port', '-1'],
  ['--port', '65536'],
  ['--port', 'abc'],
  ['one', 'two'],
  ['/does-not-exist-chubo-viewer'],
]) {
  test(`rejects invalid arguments ${args.join(' ')}`, () => {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--help/);
  });
}
async function launch(
  t,
  root,
  explicit = true,
  portArgs = ['--port', '0'],
  env = {},
) {
  const child = spawn(
    process.execPath,
    [cli.pathname, ...(explicit ? [root] : []), '--no-open', ...portArgs],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: cleanEnv(env) },
  );
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill('SIGINT');
      await stopped;
    }
  });
  const url = await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Startup timed out: ${stderr}`)),
      10000,
    );
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/https?:\/\/\S+/);
      if (match) {
        clearTimeout(timeout);
        resolve(match[0]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Exited ${code}: ${stderr}`));
    });
  });
  return { child, url, stderr: () => stderr };
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'chubo-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'README.md'), '# Original\n');
  return root;
}
for (const explicit of [true, false]) {
  test(`serves ${explicit ? 'folder argument' : 'current directory'} and stops on SIGINT`, async (t) => {
    const root = await fixture(t);
    const { child, url } = await launch(t, root, explicit);
    const tree = await (await fetch(`${url}/api/tree`)).json();
    assert.deepEqual(tree.files, ['README.md']);
    assert.equal(tree.rootName, root.split('/').at(-1));
    assert.equal(
      await readFile(join(root, 'README.md'), 'utf8'),
      '# Original\n',
    );
    const stopped = once(child, 'exit');
    child.kill('SIGINT');
    const [code] = await stopped;
    assert.equal(code, 0);
  });
}
test('filters paths, enforces origins, saves explicitly, and rejects stale writes', async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, 'docs'));
  await mkdir(join(root, 'node_modules'));
  await writeFile(join(root, '.gitignore'), 'ignored.md\n');
  await writeFile(join(root, 'docs', '.gitignore'), 'private.md\n');
  for (const path of [
    'ignored.md',
    '.secret.md',
    'node_modules/a.md',
    'docs/private.md',
    'docs/guide.markdown',
  ])
    await writeFile(join(root, path), '# Test');
  await symlink(join(root, 'README.md'), join(root, 'linked.md'));
  const { url } = await launch(t, root);
  const api = (path) => `${url}/api/document?path=${encodeURIComponent(path)}`;
  assert.deepEqual((await (await fetch(`${url}/api/tree`)).json()).files, [
    'docs/guide.markdown',
    'README.md',
  ]);
  for (const path of [
    '../README.md',
    '.secret.md',
    'ignored.md',
    'linked.md',
    'docs/private.md',
    '/etc/passwd',
  ])
    assert.ok((await fetch(api(path))).status >= 400);
  const original = await (await fetch(api('README.md'))).json();
  const save = (body, origin = url) =>
    fetch(api('README.md'), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(origin ? { Origin: origin } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (
      await save(
        { content: '# Saved\n', version: original.version },
        'https://evil.example',
      )
    ).status,
    403,
  );
  assert.equal(
    (await save({ content: '# Saved\n', version: original.version }, ''))
      .status,
    403,
  );
  const saved = await save({ content: '# Saved\n', version: original.version });
  assert.equal(saved.status, 200);
  assert.equal(await readFile(join(root, 'README.md'), 'utf8'), '# Saved\n');
  assert.equal(
    (await save({ content: '# Stale', version: original.version })).status,
    409,
  );
  const current = await saved.json();
  await writeFile(join(root, 'README.md'), '# External');
  assert.equal(
    (await save({ content: '# Lost', version: current.version })).status,
    409,
  );
  assert.equal(await readFile(join(root, 'README.md'), 'utf8'), '# External');
  assert.equal(
    (
      await fetch(`${url}/api/tree`, {
        headers: { Origin: 'https://evil.example' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(`${url}/api/tree`, {
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      })
    ).status,
    403,
  );
});

test('listens on 18100 or the next free port without --port', async (t) => {
  const root = await fixture(t);
  // Hold 18100 and 18101 when they are free. When another process holds
  // them, the outcome is the same: the server lands on 18102 or above.
  for (const port of [18100, 18101]) {
    const blocker = createServer();
    const held = await new Promise((resolve) => {
      blocker.once('error', () => resolve(false));
      blocker.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (held) t.after(() => blocker.close());
  }
  const { url } = await launch(t, root, true, []);
  const port = Number(new URL(url).port);
  assert.ok(port >= 18102 && port <= 18199, `unexpected port ${port}`);
});

test('rejects unavailable ports and symlink roots', async (t) => {
  const root = await fixture(t);
  const occupied = createServer();
  await new Promise((resolve) => occupied.listen(0, '127.0.0.1', resolve));
  t.after(() => occupied.close());
  const result = run(
    root,
    '--no-open',
    '--port',
    String(occupied.address().port),
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /port is already in use/);
  await symlink(root, join(root, 'alias'));
  const linked = run(join(root, 'alias'), '--no-open', '--port', '0');
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /symlink/);
});

test('serves files of the folder by path with their content type', async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, 'page.html'), '<p>Page</p>');
  await writeFile(join(root, 'data.json'), '{}');
  await writeFile(join(root, 'notes.bin'), 'x');
  await mkdir(join(root, 'folder'));
  const { url } = await launch(t, root);
  const page = await fetch(`${url}/raw/page.html`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(page.headers.get('content-length'), '11');
  assert.equal(await page.text(), '<p>Page</p>');
  assert.equal(
    (await fetch(`${url}/raw/data.json`)).headers.get('content-type'),
    'application/json; charset=utf-8',
  );
  assert.equal(
    (await fetch(`${url}/raw/notes.bin`)).headers.get('content-type'),
    'application/octet-stream',
  );
  assert.equal((await fetch(`${url}/raw/folder`)).status, 404);
  assert.equal((await fetch(`${url}/raw/folder/`)).status, 400);
  const head = await fetch(`${url}/raw/page.html`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.match(head.headers.get('etag'), /^"[0-9a-f]{64}"$/);
  assert.equal(head.headers.get('content-length'), '11');
  const cached = await fetch(`${url}/raw/page.html`, {
    method: 'HEAD',
    headers: { 'If-None-Match': head.headers.get('etag') },
  });
  assert.equal(cached.status, 304);
  await writeFile(join(root, 'page.html'), '<p>Changed</p>');
  const changed = await fetch(`${url}/raw/page.html`, {
    method: 'HEAD',
    headers: { 'If-None-Match': head.headers.get('etag') },
  });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), head.headers.get('etag'));
  const tree = await (await fetch(`${url}/api/tree`)).json();
  assert.deepEqual(tree.files, ['page.html', 'README.md']);
});

test('enforces document limits, image policy, write permissions, and concurrent save conflicts', async (t) => {
  const root = await fixture(t);
  const max = 2 * 1024 * 1024;
  await writeFile(join(root, 'large.md'), 'x'.repeat(max + 1));
  await writeFile(join(root, 'boundary.md'), 'x'.repeat(max));
  await writeFile(
    join(root, 'image.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX2kAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  await writeFile(
    join(root, 'unsafe.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  await writeFile(join(root, 'fake.png'), '<script>alert(1)</script>');
  await chmod(join(root, 'README.md'), 0o640);
  const { url } = await launch(t, root);
  const doc = (name) => `${url}/api/document?path=${encodeURIComponent(name)}`;
  assert.equal((await fetch(doc('large.md'))).status, 413);
  assert.equal((await fetch(doc('boundary.md'))).status, 200);
  const image = await fetch(`${url}/api/asset?path=image.png`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('cache-control'), 'no-store');
  const svg = await fetch(`${url}/api/asset?path=unsafe.svg`);
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get('content-security-policy'), /sandbox/);
  assert.match(
    svg.headers.get('content-security-policy'),
    /default-src 'none'/,
  );
  for (const path of ['fake.png', '../image.png'])
    assert.ok(
      (await fetch(`${url}/api/asset?path=${encodeURIComponent(path)}`))
        .status >= 400,
    );
  const original = await (await fetch(doc('README.md'))).json();
  const save = (content, version = original.version) =>
    fetch(doc('README.md'), {
      method: 'PUT',
      headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, version }),
    });
  const attempts = await Promise.all([save('# First'), save('# Second')]);
  assert.deepEqual(attempts.map((result) => result.status).sort(), [200, 409]);
  assert.equal((await stat(join(root, 'README.md'))).mode & 0o777, 0o640);
  const latest = await (await fetch(doc('README.md'))).json();
  assert.equal((await save('x'.repeat(max + 1), latest.version)).status, 413);
  await chmod(join(root, 'README.md'), 0o444);
  const readonly = await (await fetch(doc('README.md'))).json();
  const refused = await save('# Forbidden', readonly.version);
  assert.equal(refused.status, 403);
  assert.deepEqual(await refused.json(), {
    error: 'You do not have permission to write this file.',
  });
});

test('explains a save after the file or its folder was deleted', async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n');
  const { url } = await launch(t, root);
  const doc = `${url}/api/document?path=${encodeURIComponent('docs/guide.md')}`;
  const save = (version) =>
    fetch(doc, {
      method: 'PUT',
      headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '# Draft\n', version }),
    });
  const { version } = await (await fetch(doc)).json();
  await rm(join(root, 'docs', 'guide.md'));
  const missingFile = await save(version);
  assert.equal(missingFile.status, 404);
  assert.deepEqual(await missingFile.json(), {
    error: 'The file no longer exists.',
  });
  await rm(join(root, 'docs'), { recursive: true });
  const missingFolder = await save(version);
  assert.equal(missingFolder.status, 404);
  // The code lets the client name the missing folder.
  assert.deepEqual(await missingFolder.json(), {
    error: 'The file or folder no longer exists.',
    code: 'ENOENT',
  });
});

/** Sends a request to `url` with a raw `Host` header, which fetch forbids. */
function raw(url, path, headers, method = 'GET', body) {
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, url),
      { method, headers, setHost: false },
      (res) => {
        res.resume();
        res.once('end', () => resolve(res.statusCode));
      },
    );
    req.once('error', reject);
    req.end(body);
  });
}
test('accepts only the printed Host header on the loopback address', async (t) => {
  const root = await fixture(t);
  const { url } = await launch(t, root);
  const port = new URL(url).port;
  assert.equal(await raw(url, '/api/tree', { Host: `127.0.0.1:${port}` }), 200);
  for (const host of [`192.0.2.1:${port}`, `localhost:${port}`])
    assert.equal(await raw(url, '/api/tree', { Host: host }), 403);
});
test('listens on another address with --host and guards against DNS rebinding', async (t) => {
  const root = await fixture(t);
  const { url, stderr } = await launch(t, root, true, [
    '--port',
    '0',
    '--host',
    '0.0.0.0',
  ]);
  const port = new URL(url).port;
  for (const host of [
    `192.0.2.1:${port}`,
    `[2001:db8::1]:${port}`,
    `localhost:${port}`,
    `${hostname()}:${port}`,
  ])
    assert.equal(await raw(url, '/api/tree', { Host: host }), 200, host);
  for (const host of [
    `evil.example:${port}`,
    `192.0.2.1:${Number(port) + 1}`,
    '192.0.2.1',
  ])
    assert.equal(await raw(url, '/api/tree', { Host: host }), 403, host);
  const { version } = await (
    await fetch(`${url}/api/document?path=README.md`)
  ).json();
  const save = (origin) =>
    raw(
      url,
      '/api/document?path=README.md',
      {
        Host: `192.0.2.1:${port}`,
        Origin: origin,
        'Content-Type': 'application/json',
      },
      'PUT',
      JSON.stringify({ content: '# Remote\n', version }),
    );
  assert.equal(await save(`http://127.0.0.1:${port}`), 403);
  assert.equal(await save(`http://192.0.2.1:${port}`), 200);
  assert.equal(await readFile(join(root, 'README.md'), 'utf8'), '# Remote\n');
  assert.match(stderr(), /without authentication/);
});
/** A port that was free a moment ago. */
async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
test('reads PORT and HOST when the options are absent', async (t) => {
  const root = await fixture(t);
  const port = await freePort();
  const fromEnv = await launch(t, root, true, [], {
    PORT: String(port),
    HOST: '127.0.0.1',
  });
  assert.equal(fromEnv.url, `http://127.0.0.1:${port}`);
  // PORT is strict: no search for the next free port.
  const taken = spawnSync(process.execPath, [cli.pathname, root, '--no-open'], {
    encoding: 'utf8',
    timeout: 5000,
    env: cleanEnv({ PORT: String(port) }),
  });
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, /port is already in use/);
  // An option wins over its variable.
  const fromOption = await launch(t, root, true, ['--port', '0'], {
    PORT: String(port),
  });
  assert.notEqual(new URL(fromOption.url).port, String(port));
});
test('accepts the public origin of a reverse proxy such as portless', async (t) => {
  const root = await fixture(t);
  const port = await freePort();
  const { url, stderr } = await launch(t, root, true, [], {
    PORT: String(port),
    HOST: '127.0.0.1',
    PORTLESS_URL: 'https://notes.localhost',
  });
  assert.equal(url, 'https://notes.localhost');
  assert.equal(stderr(), '');
  const direct = `http://127.0.0.1:${port}`;
  assert.equal(
    await raw(direct, '/api/tree', { Host: 'notes.localhost' }),
    200,
  );
  assert.equal(
    await raw(direct, '/api/tree', { Host: `127.0.0.1:${port}` }),
    200,
  );
  for (const host of ['evil.localhost', `notes.localhost:${port}`])
    assert.equal(await raw(direct, '/api/tree', { Host: host }), 403, host);
  const save = (host, origin) =>
    raw(
      direct,
      '/api/document?path=README.md',
      { Host: host, Origin: origin, 'Content-Type': 'application/json' },
      'PUT',
      '{}',
    );
  // 403 is the origin check; any other status passed it.
  assert.notEqual(
    await save('notes.localhost', 'https://notes.localhost'),
    403,
  );
  assert.equal(await save('notes.localhost', 'http://notes.localhost'), 403);
  assert.equal(await save('notes.localhost', direct), 403);
});
test('lets another site open the application in a tab, and nothing else', async (t) => {
  const root = await fixture(t);
  const { url } = await launch(t, root);
  const host = new URL(url).host;
  const get = (path, headers, method = 'GET') =>
    raw(url, path, { Host: host, ...headers }, method);
  const navigation = {
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Dest': 'document',
  };
  for (const site of ['cross-site', 'same-site']) {
    const from = { 'Sec-Fetch-Site': site };
    assert.equal(await get('/', { ...from, ...navigation }), 200, site);
    // The API, a frame, a script request, and a write stay closed.
    assert.equal(await get('/api/tree', { ...from, ...navigation }), 403);
    assert.equal(
      await get('/', {
        ...from,
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'iframe',
      }),
      403,
    );
    assert.equal(
      await get('/', {
        ...from,
        'Sec-Fetch-Mode': 'no-cors',
        'Sec-Fetch-Dest': 'script',
      }),
      403,
    );
    assert.equal(await get('/', { ...from, ...navigation }, 'POST'), 403);
  }
});
test('rejects a --public-url that is not an http or https URL', () => {
  for (const value of ['notes.localhost', 'ftp://notes.localhost']) {
    const result = run('--no-open', '--port', '0', '--public-url', value);
    assert.equal(result.status, 1, value);
    assert.match(result.stderr, /public URL/);
  }
});
test('rejects an empty or unavailable --host', () => {
  for (const host of ['', '192.0.2.1']) {
    const result = run('--no-open', '--port', '0', '--host', host);
    assert.equal(result.status, 1, host);
    assert.match(result.stderr, /--host|Host must/);
  }
});
