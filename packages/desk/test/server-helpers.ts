// SPDX-License-Identifier: MIT
/** Start the local server on a temporary folder, with a stand-in app, and talk to it as the app would. */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startDesk, type Desk } from "../src/server/server.js";

export interface Running {
  desk: Desk;
  folder: string;
  configDir: string;
  /** Everything made for the test, to remove afterwards. */
  scratch: string;
  /** The session cookie, after the exchange. */
  cookie: string;
  /** A fetch as the app would send it: our cookie and, for changes, our origin. */
  fetch(url: string, init?: RequestInit): Promise<Response>;
  stop(): Promise<void>;
}

export async function tempDir(prefix: string): Promise<string> {
  return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
}

/** A stand-in for the built app: an index page and one script. */
export async function fakeApp(dir: string): Promise<string> {
  const app = path.join(dir, "app");
  await fs.mkdir(path.join(app, "assets"), { recursive: true });
  await fs.writeFile(path.join(app, "index.html"), '<!doctype html><title>t</title><script type="module" src="./assets/app.js"></script>');
  await fs.writeFile(path.join(app, "assets", "app.js"), "export {};\n");
  return app;
}

/** Exchange the printed address's secret for a cookie. */
export async function exchange(desk: Desk): Promise<string> {
  const res = await fetch(desk.url, { redirect: "manual" });
  if (res.status !== 303) throw new Error(`exchange failed: ${res.status}`);
  const set = res.headers.get("set-cookie") ?? "";
  return set.split(";")[0] as string;
}

export async function running(files: Record<string, string | Uint8Array> = {}): Promise<Running> {
  const scratch = await tempDir("desk-server-");
  const folder = path.join(scratch, "folder");
  const configDir = path.join(scratch, "config");
  await fs.mkdir(folder);
  for (const [p, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(folder, p)), { recursive: true });
    await fs.writeFile(path.join(folder, p), data);
  }
  const desk = await startDesk({ folder, appDir: await fakeApp(scratch), configDir });
  const cookie = await exchange(desk);
  return {
    desk,
    folder,
    configDir,
    scratch,
    cookie,
    fetch(url, init = {}) {
      const headers = new Headers(init.headers);
      headers.set("cookie", cookie);
      const method = (init.method ?? "GET").toUpperCase();
      if (method !== "GET" && method !== "HEAD") headers.set("origin", desk.origin);
      return fetch(url.startsWith("http") ? url : `${desk.origin}${url}`, { ...init, headers, redirect: "manual" });
    },
    async stop() {
      await desk.close();
      await fs.rm(scratch, { recursive: true, force: true });
    },
  };
}
