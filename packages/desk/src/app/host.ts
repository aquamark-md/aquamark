// SPDX-License-Identifier: MIT
/**
 * What differs between the two ways the app runs. Features see only this
 * and the storage interface, never which backend is behind it.
 */
import type { Storage } from "../storage/types.js";

export interface Host {
  /** `local`: served by the command on this machine. `hosted`: static files, with a folder the browser opened. */
  mode: "local" | "hosted";
  storage: Storage;
  /** A name for the folder, for the page's heading. */
  folderName: string;
  /** The person's remembered name, or null. */
  getName(): Promise<string | null>;
  /** Remember the person's name. */
  setName(name: string): Promise<void>;
  /** Leave this folder (hosted mode: back to the first screen). */
  leave?: () => void;
}
