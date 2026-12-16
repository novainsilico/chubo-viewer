# Chūbō Viewer

A local Markdown viewer and editor for an existing folder. Open any folder as a documentation site in the browser, read it, and make small corrections. The documents stay plain files on disk.

> [!WARNING]
> **Experimental.** This is a personal tool, shared as it is. It is not production-ready: expect bugs and breaking changes between versions. It comes with no support and no stability or security guarantee. Keep the folders you edit under version control.

## Features

- Folder tree, file finder, and heading outline, with no site project and no configuration.
- One rendered surface for reading and editing ([Milkdown](https://milkdown.dev)). An edit reaches disk only when you save.
- CommonMark, GitHub-style tables and task lists, highlighted code, math (KaTeX), and Mermaid diagrams, with a live preview while you edit them.
- A save rewrites only the blocks you changed and keeps the rest of the file byte for byte, YAML frontmatter included.
- Other tools can change the files while the viewer is open: clean documents refresh, and a conflicting save is refused, with a comparison against the disk.
- `.html` files of the folder open as pages, in a frame.
- Offline, local, and keyboard accessible, with light and dark themes.

The [user guide](docs/GUIDE.md) describes each feature.

## Install

Linux is the supported platform. With [Nix](https://nixos.org):

```sh
nix run github:novainsilico/chubo-viewer -- ./notes   # run without installing
nix profile add github:novainsilico/chubo-viewer      # install
```

In a home-manager or NixOS configuration, build [`package.nix`](package.nix) with your own nixpkgs:

```nix
{ pkgs, ... }:
let
  src = fetchTarball "https://github.com/novainsilico/chubo-viewer/archive/main.tar.gz";
in
{
  home.packages = [ (pkgs.callPackage "${src}/package.nix" { }) ];
}
```

To pin a version, replace `main` with a commit and add its `sha256`. A flake can use `overlays.default`, which adds `pkgs.chubo-viewer`.

From a checkout, with Node.js 22 or later:

```sh
npm ci
npm run build
npm link
```

The package is not on the npm registry.

## Usage

```sh
chubo-viewer [folder] [--port 18100] [--host 127.0.0.1] [--public-url URL] [--no-open]
```

The folder defaults to the current directory. The viewer listens on `127.0.0.1`, prints its URL, and opens the browser. Stop it with Ctrl+C.

| Option                | Effect                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `--port N`            | Listen on port N. The default is 18100, or the first free port above it. `0` selects any free port. |
| `--host ADDR`         | Listen on another address, for example `0.0.0.0` for every interface.                               |
| `--public-url URL`    | Accept requests for the URL of a local reverse proxy in front of the viewer, and open that URL.     |
| `--no-open`           | Print the URL without opening a browser.                                                            |
| `--help`, `--version` | Show the help or the version.                                                                       |

Without the options, the viewer reads the `PORT`, `HOST`, and `PORTLESS_URL` environment variables, so it runs behind [portless](https://github.com/vercel-labs/portless) as it is:

```sh
portless notes chubo-viewer ./notes
```

## Limits and safety

- **No authentication.** Anyone who can reach the port can read and edit the folder. The default address is local to the machine. Use `--host` on a trusted network only, and never expose the port through a public proxy.
- The viewer reads the selected folder only. It skips hidden paths, files that Git ignores, and symlinks.
- Markdown documents run no scripts and load no remote images. An `.html` page of the folder runs with the trust of the folder: its scripts run.
- The viewer edits existing documents. It does not create, rename, move, or delete files, and it has no full-text search.
- Limits: 2 MiB for each document, and 10,000 documents and 10,000 images for each folder.
- A save can overwrite a change that another tool writes at the same instant. Avoid saving the same file from two tools at once.

## Development

```sh
npm ci
npm run dev -- ./notes --no-open   # build, then run
npm run verify                     # the fast check
```

[`CONTRIBUTING.md`](CONTRIBUTING.md) gives the workflow and the test suites, and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) the client modules.

## License

[MIT](LICENSE)
