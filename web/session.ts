import { diffLines, type LineDiff } from './diff.ts';
import { splitFrontmatter } from './frontmatter.ts';
import { sentence } from './messages.ts';

export type DocumentData = { path: string; content: string; version: string };
export class SaveConflict extends Error {}
export type Transport = {
  load(path: string): Promise<DocumentData>;
  save(path: string, content: string, version: string): Promise<DocumentData>;
};
// Why the session resolves the pending drafts: before it saves the document,
// or before it leaves the draft, to open a document or to discard.
export type DraftPurpose = 'save' | 'leave';
// The place of the caret: the index of its top-level block, and its offset in
// the text of that block. The session keeps it across a reload and does not
// read it.
export type Caret = { block: number; offset: number };
export type SessionEditor = {
  getMarkdown(): string;
  reformats(): boolean;
  setEditable(editable: boolean): void;
  hasPendingDrafts(): boolean;
  resolvePendingDrafts(purpose: DraftPurpose): Promise<boolean>;
  caret(): Caret;
  // Puts the caret at the same place, or at the nearest valid place when the
  // document no longer has it.
  placeCaret(caret: Caret): void;
  destroy(): Promise<void>;
};
export type SessionPorts = {
  transport: Transport;
  createEditor(
    body: string,
    document: DocumentData,
    onChange: () => void,
  ): Promise<SessionEditor>;
  confirmDiscard(): boolean | Promise<boolean>;
  // The current local time as the interface shows it, for example "14:05".
  localTime(): string;
  // Calls `callback` once after `ms` milliseconds. The returned function
  // cancels the call.
  later(callback: () => void, ms: number): () => void;
};
// How long the state label shows a recent event, in milliseconds.
export const RECENT_EVENT_TIME = 4000;
export type SessionState = {
  document: { path: string; version: string } | undefined;
  editing: boolean;
  dirty: boolean;
  busy: boolean;
  saving: boolean;
  conflict: boolean;
  // The local time when the session found a newer file on disk under the
  // draft, or an empty string.
  diskChangedAt: string;
  status: string;
  // A recent event of the editing session, for the state label: "Saved at
  // 14:02", "No changes to save", or "Updated from disk at 14:05". It clears
  // after RECENT_EVENT_TIME, or earlier when the draft changes, a save
  // starts, or editing ends. Otherwise an empty string.
  recent: string;
  error: string;
  // The error text explains a failed save, other than a conflict: the draft
  // exists only in the browser.
  saveFailed: boolean;
};
// The two comparisons behind a change on disk.
export type Comparison = {
  // From the version that the session opened to the version on disk now.
  disk: LineDiff;
  // From the document when editing started, or when the draft was last
  // saved, to the draft.
  draft: LineDiff;
};
export type Session = {
  state(): SessionState;
  open(path: string, options?: { discard?: boolean }): Promise<boolean>;
  edit(): void;
  save(): Promise<void>;
  overwrite(): Promise<void>;
  discard(options?: {
    confirm?: () => boolean | Promise<boolean>;
  }): Promise<boolean>;
  refresh(): Promise<boolean>;
  // Leaves the document, with the discard confirmation of a dirty draft, so
  // that the viewer can show something else. True when nothing is open.
  close(): Promise<boolean>;
  compare(): Promise<Comparison>;
  canLeave(): boolean;
  draft(): string;
  // The Markdown to copy or export: the draft while editing, otherwise the
  // file exactly as it is on disk.
  source(): string;
};
// The reason of a failure as a sentence that ends with one punctuation mark.
const reasonText = (reason: unknown) =>
  sentence(reason instanceof Error ? reason.message : String(reason));

export function createSession(
  ports: SessionPorts,
  onState: (state: SessionState) => void,
): Session {
  let current: SessionState = {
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
  };
  let editor: SessionEditor | undefined;
  // The Markdown of the editor when editing started or when the draft was
  // last saved: the draft is dirty when it differs.
  let baseline = '';
  let prefix = '';
  // The text of the open version, exactly as it is on disk.
  let opened = '';
  let appliedEditable: boolean | undefined;
  let changedVersion = '';
  let cancelRecent: (() => void) | undefined;
  const state = (): SessionState => ({
    ...current,
    document: current.document && { ...current.document },
  });
  function change(patch: Partial<SessionState>) {
    // A new error text replaces the explanation of a failed save.
    current = {
      ...current,
      ...('error' in patch ? { saveFailed: false } : {}),
      ...patch,
    };
    // One timer clears the recent event. A new event restarts it.
    if ('recent' in patch) {
      cancelRecent?.();
      cancelRecent = current.recent
        ? ports.later(() => {
            cancelRecent = undefined;
            change({ recent: '' });
          }, RECENT_EVENT_TIME)
        : undefined;
    }
    // A save keeps the editor editable, so that the caret, the focus, and
    // the typing stay. An edit during the save leaves the draft dirty.
    const editable = current.editing && !current.busy;
    if (editor && appliedEditable !== editable) {
      appliedEditable = editable;
      editor.setEditable(editable);
    }
    onState(state());
  }
  function syncDirty() {
    if (!current.editing || !editor) return;
    const dirty = editor.getMarkdown() !== baseline;
    // A change of the draft ends the recent event in the label.
    if (dirty !== current.dirty || (dirty && current.recent))
      change({ dirty, ...(dirty ? { recent: '' } : {}) });
  }
  async function approveDiscard(confirm = () => ports.confirmDiscard()) {
    if (editor && !(await editor.resolvePendingDrafts('leave'))) return false;
    syncDirty();
    return !current.dirty || (await confirm());
  }
  async function install(data: DocumentData) {
    const split = splitFrontmatter(data.content);
    await editor?.destroy();
    editor = undefined;
    appliedEditable = undefined;
    changedVersion = '';
    change({
      document: undefined,
      editing: false,
      dirty: false,
      conflict: false,
      diskChangedAt: '',
      recent: '',
    });
    editor = await ports.createEditor(split.body, data, syncDirty);
    prefix = split.prefix;
    opened = data.content;
    baseline = editor.getMarkdown();
    change({ document: { path: data.path, version: data.version } });
  }
  async function open(path: string, options?: { discard?: boolean }) {
    if (current.busy || current.saving) return false;
    if (!options?.discard && !(await approveDiscard())) return false;
    if (current.busy || current.saving) return false;
    const status = current.status;
    change({ busy: true, error: '', status: 'Loading document…' });
    try {
      await install(await ports.transport.load(path));
      change({ status: '' });
      return true;
    } catch (reason) {
      change({
        error: `Unable to open ${path}: ${reasonText(reason)} Choose another document or try again.`,
        status,
      });
      return false;
    } finally {
      change({ busy: false });
    }
  }
  // Resolves the component drafts and checks that the draft can be written.
  async function writable(conflict: boolean) {
    const ready = () =>
      !!editor &&
      !!current.document &&
      current.editing &&
      !current.busy &&
      !current.saving &&
      current.conflict === conflict;
    if (!ready() || !(await editor!.resolvePendingDrafts('save'))) return false;
    syncDirty();
    return ready();
  }
  // Writes the draft over the version that `version` returns. Editing goes
  // on: the saved draft becomes the baseline.
  async function write(version: (path: string) => Promise<string>) {
    const path = current.document!.path;
    const markdown = editor!.getMarkdown();
    change({ saving: true, error: '', recent: '' });
    try {
      const data = await ports.transport.save(
        path,
        prefix + markdown,
        await version(path),
      );
      baseline = markdown;
      opened = data.content;
      changedVersion = '';
      const saved = `Saved at ${ports.localTime()}`;
      // An edit during the save is not on disk: the draft stays dirty.
      const dirty = !!editor && editor.getMarkdown() !== baseline;
      change({
        document: { path: data.path, version: data.version },
        dirty,
        conflict: false,
        diskChangedAt: '',
        status: saved,
        recent: dirty
          ? ''
          : editor?.reformats()
            ? `${saved}. This save reformatted the file.`
            : saved,
      });
    } catch (reason) {
      const conflict = reason instanceof SaveConflict;
      change({
        ...(conflict
          ? {
              conflict: true,
              diskChangedAt: current.diskChangedAt || ports.localTime(),
            }
          : {}),
        error: conflict
          ? ''
          : `Unable to save: ${reasonText(reason)} Your draft is kept. Copy it to keep it elsewhere.`,
        saveFailed: !conflict,
        status: `Not saved at ${ports.localTime()}`,
      });
    } finally {
      change({ saving: false });
    }
  }
  return {
    state,
    open,
    edit() {
      if (!editor || current.busy) return;
      baseline = editor.getMarkdown();
      change({ editing: true, error: '' });
    },
    async save() {
      if (!(await writable(false))) return;
      if (current.dirty) await write(async () => current.document!.version);
      // A clean draft writes nothing: the label says so.
      else change({ recent: 'No changes to save' });
    },
    // Resolves a save conflict: writes the draft over the version on disk now.
    async overwrite() {
      if (!(await writable(true))) return;
      await write(async (path) => (await ports.transport.load(path)).version);
    },
    // Discards the draft and loads the version on disk. `confirm` replaces the
    // discard confirmation of the ports, for example to name the disk version.
    // A clean draft of the version on disk ends editing in place, so that the
    // status line keeps the time of the last save.
    async discard(options) {
      if (!current.document || !(await approveDiscard(options?.confirm)))
        return false;
      if (
        current.editing &&
        !current.dirty &&
        !current.conflict &&
        !current.diskChangedAt
      ) {
        change({ editing: false, error: '', recent: '' });
        return true;
      }
      return open(current.document.path, { discard: true });
    },
    async close() {
      if (!current.document) return true;
      if (current.busy || current.saving) return false;
      if (!(await approveDiscard())) return false;
      const previous = editor;
      editor = undefined;
      appliedEditable = undefined;
      baseline = '';
      prefix = '';
      opened = '';
      changedVersion = '';
      change({
        document: undefined,
        editing: false,
        dirty: false,
        conflict: false,
        diskChangedAt: '',
        status: '',
        recent: '',
        error: '',
      });
      await previous?.destroy();
      return true;
    },
    async refresh() {
      if (!current.document || !editor || current.busy || current.saving)
        return false;
      const document = current.document;
      try {
        const latest = await ports.transport.load(document.path);
        if (current.document !== document || current.busy || current.saving)
          return false;
        if (latest.version !== document.version) {
          syncDirty();
          if (current.dirty || editor.hasPendingDrafts()) {
            if (latest.version !== changedVersion) {
              // A refused save already reported the first change on disk.
              const reported = !changedVersion && current.diskChangedAt;
              changedVersion = latest.version;
              // An earlier event, such as "Updated from disk", no longer
              // describes the draft. A refused save still does.
              if (!reported)
                change({
                  diskChangedAt: ports.localTime(),
                  ...(current.conflict ? {} : { status: '' }),
                });
            }
            return false;
          }
          // A clean editing session goes on in the new version, with the
          // caret at the nearest place.
          const editing = current.editing;
          const caret = editing ? editor.caret() : undefined;
          change({ busy: true });
          try {
            await install(latest);
            if (caret) editor?.placeCaret(caret);
            const updated = `Updated from disk at ${ports.localTime()}`;
            change({
              editing,
              status: updated,
              ...(editing ? { recent: updated } : {}),
            });
          } finally {
            change({ busy: false });
          }
          return true;
        }
      } catch (reason) {
        if (current.document === document)
          change({
            error: `Unable to refresh ${document.path}: ${reasonText(reason)} The current document is retained. Restore the file or choose another document.`,
          });
      }
      return false;
    },
    // Loads the version on disk and compares it with the open version, and the
    // draft with the document when editing started or when the draft was last
    // saved. Include any fallback reformatting: this is the text a save writes.
    // The state and the open version do not change.
    async compare() {
      const path = current.document?.path;
      if (!path || !editor) throw new Error('No document is open');
      const latest = await ports.transport.load(path);
      if (current.document?.path !== path || !editor)
        throw new Error('Another document opened');
      return {
        disk: diffLines(opened, latest.content),
        draft: diffLines(opened, prefix + editor.getMarkdown()),
      };
    },
    canLeave() {
      syncDirty();
      return !current.dirty && !editor?.hasPendingDrafts();
    },
    draft: () => (editor ? prefix + editor.getMarkdown() : ''),
    source: () =>
      current.editing && editor ? prefix + editor.getMarkdown() : opened,
  };
}
