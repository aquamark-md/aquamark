// SPDX-License-Identifier: MIT
/** The `aquamark-mcp` server. Tools arrive in a later change; for now it reports that. */
import { SPEC_VERSION } from "@aquamark/core";

process.stderr.write(`aquamark-mcp: no tools yet (format ${SPEC_VERSION})\n`);
process.exitCode = 2;
