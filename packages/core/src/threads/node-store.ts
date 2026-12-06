// SPDX-License-Identifier: MIT
/**
 * A `FileStore` over the local disk, for Node. Exported separately as
 * `@aquamark/core/node` so the main entry stays free of platform modules.
 */
import { NotImplementedError, type FileStore } from "../types.js";

/**
 * A store rooted at the absolute folder `root`. Every path is resolved inside
 * it; a path that climbs above the root, or through a symbolic link out of
 * it, is refused with an `outside` error.
 */
export function nodeStore(root: string): FileStore {
  void root;
  throw new NotImplementedError("nodeStore");
}
