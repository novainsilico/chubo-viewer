#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import open from 'open';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  LAST_DEFAULT_PORT,
  startServer,
} from './server.js';

const help = `chubo-viewer

A local Markdown folder viewer and editor.

Usage: chubo-viewer [folder] [options]

The folder defaults to the current directory. The server listens on ${DEFAULT_HOST} only,
unless --host selects another address.

Options:
  -h, --help       Show help
  -v, --version    Show version
      --no-open    Print the URL without opening a browser
      --port N     Listen on port N (0 selects an available port).
                   Without --port, the server listens on ${DEFAULT_PORT}, or on the
                   first free port above it.
      --host ADDR  Listen on address ADDR, for example 0.0.0.0 for every
                   interface. The server has no authentication: anyone who
                   can reach the port can read and edit the folder.
      --public-url URL
                   Accept requests for URL, the address of a reverse proxy
                   in front of the server, and open that URL.

Environment:
  PORT, HOST       Used when --port or --host is not given. With PORT, the
                   server does not look for another free port.
  PORTLESS_URL     Used when --public-url is not given. portless sets these
                   three variables: portless notes chubo-viewer ./notes

Press Ctrl+C to stop the server.
`;

let fallback = false;
try {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      'no-open': { type: 'boolean' },
      port: { type: 'string' },
      host: { type: 'string' },
      'public-url': { type: 'string' },
    },
    strict: true,
    allowPositionals: true,
  });
  if (values.help) {
    process.stdout.write(help);
  } else if (values.version) {
    const metadata: unknown = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    if (
      typeof metadata !== 'object' ||
      metadata === null ||
      !('version' in metadata) ||
      typeof metadata.version !== 'string'
    )
      throw new Error('Package version is missing.');
    process.stdout.write(`${metadata.version}\n`);
  } else {
    if (positionals.length > 1) throw new Error('Specify at most one folder.');
    // An empty variable counts as not set.
    const env = (name: string) => process.env[name] || undefined;
    const port = values.port ?? env('PORT');
    const host = values.host ?? env('HOST');
    const publicUrl = values['public-url'] ?? env('PORTLESS_URL');
    fallback = port === undefined;
    const value = port ?? String(DEFAULT_PORT);
    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) > 65535
    )
      throw new Error('Port must be an integer from 0 to 65535.');
    if (host !== undefined && host.trim() === '')
      throw new Error('Host must be an address, for example 0.0.0.0.');
    const app = await startServer(
      positionals[0] ?? process.cwd(),
      Number(value),
      {
        fallback,
        ...(host === undefined ? {} : { host }),
        ...(publicUrl === undefined ? {} : { publicUrl }),
      },
    );
    const shown = app.publicUrl ?? app.url;
    process.stdout.write(`${shown}\n`);
    if (!app.local)
      process.stderr.write(
        `Listening on ${host} without authentication: anyone who can reach port ${new URL(app.url).port} can read and edit this folder.\n`,
      );
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      void app.stop().catch((error) => {
        process.stderr.write(`Shutdown failed: ${String(error)}\n`);
        process.exitCode = 1;
      });
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    if (!values['no-open']) {
      try {
        const browser = await open(shown, { wait: false });
        browser.on('error', () =>
          process.stderr.write(
            `Could not open a browser. Open ${shown} manually.\n`,
          ),
        );
      } catch {
        process.stderr.write(
          `Could not open a browser. Open ${shown} manually.\n`,
        );
      }
    }
  }
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  const message =
    code === 'EADDRINUSE'
      ? fallback
        ? `Ports ${DEFAULT_PORT} to ${LAST_DEFAULT_PORT} are all in use. Select another port with --port.`
        : 'The port is already in use. Select another port with --port or PORT.'
      : code === 'EADDRNOTAVAIL' || code === 'ENOTFOUND' || code === 'EAI_AGAIN'
        ? 'The address is not available on this machine. Select another one with --host or HOST.'
        : code === 'ENOENT'
          ? 'The selected folder does not exist.'
          : code === 'ENOTDIR' || code === 'ELOOP'
            ? 'The selected path must be a folder without symlink components.'
            : code === 'EACCES' || code === 'EPERM'
              ? 'The selected folder or port cannot be accessed. Check its permissions.'
              : error instanceof Error
                ? error.message
                : String(error);
  process.stderr.write(`${message}\nRun chubo-viewer --help for usage.\n`);
  process.exitCode = 1;
}
