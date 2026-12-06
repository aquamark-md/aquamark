// SPDX-License-Identifier: MIT
/** The `aquamark` command. Commands arrive in a later change; for now it reports that. */
import { SPEC_VERSION } from "@aquamark/core";

process.stderr.write(`aquamark: no commands yet (format ${SPEC_VERSION})\n`);
process.exitCode = 2;
