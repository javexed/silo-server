/// <reference lib="webworker" />
/**
 * Writes downloaded titles into the origin private file system. Writing needs
 * a sync access handle, which browsers (Safari among them) offer only in a
 * dedicated worker; reading stays on the page through `getFile()`.
 *
 * Each request is `{id, op, path, ...}` and gets `{id, ok, error?}` back.
 * `path` is a list of names under the root directory.
 */

const scope = self as unknown as DedicatedWorkerGlobalScope;

type Request =
  | { id: number; op: "write"; path: string[]; offset: number; bytes: ArrayBuffer }
  | { id: number; op: "replace"; path: string[]; bytes: ArrayBuffer }
  | { id: number; op: "replaceSafe"; path: string[]; bytes: ArrayBuffer; dirs?: boolean }
  | { id: number; op: "truncate"; path: string[]; size: number }
  | { id: number; op: "remove"; path: string[] };

/**
 * The file at path, created when missing. Its directories are created only
 * when `dirs` is set (a download's first save): a write for a download whose
 * directory was removed fails instead of bringing it back.
 */
async function fileHandle(path: string[], dirs: boolean): Promise<FileSystemFileHandle> {
  let dir = await navigator.storage.getDirectory();
  for (const name of path.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: dirs });
  return dir.getFileHandle(path[path.length - 1]!, { create: true });
}

// One operation at a time. A second createSyncAccessHandle on a file that
// has one throws, and WebKit also fails now and then when two operations
// create or open files in the same directory at once. Downloads run one at a
// time anyway, so nothing is lost by waiting.
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function withHandle<T>(
  path: string[],
  run: (handle: FileSystemSyncAccessHandle) => T,
  dirs = false,
): Promise<T> {
  const file = await fileHandle(path, dirs);
  const handle = await file.createSyncAccessHandle();
  try {
    return run(handle);
  } finally {
    handle.close();
  }
}

function writeAll(handle: FileSystemSyncAccessHandle, bytes: ArrayBuffer, at: number) {
  const view = new Uint8Array(bytes);
  let done = 0;
  while (done < view.byteLength) {
    const wrote = handle.write(view.subarray(done), { at: at + done });
    if (wrote <= 0) throw new Error("write failed");
    done += wrote;
  }
}

async function handle(request: Request): Promise<void> {
  switch (request.op) {
    case "write":
      return serial(() =>
        withHandle(request.path, (h) => {
          writeAll(h, request.bytes, request.offset);
          h.flush();
        }),
      );
    case "replace":
      return serial(() =>
        withHandle(request.path, (h) => {
          h.truncate(0);
          writeAll(h, request.bytes, 0);
          h.flush();
        }),
      );
    case "replaceSafe":
      // Written whole to a copy first, then over the entry: whichever write a
      // crash interrupts, one of the two is complete (store.readEntry).
      return serial(async () => {
        const copy = [...request.path.slice(0, -1), `${request.path[request.path.length - 1]}.tmp`];
        await withHandle(
          copy,
          (h) => {
            h.truncate(0);
            writeAll(h, request.bytes, 0);
            h.flush();
          },
          request.dirs,
        );
        await withHandle(request.path, (h) => {
          h.truncate(0);
          writeAll(h, request.bytes, 0);
          h.flush();
        });
      });
    case "truncate":
      return serial(() =>
        withHandle(request.path, (h) => {
          h.truncate(request.size);
          h.flush();
        }),
      );
    case "remove":
      return serial(async () => {
        let dir = await navigator.storage.getDirectory();
        try {
          for (const name of request.path.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
          await dir.removeEntry(request.path[request.path.length - 1]!, { recursive: true });
        } catch (error) {
          if ((error as DOMException)?.name !== "NotFoundError") throw error;
        }
      });
  }
}

scope.addEventListener("message", (event: MessageEvent<Request>) => {
  const request = event.data;
  handle(request).then(
    () => scope.postMessage({ id: request.id, ok: true }),
    (error: unknown) =>
      scope.postMessage({
        id: request.id,
        ok: false,
        error: (error as DOMException)?.name === "QuotaExceededError" ? "quota" : String(error),
      }),
  );
});
