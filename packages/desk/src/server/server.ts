// SPDX-License-Identifier: MIT
/**
 * The local server: the app's static files and a small API over one folder,
 * on 127.0.0.1 only. Written with Node's built-in modules only.
 *
 * Security, in the order a request meets it:
 *
 * 1. The Host header must be exactly this server's address and port, so a
 *    page on another site cannot reach it by pointing a name at 127.0.0.1.
 * 2. A request that changes something must carry this server's own Origin.
 * 3. The first request exchanges a single-use secret from the printed
 *    address for a session cookie (HttpOnly, SameSite=Strict). Every other
 *    request needs that cookie; the secret works once.
 * 4. Every response carries a content security policy that allows only this
 *    origin, no inline script and no framing, and `nosniff`. No cross-origin
 *    header is ever sent.
 * 5. Files from the folder are served only as bytes to the app, never as a
 *    page: `application/octet-stream`, as an attachment, in a sandbox.
 *
 * The folder is reached only through `nodeStorage`, which stays inside it.
 * The log reports the address once and failures by class, never content.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { StorageError, isStorageError, type StorageErrorCode } from "../storage/types.js";
import { nodeStorage, type NodeStorage } from "./node-storage.js";
import { readName, writeName, MAX_NAME } from "./config.js";
import { approve, recipeState } from "./recipes.js";

/** The policy for the app's pages. */
export const APP_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "worker-src 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

/** The policy for anything else: nothing runs, nothing loads, nothing frames it. */
export const DATA_POLICY = "default-src 'none'; frame-ancestors 'none'; sandbox";

export const COOKIE = "aquamark_desk";
/** Most bytes a request body may hold: a document's bound plus room. */
export const MAX_BODY = 5 * 1024 * 1024;

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const STATUS: Record<StorageErrorCode, number> = {
  changed: 409,
  not_found: 404,
  is_folder: 409,
  too_large: 413,
  not_allowed: 403,
  outside: 403,
  invalid_path: 400,
  not_confirmed: 500,
  unavailable: 500,
};

export interface DeskOptions {
  /** The folder to review. */
  folder: string;
  /** The port, or 0 (default) for a free one. */
  port?: number;
  /** The built app's folder. */
  appDir: string;
  /** Where the name, and the command's approvals and run records, are kept. */
  configDir: string;
  /** Called for failures, with a class and never content. Default: nothing. */
  log?: (line: string) => void;
}

export interface Desk {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  /** The address to open, with the single-use secret. */
  url: string;
  storage: NodeStorage;
  close(): Promise<void>;
}

function token(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function cookieOf(req: IncomingMessage): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}

/** Every static file of the app, by URL path. Read once; nothing is resolved from a URL. */
async function appFiles(dir: string): Promise<Map<string, { body: Buffer; type: string }>> {
  const files = new Map<string, { body: Buffer; type: string }>();
  const walk = async (rel: string): Promise<void> => {
    for (const d of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const p = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) await walk(p);
      else if (d.isFile()) {
        const type = STATIC_TYPES[path.extname(d.name).toLowerCase()];
        if (type) files.set(`/${p}`, { body: await fs.readFile(path.join(dir, p)), type });
      }
    }
  };
  await walk("");
  const index = files.get("/index.html");
  if (!index) throw new Error("the app's index.html is missing; build the package first");
  files.set("/", index);
  return files;
}

export async function startDesk(options: DeskOptions): Promise<Desk> {
  const storage = await nodeStorage(options.folder);
  const files = await appFiles(options.appDir);
  const log = options.log ?? (() => {});
  let secret: string | null = token(32);
  const sessions = new Set<string>();
  let origin = "";
  let host = "";

  const base = (res: ServerResponse, status: number, type: string, policy = DATA_POLICY): void => {
    res.statusCode = status;
    res.setHeader("Content-Type", type);
    res.setHeader("Content-Security-Policy", policy);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
  };
  const text = (res: ServerResponse, status: number, body: string): void => {
    base(res, status, "text/plain; charset=utf-8");
    res.end(body);
  };
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    base(res, status, "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
  };
  const fail = (res: ServerResponse, err: unknown): void => {
    if (isStorageError(err)) {
      json(res, STATUS[err.code], { error: err.code, message: err.message });
      return;
    }
    const c = (err as { code?: unknown })?.code;
    const errorCode = typeof c === "string" && /^[a-z_]+$/.test(c) ? c : "error";
    log(`request failed: ${errorCode}`);
    json(res, errorCode === "error" ? 500 : 400, { error: errorCode, message: err instanceof Error && errorCode !== "error" ? err.message : "the request failed" });
  };

  async function body(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) throw new StorageError("too_large", "the request is too large");
      chunks.push(c as Buffer);
    }
    return Buffer.concat(chunks);
  }

  async function jsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    try {
      const v = JSON.parse((await body(req)).toString("utf8")) as unknown;
      if (typeof v === "object" && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch (err) {
      if (isStorageError(err)) throw err;
    }
    throw new StorageError("invalid_path", "the request body is not a JSON object");
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = req.method ?? "GET";
    const p = url.searchParams.get("path") ?? "";
    const route = `${method} ${url.pathname}`;
    switch (route) {
      case "GET /api/session":
        json(res, 200, { mode: "local", folder: path.basename(storage.root) });
        return;
      case "GET /api/list":
        json(res, 200, { entries: await storage.list(p) });
        return;
      case "GET /api/stat":
        json(res, 200, { stat: await storage.stat(p) });
        return;
      case "GET /api/file": {
        const data = await storage.read(p);
        if (!data) {
          json(res, 404, { error: "not_found", message: `${p} does not exist` });
          return;
        }
        base(res, 200, "application/octet-stream");
        res.setHeader("Content-Disposition", "attachment");
        res.setHeader("X-Version", data.version);
        res.end(Buffer.from(data.bytes.buffer, data.bytes.byteOffset, data.bytes.byteLength));
        return;
      }
      case "PUT /api/file": {
        const expected = url.searchParams.get("expected");
        const version = await storage.write(p, new Uint8Array(await body(req)), expected === null || expected === "" ? null : expected);
        json(res, 200, { version });
        return;
      }
      case "POST /api/append": {
        const version = await storage.append(p, (await body(req)).toString("utf8"));
        json(res, 200, { version });
        return;
      }
      case "GET /api/name":
        json(res, 200, { name: await readName(options.configDir) });
        return;
      case "PUT /api/name": {
        const name = (await jsonBody(req)).name;
        if (typeof name !== "string" || name.trim() === "" || name.trim().length > MAX_NAME) {
          json(res, 400, { error: "invalid_name", message: "a name is 1 to 200 characters" });
          return;
        }
        await writeName(options.configDir, name.trim());
        json(res, 200, { ok: true });
        return;
      }
      case "GET /api/recipe":
        json(res, 200, await recipeState(storage, options.configDir, p));
        return;
      case "POST /api/recipe/approve": {
        const b = await jsonBody(req);
        json(res, 200, await approve(storage, options.configDir, typeof b.path === "string" ? b.path : "", typeof b.name === "string" ? b.name : ""));
        return;
      }
      default:
        json(res, 404, { error: "not_found", message: "no such request" });
    }
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        // 1. Only our own address and port.
        if (req.headers.host !== host) {
          text(res, 421, "This server answers only at its own address.");
          return;
        }
        const method = req.method ?? "GET";
        const reading = method === "GET" || method === "HEAD";
        // 2. A change must come from our own origin.
        if (!reading && req.headers.origin !== origin) {
          text(res, 403, "Refused: the request does not come from this app.");
          return;
        }
        const site = req.headers["sec-fetch-site"];
        const url = new URL(req.url ?? "/", origin);
        if (url.pathname.startsWith("/api/") && site !== undefined && site !== "same-origin") {
          text(res, 403, "Refused: the request does not come from this app.");
          return;
        }

        // 3. The secret, once, for a session.
        const given = cookieOf(req);
        const session = given !== null && [...sessions].some((s) => same(s, given));
        const key = url.searchParams.get("key");
        if (key !== null && url.pathname === "/" && reading) {
          if (secret !== null && same(key, secret)) {
            secret = null;
            const s = token(32);
            sessions.add(s);
            base(res, 303, "text/plain; charset=utf-8");
            res.setHeader("Set-Cookie", `${COOKIE}=${s}; HttpOnly; SameSite=Strict; Path=/`);
            res.setHeader("Location", "/");
            res.end();
            return;
          }
          if (session) {
            base(res, 303, "text/plain; charset=utf-8");
            res.setHeader("Location", "/");
            res.end();
            return;
          }
          text(res, 403, "This address was already used or is wrong. Start the command again for a new one.");
          return;
        }
        if (!session) {
          text(res, 401, "Open the address the command printed.");
          return;
        }

        if (url.pathname.startsWith("/api/")) {
          await api(req, res, url);
          return;
        }
        if (!reading) {
          text(res, 405, "Not allowed.");
          return;
        }
        const file = files.get(url.pathname);
        if (!file) {
          text(res, 404, "Not found.");
          return;
        }
        // 4 and 5: the app's own files get the app's policy; nothing from the folder is served here.
        base(res, 200, file.type, APP_POLICY);
        res.end(method === "HEAD" ? undefined : file.body);
      } catch (err) {
        if (!res.headersSent) fail(res, err);
        else res.end();
      }
    })();
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 60_000;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as { port: number };
  host = `127.0.0.1:${port}`;
  origin = `http://${host}`;
  const url = `${origin}/?key=${secret}`;
  return {
    origin,
    url,
    storage,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
