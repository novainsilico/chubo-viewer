# Contributing

Chūbō Viewer is an experimental, personal tool. Issues and pull requests are welcome, but an answer can take time, and a change that widens the scope can be declined. For anything larger than a fix, open an issue first.

## Set up

You need Node.js 22 or later and a Chromium for the browser tests. `nix develop`, or direnv, provides both. Without Nix, run `npx playwright install chromium`, or set `CHROMIUM_PATH` to a Chromium executable.

```sh
npm ci
npm run dev -- ./notes --no-open
```

`npm ci` also enables the Git hooks of `.githooks/`, which run the fast check before each commit.

## Checks

| Command               | What it runs                                                               |
| --------------------- | -------------------------------------------------------------------------- |
| `npm run verify`      | The fast check: types, build, CLI, unit, and module tests, and formatting. |
| `npm test`            | Every suite, with the end-to-end tests in the browser.                     |
| `npm run test:visual` | The screenshot comparisons only.                                           |
| `npm run format`      | Prettier, on every file.                                                   |

Run `npm run verify` before you push, and `npm test` for a change to the interface. Update a screenshot baseline with `npm run test:visual:update` only for an intended visual change, after you look at the new captures.

## Changes

- Read [`CODING_STANDARDS.md`](CODING_STANDARDS.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before you change `web/` or add a test. [`docs/DESIGN.md`](docs/DESIGN.md) gives the interface rules.
- Add a test for each behavior you change, at the lowest of the three test levels that can cover it.
- Keep one logical change per commit. Write the subject in the imperative mood, in 72 characters or less, and say why in the body when the reason is not obvious.
- Update the README or the [user guide](docs/GUIDE.md) when the behavior that users see changes.
- A change to `package-lock.json` changes `npmDepsHash` in `package.nix`. `nix build` prints the new value.

## License

By contributing, you agree that your contribution is licensed under the [MIT license](LICENSE).
