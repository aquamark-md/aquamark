// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_COMMAND, canOpenFolder, canUseSample, firstScreen } from "../src/app/main-hosted.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** The browser's own storage, with or without a way for a page to write a file there. */
function ownStorage(writable: boolean): void {
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => ({}) } });
  const handle = function FileSystemFileHandle() {};
  if (writable) handle.prototype.createWritable = async () => ({});
  vi.stubGlobal("FileSystemFileHandle", handle);
}

function screen(): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  firstScreen(root);
  return root;
}

const buttons = (root: HTMLElement) => [...root.querySelectorAll("button")].map((b) => b.textContent);

describe("the hosted app's first screen", () => {
  it("offers a folder and the sample where the browser supports both", () => {
    vi.stubGlobal("showDirectoryPicker", async () => ({}));
    ownStorage(true);
    expect(canOpenFolder()).toBe(true);
    expect(canUseSample()).toBe(true);
    const root = screen();
    expect(buttons(root)).toEqual(["Open a folder", "Try the sample"]);
    expect(root.textContent).toContain("Your files stay on your computer: the browser opens them directly, and nothing is uploaded.");
    expect(root.textContent).not.toContain(LOCAL_COMMAND);
  });

  it("says when a folder cannot be opened, keeps the sample, and shows the command for the local app", () => {
    ownStorage(true);
    const root = screen();
    expect(buttons(root)).toEqual(["Try the sample"]);
    expect(root.textContent).toContain("This browser cannot open a folder from a web page, but you can try the sample");
    expect(root.querySelector("pre code")?.textContent).toBe("npx --yes @aquamark/desk");
  });

  it("does not offer the sample where the browser's storage holds no file a page can write", () => {
    ownStorage(false);
    expect(canUseSample()).toBe(false);
    const root = screen();
    expect(buttons(root)).toEqual([]);
    expect(root.textContent).toContain("can neither open a folder from a web page nor keep the sample");
  });

  it("says so when the browser can do neither", () => {
    vi.stubGlobal("navigator", {});
    const root = screen();
    expect(buttons(root)).toEqual([]);
    expect(root.textContent).toContain("can neither open a folder from a web page nor keep the sample");
    expect(root.querySelector("pre code")?.textContent).toBe(LOCAL_COMMAND);
  });
});
