import {
  API_BLOB_MAX_BYTES,
  fetchWithSession,
  isCapturedProfileAuthorityActive,
  StaleApiRequestContextError,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import { decodeV2Response, V2_CLIENT_HEADERS, V2TransportError } from "@/api/v2/request";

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
      },
    },
    context,
  );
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

/** Megabytes with one decimal, for the progress line. */
export function megabytes(bytes: number): string {
  return (bytes / 1_000_000).toFixed(1);
}
