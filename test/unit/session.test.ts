import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession,
  RECENT_EVENT_TIME,
  SaveConflict,
  type Caret,
  type SessionState,
  type Transport,
} from '../../web/session.ts';

// `normalize` stands for the Markdown serializer of the editor.
function harness(
  content = '# First\n',
  normalize = (markdown: string) => markdown,
) {
  const files = new Map([
    ['a.md', { content, version: '1' }],
    ['b.md', { content: '# Second\n', version: '1' }],
  ]);
  const transport: Transport = {
    async load(path) {
      const data = files.get(path);
      if (!data) throw new Error('Missing file');
      return { path, ...data };
    },
    async save(path, content, version) {
      const data = files.get(path);
      if (!data) throw new Error('Missing file');
      if (data.version !== version) throw new SaveConflict('Old version');
      const next = { content, version: String(Number(version) + 1) };
      files.set(path, next);
      return { path, ...next };
    },
  };
  let confirm = false;
  let time = '14:02';
  const editors: ReturnType<typeof fakeEditor>[] = [];
  const states: SessionState[] = [];
  // The pending timer calls, in the order of their start.
  const timers: { callback: () => void; ms: number; cancelled: boolean }[] = [];
  const session = createSession(
    {
      transport,
      async createEditor(body, _document, onChange) {
        const editor = fakeEditor(normalize(body), onChange);
        editors.push(editor);
        return editor;
      },
      confirmDiscard: () => confirm,
      localTime: () => time,
      later(callback, ms) {
        const timer = { callback, ms, cancelled: false };
        timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
    },
    (state) => states.push(state),
  );
  return {
    session,
    files,
    transport,
    editors,
    states,
    editor: () => editors.at(-1)!,
    // The timers that have not run and are not cancelled.
    timers: () => timers.filter(({ cancelled }) => !cancelled),
    // Runs the pending timers, as when their time has passed.
    elapse() {
      for (const timer of timers.splice(0))
        if (!timer.cancelled) timer.callback();
    },
    confirm: (value: boolean) => {
      confirm = value;
    },
    clock: (value: string) => {
      time = value;
    },
  };
}
function fakeEditor(markdown: string, onChange: () => void) {
  return {
    editable: true,
    pending: false,
    resolves: true,
    // The purposes that the session gave for each resolution of the drafts.
    purposes: [] as string[],
    destroyed: false,
    // The caret of the editor, and the carets that the session placed.
    place: { block: 0, offset: 0 } as Caret,
    placed: [] as Caret[],
    caret() {
      return this.place;
    },
    placeCaret(caret: Caret) {
      this.placed.push(caret);
    },
    getMarkdown: () => markdown,
    fallback: false,
    reformats() {
      return this.fallback;
    },
    setEditable(value: boolean) {
      this.editable = value;
    },
    hasPendingDrafts() {
      return this.pending;
    },
    async resolvePendingDrafts(purpose: string) {
      this.purposes.push(purpose);
      if (this.resolves) this.pending = false;
      return this.resolves;
    },
    async destroy() {
      this.destroyed = true;
    },
    change(value: string) {
      markdown = value;
      onChange();
    },
  };
}

test('open starts read-only and publishes state; edit and change make a dirty editable draft', async () => {
  const h = harness();
  assert.deepEqual(h.session.state(), {
    document: undefined,
    editing: false,
    dirty: false,
    busy: false,
    saving: false,
    conflict: false,
    diskChangedAt: '',
    status: '',
    recent: '',
    error: '',
    saveFailed: false,
  });
  assert.equal(h.session.draft(), '');
  assert.equal(await h.session.open('a.md'), true);
  assert.equal(h.session.state().status, '');
  assert.equal(h.session.state().editing, false);
  assert.equal(h.editor().editable, false);
  assert.deepEqual(h.states.at(-1), h.session.state());
  h.session.edit();
  h.editor().change('Changed');
  assert.equal(h.session.state().dirty, true);
  assert.equal(h.session.state().status, '');
  assert.equal(h.editor().editable, true);
});

test('source is the file as on disk, and the draft while editing', async () => {
  const h = harness(
    '---\ntitle: Notes\n---\nBody',
    (markdown) => markdown.trim() + '\n',
  );
  assert.equal(h.session.source(), '');
  await h.session.open('a.md');
  assert.equal(h.session.source(), '---\ntitle: Notes\n---\nBody');
  h.session.edit();
  assert.equal(h.session.source(), '---\ntitle: Notes\n---\nBody\n');
  h.editor().change('New body');
  assert.equal(h.session.source(), '---\ntitle: Notes\n---\nNew body');
  await h.session.save();
  assert.equal(h.session.source(), '---\ntitle: Notes\n---\nNew body');
});

for (const prefix of [
  '---\ntitle: Notes\n---\n',
  '---\r\ntitle: Notes\r\n---\r\n',
]) {
  test(`save and draft preserve ${prefix.includes('\r') ? 'CRLF' : 'LF'} frontmatter and use the loaded version`, async () => {
    const h = harness(prefix + 'Body');
    await h.session.open('a.md');
    h.session.edit();
    h.editor().change('New body');
    assert.equal(h.session.draft(), prefix + 'New body');
    await h.session.save();
    assert.deepEqual(h.files.get('a.md'), {
      content: prefix + 'New body',
      version: '2',
    });
    assert.equal(h.session.state().document?.version, '2');
    assert.equal(h.session.state().status, 'Saved at 14:02');
    assert.equal(h.session.state().editing, true);
    assert.equal(h.session.state().dirty, false);
    assert.equal(h.editor().editable, true);
  });
}

test('old-version save retains the draft and reports conflict with the time of the change', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  h.clock('14:06');
  await h.session.save();
  assert.equal(h.session.state().conflict, true);
  assert.equal(h.session.state().diskChangedAt, '14:06');
  assert.equal(h.session.state().error, '');
  assert.equal(h.session.state().status, 'Not saved at 14:06');
  assert.equal(h.session.state().editing, true);
  assert.equal(h.session.draft(), 'Draft');
  h.clock('14:07');
  assert.equal(await h.session.refresh(), false);
  assert.equal(h.session.state().diskChangedAt, '14:06');
  h.files.set('a.md', { content: 'Newer', version: '3' });
  h.clock('14:09');
  assert.equal(await h.session.refresh(), false);
  assert.equal(h.session.state().diskChangedAt, '14:09');
  assert.equal(h.session.state().status, 'Not saved at 14:06');
});

test('a refused save keeps the time when the change on disk was detected', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  h.clock('14:05');
  await h.session.refresh();
  h.clock('14:06');
  await h.session.save();
  assert.equal(h.session.state().conflict, true);
  assert.equal(h.session.state().diskChangedAt, '14:05');
});

test('overwrite saves the draft over the current version on disk', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.save();
  h.files.set('a.md', { content: 'Newer', version: '3' });
  h.clock('14:08');
  await h.session.overwrite();
  assert.deepEqual(h.files.get('a.md'), { content: 'Draft', version: '4' });
  assert.deepEqual(h.session.state(), {
    document: { path: 'a.md', version: '4' },
    editing: true,
    dirty: false,
    busy: false,
    saving: false,
    conflict: false,
    diskChangedAt: '',
    status: 'Saved at 14:08',
    recent: 'Saved at 14:08',
    error: '',
    saveFailed: false,
  });
});

test('overwrite writes nothing without a save conflict', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.overwrite();
  assert.deepEqual(h.files.get('a.md'), { content: 'External', version: '2' });
  assert.equal(h.session.state().editing, true);
  assert.equal(h.session.draft(), 'Draft');
});

test('overwrite waits for unresolved component drafts', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.save();
  h.editor().pending = true;
  h.editor().resolves = false;
  await h.session.overwrite();
  assert.deepEqual(h.files.get('a.md'), { content: 'External', version: '2' });
  assert.equal(h.session.state().conflict, true);
});

test('overwrite keeps the conflict when the file changes again during the write', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.save();
  const load = h.transport.load;
  h.transport.load = async (path) => {
    const data = await load(path);
    h.files.set('a.md', { content: 'Racing', version: '5' });
    return data;
  };
  await h.session.overwrite();
  assert.deepEqual(h.files.get('a.md'), { content: 'Racing', version: '5' });
  assert.equal(h.session.state().conflict, true);
  assert.equal(h.session.state().editing, true);
  assert.equal(h.session.draft(), 'Draft');
});

test('ordinary save failure keeps the draft and offers to copy it', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.delete('a.md');
  await h.session.save();
  assert.equal(
    h.session.state().error,
    'Unable to save: Missing file. Your draft is kept. Copy it to keep it elsewhere.',
  );
  assert.equal(h.session.state().saveFailed, true);
  assert.equal(h.session.state().conflict, false);
  assert.equal(h.session.state().saving, false);
  assert.equal(h.session.draft(), 'Draft');
});

for (const reason of [
  'You do not have permission to write this file.',
  'Is the disk full?',
  'The disk is full!',
]) {
  test(`a save error keeps the punctuation of its reason: ${reason}`, async () => {
    const h = harness();
    await h.session.open('a.md');
    h.session.edit();
    h.editor().change('Draft');
    h.transport.save = async () => {
      throw new Error(reason);
    };
    await h.session.save();
    assert.equal(
      h.session.state().error,
      `Unable to save: ${reason} Your draft is kept. Copy it to keep it elsewhere.`,
    );
  });
}

test('a new error or a new save attempt withdraws the offer to copy the draft', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  const save = h.transport.save;
  h.transport.save = async () => {
    throw new Error('Disk failure');
  };
  await h.session.save();
  assert.equal(h.session.state().saveFailed, true);
  h.transport.save = save;
  await h.session.save();
  assert.equal(h.session.state().saveFailed, false);
  assert.equal(h.session.state().error, '');
  h.session.edit();
  h.editor().change('Second draft');
  h.transport.save = async () => {
    throw new Error('Disk failure');
  };
  await h.session.save();
  assert.equal(h.session.state().saveFailed, true);
  h.files.delete('a.md');
  await h.session.refresh();
  assert.match(h.session.state().error, /^Unable to refresh a\.md/);
  assert.equal(h.session.state().saveFailed, false);
});

test('a save conflict is no failed save to copy', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.save();
  assert.equal(h.session.state().conflict, true);
  assert.equal(h.session.state().saveFailed, false);
});

test('dirty navigation requires confirmation', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  assert.equal(await h.session.open('b.md'), false);
  assert.equal(h.session.state().document?.path, 'a.md');
  h.confirm(true);
  assert.equal(await h.session.open('b.md'), true);
  assert.equal(h.session.state().document?.path, 'b.md');
});

test('discard reloads only with confirmation', async () => {
  const h = harness();
  assert.equal(await h.session.discard(), false);
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  assert.equal(await h.session.discard(), false);
  h.confirm(true);
  assert.equal(await h.session.discard(), true);
  assert.equal(h.session.draft(), '# First\n');
  assert.equal(h.session.state().editing, false);
});

test('unresolved component drafts block open and save', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.editor().pending = true;
  h.editor().resolves = false;
  h.confirm(true);
  assert.equal(await h.session.open('b.md'), false);
  await h.session.save();
  assert.equal(h.session.state().document?.path, 'a.md');
  assert.equal(h.files.get('a.md')?.version, '1');
  assert.equal(h.session.draft(), 'Draft');
  // The draft guard says whether the edits would be saved or left.
  assert.deepEqual(h.editor().purposes, ['leave', 'save']);
});

test('clean refresh reinstalls the document, keeps edit mode and the place of the caret', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  const old = h.editor();
  old.place = { block: 2, offset: 5 };
  h.files.set('a.md', { content: 'External', version: '2' });
  h.clock('14:05');
  assert.equal(await h.session.refresh(), true);
  assert.equal(old.destroyed, true);
  assert.equal(h.session.draft(), 'External');
  assert.equal(h.session.state().editing, true);
  assert.equal(h.session.state().dirty, false);
  assert.equal(h.editor().editable, true);
  assert.deepEqual(h.editor().placed, [{ block: 2, offset: 5 }]);
  assert.equal(h.session.state().status, 'Updated from disk at 14:05');
  assert.equal(h.session.state().recent, 'Updated from disk at 14:05');
  h.elapse();
  assert.equal(h.session.state().recent, '');
  assert.equal(h.session.state().editing, true);
  assert.equal(h.session.state().status, 'Updated from disk at 14:05');
  // The new version is the baseline of the draft.
  h.editor().change('External and mine');
  assert.equal(h.session.state().dirty, true);
});

test('clean refresh while reading shows the time of the update', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.files.set('a.md', { content: 'External', version: '2' });
  h.clock('14:05');
  assert.equal(await h.session.refresh(), true);
  assert.equal(h.session.state().editing, false);
  assert.equal(h.session.state().status, 'Updated from disk at 14:05');
  // The state label shows only while editing.
  assert.equal(h.session.state().recent, '');
  assert.deepEqual(h.editor().placed, []);
});

for (const pending of [false, true]) {
  test(`refresh retains ${pending ? 'pending component' : 'dirty Markdown'} drafts`, async () => {
    const h = harness();
    await h.session.open('a.md');
    h.files.set('a.md', { content: 'Earlier', version: '1b' });
    await h.session.refresh();
    assert.equal(h.session.state().status, 'Updated from disk at 14:02');
    h.session.edit();
    if (pending) h.editor().pending = true;
    else h.editor().change('Draft');
    const draft = h.session.draft();
    h.files.set('a.md', { content: 'External', version: '2' });
    h.clock('14:05');
    assert.equal(await h.session.refresh(), false);
    assert.equal(h.session.draft(), draft);
    assert.equal(h.session.state().diskChangedAt, '14:05');
    assert.equal(h.session.state().conflict, false);
    assert.equal(h.session.state().status, '');
    h.clock('14:06');
    assert.equal(await h.session.refresh(), false);
    assert.equal(h.session.state().diskChangedAt, '14:05');
    h.files.set('a.md', { content: 'Again', version: '3' });
    h.clock('14:09');
    assert.equal(await h.session.refresh(), false);
    assert.equal(h.session.state().diskChangedAt, '14:09');
  });
}

test('discarding a draft after a change on disk loads the disk version', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.save();
  h.confirm(true);
  assert.equal(await h.session.discard(), true);
  assert.equal(h.session.draft(), 'External');
  assert.equal(h.session.state().conflict, false);
  assert.equal(h.session.state().diskChangedAt, '');
  assert.equal(h.session.state().editing, false);
});

test('a failed open keeps the status of the open document', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.files.set('a.md', { content: 'External', version: '2' });
  h.clock('14:05');
  await h.session.refresh();
  assert.equal(await h.session.open('missing.md'), false);
  assert.equal(h.session.state().status, 'Updated from disk at 14:05');
  assert.equal(
    h.session.state().error,
    'Unable to open missing.md: Missing file. Choose another document or try again.',
  );
});

test('an open error ends its reason with one period', async () => {
  const h = harness();
  h.transport.load = async () => {
    throw new Error('The file or folder no longer exists.');
  };
  assert.equal(await h.session.open('gone.md'), false);
  assert.equal(
    h.session.state().error,
    'Unable to open gone.md: The file or folder no longer exists. Choose another document or try again.',
  );
});

test('a second open is refused while loading', async () => {
  const h = harness();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const load = h.transport.load;
  h.transport.load = async (path) => {
    await gate;
    return load(path);
  };
  const opening = h.session.open('a.md');
  await Promise.resolve();
  assert.equal(h.session.state().busy, true);
  assert.equal(await h.session.open('b.md'), false);
  release();
  assert.equal(await opening, true);
});

test('canLeave rejects dirty Markdown and pending drafts', async () => {
  const h = harness();
  assert.equal(h.session.canLeave(), true);
  await h.session.open('a.md');
  h.editor().pending = true;
  assert.equal(h.session.canLeave(), false);
  h.editor().pending = false;
  h.session.edit();
  h.editor().change('Draft');
  assert.equal(h.session.canLeave(), false);
  h.editor().change('# First\n');
  assert.equal(h.session.canLeave(), true);
});

test('compare shows the change on disk and the draft, and changes nothing', async () => {
  const h = harness('---\ntitle: A\n---\n# First\n\nOne\n');
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('# First\n\nOne\nMine\n');
  h.files.set('a.md', {
    content: '---\ntitle: A\n---\n# Theirs\n\nOne\n',
    version: '2',
  });
  await h.session.refresh();
  const check = async () => {
    const before = h.session.state();
    const published = h.states.length;
    assert.deepEqual(await h.session.compare(), {
      disk: {
        kind: 'changed',
        hunks: [
          {
            foldedBefore: 0,
            lines: [
              { kind: 'unchanged', text: '---', oldLine: 1, newLine: 1 },
              { kind: 'unchanged', text: 'title: A', oldLine: 2, newLine: 2 },
              { kind: 'unchanged', text: '---', oldLine: 3, newLine: 3 },
              { kind: 'removed', text: '# First', oldLine: 4 },
              { kind: 'added', text: '# Theirs', newLine: 4 },
              { kind: 'unchanged', text: '', oldLine: 5, newLine: 5 },
              { kind: 'unchanged', text: 'One', oldLine: 6, newLine: 6 },
            ],
          },
        ],
        foldedAfter: 0,
      },
      draft: {
        kind: 'changed',
        hunks: [
          {
            foldedBefore: 3,
            lines: [
              { kind: 'unchanged', text: '# First', oldLine: 4, newLine: 4 },
              { kind: 'unchanged', text: '', oldLine: 5, newLine: 5 },
              { kind: 'unchanged', text: 'One', oldLine: 6, newLine: 6 },
              { kind: 'added', text: 'Mine', newLine: 7 },
            ],
          },
        ],
        foldedAfter: 0,
      },
    });
    assert.deepEqual(h.session.state(), before);
    assert.equal(h.states.length, published);
    assert.equal(
      h.session.draft(),
      '---\ntitle: A\n---\n# First\n\nOne\nMine\n',
    );
  };
  await check();
  // A refused save keeps the same comparison.
  await h.session.save();
  assert.equal(h.session.state().conflict, true);
  await check();
  assert.equal(h.session.state().document?.version, '1');
});

test('the draft comparison includes fallback reformatting and a save reports it', async () => {
  const h = harness('* One\n* Two\n', (markdown) =>
    markdown.replaceAll('* ', '- '),
  );
  await h.session.open('a.md');
  h.editor().fallback = true;
  h.session.edit();
  assert.equal(h.session.state().dirty, false);
  assert.equal((await h.session.compare()).draft.kind, 'changed');
  h.editor().change('- One\n- Two\n- Three\n');
  const { draft } = await h.session.compare();
  assert.deepEqual(draft, {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 0,
        lines: [
          { kind: 'removed', text: '* One', oldLine: 1 },
          { kind: 'removed', text: '* Two', oldLine: 2 },
          { kind: 'added', text: '- One', newLine: 1 },
          { kind: 'added', text: '- Two', newLine: 2 },
          { kind: 'added', text: '- Three', newLine: 3 },
        ],
      },
    ],
    foldedAfter: 0,
  });
});

test('a fallback save keeps the short status and explains reformatting in the label', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.editor().fallback = true;
  h.session.edit();
  h.editor().change('# Changed\n');
  await h.session.save();
  assert.equal(h.session.state().status, 'Saved at 14:02');
  assert.equal(
    h.session.state().recent,
    'Saved at 14:02. This save reformatted the file.',
  );
});

test('compare starts from the version that a clean refresh or a save installed', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.files.set('a.md', { content: 'Refreshed\n', version: '2' });
  await h.session.refresh();
  assert.deepEqual((await h.session.compare()).disk, { kind: 'same' });
  h.session.edit();
  h.editor().change('Saved\n');
  await h.session.save();
  h.files.set('a.md', { content: 'Saved\nTheirs\n', version: '9' });
  assert.deepEqual((await h.session.compare()).disk, {
    kind: 'changed',
    hunks: [
      {
        foldedBefore: 0,
        lines: [
          { kind: 'unchanged', text: 'Saved', oldLine: 1, newLine: 1 },
          { kind: 'added', text: 'Theirs', newLine: 2 },
        ],
      },
    ],
    foldedAfter: 0,
  });
});

test('a failed compare rejects and keeps the draft and the state', async () => {
  const h = harness();
  await assert.rejects(h.session.compare(), /No document is open/);
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.delete('a.md');
  const before = h.session.state();
  await assert.rejects(h.session.compare(), /Missing file/);
  assert.deepEqual(h.session.state(), before);
  assert.equal(h.session.draft(), 'Draft');
});

test('discard asks with the confirmation it is given', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.save();
  h.confirm(true);
  const asked: string[] = [];
  const answer = (value: boolean) => () => {
    asked.push(String(value));
    return value;
  };
  assert.equal(await h.session.discard({ confirm: answer(false) }), false);
  assert.equal(h.session.draft(), 'Draft');
  assert.equal(h.session.state().conflict, true);
  h.confirm(false);
  assert.equal(await h.session.discard({ confirm: answer(true) }), true);
  assert.deepEqual(asked, ['false', 'true']);
  assert.equal(h.session.draft(), 'External');
  assert.equal(h.session.state().conflict, false);
});

test('save keeps editing with the same editor and makes the saved draft the baseline', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  const editor = h.editor();
  editor.change('Second');
  await h.session.save();
  assert.deepEqual(h.files.get('a.md'), { content: 'Second', version: '2' });
  // The editor stays, with its caret, scroll position, and undo history.
  assert.equal(h.editors.length, 1);
  assert.equal(editor.destroyed, false);
  assert.equal(editor.editable, true);
  assert.equal(h.session.state().editing, true);
  assert.equal(h.session.state().dirty, false);
  assert.equal(h.session.state().status, 'Saved at 14:02');
  assert.equal(h.session.state().recent, 'Saved at 14:02');
  assert.equal(h.session.canLeave(), true);
  assert.deepEqual((await h.session.compare()).draft, { kind: 'same' });
  // An undo to the text before the save makes the draft dirty again.
  editor.change('# First\n');
  assert.equal(h.session.state().dirty, true);
  assert.equal(h.session.state().recent, '');
  editor.change('Second');
  assert.equal(h.session.state().dirty, false);
  // The next save starts from the saved version.
  editor.change('Third');
  await h.session.save();
  assert.deepEqual(h.files.get('a.md'), { content: 'Third', version: '3' });
  assert.equal(h.session.state().editing, true);
});

test('one timer clears the recent event; an edit or a new save replaces it', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  await h.session.save();
  assert.equal(h.session.state().recent, 'Saved at 14:02');
  assert.deepEqual(
    h.timers().map(({ ms }) => ms),
    [RECENT_EVENT_TIME],
  );
  h.elapse();
  assert.equal(h.session.state().recent, '');
  // The status line keeps the time of the save.
  assert.equal(h.session.state().status, 'Saved at 14:02');
  assert.deepEqual(h.timers(), []);

  // A new edit ends the recent event and cancels its timer.
  await h.session.save();
  assert.equal(h.session.state().recent, 'No changes to save');
  h.editor().change('Draft, again');
  assert.equal(h.session.state().recent, '');
  assert.deepEqual(h.timers(), []);

  // A new save restarts the one timer.
  h.clock('14:03');
  await h.session.save();
  assert.equal(h.session.state().recent, 'Saved at 14:03');
  await h.session.save();
  assert.equal(h.session.state().recent, 'No changes to save');
  assert.equal(h.timers().length, 1);
  h.elapse();
  assert.equal(h.session.state().recent, '');
  assert.equal(h.session.state().editing, true);
});

test('a save without changes writes nothing and says so', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  const writes: string[] = [];
  const save = h.transport.save;
  h.transport.save = async (path, content, version) => {
    writes.push(content);
    return save(path, content, version);
  };
  await h.session.save();
  assert.deepEqual(writes, []);
  assert.deepEqual(h.files.get('a.md'), { content: '# First\n', version: '1' });
  assert.equal(h.session.state().recent, 'No changes to save');
  assert.equal(h.session.state().status, '');
  assert.equal(h.session.state().editing, true);
  // An applied component edit makes the draft dirty: the save writes it.
  const editor = h.editor();
  editor.purposes.splice(0);
  editor.pending = true;
  editor.resolvePendingDrafts = async (purpose: string) => {
    editor.purposes.push(purpose);
    editor.pending = false;
    editor.change('# First\n\n$$x^2$$\n');
    return true;
  };
  await h.session.save();
  assert.deepEqual(writes, ['# First\n\n$$x^2$$\n']);
  assert.deepEqual(editor.purposes, ['save']);
  assert.equal(h.session.state().recent, 'Saved at 14:02');
  // Without an open editing session, a save does nothing.
  await h.session.open('b.md');
  await h.session.save();
  assert.deepEqual(writes, ['# First\n\n$$x^2$$\n']);
  assert.equal(h.session.state().recent, '');
});

test('an edit during a save stays in the draft and keeps it dirty', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Saved text');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const save = h.transport.save;
  h.transport.save = async (path, content, version) => {
    await gate;
    return save(path, content, version);
  };
  const saving = h.session.save();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.session.state().saving, true);
  assert.equal(h.editor().editable, true);
  h.editor().change('Saved text and more');
  release();
  await saving;
  assert.deepEqual(h.files.get('a.md'), {
    content: 'Saved text',
    version: '2',
  });
  assert.equal(h.session.state().dirty, true);
  assert.equal(h.session.state().editing, true);
  assert.equal(h.session.state().status, 'Saved at 14:02');
  // The label says "Unsaved changes", not the save.
  assert.equal(h.session.state().recent, '');
  assert.equal(h.session.draft(), 'Saved text and more');
});

test('a failed save and a conflict keep editing and the unsaved draft', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  const save = h.transport.save;
  h.transport.save = async () => {
    throw new Error('Disk failure');
  };
  await h.session.save();
  for (const [key, value] of Object.entries({
    editing: true,
    dirty: true,
    saving: false,
    recent: '',
    saveFailed: true,
  }))
    assert.equal(h.session.state()[key as keyof SessionState], value, key);
  assert.equal(h.editor().editable, true);
  h.transport.save = save;
  h.files.set('a.md', { content: 'External', version: '2' });
  await h.session.save();
  for (const [key, value] of Object.entries({
    editing: true,
    dirty: true,
    conflict: true,
    recent: '',
    saveFailed: false,
  }))
    assert.equal(h.session.state()[key as keyof SessionState], value, key);
  assert.equal(h.session.draft(), 'Draft');
  assert.equal(h.editors.length, 1);
});

test('finishing a clean draft ends editing in place, without a confirmation', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  await h.session.save();
  assert.equal(h.session.state().recent, 'Saved at 14:02');
  assert.equal(await h.session.discard(), true);
  assert.equal(h.session.state().editing, false);
  assert.equal(h.editor().editable, false);
  // The editor shows the saved version: no reload, and the status stays.
  assert.equal(h.editors.length, 1);
  assert.equal(h.session.state().status, 'Saved at 14:02');
  assert.equal(h.session.state().recent, '');
  assert.deepEqual(h.timers(), []);
  assert.equal(h.session.draft(), 'Draft');
  // A clean draft under a newer version on disk loads that version.
  h.session.edit();
  h.editor().pending = true;
  h.files.set('a.md', { content: 'External', version: '3' });
  await h.session.refresh();
  assert.equal(h.session.state().diskChangedAt, '14:02');
  assert.equal(await h.session.discard(), true);
  assert.equal(h.session.draft(), 'External');
  assert.equal(h.session.state().editing, false);
});

test('opening another document ends editing and the recent event', async () => {
  const h = harness();
  await h.session.open('a.md');
  h.session.edit();
  h.editor().change('Draft');
  await h.session.save();
  assert.equal(h.session.state().recent, 'Saved at 14:02');
  assert.equal(await h.session.open('b.md'), true);
  assert.equal(h.session.state().document?.path, 'b.md');
  assert.equal(h.session.state().editing, false);
  assert.equal(h.session.state().recent, '');
  assert.deepEqual(h.timers(), []);
});
