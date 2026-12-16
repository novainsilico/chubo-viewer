import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { SaveConflict } from '../../web/session.ts';
import { fetchTransport } from '../../web/transport.ts';

// Answers every request of the transport with `answer`.
function serve(t: TestContext, answer: () => Promise<Response>) {
  const original = globalThis.fetch;
  globalThis.fetch = answer;
  t.after(() => {
    globalThis.fetch = original;
  });
}
const failure = (status: number, body: object) => async () =>
  new Response(JSON.stringify(body), { status });

test('a refused write names the cause in plain words', async (t) => {
  serve(
    t,
    failure(403, {
      error: 'The file cannot be accessed. Check its permissions.',
      code: 'EACCES',
    }),
  );
  await assert.rejects(fetchTransport().save('a.md', 'Draft', '1'), {
    message: 'You do not have permission to write this file.',
  });
});

test('a save error without a known code keeps the message of the server', async (t) => {
  serve(t, failure(413, { error: 'Document exceeds the 2 MiB limit.' }));
  await assert.rejects(fetchTransport().save('a.md', 'Draft', '1'), {
    message: 'Document exceeds the 2 MiB limit.',
  });
});

test('a save conflict stays a conflict', async (t) => {
  serve(t, failure(409, { error: 'The document changed on disk.' }));
  await assert.rejects(
    fetchTransport().save('a.md', 'Draft', '1'),
    SaveConflict,
  );
});

test('an unreachable server is named', async (t) => {
  serve(t, async () => {
    throw new TypeError('Failed to fetch');
  });
  const unreachable = {
    message:
      'chubo-viewer does not respond. Check that it still runs in the terminal.',
  };
  await assert.rejects(fetchTransport().load('a.md'), unreachable);
  await assert.rejects(
    fetchTransport().save('a.md', 'Draft', '1'),
    unreachable,
  );
});
