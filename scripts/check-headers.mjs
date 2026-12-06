// SPDX-License-Identifier: MIT
/** Every source file starts with the SPDX line and nothing before it. */
import fs from "node:fs";
import { repoFiles } from "./lib.mjs";

const HEADER = "// SPDX-License-Identifier: MIT\n";
const SOURCE = /\.(ts|mts|cts|js|mjs|cjs)$/;
const bad = repoFiles().filter((f) => SOURCE.test(f) && !f.startsWith("conformance/cases/") && !fs.readFileSync(f, "utf8").startsWith(HEADER));
for (const f of bad) console.error(`missing SPDX header: ${f}`);
if (bad.length) process.exit(1);
console.log("headers: ok");
