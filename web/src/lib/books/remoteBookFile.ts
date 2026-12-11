// A book's file read from the server in pieces (HTTP byte ranges) as the
// reader asks for them, so a large book opens after its first chapter has come
// rather than after the whole file. The rest comes in the background, and a
// piece the reader asks for goes ahead of it. It stands in for a File: the
// engine reads books through size, name, type and slice(...).arrayBuffer().

/** The size of the pieces kept, and the least asked for at once. */
export const BLOCK_BYTES = 64 * 1024;
/** The most read ahead of a reader going through the file in order. */
const MAX_AHEAD_BYTES = 512 * 1024;
/** Blocks asked for at once by the background fill. */
const FILL_BLOCKS = 8;
/** Failures in a row after which the background fill stops (reads still ask). */
const FILL_FAILURES = 5;
const FILL_RETRY_MS = 2000;

/** Bytes start to end (end not included) of the file; exactly that many. */
export type RangeFetcher = (start: number, end: number) => Promise<Uint8Array>;

export type BlobPart = {
  readonly size: number;
  readonly type: string;
  slice(start?: number, end?: number, type?: string): BlobPart;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
};

function clamp(value: number | undefined, size: number, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Math.trunc(value);
  return n < 0 ? Math.max(0, size + n) : Math.min(n, size);
}

export class RemoteBookFile implements BlobPart {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  #blocks: (Uint8Array | undefined)[];
  #inflight = new Map<number, Promise<void>>();
  #fetch: RangeFetcher;
  #signal: AbortSignal | undefined;
  #received = 0;
  #reading = 0;
  #lastEnd = -1;
  #ahead = 0;
  #filling = false;
  #listeners = new Set<() => void>();

  constructor(options: {
    name: string;
    type: string;
    size: number;
    fetchRange: RangeFetcher;
    signal?: AbortSignal;
    /** Bytes already had from the start of the file. */
    head?: Uint8Array;
  }) {
    this.name = options.name;
    this.type = options.type;
    this.size = options.size;
    this.#fetch = options.fetchRange;
    this.#signal = options.signal;
    this.#blocks = new Array<Uint8Array | undefined>(Math.ceil(this.size / BLOCK_BYTES));
    const head = options.head;
    if (head) {
      // Only whole blocks, but for the file's last one.
      const usable =
        head.byteLength >= this.size
          ? this.size
          : Math.floor(head.byteLength / BLOCK_BYTES) * BLOCK_BYTES;
      this.#store(0, head.subarray(0, usable));
    }
  }

  /** Bytes had so far. */
  get received(): number {
    return this.#received;
  }

  get complete(): boolean {
    return this.#received >= this.size;
  }

  /** Called when more of the file has come. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  slice(start?: number, end?: number, type?: string): BlobPart {
    const from = clamp(start, this.size, 0);
    const to = Math.max(from, clamp(end, this.size, this.size));
    return this.#part(from, to, type ?? "");
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    return this.read(0, this.size).then(toArrayBuffer);
  }

  text(): Promise<string> {
    return this.read(0, this.size).then((bytes) => new TextDecoder().decode(bytes));
  }

  /** Bytes start to end, fetching what has not come. */
  async read(start: number, end: number): Promise<Uint8Array> {
    if (end <= start) return new Uint8Array(0);
    const first = Math.floor(start / BLOCK_BYTES);
    const last = Math.floor((end - 1) / BLOCK_BYTES);
    // A reader going on from where it stopped (an entry read in chunks, the
    // next entry after it) is given more each time, in fewer round trips.
    this.#ahead =
      start === this.#lastEnd
        ? Math.min(MAX_AHEAD_BYTES, Math.max(2 * BLOCK_BYTES, this.#ahead * 2))
        : 0;
    this.#lastEnd = end;
    // Asked for again only when less than half of that is still ahead.
    let lead = last + 1;
    while (lead < this.#blocks.length && (this.#blocks[lead] || this.#inflight.has(lead))) lead++;
    const fetchLast =
      (lead - last - 1) * BLOCK_BYTES >= this.#ahead / 2
        ? last
        : Math.floor((Math.min(this.size, end + this.#ahead) - 1) / BLOCK_BYTES);
    this.#reading++;
    try {
      // Fetch what has neither come nor been asked for, in runs, then wait for every block.
      let run: number | null = null;
      for (let i = first; i <= fetchLast + 1; i++) {
        const missing = i <= fetchLast && !this.#blocks[i] && !this.#inflight.has(i);
        if (missing && run === null) run = i;
        if (!missing && run !== null) {
          this.#fetchBlocks(run, i - 1);
          run = null;
        }
      }
      for (let i = first; i <= last; i++) {
        while (!this.#blocks[i]) {
          const pending = this.#inflight.get(i);
          if (pending) await pending;
          else this.#fetchBlocks(i, i);
        }
      }
    } finally {
      this.#reading--;
    }
    const out = new Uint8Array(end - start);
    for (let i = first; i <= last; i++) {
      const block = this.#blocks[i]!;
      const blockStart = i * BLOCK_BYTES;
      const from = Math.max(start, blockStart) - blockStart;
      const to = Math.min(end, blockStart + block.byteLength) - blockStart;
      out.set(block.subarray(from, to), blockStart + from - start);
    }
    return out;
  }

  /** Fetches the rest of the file in the background, behind what the reader asks for. */
  fill(): void {
    if (this.#filling) return;
    this.#filling = true;
    void this.#fillLoop().finally(() => {
      this.#filling = false;
    });
  }

  async #fillLoop(): Promise<void> {
    let failures = 0;
    let cursor = 0;
    while (!this.complete && !this.#signal?.aborted) {
      if (this.#inflight.size > 0) {
        await Promise.race([...this.#inflight.values()].map((p) => p.catch(() => undefined)));
        continue;
      }
      if (this.#reading > 0) {
        await delay(50);
        continue;
      }
      while (cursor < this.#blocks.length && this.#blocks[cursor]) cursor++;
      if (cursor >= this.#blocks.length) {
        cursor = 0;
        continue;
      }
      let last = cursor;
      while (
        last + 1 < this.#blocks.length &&
        last + 1 < cursor + FILL_BLOCKS &&
        !this.#blocks[last + 1]
      ) {
        last++;
      }
      try {
        await this.#fetchBlocks(cursor, last);
        failures = 0;
      } catch {
        if (this.#signal?.aborted || ++failures >= FILL_FAILURES) return;
        await delay(FILL_RETRY_MS * failures);
      }
    }
  }

  #fetchBlocks(first: number, last: number): Promise<void> {
    const start = first * BLOCK_BYTES;
    const end = Math.min(this.size, (last + 1) * BLOCK_BYTES);
    const done = this.#fetch(start, end).then((bytes) => {
      if (bytes.byteLength !== end - start) throw new Error("range of the wrong length");
      this.#store(first, bytes);
    });
    const settled = done.finally(() => {
      for (let i = first; i <= last; i++) {
        if (this.#inflight.get(i) === settled) this.#inflight.delete(i);
      }
    });
    for (let i = first; i <= last; i++) this.#inflight.set(i, settled);
    // A read that waits on it sees the failure; nothing else should report it.
    settled.catch(() => undefined);
    return settled;
  }

  #store(first: number, bytes: Uint8Array): void {
    for (let offset = 0, i = first; offset < bytes.byteLength; offset += BLOCK_BYTES, i++) {
      if (this.#blocks[i]) continue;
      const block = bytes.slice(offset, Math.min(bytes.byteLength, offset + BLOCK_BYTES));
      this.#blocks[i] = block;
      this.#received += block.byteLength;
    }
    for (const listener of this.#listeners) listener();
  }

  #part(start: number, end: number, type: string): BlobPart {
    const size = end - start;
    return {
      size,
      type,
      slice: (from?: number, to?: number, sliceType?: string) => {
        const a = clamp(from, size, 0);
        const b = Math.max(a, clamp(to, size, size));
        return this.#part(start + a, start + b, sliceType ?? "");
      },
      arrayBuffer: () => this.read(start, end).then(toArrayBuffer),
      text: () => this.read(start, end).then((bytes) => new TextDecoder().decode(bytes)),
    };
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.byteLength === bytes.byteLength && bytes.byteOffset === 0
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.slice().buffer as ArrayBuffer);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
