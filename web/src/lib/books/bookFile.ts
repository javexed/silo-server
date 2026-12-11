import {
  API_BLOB_MAX_BYTES,
  fetchWithSession,
  isCapturedProfileAuthorityActive,
  StaleApiRequestContextError,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import { decodeV2Response, V2_CLIENT_HEADERS, V2TransportError } from "@/api/v2/request";

import { BLOCK_BYTES, RemoteBookFile } from "./remoteBookFile";

/** Bytes received so far, and the file's size when the server gave it. */
export type FetchProgress = { received: number; total: number | null };

/**
 * A book's file from the server, as readEbookBlob reads it, telling its
 * progress as it comes: on a slow connection a large book takes minutes.
 */
export async function fetchBookFile(
  contentId: string,
  fileId: number,
  context: ProfileRequestContextSnapshot,
  onProgress: (progress: FetchProgress) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await requestBookFile(contentId, fileId, context, signal);
  if (!res.ok) {
    await decodeV2Response("GET /api/v2/ebooks/{content_id}/files/{file_id}/read", res);
    throw new V2TransportError("readEbookFile", res.status, "unexpected file response");
  }
  const length = Number(res.headers.get("Content-Length"));
  const total = Number.isFinite(length) && length > 0 ? length : null;
  if (total !== null && total > API_BLOB_MAX_BYTES) {
    await res.body?.cancel();
    throw new V2TransportError("readEbookFile", res.status, "file too large");
  }
  const type = res.headers.get("Content-Type") ?? "";
  onProgress({ received: 0, total });
  if (!res.body) return res.blob();
  const reader = res.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (received > API_BLOB_MAX_BYTES) {
      await reader.cancel();
      throw new V2TransportError("readEbookFile", res.status, "file too large");
    }
    onProgress({ received, total });
  }
  if (!isCapturedProfileAuthorityActive(context)) throw new StaleApiRequestContextError();
  return new Blob(chunks, { type });
}

/** The server sent the whole file for a range: read it the whole way instead. */
export class RangesUnsupportedError extends Error {}

const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/;

async function rangeBytes(res: Response, start: number, end: number): Promise<Uint8Array> {
  const match = CONTENT_RANGE.exec(res.headers.get("Content-Range") ?? "");
  if (res.status !== 206 || !match || Number(match[1]) !== start) {
    await res.body?.cancel();
    throw new RangesUnsupportedError("no byte range in the response");
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength !== Math.min(end, Number(match[3])) - start) {
    throw new V2TransportError("readEbookFile", res.status, "short byte range");
  }
  return bytes;
}

/**
 * A book's file read in byte ranges as the reader asks for them. Its first
 * block comes with it; the rest is fetched when read or by fill().
 */
export async function openRemoteBookFile(
  contentId: string,
  fileId: number,
  name: string,
  context: ProfileRequestContextSnapshot,
  signal?: AbortSignal,
): Promise<RemoteBookFile> {
  const first = await requestBookFile(contentId, fileId, context, signal, {
    Range: `bytes=0-${BLOCK_BYTES - 1}`,
  });
  if (!first.ok) {
    await decodeV2Response("GET /api/v2/ebooks/{content_id}/files/{file_id}/read", first);
    throw new V2TransportError("readEbookFile", first.status, "unexpected file response");
  }
  const size = Number(CONTENT_RANGE.exec(first.headers.get("Content-Range") ?? "")?.[3]);
  if (first.status !== 206 || !Number.isFinite(size) || size <= 0) {
    await first.body?.cancel();
    throw new RangesUnsupportedError("no byte range in the response");
  }
  if (size > API_BLOB_MAX_BYTES) {
    await first.body?.cancel();
    throw new V2TransportError("readEbookFile", first.status, "file too large");
  }
  const head = await rangeBytes(first, 0, BLOCK_BYTES);
  // A later piece must be of the same file: If-Range sends all of it otherwise, which is refused.
  const etag = first.headers.get("ETag");
  const fetchRange = async (start: number, end: number) => {
    if (!isCapturedProfileAuthorityActive(context)) throw new StaleApiRequestContextError();
    const res = await requestBookFile(contentId, fileId, context, signal, {
      Range: `bytes=${start}-${end - 1}`,
      ...(etag ? { "If-Range": etag } : {}),
    });
    return rangeBytes(res, start, end);
  };
  return new RemoteBookFile({
    name,
    type: first.headers.get("Content-Type") ?? "",
    size,
    fetchRange,
    signal,
    head,
  });
}

/** A GET of a book's file, with the profile's credentials and any extra headers (Range). */
export async function requestBookFile(
  contentId: string,
  fileId: number,
  context: ProfileRequestContextSnapshot,
  signal?: AbortSignal,
  headers: Record<string, string> = {},
): Promise<Response> {
  const { res } = await fetchWithSession(
    `/api/v2/ebooks/${encodeURIComponent(contentId)}/files/${encodeURIComponent(String(fileId))}/read`,
    {
      method: "GET",
      signal,
      headers: {
        ...V2_CLIENT_HEADERS,
        Authorization: `Bearer ${context.accessToken}`,
        "X-Profile-Id": context.profileId,
        "X-Profile-Token": context.profileToken ?? "",
        ...headers,
      },
    },
    context,
  );
  return res;
}

/** Megabytes with one decimal, for the progress line. */
export function megabytes(bytes: number): string {
  return (bytes / 1_000_000).toFixed(1);
}
