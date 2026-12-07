// SPDX-License-Identifier: MIT
/**
 * Write src/meta.generated.ts: the program name, read from the repository's
 * NAME file; this package's version, read from its package.json; and the
 * one-page agent spec, copied from the repository's spec/ai-spec.md.
 *
 * It runs before every build and typecheck, so the built package carries all
 * three and never needs the repository at run time. The generated file is not
 * committed.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(here, "..");
const repo = path.resolve(pkgDir, "..", "..");

const name = fs.readFileSync(path.join(repo, "NAME"), "utf8").trim();
if (!/^[a-z][a-z0-9-]*$/.test(name)) {
  console.error("generate-meta: NAME must hold one lower-case word");
  process.exit(1);
}
const version = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8")).version;
if (typeof version !== "string") {
  console.error("generate-meta: package.json has no version");
  process.exit(1);
}
const agentSpec = fs.readFileSync(path.join(repo, "spec", "ai-spec.md"), "utf8");
if (agentSpec.trim() === "") {
  console.error("generate-meta: spec/ai-spec.md is empty");
  process.exit(1);
}

const out = `// SPDX-License-Identifier: MIT
// Written by scripts/generate-meta.mjs from NAME, package.json and spec/ai-spec.md. Do not edit.

/** The project's name, from the repository's NAME file. */
export const PROGRAM_NAME = ${JSON.stringify(name)};

/** This package's version. */
export const PACKAGE_VERSION = ${JSON.stringify(version)};

/** The one-page agent spec, spec/ai-spec.md, as it was at build time. */
export const AGENT_SPEC = ${JSON.stringify(agentSpec)};
`;
const target = path.join(pkgDir, "src", "meta.generated.ts");
if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== out) fs.writeFileSync(target, out);
