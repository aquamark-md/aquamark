// SPDX-License-Identifier: MIT
/**
 * A fake of the browser's File System Access handles, held in memory, for
 * running the folder backend in Node. It follows the platform's behaviour
 * where the backend depends on it: `NotFoundError` and `TypeMismatchError`
 * as DOMException names, entries listed through `values()`, and writable
 * streams whose writes appear only when the stream is closed.
 */

class FakeDomError extends Error {
  constructor(name: string) {
    super(name);
    this.name = name;
  }
}

type Node = FakeFile | FakeDir;

export class FakeFile {
  readonly kind = "file" as const;
  bytes: Uint8Array = new Uint8Array();
  modified = Date.now();
  constructor(readonly name: string) {}

  async getFile(): Promise<File> {
    return new File([this.bytes.slice() as Uint8Array<ArrayBuffer>], this.name, { lastModified: this.modified });
  }

  async createWritable(options?: { keepExistingData?: boolean }): Promise<FileSystemWritableFileStream> {
    let buffer = options?.keepExistingData ? this.bytes.slice() : new Uint8Array();
    let at = 0;
    let closed = false;
    const commit = (): void => {
      this.bytes = buffer;
      this.modified = Date.now();
    };
    const stream = {
      async seek(position: number) {
        at = position;
      },
      async write(data: Uint8Array | string) {
        const chunk = typeof data === "string" ? new TextEncoder().encode(data) : data;
        const end = at + chunk.length;
        if (end > buffer.length) {
          const grown = new Uint8Array(end);
          grown.set(buffer);
          buffer = grown;
        }
        buffer.set(chunk, at);
        at = end;
      },
      async truncate(size: number) {
        buffer = buffer.slice(0, size);
      },
      async close() {
        if (closed) return;
        closed = true;
        commit();
      },
      async abort() {
        closed = true;
      },
    };
    return stream as unknown as FileSystemWritableFileStream;
  }
}

export class FakeDir {
  readonly kind = "directory" as const;
  readonly children = new Map<string, Node>();
  constructor(readonly name: string) {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDir> {
    const found = this.children.get(name);
    if (found) {
      if (found.kind !== "directory") throw new FakeDomError("TypeMismatchError");
      return found;
    }
    if (!options?.create) throw new FakeDomError("NotFoundError");
    const dir = new FakeDir(name);
    this.children.set(name, dir);
    return dir;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFile> {
    const found = this.children.get(name);
    if (found) {
      if (found.kind !== "file") throw new FakeDomError("TypeMismatchError");
      return found;
    }
    if (!options?.create) throw new FakeDomError("NotFoundError");
    const file = new FakeFile(name);
    this.children.set(name, file);
    return file;
  }

  async *values(): AsyncIterableIterator<Node> {
    for (const child of [...this.children.values()]) yield child;
  }
}

/** A fake root folder, as `showDirectoryPicker` would return it. */
export function fakeRoot(name = "folder"): FakeDir & FileSystemDirectoryHandle {
  return new FakeDir(name) as unknown as FakeDir & FileSystemDirectoryHandle;
}

/** Put bytes at a path, creating folders, without any of the app's checks. */
export async function seedFake(root: FakeDir, path: string, data: Uint8Array | string): Promise<void> {
  const parts = path.split("/");
  let dir = root;
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const file = await dir.getFileHandle(parts[parts.length - 1] as string, { create: true });
  file.bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
}
