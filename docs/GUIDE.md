# User guide

What the viewer does in detail. The [README](../README.md) gives the installation, the command line, and the limits.

## Folder and pages

The folder tree shows `.md` and `.markdown` documents and `.html` pages, with folders first. Hidden, ignored, generated, and dependency paths are excluded. Symlinks are not followed. The root `README.md` opens first when available. Use the file finder to search names and paths.

An `.html` page opens inside the viewer, in a frame below the header, as the page it is: its scripts run, and it loads its sibling files, such as stylesheets and images, from the folder. A link from a document to a page, or from a page to a document, stays in the viewer, and so do Back and Forward. The header offers Copy, for the source of the page, and Open in a new tab. Pages are read-only. When the file changes on disk, the frame reloads.

## Read and edit

Documents open read-only. Select Edit to enable Milkdown editing and its formatting toolbar. The document surface is tinted while you edit. Save explicitly with the Save action or Ctrl/Cmd+S. A save keeps you in edit mode: the focus, the caret, the scroll position, and the undo history stay, so you can make the next correction at once. With nothing to save, Save writes nothing and says "No changes to save". Done returns to reading. With unsaved changes, an "Unsaved changes" label shows next to Save, the tab title starts with "•", and Done becomes Discard changes. On phones, a dot on the Save button shows the unsaved changes, and the button reads Discard. Discarding the changes, or leaving them for another document, asks for confirmation first. Opening another document returns to reading. Each confirmation dialog puts its actions in the same order: the safe action first, with the focus, then the destructive action, outlined in red.

The label next to Save shows the state of the draft: "Editing", "Unsaved changes", or "Saving…", then "Saved at 14:02" for about 4 seconds. On phones, the saved time shows at the start of the header row for these seconds. A status line next to the document path keeps the last event with its local time, for example "Saved at 14:02" or "Updated from disk at 14:05". When another tool changes the file while you edit without unsaved changes, the document reloads, edit mode and the place of the caret stay, and the label shows "Updated from disk at 14:05" for a few seconds.

Supported content includes CommonMark, GitHub-style tables and task lists, strikethrough, highlighted fenced code, mathematics, and Mermaid diagrams. Select a formula or diagram in editing mode to open its source and live preview. Apply becomes available after successful rendering; Cancel restores the original. A formula or diagram that does not render shows one plain sentence, such as "Line 3 of the diagram has a syntax error. The document keeps the last valid diagram.", and the parser message under Show details. Screen readers hear that sentence once you pause typing. Save asks what to do with an edit that is not applied yet: Keep editing, Discard edit and save, or Apply and save. Leaving the draft, for example for another document, asks you to keep editing or to discard the edit. Inline and display math are available under Insert.

Click a link while editing to change its text or destination in a small anchored dialog, or remove the link without removing its text. The page behind the dialog is dimmed until you close it; a click outside the dialog cancels it. The destination field suggests the relative paths of the other documents and the `#` fragments of the headings of the current document. Links navigate normally while reading.

YAML frontmatter is kept separately and unchanged. A folded Frontmatter block above the document lists its top-level keys and opens to the exact YAML source, read-only, while reading and editing. A save writes only the top-level blocks you changed and keeps every other byte, including blank lines, line endings, and the final newline or its absence. Changed blocks follow the file's list, emphasis, fence, thematic break, and table style. If the editor cannot map the blocks safely, it serializes the whole body and the saved state label says "This save reformatted the file." Unsupported constructs remain literal content rather than executable HTML or MDX. Remote images are blocked; uploads and pasted image files are not supported.

The right panel contains a heading outline, which highlights the section being read, and a folded Preferences panel for theme, text size, and document width. The browser stores these preferences. On desktop, the header and sidebars stay in place while the document scrolls, and long navigation scrolls within its own panel. Below 960 pixels wide, the document list, Preferences, and the outline become folded disclosures above the document. The "On this page" button in the header then opens the outline as a sheet from any scroll position.

On wide screens, the top bar keeps Edit, Save, Done, and formatting controls in place without moving the document when editing starts. On narrow screens, the formatting row appears only while editing. Common formatting actions use icons with tooltips and active states; tooltips show the keyboard shortcut. Additional actions stay under Insert, in four groups: Lists, Blocks, Math and diagrams, and Media. The menu shows the shortcut of each command that has one. Dark mode uses cool blue surfaces.

### Image library

Choose Insert → Image to browse existing images within the launched folder and its subfolders. Search by filename or path, sort by name or modification date, or filter to the current document folder. Select an image, describe it for readers, and choose Insert image, or drag a thumbnail to a position in the document. The description starts empty; an image without a description is inserted as decorative. Images use relative Markdown paths; the library does not copy files or upload images. On narrow screens, the library opens as a sheet: select an image, then choose Insert image.

The library follows the same hidden-file, ignore, and symlink exclusions as document navigation. Previews still pass through image-format and size checks. Use Refresh to pick up changed image files.

### Keyboard navigation

- Ctrl/Cmd+K or `/`: find a document.
- `E`: enter editing mode.
- Ctrl/Cmd+S: save changes.
- Escape: close a menu or a dialog. With the focus outside the document text, for example on Save or the toolbar, Escape also ends editing, like Done, with confirmation for unsaved changes. In the document text, the editor keeps Escape: use Done or Discard changes.
- Up/Down, Home/End: move through visible folder navigation.
- Left/Right: collapse or expand folders, mirrored for RTL.
- `?`: show keyboard shortcuts.

Single-key reading shortcuts do not intercept text input. Turn them off under Preferences if they interfere with speech input or another workflow. Formatting commands retain Milkdown's native shortcuts, for example Ctrl/Cmd+B for bold; the shortcuts dialog lists them. The tooltips, the Insert menu, and the shortcuts dialog write each shortcut in the notation of the platform: Ctrl+B on Linux and Windows, ⌘B on macOS. A small editing indicator stays in the header while you scroll; on phones, the Save and exit buttons show the editing state instead.

## External changes and recovery

Clean documents and the folder tree refresh when files change externally. Unsaved drafts are retained: when the file changes on disk under a draft, a warning shows at once, and the next save is rejected rather than overwriting the external change. The Save conflict panel then offers four actions: Compare with disk shows what changed, Copy draft keeps the draft elsewhere, Overwrite with my draft replaces the file after a confirmation, and Discard my draft and load the disk version restarts from the current file after a confirmation. A failed save does not mean changes reached disk; keep the draft until the application confirms saving. The error names the cause in plain words for common file errors, such as a file that you do not have permission to write, a deleted folder, or a full disk, and offers Copy draft.

Compare with disk is also in the warning, so you can check the change before you save. It loads the file on disk again each time it opens, and shows two read-only line comparisons under the notice:

- Changed on disk: the version that you opened, against the file on disk now.
- Your changes: the document when you started editing, against your draft. Both sides use the Markdown that the editor writes, so the formatting changes that a save makes do not show as changes.

Removed lines show `−` and added lines show `+`, with their old and new line numbers, and runs of unchanged lines fold. Line endings (CRLF or LF) are not compared. When more than 2,000 lines are removed and added in total, or a version has more than 20,000 lines, the comparison asks you to copy your draft and compare it in another editor.

Saves recheck file identity and content after preparing the replacement, serialize writes from this application, and use atomic file replacement. A narrow race remains: another tool can write between the final check and replacement. Standard Node filesystem operations cannot atomically compare and replace a file. Avoid saving from multiple tools at exactly the same time.

## From another machine

To open the viewer from another machine, for example a remote development VM, use `--host 0.0.0.0` to listen on every interface, or give the address of one interface. The server has no authentication: anyone who can reach the port can read and edit the folder, and the CLI prints a warning. Use it only on a trusted network. On an address other than loopback, the server accepts a request when its host is an IP address, `localhost`, or the name of the machine, on the port of the server. It refuses other domain names, to block DNS rebinding from web pages. An SSH tunnel to the default loopback address is the safer choice: forward the same port number, and open `http://127.0.0.1:<port>`.

## Behind a local reverse proxy

A reverse proxy such as [portless](https://github.com/vercel-labs/portless) gives the viewer a stable name in place of a port number:

```sh
portless notes chubo-viewer ./notes
```

portless sets `PORT`, `HOST`, and `PORTLESS_URL` for the command. The viewer listens on that port, accepts requests for the origin in `PORTLESS_URL`, then prints and opens that URL, for example `http://notes.localhost:1355`.

For another proxy, give its URL with `--public-url`, for example `--public-url https://notes.localhost`. The server accepts requests whose host and origin match that URL exactly, in addition to its own loopback address. It still refuses every other host name.
