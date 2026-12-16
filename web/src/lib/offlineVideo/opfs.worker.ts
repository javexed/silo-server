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
  | { id: number; op: "truncate"; path: string[]; size: number }
  | { id: number; op: "remove"; path: string[] };

async function fileHandle(path: string[], create: boolean): Promise<FileSystemFileHandle> {
  let dir = await navigator.storage.getDirectory();
  for (const name of path.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create });
  return dir.getFileHandle(path[path.length - 1]!, { create });
}

// One open handle per file at a time: a second createSyncAccessHandle on the
// same file throws, so writes to one file wait for each other.
const queues = new Map<string, Promise<unknown>>();

function serial<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  queues.set(
    key,
    next.catch(() => undefined),
  );
  return next;
}

async function withHandle<T>(
  path: string[],
  run: (handle: FileSystemSyncAccessHandle) => T,
): Promise<T> {
  const file = await fileHandle(path, true);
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
      return serial(request.path.join("/"), () =>
        withHandle(request.path, (h) => {
          writeAll(h, request.bytes, request.offset);
          h.flush();
        }),
      );
    case "replace":
      return serial(request.path.join("/"), () =>
        withHandle(request.path, (h) => {
          h.truncate(0);
          writeAll(h, request.bytes, 0);
          h.flush();
        }),
      );
    case "truncate":
      return serial(request.path.join("/"), () =>
        withHandle(request.path, (h) => {
          h.truncate(request.size);
          h.flush();
        }),
      );
    case "remove": {
      let dir = await navigator.storage.getDirectory();
      try {
        for (const name of request.path.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
        await dir.removeEntry(request.path[request.path.length - 1]!, { recursive: true });
      } catch (error) {
        if ((error as DOMException)?.name !== "NotFoundError") throw error;
      }
      return;
    }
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
