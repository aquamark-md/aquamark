// SPDX-License-Identifier: MIT
/**
 * A page for the browser tests, served with the hosted app's content
 * security policy. `#contract` runs the storage contract against the
 * origin-private file system; `#app` puts a document there and starts the
 * app on it.
 */
import { ReviewApp } from "../../src/app/review-app.js";
import "../../src/app/styles.css";
import { handleStorage } from "../../src/storage/handle.js";
import { runContract, type Backend } from "../../test/storage-contract.js";

declare global {
  interface Window {
    __done?: unknown;
  }
}

async function seedHandle(root: FileSystemDirectoryHandle, path: string, data: Uint8Array | string): Promise<void> {
  const parts = path.split("/");
  let dir = root;
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const file = await dir.getFileHandle(parts[parts.length - 1] as string, { create: true });
  const w = await file.createWritable();
  await w.write((typeof data === "string" ? new TextEncoder().encode(data) : data) as Uint8Array<ArrayBuffer>);
  await w.close();
}

async function fresh(name: string): Promise<FileSystemDirectoryHandle> {
  const opfs = await navigator.storage.getDirectory();
  try {
    await opfs.removeEntry(name, { recursive: true });
  } catch {
    // Not there yet.
  }
  return opfs.getDirectoryHandle(name, { create: true });
}

let n = 0;
async function contract(): Promise<void> {
  window.__done = await runContract(async (): Promise<Backend> => {
    const dir = await fresh(`contract-${n++}`);
    return { storage: handleStorage(dir), seed: (p, d) => seedHandle(dir, p, d) };
  });
}

async function app(): Promise<void> {
  const dir = await fresh("app");
  await seedHandle(dir, "Launch.md", "# Launch\n\nThe launch moves to &#8288;<!--mica:c:q7Lw2RtY9pXa-->the second week of May<!--/mica:c:q7Lw2RtY9pXa-->.\n\n<script>window.__ran = true</script>\n");
  const root = document.getElementById("app") as HTMLElement;
  const instance = new ReviewApp(
    { mode: "hosted", storage: handleStorage(dir), folderName: "app", getName: async () => "Ines Okafor", setName: async () => {} },
    root,
  );
  await instance.start();
  await instance.openDocument("Launch.md");
  window.__done = true;
}

void (location.hash === "#contract" ? contract() : app()).catch((err) => {
  window.__done = { error: String(err) };
});
