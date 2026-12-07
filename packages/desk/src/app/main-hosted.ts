// SPDX-License-Identifier: MIT
/**
 * The hosted app: static files on a website. The browser itself opens a
 * folder on the person's machine through the File System Access interface;
 * nothing is uploaded and nothing is requested from any other origin.
 */
import { handleStorage } from "../storage/handle.js";
import { ask } from "./dialogs.js";
import { h, replace } from "./dom.js";
import type { Host } from "./host.js";
import { getPref, setPref } from "./prefs.js";
import { LOCAL_COMMAND, ReviewApp } from "./review-app.js";
import { copySample } from "./sample.js";
import "./styles.css";

interface DirectoryPicker {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
}

export { LOCAL_COMMAND };

/** The folder in the browser's own storage that holds the person's copy of the sample. */
export const SAMPLE_FOLDER = "aquamark-sample";

export function canOpenFolder(): boolean {
  return typeof (globalThis as DirectoryPicker).showDirectoryPicker === "function";
}

/**
 * The sample needs the browser's own storage with files it can write. Some
 * browsers offer the storage but no way to write a file there from a page.
 */
export function canUseSample(): boolean {
  const handle = (globalThis as { FileSystemFileHandle?: { prototype: object } }).FileSystemFileHandle;
  return typeof globalThis.navigator?.storage?.getDirectory === "function" && handle !== undefined && "createWritable" in handle.prototype;
}

function hostFor(dir: FileSystemDirectoryHandle, folderName: string, leave: () => void): Host {
  return {
    mode: "hosted",
    storage: handleStorage(dir),
    folderName,
    getName: async () => getPref("name"),
    setName: async (name) => setPref("name", name),
    leave,
  };
}

async function isEmpty(dir: FileSystemDirectoryHandle): Promise<boolean> {
  for await (const _ of dir.keys()) return false;
  return true;
}

export function firstScreen(root: HTMLElement): void {
  const status = h("p", { class: "start-status", role: "status" });
  const back = (): void => firstScreen(root);

  const openFolder = async (): Promise<void> => {
    try {
      const picker = (globalThis as DirectoryPicker).showDirectoryPicker;
      if (!picker) return;
      const dir = await picker({ mode: "readwrite", id: "aquamark-desk" });
      await new ReviewApp(hostFor(dir, dir.name, back), root).start();
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      status.textContent = "The folder could not be opened. Nothing was read or written.";
    }
  };

  const trySample = async (): Promise<void> => {
    try {
      const storageRoot = await navigator.storage.getDirectory();
      let dir = await storageRoot.getDirectoryHandle(SAMPLE_FOLDER, { create: true });
      if (!(await isEmpty(dir))) {
        const choice = await ask("Your copy of the sample", "This browser already holds your copy of the sample, with your changes. Continue with it, or start again from a fresh copy?", [
          { value: "continue", label: "Continue with my copy", primary: true },
          { value: "fresh", label: "Start again" },
        ]);
        if (choice === null) return;
        if (choice === "fresh") {
          await storageRoot.removeEntry(SAMPLE_FOLDER, { recursive: true });
          dir = await storageRoot.getDirectoryHandle(SAMPLE_FOLDER, { create: true });
        }
      }
      const storage = handleStorage(dir);
      if (await isEmpty(dir)) await copySample(storage);
      const app = new ReviewApp(hostFor(dir, "Sample folder (kept in this browser)", back), root);
      await app.start();
      await app.openDocument("Welcome.md");
    } catch {
      status.textContent = "The sample could not be set up in this browser's storage.";
    }
  };

  const folder = canOpenFolder();
  const sample = canUseSample();
  const actions: HTMLElement[] = [];
  if (folder) actions.push(h("button", { type: "button", class: "primary", onclick: () => void openFolder() }, "Open a folder"));
  if (sample) actions.push(h("button", { type: "button", class: folder ? undefined : "primary", onclick: () => void trySample() }, "Try the sample"));
  replace(
    root,
    h(
      "main",
      { class: "start" },
      h("h1", {}, "AquaMark review"),
      h("p", { class: "lede" }, "Review a folder of Markdown documents: comment, suggest changes, resolve threads and check links, all in plain files."),
      h("p", { class: "privacy" }, "Your files stay on your computer: the browser opens them directly, and nothing is uploaded."),
      h("div", { class: "start-actions" }, ...actions),
      folder
        ? null
        : h(
            "div",
            { class: "start-unsupported" },
            h(
              "p",
              {},
              sample
                ? "This browser cannot open a folder from a web page, but you can try the sample, which lives in the browser's own storage. To review a folder on your computer, run the local app instead:"
                : "This browser can neither open a folder from a web page nor keep the sample. To review a folder on your computer, run the local app instead:",
            ),
            h("pre", {}, h("code", {}, LOCAL_COMMAND)),
          ),
      sample ? h("p", { class: "start-note" }, "The sample is a few short documents about an invented project. Your copy of it stays in this browser.") : null,
      status,
    ),
  );
}

const root = document.getElementById("app");
if (root) firstScreen(root);
