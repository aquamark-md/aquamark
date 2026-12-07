// SPDX-License-Identifier: MIT
/**
 * Hooks for the host. The extension reads and writes only the document: the
 * host owns the threads, so it says what each thread's status is, hears which
 * thread is selected, and may choose the token for a new thread.
 */
import { Facet } from "@codemirror/state";

/** A thread's status as the host knows it from its thread lines. */
export type ThreadStatus = "open" | "resolved" | "accepted" | "rejected";

/**
 * Called when the main selection head enters or leaves a thread's text, with
 * the thread's token, or null when it leaves every thread. Calls are made
 * after the update that caused them, never during it, so a callback may
 * dispatch.
 */
export const threadSelected = Facet.define<(token: string | null) => void>();

/**
 * Each thread's status. Resolved threads are drawn quieter. When the host's
 * answers change, it reconfigures this facet (for example through a
 * `Compartment`) and the editor redraws. The first provider that answers for
 * a token wins.
 */
export const threadStatus = Facet.define<
  (token: string) => ThreadStatus | undefined,
  (token: string) => ThreadStatus | undefined
>({
  combine: (fns) => (token) => {
    for (const fn of fns) {
      const status = fn(token);
      if (status !== undefined) return status;
    }
    return undefined;
  },
});

/** Where new tokens come from. Without one, `markers.mintToken` from core. The first provider wins. */
export const newThreadToken = Facet.define<() => string, (() => string) | undefined>({
  combine: (fns) => fns[0],
});
