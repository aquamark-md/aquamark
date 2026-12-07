// SPDX-License-Identifier: MIT
/**
 * The storage interface over HTTP, to the local server. Requests go to the
 * page's own origin only, carry the session cookie the browser holds, and
 * map the server's refusals back to `StorageError` codes.
 */
import { checkSize, readablePath, toBytes, writablePath } from "../shared/policy.js";
import { StorageError, type Entry, type FileData, type Stat, type Storage, type StorageErrorCode } from "./types.js";

const CODES = new Set<StorageErrorCode>(["changed", "not_found", "is_folder", "too_large", "not_allowed", "outside", "invalid_path", "not_confirmed", "unavailable"]);

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Requests to `base` (the server's origin; in the app, the page's own). */
export function httpStorage(base = "", fetchImpl: Fetch = (i, init) => fetch(i, init)): Storage {
  const url = (route: string, params: Record<string, string>): string => `${base}/api/${route}?${new URLSearchParams(params).toString()}`;

  async function call(route: string, params: Record<string, string>, init: RequestInit = {}): Promise<Response> {
    let res: Response;
    try {
      res = await fetchImpl(url(route, params), { credentials: "same-origin", cache: "no-store", ...init });
    } catch {
      throw new StorageError("unavailable", "the local server could not be reached; is the command still running?");
    }
    if (res.ok) return res;
    let code: StorageErrorCode = res.status === 401 || res.status === 403 ? "not_allowed" : "unavailable";
    let message = `the local server refused the request (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body.error && CODES.has(body.error as StorageErrorCode)) code = body.error as StorageErrorCode;
      if (typeof body.message === "string") message = body.message;
    } catch {
      // Not JSON: keep the status.
    }
    throw new StorageError(code, message);
  }

  return {
    async list(dir) {
      const path = readablePath(dir);
      return ((await (await call("list", { path })).json()) as { entries: Entry[] | null }).entries;
    },
    async read(p): Promise<FileData | null> {
      const path = readablePath(p);
      let res: Response;
      try {
        res = await call("file", { path });
      } catch (err) {
        if (err instanceof StorageError && err.code === "not_found") return null;
        throw err;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      checkSize(path, bytes.length);
      return { bytes, version: res.headers.get("X-Version") ?? "" };
    },
    async stat(p): Promise<Stat | null> {
      const path = readablePath(p);
      return ((await (await call("stat", { path })).json()) as { stat: Stat | null }).stat;
    },
    async write(p, data, expected) {
      const path = writablePath(p);
      const bytes = toBytes(data);
      checkSize(path, bytes.length);
      const res = await call("file", { path, expected: expected ?? "" }, { method: "PUT", body: bytes as Uint8Array<ArrayBuffer>, headers: { "Content-Type": "application/octet-stream" } });
      return ((await res.json()) as { version: string }).version;
    },
    async append(p, text) {
      const path = writablePath(p);
      const res = await call("append", { path }, { method: "POST", body: toBytes(text) as Uint8Array<ArrayBuffer>, headers: { "Content-Type": "application/octet-stream" } });
      return ((await res.json()) as { version: string }).version;
    },
  };
}
