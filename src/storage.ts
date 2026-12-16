import { constants } from 'node:fs';
import { open, readdir, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import ignore from 'ignore';
import type { Ignore } from 'ignore';

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
/** The limit of an image or a file of the raw route. */
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_DOCUMENTS = 10000;
const MAX_MEDIA = 10000;
const imageTypes = new Map([
  ['svg', 'image/svg+xml'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
  ['avif', 'image/avif'],
  ['ico', 'image/x-icon'],
]);
function imageExtension(path: string) {
  return path.split('.').at(-1)?.toLowerCase() ?? '';
}
// The content types of the raw route, by extension. Any other file is served
// as an opaque download.
const fileTypes = new Map([
  ['html', 'text/html; charset=utf-8'],
  ['htm', 'text/html; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['mjs', 'text/javascript; charset=utf-8'],
  ['json', 'application/json; charset=utf-8'],
  ['txt', 'text/plain; charset=utf-8'],
  ['csv', 'text/csv; charset=utf-8'],
  ['pdf', 'application/pdf'],
  ['woff', 'font/woff'],
  ['woff2', 'font/woff2'],
  ['ttf', 'font/ttf'],
  ...imageTypes,
]);
/** The content type of a file of the raw route. */
export function fileType(path: string) {
  return fileTypes.get(imageExtension(path)) ?? 'application/octet-stream';
}
/** Whether a path names an HTML page of the folder. */
export function isPage(path: string) {
  return /\.html$/i.test(path);
}
export interface RawFile {
  type: string;
  size: number;
  // A version of the file from its identity, size, and times: the ETag of
  // the raw route.
  version: string;
  // The content, or undefined for a HEAD request.
  bytes: Buffer | undefined;
}
export interface MediaFile {
  path: string;
  size: number;
  modified: number;
}
const excluded = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  '__pycache__',
  'venv',
  'env',
  '_site',
  '_build',
  'deps',
  'cmakefiles',
]);
const directoryFlags =
  constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const fileFlags =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
export class StorageError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export interface Document {
  path: string;
  content: string;
  version: string;
}
interface Rule {
  base: string;
  matcher: Ignore;
}
function fdPath(handle: FileHandle, name = '') {
  return `/proc/self/fd/${handle.fd}${name ? `/${name}` : ''}`;
}
function parts(path: string) {
  if (
    !path ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.startsWith('/') ||
    path.split('/').some((p) => !p || p === '.' || p === '..')
  )
    throw new StorageError(
      400,
      'Use a relative file path within the selected folder.',
    );
  return path.split('/');
}
function visible(name: string) {
  return !name.startsWith('.') && !excluded.has(name.toLowerCase());
}
function markdown(path: string) {
  return /\.(md|markdown)$/i.test(path);
}
// The files of the tree: Markdown documents and HTML pages.
function listed(path: string) {
  return markdown(path) || isPage(path);
}
async function readBounded(handle: FileHandle, limit: number) {
  const buffers: Buffer[] = [];
  let total = 0;
  while (true) {
    const buffer = Buffer.alloc(Math.min(65536, limit + 1 - total));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
    if (!bytesRead) break;
    total += bytesRead;
    if (total > limit)
      throw new StorageError(
        413,
        `File exceeds the ${limit === MAX_DOCUMENT_BYTES ? '2 MiB document' : 'supported file size'} limit.`,
      );
    buffers.push(buffer.subarray(0, bytesRead));
  }
  return Buffer.concat(buffers);
}
async function fingerprint(handle: FileHandle) {
  const stat = await handle.stat({ bigint: true });
  if (!stat.isFile())
    throw new StorageError(403, 'Only regular files are permitted.');
  return [
    stat.dev,
    stat.ino,
    stat.size,
    stat.mtimeNs,
    stat.ctimeNs,
    stat.mode,
    stat.nlink,
  ].join(':');
}
async function snapshot(
  handle: FileHandle,
): Promise<{ content: string; version: string }> {
  const before = await fingerprint(handle);
  const bytes = await readBounded(handle, MAX_DOCUMENT_BYTES);
  const after = await fingerprint(handle);
  if (before !== after)
    throw new StorageError(
      409,
      'The document changed while it was being read. Reload and try again.',
    );
  return {
    content: bytes.toString('utf8'),
    version: createHash('sha256').update(after).update(bytes).digest('hex'),
  };
}
async function addRules(dir: FileHandle, base: string, rules: Rule[]) {
  let file: FileHandle | undefined;
  try {
    file = await open(fdPath(dir, '.gitignore'), fileFlags);
    const stat = await file.stat();
    if (!stat.isFile()) return rules;
    const text = (await readBounded(file, MAX_DOCUMENT_BYTES)).toString('utf8');
    return [...rules, { base, matcher: ignore().add(text) }];
  } catch (error) {
    if (
      ['ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')
    )
      return rules;
    throw error;
  } finally {
    await file?.close();
  }
}
function ignored(path: string, isDir: boolean, rules: Rule[]) {
  let result = false;
  for (const rule of rules) {
    const relative = path.slice(rule.base.length);
    const check = rule.matcher.test(relative + (isDir ? '/' : ''));
    if (check.ignored) result = true;
    else if (check.unignored) result = false;
  }
  return result;
}
export class Storage {
  readonly root: string;
  private locks = new Map<string, Promise<unknown>>();
  constructor(root: string) {
    this.root = resolve(root);
  }
  // Open every root component separately: even a symlink above the selected root is rejected.
  private async rootHandle() {
    let dir = await open('/', directoryFlags);
    try {
      for (const name of this.root.split('/').filter(Boolean)) {
        const next = await open(fdPath(dir, name), directoryFlags);
        await dir.close();
        dir = next;
      }
      return dir;
    } catch (error) {
      await dir.close();
      throw error;
    }
  }
  async validate() {
    const dir = await this.rootHandle();
    await dir.close();
  }
  private async parent(path: string) {
    const names = parts(path);
    let dir = await this.rootHandle();
    let rules: Rule[] = [];
    let prefix = '';
    try {
      for (let i = 0; i < names.length; i++) {
        const name = names[i]!;
        rules = await addRules(dir, prefix, rules);
        const isDir = i < names.length - 1;
        if (!visible(name) || ignored(prefix + name, isDir, rules))
          throw new StorageError(403, 'This path is excluded from the viewer.');
        if (!isDir) return { dir, name };
        const next = await open(fdPath(dir, name), directoryFlags);
        await dir.close();
        dir = next;
        prefix += `${name}/`;
      }
      throw new StorageError(400, 'A file path is required.');
    } catch (error) {
      await dir.close();
      throw error;
    }
  }
  private async walkFiles(
    accepts: (name: string) => boolean,
    visit: (dir: FileHandle, name: string, path: string) => Promise<void>,
  ) {
    const root = await this.rootHandle();
    const walk = async (dir: FileHandle, prefix: string, inherited: Rule[]) => {
      const rules = await addRules(dir, prefix, inherited);
      const entries = await readdir(fdPath(dir), { withFileTypes: true });
      entries.sort(
        (a, b) =>
          Number(b.isDirectory()) - Number(a.isDirectory()) ||
          a.name.localeCompare(b.name, 'en'),
      );
      for (const entry of entries) {
        if (
          !visible(entry.name) ||
          entry.isSymbolicLink() ||
          ignored(prefix + entry.name, entry.isDirectory(), rules)
        )
          continue;
        if (entry.isDirectory()) {
          let child: FileHandle | undefined;
          try {
            child = await open(fdPath(dir, entry.name), directoryFlags);
            await walk(child, `${prefix}${entry.name}/`, rules);
          } catch (error) {
            if (
              !['ENOENT', 'ELOOP', 'ENOTDIR'].includes(
                (error as NodeJS.ErrnoException).code ?? '',
              )
            )
              throw error;
          } finally {
            await child?.close();
          }
        } else if (entry.isFile() && accepts(entry.name)) {
          await visit(dir, entry.name, prefix + entry.name);
        }
      }
    };
    try {
      await walk(root, '', []);
    } finally {
      await root.close();
    }
  }
  async tree() {
    const files: string[] = [];
    await this.walkFiles(listed, async (_dir, _name, path) => {
      files.push(path);
      if (files.length > MAX_DOCUMENTS)
        throw new StorageError(
          413,
          'The folder exceeds the 10,000 document limit. Select a smaller folder.',
        );
    });
    return { files, rootName: basename(this.root) || '/' };
  }
  async media(): Promise<{ files: MediaFile[] }> {
    const files: MediaFile[] = [];
    await this.walkFiles(
      (name) => imageTypes.has(imageExtension(name)),
      async (dir, name, path) => {
        let file: FileHandle | undefined;
        try {
          file = await open(fdPath(dir, name), fileFlags);
          const stat = await file.stat();
          if (!stat.isFile()) return;
          if (files.length >= MAX_MEDIA)
            throw new StorageError(
              413,
              'The folder exceeds the 10,000 image-file limit. Select a smaller folder.',
            );
          files.push({ path, size: stat.size, modified: stat.mtimeMs });
        } catch (error) {
          if (
            !['ENOENT', 'ELOOP', 'ENOTDIR'].includes(
              (error as NodeJS.ErrnoException).code ?? '',
            )
          )
            throw error;
        } finally {
          await file?.close();
        }
      },
    );
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { files };
  }
  async document(path: string): Promise<Document> {
    if (!markdown(path))
      throw new StorageError(
        415,
        'Only .md and .markdown documents are supported.',
      );
    const { dir, name } = await this.parent(path);
    let file: FileHandle | undefined;
    try {
      file = await open(fdPath(dir, name), fileFlags);
      return { path, ...(await snapshot(file)) };
    } finally {
      await file?.close();
      await dir.close();
    }
  }
  async save(
    path: string,
    content: string,
    version: string,
  ): Promise<Document> {
    if (!markdown(path))
      throw new StorageError(
        415,
        'Only .md and .markdown documents are supported.',
      );
    if (Buffer.byteLength(content) > MAX_DOCUMENT_BYTES)
      throw new StorageError(413, 'Document exceeds the 2 MiB limit.');
    const previous = this.locks.get(path) ?? Promise.resolve();
    const operation = previous
      .catch(() => {})
      .then(() => this.write(path, content, version));
    this.locks.set(path, operation);
    try {
      return await operation;
    } finally {
      if (this.locks.get(path) === operation) this.locks.delete(path);
    }
  }
  private async write(
    path: string,
    content: string,
    version: string,
  ): Promise<Document> {
    const { dir, name } = await this.parent(path);
    const temp = `.chubo-viewer-${randomUUID()}.tmp`;
    let file: FileHandle | undefined;
    let pending = false;
    try {
      file = await open(fdPath(dir, name), fileFlags).catch((error) => {
        // The folder exists: the file itself is gone.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          throw new StorageError(404, 'The file no longer exists.');
        throw error;
      });
      const original = await snapshot(file);
      if (original.version !== version)
        throw new StorageError(
          409,
          'The document changed on disk. Copy your draft or discard it and reload.',
        );
      const stat = await file.stat();
      if (!(stat.mode & 0o222))
        throw new StorageError(
          403,
          'You do not have permission to write this file.',
        );
      const output = await open(
        fdPath(dir, temp),
        constants.O_CREAT |
          constants.O_EXCL |
          constants.O_WRONLY |
          constants.O_NOFOLLOW,
        stat.mode & 0o7777,
      );
      pending = true;
      try {
        await output.writeFile(content, 'utf8');
        await output.chmod(stat.mode & 0o7777);
        await output.sync();
      } finally {
        await output.close();
      }
      // Reopen through the full policy after preparing the replacement, then compare the file and parent identities.
      const latest = await this.parent(path);
      try {
        const latestFile = await open(
          fdPath(latest.dir, latest.name),
          fileFlags,
        );
        try {
          const a = await dir.stat({ bigint: true });
          const b = await latest.dir.stat({ bigint: true });
          if (
            a.ino !== b.ino ||
            a.dev !== b.dev ||
            (await snapshot(latestFile)).version !== version
          )
            throw new StorageError(
              409,
              'The document changed during saving. Your draft was not saved.',
            );
          // Node has no filesystem compare-and-replace operation. An external writer
          // can still change the target between this final check and the rename.
          await rename(fdPath(dir, temp), fdPath(dir, name));
          pending = false;
        } finally {
          await latestFile.close();
        }
      } finally {
        await latest.dir.close();
      }
      await dir.sync();
      const saved = await open(fdPath(dir, name), fileFlags);
      try {
        return { path, ...(await snapshot(saved)) };
      } finally {
        await saved.close();
      }
    } finally {
      if (pending) await unlink(fdPath(dir, temp)).catch(() => {});
      await file?.close();
      await dir.close();
    }
  }
  // A file of the folder for the raw route, with the checks of the documents.
  // `head` gives the type, the size, and the version without the content.
  async file(path: string, { head = false } = {}): Promise<RawFile> {
    const { dir, name } = await this.parent(path);
    let file: FileHandle | undefined;
    try {
      file = await open(fdPath(dir, name), fileFlags);
      const stat = await file.stat({ bigint: true });
      if (stat.isDirectory())
        throw new StorageError(404, 'The path names a folder, not a file.');
      if (!stat.isFile())
        throw new StorageError(403, 'Only regular files are permitted.');
      if (stat.size > BigInt(MAX_FILE_BYTES))
        throw new StorageError(413, 'File exceeds the 32 MiB file limit.');
      const identity = await fingerprint(file);
      const version = createHash('sha256').update(identity).digest('hex');
      const size = Number(stat.size);
      if (head)
        return { type: fileType(path), size, version, bytes: undefined };
      const bytes = await readBounded(file, MAX_FILE_BYTES);
      if ((await fingerprint(file)) !== identity)
        throw new StorageError(
          409,
          'The file changed while it was being read. Reload and try again.',
        );
      return { type: fileType(path), size: bytes.length, version, bytes };
    } finally {
      await file?.close();
      await dir.close();
    }
  }
  async asset(path: string) {
    const extension = imageExtension(path);
    const type = imageTypes.get(extension);
    if (!type)
      throw new StorageError(
        415,
        'Only local nonexecutable image formats are supported.',
      );
    const { dir, name } = await this.parent(path);
    let file: FileHandle | undefined;
    try {
      file = await open(fdPath(dir, name), fileFlags);
      await fingerprint(file);
      const bytes = await readBounded(file, MAX_FILE_BYTES);
      const valid =
        extension === 'svg'
          ? /^\s*(?:<\?xml[^?]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/i.test(
              bytes.toString('utf8').replace(/^\uFEFF/, ''),
            ) && !/<!DOCTYPE|<!ENTITY/i.test(bytes.toString('utf8'))
          : extension === 'png'
            ? bytes
                .subarray(0, 8)
                .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : ['jpg', 'jpeg'].includes(extension)
              ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
              : extension === 'gif'
                ? /^GIF8[79]a/.test(bytes.subarray(0, 6).toString())
                : extension === 'webp'
                  ? bytes.subarray(0, 4).toString() === 'RIFF' &&
                    bytes.subarray(8, 12).toString() === 'WEBP'
                  : extension === 'bmp'
                    ? bytes.subarray(0, 2).toString() === 'BM'
                    : extension === 'ico'
                      ? bytes.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))
                      : bytes.subarray(4, 8).toString() === 'ftyp' &&
                        /avif|avis/.test(bytes.subarray(8, 32).toString());
      if (!valid)
        throw new StorageError(
          415,
          'The file does not contain a supported image.',
        );
      return { bytes, type };
    } finally {
      await file?.close();
      await dir.close();
    }
  }
}
