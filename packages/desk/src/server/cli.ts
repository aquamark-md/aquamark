// SPDX-License-Identifier: MIT
/**
 * `aquamark-desk [folder] [--port <n>] [--no-open]`: start the review app on
 * this machine for one folder, print its address, and open it in the
 * browser. Stops on Ctrl+C.
 *
 * Exit codes: 0 after a clean stop, 1 when the server cannot start, 2 for a
 * usage mistake.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configDir } from "@aquamark/cli/ops";
import { openBrowser } from "./open.js";
import { startDesk } from "./server.js";

export const USAGE = `Usage: aquamark-desk [folder] [--port <n>] [--no-open]

Start the AquaMark review app for a folder (default: the current folder) on
this machine, at an address only this machine can reach, and open it in the
browser. Files stay where they are; nothing is uploaded.

Options:
  --port <n>   Listen on port n (1024 to 65535) instead of a free one
  --no-open    Print the address without opening the browser
  --help       Show this help
  --version    Show the version`;

export interface Args {
  folder: string;
  port: number;
  open: boolean;
  help: boolean;
  version: boolean;
}

export class UsageError extends Error {}

export function parseArgs(argv: string[]): Args {
  const out: Args = { folder: ".", port: 0, open: true, help: false, version: false };
  let folder: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--version") out.version = true;
    else if (a === "--no-open") out.open = false;
    else if (a === "--port" || a.startsWith("--port=")) {
      const v = a === "--port" ? argv[++i] : a.slice("--port=".length);
      if (v === undefined || !/^\d+$/.test(v) || Number(v) < 1024 || Number(v) > 65535) throw new UsageError("--port needs a number from 1024 to 65535");
      out.port = Number(v);
    } else if (a.startsWith("-")) {
      throw new UsageError(`unknown option ${a}`);
    } else if (folder === null) {
      folder = a;
    } else {
      throw new UsageError("give one folder");
    }
  }
  if (folder !== null) out.folder = folder;
  return out;
}

function version(): string {
  const require = createRequire(import.meta.url);
  return (require("../../package.json") as { version: string }).version;
}

export async function main(argv: string[]): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`aquamark-desk: ${(err as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (args.version) {
    process.stdout.write(`${version()}\n`);
    return 0;
  }
  const appDir = fileURLToPath(new URL("../app", import.meta.url));
  let desk;
  try {
    desk = await startDesk({
      folder: path.resolve(args.folder),
      port: args.port,
      appDir,
      configDir: configDir(),
      log: (line) => process.stderr.write(`aquamark-desk: ${line}\n`),
    });
  } catch (err) {
    const code = (err as { code?: string }).code ?? "error";
    process.stderr.write(`aquamark-desk: could not start (${code})\n`);
    return 1;
  }
  process.stdout.write(`AquaMark review is running for ${desk.storage.root}\nOpen this address (it works once): ${desk.url}\nPress Ctrl+C to stop.\n`);
  if (args.open && !(await openBrowser(desk.url))) {
    process.stdout.write("The browser could not be opened; open the address above yourself.\n");
  }
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  await desk.close();
  return 0;
}
