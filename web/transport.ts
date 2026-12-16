import { saveFailureCause } from './messages.ts';
import { SaveConflict, type Transport } from './session.ts';

export class HttpError extends Error {
  readonly status: number;
  // The file system error code of the server, for example "EACCES", or empty.
  readonly code: string;
  constructor(message: string, status: number, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store', ...init });
  } catch (reason) {
    // fetch() rejects with a TypeError when the server cannot be reached.
    if (reason instanceof TypeError)
      throw new Error(
        'chubo-viewer does not respond. Check that it still runs in the terminal.',
      );
    throw reason;
  }
  const value = await response.json();
  if (!response.ok)
    throw new HttpError(
      value.error || `Request failed (${response.status})`,
      response.status,
      typeof value.code === 'string' ? value.code : '',
    );
  return value as T;
}
export function fetchTransport(): Transport {
  const url = (path: string) =>
    `/api/document?path=${encodeURIComponent(path)}`;
  return {
    load: (path) => requestJson(url(path)),
    async save(path, content, version) {
      try {
        return await requestJson(url(path), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content, version }),
        });
      } catch (error) {
        if (error instanceof HttpError && error.status === 409)
          throw new SaveConflict(error.message);
        // A failed save names its cause in plain words.
        if (error instanceof HttpError)
          throw new Error(saveFailureCause(error.code, error.message));
        throw error;
      }
    },
  };
}
