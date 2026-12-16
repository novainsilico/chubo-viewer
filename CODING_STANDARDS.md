# Coding standards

The rules that a code review checks. Mechanical rules live in `npm run verify`
instead: `npm run typecheck` enforces erasable TypeScript in `web/`, and
`tsconfig.pure.json` keeps the session, anchor, frontmatter, line diff, and
error message modules free of DOM and browser globals.

## Editor DOM ownership

The editor modules own the DOM inside the editor host: `web/editor.ts`,
`web/editor-components.ts`, `web/anchors.ts`, and `web/link-editor.ts`. Other
modules read the document through the editor interface, for example
`pendingDrafts()`, `getMarkdown()`, the reported anchors, and `reveal()`, and
change it through editor methods.

While the editor is editable, ProseMirror redraws every element inside it whose
attributes change. A write from outside the editor once caused an endless redraw
loop that destroyed open component drafts.

Flag a change that writes an attribute, a class, or a child of an element inside
the editor host from outside the editor modules.

## Module ownership

[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) gives what each client module owns: the
document session, the component drafts, the component preview, and the heading
anchors.

Flag a change that moves that knowledge into a caller, for example a session
flag kept in `web/app.ts`, a draft found by position outside
`web/editor-components.ts`, or a slug computed outside `web/anchors.ts`.

## Tests

The project has three test levels:

- Unit tests in `test/unit/` run in Node, for pure modules.
- Module tests in `test/modules/` run in a page that Vite serves, for modules
  that need the DOM or a ProseMirror view.
- End-to-end tests in `test/browser/` drive the CLI, the browser, and the files
  on disk, for user flows.

Each test asserts outcomes through the interface of the module under test.

Flag a test that reads private state or calls an internal function, and a new
end-to-end test whose only purpose is to reach a behavior that a module test can
cover.
