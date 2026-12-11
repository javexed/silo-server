import { describe, expect, it } from "vitest";

import { BLOCK_BYTES, RemoteBookFile, type RangeFetcher } from "./remoteBookFile";

function source(size: number) {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i++) data[i] = (i * 7 + 3) % 251;
  const calls: [number, number][] = [];
  let failNext = 0;
  const fetchRange: RangeFetcher = async (start, end) => {
    calls.push([start, end]);
    await Promise.resolve();
    if (failNext > 0) {
      failNext--;
      throw new Error("offline");
    }
    return data.slice(start, end);
  };
  return { data, calls, fetchRange, fail: (n: number) => (failNext = n) };
}

const make = (size: number, head = 0) => {
  const src = source(size);
  const file = new RemoteBookFile({
    name: "book.epub",
    type: "application/epub+zip",
    size,
    fetchRange: src.fetchRange,
    head: head ? src.data.slice(0, head) : undefined,
  });
  return { ...src, file };
};

describe("RemoteBookFile", () => {
  it("reads slices as a Blob would, fetching only the blocks they cover", async () => {
    const { file, data, calls } = make(BLOCK_BYTES * 5 + 100);
    const bytes = new Uint8Array(
      await file.slice(BLOCK_BYTES * 2 + 10, BLOCK_BYTES * 3 + 5).arrayBuffer(),
    );
    expect(bytes).toEqual(data.slice(BLOCK_BYTES * 2 + 10, BLOCK_BYTES * 3 + 5));
    expect(calls).toEqual([[BLOCK_BYTES * 2, BLOCK_BYTES * 4]]);
    // Negative offsets count from the end, as zip readers use them.
    const tail = new Uint8Array(await file.slice(-22).arrayBuffer());
    expect(tail).toEqual(data.slice(-22));
    expect(calls[1]).toEqual([BLOCK_BYTES * 5, BLOCK_BYTES * 5 + 100]);
  });

  it("keeps what came, and serves a slice of a slice", async () => {
    const { file, data, calls } = make(BLOCK_BYTES * 3);
    await file.slice(0, 10).arrayBuffer();
    const inner = file.slice(5, BLOCK_BYTES).slice(2, 6);
    expect(inner.size).toBe(4);
    expect(new Uint8Array(await inner.arrayBuffer())).toEqual(data.slice(7, 11));
    expect(calls).toHaveLength(1);
  });

  it("uses the head it was given", async () => {
    const { file, data, calls } = make(BLOCK_BYTES * 3, BLOCK_BYTES + 50);
    expect(file.received).toBe(BLOCK_BYTES);
    expect(new Uint8Array(await file.slice(0, 4).arrayBuffer())).toEqual(data.slice(0, 4));
    expect(calls).toHaveLength(0);
  });

  it("asks once when two reads want the same block", async () => {
    const { file, calls } = make(BLOCK_BYTES * 2);
    await Promise.all([file.slice(0, 10).arrayBuffer(), file.slice(20, 30).arrayBuffer()]);
    expect(calls).toHaveLength(1);
  });

  it("asks again after a failure", async () => {
    const { file, data, fail } = make(BLOCK_BYTES);
    fail(1);
    await expect(file.slice(0, 10).arrayBuffer()).rejects.toThrow("offline");
    expect(new Uint8Array(await file.slice(0, 10).arrayBuffer())).toEqual(data.slice(0, 10));
  });

  it("fills in the rest in the background", async () => {
    const { file, data, calls } = make(BLOCK_BYTES * 20 + 3, BLOCK_BYTES);
    const done = new Promise<void>((resolve) =>
      file.subscribe(() => {
        if (file.complete) resolve();
      }),
    );
    file.fill();
    await done;
    expect(file.received).toBe(file.size);
    expect(calls.every(([s, e]) => e - s <= BLOCK_BYTES * 8)).toBe(true);
    const callsBefore = calls.length;
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(data))).toBe(true);
    expect(calls).toHaveLength(callsBefore);
  });
});

describe("RemoteBookFile read-ahead", () => {
  it("reads further ahead while the reader goes on in order", async () => {
    const { file, calls } = make(BLOCK_BYTES * 40);
    let at = 0;
    for (let i = 0; i < 12; i++) {
      await file.slice(at, at + BLOCK_BYTES).arrayBuffer();
      at += BLOCK_BYTES;
    }
    // 12 blocks read in order take about half as many requests, growing.
    expect(calls.length).toBeLessThanOrEqual(7);
    expect(Math.max(...calls.map(([s, e]) => e - s))).toBeGreaterThanOrEqual(5 * BLOCK_BYTES);
  });

  it("does not read ahead of a jump", async () => {
    const { file, calls } = make(BLOCK_BYTES * 40);
    await file.slice(0, 10).arrayBuffer();
    await file.slice(BLOCK_BYTES * 20, BLOCK_BYTES * 20 + 10).arrayBuffer();
    expect(calls).toEqual([
      [0, BLOCK_BYTES],
      [BLOCK_BYTES * 20, BLOCK_BYTES * 21],
    ]);
  });
});
