// SPDX-License-Identifier: MIT
/**
 * The `aquamark-mcp` program: serve the tools over stdio for one tree root.
 *
 *   aquamark-mcp [--root <dir>]     serve; the root defaults to the current directory
 *   aquamark-mcp --version          package version and format version
 *   aquamark-mcp --help
 *
 * While serving, standard output carries protocol messages only. Diagnostics
 * go to standard error and never include document text, comment bodies or
 * names.
 */
import path from "node:path";
import { PassThrough } from "node:stream";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { AquaMarkError, SPEC_VERSION } from "@aquamark/core";
import { configDir, openWorkspace, type Workspace } from "@aquamark/cli/ops";
import { createServer, PACKAGE_VERSION, PROGRAM_NAME, whenIdle } from "./server.js";

const SELF = `${PROGRAM_NAME}-mcp`;

const USAGE = `Usage: ${SELF} [--root <dir>]

Serve the ${PROGRAM_NAME} tools over stdio for the tree under <dir> (default:
the current directory). Every path a tool takes is relative to that root, and
nothing outside it is read or written.

  ${SELF} --version    print the package and format versions
  ${SELF} --help       print this text
`;

function diag(text: string): void {
  process.stderr.write(`${SELF}: ${text}\n`);
}

async function main(argv: string[]): Promise<number> {
  let values: { root?: string; version?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { root: { type: "string" }, version: { type: "boolean" }, help: { type: "boolean", short: "h" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    diag(`invalid arguments\nRun '${SELF} --help' for usage.`);
    return 2;
  }
  if (values.version) {
    process.stdout.write(`${SELF} ${PACKAGE_VERSION} (format ${SPEC_VERSION})\n`);
    return 0;
  }
  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  let workspace: Workspace;
  try {
    workspace = await openWorkspace(path.resolve(values.root ?? "."), { configDir: configDir({ env: process.env }) });
  } catch (err) {
    diag(err instanceof AquaMarkError ? `${err.message} [${err.code}]` : "cannot open the tree root");
    return 2;
  }

  const server = createServer({ workspace });
  // The transport reads from a stream that ends only once every call already
  // started has replied: the transport drops calls still running when its
  // input ends, and a client may send its requests and close at once.
  const input = new PassThrough();
  process.stdin.pipe(input, { end: false });
  process.stdin.once("error", (err) => input.destroy(err));
  const transport = new StdioServerTransport(input, process.stdout);
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = resolve;
  });
  server.server.onerror = (err) => diag(`protocol error (${err.name})`);
  await server.connect(transport);
  process.stdin.once("end", () => void whenIdle(server).then(() => server.close()));
  diag(`${PACKAGE_VERSION} serving on stdio`);
  await closed;
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    diag(`internal error (${err instanceof Error ? err.name : "unknown"})`);
    process.exitCode = 1;
  },
);
