// SPDX-License-Identifier: MIT
/**
 * Write src/meta.generated.ts: the program name, read from the repository's
 * NAME file, and this package's version, read from its package.json.
 *
 * It runs before every build and typecheck, so the built package carries both
 * values and never needs NAME at run time: an installed copy has no
 * repository around it. The generated file is not committed.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(here, "..");
const nameFile = path.resolve(pkgDir, "..", "..", "NAME");

const name = fs.readFileSync(nameFile, "utf8").trim();
if (!/^[a-z][a-z0-9-]*$/.test(name)) {
  console.error("generate-meta: NAME must hold one lower-case word");
  process.exit(1);
}
const version = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8")).version;
if (typeof version !== "string") {
  console.error("generate-meta: package.json has no version");
  process.exit(1);
}

const out = `// SPDX-License-Identifier: MIT
// Written by scripts/generate-meta.mjs from NAME and package.json. Do not edit.

/** The program's name, from the repository's NAME file. */
export const PROGRAM_NAME = ${JSON.stringify(name)};

/** This package's version. */
export const PACKAGE_VERSION = ${JSON.stringify(version)};
`;
const target = path.join(pkgDir, "src", "meta.generated.ts");
if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== out) fs.writeFileSync(target, out);
