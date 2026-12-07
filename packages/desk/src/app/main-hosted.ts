// SPDX-License-Identifier: MIT
/**
 * The hosted app: static files on a website. The browser itself opens a
 * folder on the person's machine through the File System Access interface;
 * nothing is uploaded and nothing is requested from any other origin.
 */
import { handleStorage } from "../storage/handle.js";
import { ReviewApp } from "./review-app.js";
import { h, replace } from "./dom.js";
import type { Host } from "./host.js";
import { getPref, setPref } from "./prefs.js";
import "./styles.css";

interface DirectoryPicker {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
}

/** The command that starts the local app, for browsers that cannot open a folder. */
export const LOCAL_COMMAND = "npx --yes @aquamark/desk";

export function canOpenFolder(): boolean {
  return typeof (globalThis as DirectoryPicker).showDirectoryPicker === "function";
}

function hostFor(dir: FileSystemDirectoryHandle, leave: () => void): Host {
  return {
    mode: "hosted",
    storage: handleStorage(dir),
    folderName: dir.name,
    getName: async () => getPref("name"),
    setName: async (name) => setPref("name", name),
    leave,
  };
}

export function firstScreen(root: HTMLElement): void {
  const status = h("p", { class: "start-status", role: "status" });
  const openFolder = async (): Promise<void> => {
    try {
      const picker = (globalThis as DirectoryPicker).showDirectoryPicker;
      if (!picker) return;
      const dir = await picker({ mode: "readwrite", id: "aquamark-desk" });
      await new ReviewApp(hostFor(dir, () => firstScreen(root)), root).start();
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      status.textContent = "The folder could not be opened. Nothing was read or written.";
    }
  };

  const actions: HTMLElement[] = [];
  if (canOpenFolder()) {
    actions.push(h("button", { type: "button", class: "primary", onclick: () => void openFolder() }, "Open a folder"));
  }
  replace(
    root,
    h(
      "main",
      { class: "start" },
      h("h1", {}, "AquaMark review"),
      h("p", { class: "lede" }, "Review a folder of Markdown documents: comment, suggest changes, resolve threads and check links, all in plain files."),
      h("p", { class: "privacy" }, "Your files stay on your computer: the browser opens them directly, and nothing is uploaded."),
      h("div", { class: "start-actions" }, ...actions),
      canOpenFolder()
        ? null
        : h(
            "div",
            { class: "start-unsupported" },
            h("p", {}, "This browser cannot open a folder from a web page. To review a folder on your computer, run the local app instead:"),
            h("pre", {}, h("code", {}, LOCAL_COMMAND)),
          ),
      status,
    ),
  );
}

const root = document.getElementById("app");
if (root) firstScreen(root);
