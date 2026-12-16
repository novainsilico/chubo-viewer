# Client architecture

The browser client keeps each concept behind one small interface, and tests it
at that interface: the component preview, the component drafts, the heading
anchors, and the document session. Read this document before you change
`web/` or add a test. [`CODING_STANDARDS.md`](../CODING_STANDARDS.md) gives
the rules that a review checks.

## Test harness

- **Unit tests** run in Node: `node --test "test/unit/**/*.test.ts"`. Node
  strips the TypeScript types. A module that a unit test imports uses erasable
  TypeScript only (no `enum`, no parameter properties, no namespaces), imports
  its relative modules with the `.ts` extension, and does not import CSS or
  touch the DOM when it loads.
- **Module tests** run in Chromium through Playwright, in a page that a Vite
  dev server serves from the repository root. No CLI starts. The tests live in
  `test/modules/`, with their own Playwright configuration. A test imports a
  web module in the page with a dynamic `import('/web/<module>.ts')`.
- **End-to-end tests** stay in `test/browser/` and keep their configuration.
- `npm run test` runs the CLI, unit, module, and end-to-end tests.
  `npm run verify` is the fast check: it leaves out the end-to-end tests.
- `createDocumentEditor()` takes an options object:
  `createDocumentEditor(host, content, { documentPath, onChange })`. The module
  tests use this form.

## Source blocks and editor serialization

`web/source-blocks.ts` is a pure module, checked without DOM globals.
It parses GFM and math source ranges, detects file style, checks an exact rebuild,
rebuilds bodies from original slices and changed text, and aligns blocks with a
longest common subsequence after trimming equal edges. Unit tests cover this
interface. The editor owns ProseMirror node pairing, node equality, and single-node
serialization. Module tests cover the fixtures, repository corpus, and a 2 MiB
one-block edit.

`getMarkdown()` returns the spliced body, with the original leading and trailing
text and original separators between unchanged blocks that were adjacent at open.
Other boundaries use one blank line. Changed blocks follow the detected style and
line endings. `reformats()` reports fallback mode: when node counts differ or the
source map fails its exact rebuild check, `getMarkdown()` serializes the whole
body. Change notifications use document updates, not Milkdown's whole-document
Markdown updates, so a dirty check serializes no unchanged blocks.

The optional editor option `onSerialize(blockCount)` observes each serializer
call made by `getMarkdown()`, including fallback, with the number of top-level
blocks passed to it. The app does not use this diagnostic callback. The 2 MiB
module test checks that a fresh one-block edit serializes one block and a cached
read serializes none. It reports the median of seven fresh reads against a
whole-document fallback measurement, with a 50 ms median guard to tolerate
parallel test load.

## Component preview

A preview module renders the latest source of a component and keeps the last
good result on screen.

- Interface: `createPreview(output, renderer, onStatus)` returns
  `update(source)`, `status()`, and `destroy()`. A status has `state`
  (`pending`, `valid`, or `invalid`), `error` (a message, or empty), `details`
  (the parser text, or empty), and `stale` (the output shows the result of an
  earlier source).
- A renderer fills a detached element or throws an `Error` whose message
  explains the problem to the author. A `RenderError` also carries the
  details. Two renderers exist: KaTeX (inline or display) and
  Mermaid. The Mermaid renderer takes the Mermaid library as an optional
  argument, so a test can give it a fake engine.
- The renderers name the problem in one plain sentence. KaTeX: "The formula
  has a syntax error near character N." (or "at the end"), with the KaTeX
  message without its "KaTeX parse error:" prefix as details. Mermaid: "Line N
  of the diagram has a syntax error.", where N is a line of the source:
  Mermaid numbers the lines without comment lines and leading blank lines, and
  reports an unfinished source on an extra last line. Without a line, the
  sentence names no line. An unknown diagram type and other errors have their
  own sentence. The Mermaid message, with its caret line, is the details.
- The Mermaid source checks and the SVG sanitizer move into the Mermaid
  renderer. Their rules and messages do not change.
- The node view of a component uses the preview. It keeps the labels, the
  class names, `aria-busy`, and `aria-invalid`. An error shows a summary: the
  sentence of the renderer, then "The document keeps the last valid diagram."
  (or formula) for an invalid draft, or "Edit the source to fix it." when the
  document itself holds the invalid source. The details sit in a folded
  "Show details" disclosure, in a `<pre>` that keeps whitespace. A separate
  live region holds only the summary: it updates 800 ms after the last input
  in the source, and only when the summary changes.
- User-facing names: a Mermaid block is a "diagram" ("Diagram component",
  "Apply diagram"). "Mermaid" names only the source language, in the label
  "Diagram source (Mermaid)".

## Component drafts

A components module owns the math and Mermaid node views, their drafts, the
delete protection, and the insertion of a new component.

- Interface: `createComponents({ onBlocked })` returns `nodeViews` (for
  `inline_math`, `display_math`, and `mermaid`), one ProseMirror `plugin`,
  `insert(view, type)`, and `pending()`.
- `insert()` inserts a component at the selection with its default source
  (`graph TD\n  A --> B` for Mermaid, `x^2` for math), then opens its source.
  The plugin opens the source in its view update, after ProseMirror has built
  the node view. No caller searches drafts by position.
- The plugin view refreshes the node views when `editable` changes. The
  refresher set goes away.
- The exported `Draft` type has 6 members, none optional: `kind`
  (`formula`, `diagram`, or `link`, for the interface text), `isDirty()`,
  `isValid()`, `apply()`, `discard()`, and `focus()`. Positions and the apply
  state stay inside the module. The link editor and the draft guard use
  `Draft`.
- The draft guard, `resolveComponentDrafts(drafts, purpose)`, names the edit
  in its title. Before a save: "Apply your diagram edit before saving?" (or
  "your 2 edits"), with "Keep editing" (focused), "Discard edit and save", and
  "Apply and save", disabled with an explanation while an edit is invalid.
  Before the session leaves the draft: "Discard your diagram edit?", with
  "Keep editing" and "Discard edit". The description says that the edit is not
  in the document yet.
- The editor keeps `pendingDrafts()` and removes `hasPendingDrafts()`.

## Heading anchors

An anchors module owns the slug rule and the map from anchors to headings. It
reads the document, not the DOM.

- Interface: `headingAnchors(doc)` returns a list of anchors: `id`, `title`,
  `level`, and `pos`. `anchorsPlugin(onChange)` keeps each heading `id`
  attribute equal to its anchor and reports the anchors when they change.
- The slug rule does not change. The title is the trimmed text, or
  `Untitled section` when it is empty. The slug is the lowercase title without
  the characters that are not a letter, a number, a space, `_`, or `-`. Each
  space becomes `-`. An empty slug becomes `section`. A repeated slug gets
  `-1`, then `-2`.
- The anchors plugin replaces the Milkdown `syncHeadingIdPlugin`, which the
  editor removes from the commonmark preset. Each heading in the DOM then has
  the GitHub-style `id` of its anchor.
- The editor takes an `onAnchors` option and has a `reveal(id)` method. In
  read mode, `reveal()` scrolls to the heading and focuses it. In edit mode, it
  puts the caret at the start of the heading and focuses the editor, with no
  write to the editor DOM. It returns `false` when no anchor has this ID.
- The outline renders the anchors that the editor reports. The
  `MutationObserver` on the editor host goes away.

## Document session

A session module owns the life of the open document: open, edit, save, the
version conflict, discard, and the refresh after an external change. It has no
DOM, so unit tests in Node cover it.

- Interface: `createSession(ports, onState)` returns `state()`,
  `open(path, options)`, `edit()`, `save()`, `overwrite()`, `discard()`,
  `refresh()`, `compare()`, `canLeave()`, and `draft()`. `overwrite()`
  resolves a save conflict: it loads the current version on disk and saves
  the draft over it. The app calls it only after the user confirms the
  overwrite. `discard({ confirm })` takes an optional confirmation that
  replaces the discard port, so that the conflict panel can ask "Load the disk
  version?". A clean draft of the version on disk ends editing in
  place, without a reload.
- A save keeps the editing session. The editor stays the same
  instance and stays editable during the save, so that the caret, the scroll
  position, the focus, and the undo history stay. The saved draft becomes the
  baseline of `dirty`; an edit during the save leaves the draft dirty. A
  `save()` of a clean draft writes nothing. A clean `refresh()` while editing
  reads the caret of the old editor, installs the new version, and places the
  caret at the nearest place in the new editor.
- `compare()` loads the version on disk and returns two line diffs: `disk`, from the open version to the version on disk now, both as raw
  disk text, and `draft`, from the document when editing started or when
  the draft was last saved to the draft, from the raw open or saved text to
  exactly what the next save will write, including any fallback reformatting. It
  changes neither the state nor the open version, and rejects when the load
  fails. The session keeps the raw text of the open version: the text that it
  installed or saved last.
- The ports are the transport (`load()` and `save()`), the editor factory, the
  draft resolution, the discard confirmation, the local time, and a timer
  (`later(callback, ms)`, which returns a cancel function). The session
  gives the draft resolution its purpose: `save` before a save or an
  overwrite, and `leave` before an open or a discard. Production
  uses `fetch`, `createDocumentEditor()`, the draft guard dialog, the discard
  dialog of `web/confirm-dialog.ts`, `toLocaleTimeString()`, and
  `setTimeout()`. Tests use an in-memory transport, a fake editor, a fixed
  time, and timers that the test runs.
- The session editor gives `reformats()` for the save label and `getMarkdown()`
  for the draft. The initial dirty baseline is `getMarkdown()`, including in
  fallback mode, so opening a document never makes it dirty.
- The session editor gives `caret()`, a `Caret` (the index of the top-level
  block and the offset in the text of that block), and `placeCaret(caret)`,
  which puts the caret at the same place or at the nearest valid place: the
  end of the block when its text is shorter, and the end of the document when
  the block is gone. The session does not read the caret.
- A save with an old version rejects with a `SaveConflict` error. The fetch
  transport maps HTTP 409 to it. For other failed saves, it names the cause in
  plain words from the file system code that the server reports:
  EACCES, EPERM, or EROFS for permission, ENOENT for a missing folder, and
  ENOSPC or EDQUOT for a full disk. Other errors keep the server message
  without a code prefix. An unreachable server has its own sentence.
- The state has the open document (path and version), `editing`, `dirty`,
  `busy`, `saving`, `conflict`, `diskChangedAt` (the local time when the
  session found a newer file on disk under the draft), the status text, and
  the error text. The status text names the last event with its local time,
  for example "Saved at 14:02". A save conflict sets `conflict`
  and no error text: the conflict panel explains it. Another failed save sets
  `saveFailed` with the error text "Unable to save: <cause> Your draft is
  kept. Copy it to keep it elsewhere.", and the error notice offers "Copy
  draft". A new error text clears `saveFailed`. Error texts end each reason
  with one punctuation mark (`web/messages.ts`).
- `recent` is a recent event of the editing session for the state label: "Saved at 14:02", "No changes to save", or "Updated from disk
  at 14:05". One timer clears it after `RECENT_EVENT_TIME` (4 seconds). A
  change of the draft, a new save, and the end of editing clear it earlier,
  and a new event restarts the timer. After a fallback save, `recent` adds
  ". This save reformatted the file." The status text keeps the short event.
- The session keeps the frontmatter prefix, and `draft()` returns the prefix
  and the current Markdown.
- `web/app.ts` keeps the history, the hash, the focus, the outline, the tree,
  the finder, and the poll timer. It renders the session state and forwards
  the user actions.

## Comparison with disk

Two modules serve the comparison of the conflict panel and the
disk-change warning.

- The line diff, `web/diff.ts`, is pure: `diffLines(before, after)` returns
  `same`, `too-large`, or `changed` with hunks. A hunk has the number of
  unchanged lines folded before it and its lines, each with its kind
  (`unchanged`, `removed`, or `added`) and its old and new line numbers. The
  diff counts CRLF as LF, keeps 3 lines of context, never folds a single
  line, and returns `too-large` above 2,000 removed and added lines or 20,000
  lines in a version. Unit tests cover it.
- The comparison view, `web/comparison-view.ts`, takes `load()` (the session
  `compare()`) and `copyDraft()`, and returns `element`, `control(button)`,
  and `close()`. It owns the region, the loading, error, and too-large states,
  the expanded state and the text of its buttons, and drops a result that
  arrives after `close()`. Module tests cover it. `web/app.ts` closes it when
  the notice that opened it goes away.

## Testing decisions

- Test each module at its interface only. Do not assert private state.
- The preview protocol tests use a fake renderer that the test resolves. The
  Mermaid renderer tests use a fake engine for the checks and the sanitizer,
  and the real engine for one diagram.
- The component drafts and heading anchors tests drive
  `createDocumentEditor()` in the module test page.
- The heading anchor slug rule and the document session have unit tests in
  Node.
