// SPDX-License-Identifier: MIT
/** Conformance handler for the areas this module owns. */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";

export function handle(input: CaseInput): unknown {
  void input;
  return UNSUPPORTED;
}
