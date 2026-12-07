// SPDX-License-Identifier: MIT
/**
 * Stands in for Node's modules in the browser build. The command's `check`
 * module imports them through its workspace helpers, but `check` itself
 * reads only through the store it is given, so nothing here is ever called.
 */
function unavailable(): never {
  throw new Error("not available in the browser");
}

const stub: Record<string, unknown> = new Proxy({}, { get: () => unavailable });
export default stub;
export const nodeStore = unavailable;
