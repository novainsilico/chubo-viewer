import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { hostname } from 'node:os';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { Storage, StorageError, MAX_DOCUMENT_BYTES } from './storage.js';

const webRoot = fileURLToPath(new URL('./web/', import.meta.url));
/** The port used when the command line gives none. */
export const DEFAULT_PORT = 18100;
/** How many ports, from the first one, the fallback search tries. */
export const PORT_SEARCH_LIMIT = 100;
/** The last port the fallback search tries from `DEFAULT_PORT`. */
export const LAST_DEFAULT_PORT = DEFAULT_PORT + PORT_SEARCH_LIMIT - 1;
/** The address used when the command line gives none. */
export const DEFAULT_HOST = '127.0.0.1';

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";
// A file of the raw route runs as its author wrote it: only the
// application may frame it, and nothing else is restricted.
const rawCsp = "frame-ancestors 'self'";
function headers(response: ServerResponse) {
  response.setHeader('Content-Security-Policy', csp);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('X-Frame-Options', 'DENY');
}
function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}
async function body(request: IncomingMessage) {
  if (
    !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')
  )
    throw new StorageError(415, 'Saving requires application/json.');
  const limit = MAX_DOCUMENT_BYTES * 6 + 4096;
  const declared = Number(request.headers['content-length']);
  if (declared > limit)
    throw new StorageError(413, 'Request exceeds the document size limit.');
  let size = 0;
  const buffers: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit)
      throw new StorageError(413, 'Request exceeds the document size limit.');
    buffers.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(buffers).toString('utf8')) as unknown;
  } catch {
    throw new StorageError(400, 'The request body must be valid JSON.');
  }
}
// The status, the message, and the code of an error response. The code of a
// file system error, such as "EACCES", lets the client explain a failed save.
function errorDetails(error: unknown): [number, string, string] {
  if (error instanceof StorageError) return [error.status, error.message, ''];
  const code = (error as NodeJS.ErrnoException).code ?? '';
  return [...errorMessage(code), code];
}
function errorMessage(code: string): [number, string] {
  if (code === 'ENOENT') return [404, 'The file or folder no longer exists.'];
  if (['EACCES', 'EPERM', 'EROFS'].includes(code))
    return [403, 'The file cannot be accessed. Check its permissions.'];
  if (['ELOOP', 'ENOTDIR'].includes(code))
    return [403, 'Symlinks and invalid folder paths are not permitted.'];
  if (['ENOSPC', 'EDQUOT'].includes(code))
    return [507, 'The save failed because the disk has no available space.'];
  return [500, 'The file system operation failed.'];
}
/**
 * Listens on `port`. With `fallback`, a port in use is skipped for the next
 * free one, up to `PORT_SEARCH_LIMIT` ports from `port`.
 */
async function listen(
  server: Server,
  host: string,
  port: number,
  fallback: boolean,
) {
  const last = fallback ? port + PORT_SEARCH_LIMIT - 1 : port;
  for (let candidate = port; ; candidate += 1) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EADDRINUSE' || candidate >= last) throw error;
    }
  }
}
/**
 * The origin of a request whose `Host` header names this server, or `null`.
 * On loopback, only the printed origin is accepted. On another address, the
 * port must match, and the hostname must be an IP address, `localhost`, or
 * the name of this machine: any other domain name could be one that a web
 * page rebinds to this server (DNS rebinding). The public origin, when the
 * server has one, is accepted on any address: a reverse proxy such as
 * portless forwards the `Host` header of the browser unchanged.
 */
function requestOrigin(
  header: string | undefined,
  loopback: boolean,
  printed: string,
  port: number,
  publicOrigin: string | null,
) {
  if (
    publicOrigin !== null &&
    header?.toLowerCase() === new URL(publicOrigin).host
  )
    return publicOrigin;
  if (loopback) return header === new URL(printed).host ? printed : null;
  if (!header) return null;
  let url: URL;
  try {
    url = new URL(`http://${header}`);
  } catch {
    return null;
  }
  if (url.host !== header.toLowerCase() || Number(url.port || 80) !== port)
    return null;
  const name = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const machine = hostname().toLowerCase();
  if (
    isIP(name) === 0 &&
    name !== 'localhost' &&
    name !== machine &&
    name !== machine.split('.')[0]
  )
    return null;
  return url.origin;
}
/**
 * Serves `root` on `port`, on the loopback address unless `host` names
 * another one. With `fallback`, a port in use is skipped for the next free
 * one. `publicUrl` is the URL of a reverse proxy in front of the server:
 * requests for its origin are accepted too.
 */
export async function startServer(
  root: string,
  port: number,
  options: { fallback?: boolean; host?: string; publicUrl?: string } = {},
) {
  const storage = new Storage(root);
  await storage.validate();
  let publicOrigin: string | null = null;
  if (options.publicUrl !== undefined) {
    const url = URL.canParse(options.publicUrl)
      ? new URL(options.publicUrl)
      : null;
    if (!url || !['http:', 'https:'].includes(url.protocol))
      throw new Error(
        'The public URL must be an http or https URL, for example https://notes.localhost.',
      );
    publicOrigin = url.origin;
  }
  const host = options.host ?? DEFAULT_HOST;
  let loopback = true;
  let printed = '';
  let actualPort = 0;
  const server = createServer((request, response) => {
    headers(response);
    void (async () => {
      const origin = requestOrigin(
        request.headers.host,
        loopback,
        printed,
        actualPort,
        publicOrigin,
      );
      if (origin === null)
        throw new StorageError(403, 'Untrusted Host header.');
      const suppliedOrigin = request.headers.origin;
      if (suppliedOrigin !== undefined && suppliedOrigin !== origin)
        throw new StorageError(
          403,
          'Requests from other origins are not permitted.',
        );
      if (
        !['GET', 'HEAD'].includes(request.method ?? '') &&
        suppliedOrigin !== origin
      )
        throw new StorageError(403, 'Saving requires the application origin.');
      const url = new URL(request.url ?? '/', origin);
      if (url.origin !== origin)
        throw new StorageError(403, 'Invalid request target.');
      // A request that another site starts is refused, except the one a
      // person makes: a link or a bookmark that opens the application itself
      // in a tab. It gives the other site nothing to read. The API, frames,
      // and every other kind of request stay closed.
      const site = request.headers['sec-fetch-site'];
      const opensApplication =
        request.method === 'GET' &&
        request.headers['sec-fetch-mode'] === 'navigate' &&
        request.headers['sec-fetch-dest'] === 'document' &&
        !url.pathname.startsWith('/api/');
      if (
        site &&
        site !== 'same-origin' &&
        site !== 'none' &&
        !opensApplication
      )
        throw new StorageError(403, 'Cross-site requests are not permitted.');
      if (url.pathname.startsWith('/api/')) {
        response.setHeader('Cache-Control', 'no-store');
        const path = url.searchParams.get('path') ?? '';
        if (url.pathname === '/api/tree' && request.method === 'GET')
          return json(response, 200, await storage.tree());
        if (url.pathname === '/api/media' && request.method === 'GET')
          return json(response, 200, await storage.media());
        if (url.pathname === '/api/document') {
          if (request.method === 'GET')
            return json(response, 200, await storage.document(path));
          if (request.method === 'PUT') {
            const data = await body(request);
            if (
              typeof data !== 'object' ||
              data === null ||
              !('content' in data) ||
              typeof data.content !== 'string' ||
              !('version' in data) ||
              typeof data.version !== 'string' ||
              !data.version
            )
              throw new StorageError(
                400,
                'Saving requires string content and a document version.',
              );
            return json(
              response,
              200,
              await storage.save(path, data.content, data.version),
            );
          }
        }
        if (url.pathname === '/api/asset' && request.method === 'GET') {
          const asset = await storage.asset(path);
          if (asset.type === 'image/svg+xml') {
            response.setHeader(
              'Content-Security-Policy',
              "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            );
          }
          response.writeHead(200, {
            'Content-Type': asset.type,
            'Cache-Control': 'no-store',
          });
          return response.end(asset.bytes);
        }
        throw new StorageError(
          request.method === 'GET' ? 404 : 405,
          'This API route or method is not available.',
        );
      }
      if (!['GET', 'HEAD'].includes(request.method ?? ''))
        throw new StorageError(
          405,
          'Only GET and HEAD are supported for application assets.',
        );
      let pathname: string;
      try {
        pathname = decodeURIComponent((request.url ?? '/').split('?')[0]!);
      } catch {
        throw new StorageError(400, 'Invalid URL encoding.');
      }
      if (pathname.startsWith('/raw/')) {
        const path = pathname.slice('/raw/'.length);
        // A Markdown document always ends in the viewer.
        if (/\.(md|markdown)$/i.test(path)) {
          response.writeHead(302, {
            Location: `/?path=${encodeURIComponent(path)}`,
            'Cache-Control': 'no-store',
          });
          return response.end();
        }
        const head = request.method === 'HEAD';
        const file = await storage.file(path, { head });
        const etag = `"${file.version}"`;
        response.setHeader('Content-Security-Policy', rawCsp);
        response.removeHeader('X-Frame-Options');
        response.setHeader('ETag', etag);
        response.setHeader('Cache-Control', 'no-cache');
        if (request.headers['if-none-match'] === etag) {
          response.writeHead(304);
          return response.end();
        }
        response.writeHead(200, {
          'Content-Type': file.type,
          'Content-Length': file.size,
        });
        return response.end(file.bytes);
      }
      if (
        !pathname.startsWith('/') ||
        pathname.includes('\\') ||
        pathname.includes('\0') ||
        pathname
          .split('/')
          .some((part) => part === '..' || part === '.' || part.startsWith('.'))
      )
        throw new StorageError(403, 'Invalid application asset path.');
      const file = resolve(
        webRoot,
        `.${pathname === '/' ? '/index.html' : pathname}`,
      );
      if (!file.startsWith(resolve(webRoot) + sep))
        throw new StorageError(403, 'Invalid application asset path.');
      const bytes = await readFile(file);
      response.writeHead(200, {
        'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    })().catch((error) => {
      if (!response.headersSent) {
        const [status, message, code] = errorDetails(error);
        json(response, status, { error: message, ...(code ? { code } : {}) });
      } else response.destroy();
    });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  await listen(server, host, port, options.fallback ?? false);
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('The server did not obtain a local port.');
  actualPort = address.port;
  // A wildcard address listens on every interface; print the loopback URL,
  // which works on this machine.
  const bound = ['0.0.0.0', '::'].includes(address.address)
    ? '127.0.0.1'
    : address.address;
  loopback = address.address === '::1' || address.address.startsWith('127.');
  printed = `http://${isIP(bound) === 6 ? `[${bound}]` : bound}:${address.port}`;
  return {
    server,
    url: printed,
    /** The origin of the reverse proxy in front of the server, if any. */
    publicUrl: publicOrigin,
    /** Whether the server can be reached only from this machine. */
    local: loopback,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
