// SPDX-License-Identifier: MIT
/** The `aquamark` command's entry point. The operations are in `./ops`. */
import { main } from "./cli.js";

process.exitCode = await main(process.argv.slice(2));
