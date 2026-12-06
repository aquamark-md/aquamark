// SPDX-License-Identifier: MIT
/**
 * The conformance protocol, as seen by this implementation: one JSON object
 * in, one JSON object out. See conformance/README.md for the case format.
 */

/** A case's input. `area` names the folder under conformance/cases; `op` the operation. */
export interface CaseInput {
  area: string;
  op: string;
  [key: string]: unknown;
}

/** What an implementation answers when it does not support an operation. */
export const UNSUPPORTED = { unsupported: true } as const;

/** A handler for one or more areas. It may return a promise. */
export type Handler = (input: CaseInput) => unknown;
