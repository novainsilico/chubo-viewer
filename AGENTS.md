# chubo-viewer

Chūbō Viewer: a CLI that serves a local folder of Markdown files as a viewer and editor in the browser. `src/` is the Node server and CLI, `web/` the browser client, and `test/` the three test levels.

## Where to look

Read only what the task needs.

- `README.md`: what the tool does, the command line, and the limits.
- `docs/GUIDE.md`: the behavior that users see, feature by feature.
- `docs/ARCHITECTURE.md`: the client modules, what each owns, and the three test levels. Read it before you change `web/` or add a test.
- `CODING_STANDARDS.md`: the rules that a review checks.
- `docs/DESIGN.md`: the interface rules. Read it before you change the interface.
- `CONTRIBUTING.md`: setup, checks, and commits.

## Rules

- Run `npm run verify` before you report a change as done. Run the end-to-end tests (`npm run test:browser`) for a change to the interface.
- The server has no authentication. Do not weaken the checks of the `Host` and `Origin` headers, or the folder limits, in `src/server.ts` and `src/storage.ts`.
- After a change to `package-lock.json`, update `npmDepsHash` in `package.nix`: `nix build` prints the new value.
- Keep the README and the user guide in step with the behavior.

`CLAUDE.md` is a symlink to this file. Edit `AGENTS.md` only.
