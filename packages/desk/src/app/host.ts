// SPDX-License-Identifier: MIT
/**
 * What differs between the two ways the app runs. Features see only this
 * and the storage interface, never which backend is behind it.
 */
import type { RecipeHost } from "../shared/recipe-state.js";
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
  /**
   * Recipe approval and run records, kept by the command outside the folder.
   * Only the local server has them; the hosted app shows recipes read-only.
   */
  recipes?: RecipeHost;
  /** Leave this folder (hosted mode: back to the first screen). */
  leave?: () => void;
}
