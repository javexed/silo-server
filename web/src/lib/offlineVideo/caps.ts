import type { components } from "@/api/v2/schema";
import { probeMaxDecodeResolution, probeWebCapabilities } from "@/player/hooks/useCodecDetection";

type ClientCapabilities = components["schemas"]["ClientCapabilities"];

/**
 * What a downloaded file must be for this browser to play it offline. The file
 * plays in a plain `<video>` element from a local File, so only what that
 * element decodes progressively counts (no HLS, no MSE, no decode engine), the
 * container is MP4, and the output is SDR: an offline copy should play on
 * whatever screen it ends up on.
 */
export async function offlineDownloadCaps(): Promise<ClientCapabilities> {
  const probe = probeWebCapabilities();
  const containers = probe.containers.filter((name) => name === "mp4" || name === "mov");
  return {
    codecs_video: probe.progressiveCodecsVideo,
    codecs_audio: probe.progressiveCodecsAudio,
    // Every browser that plays video plays MP4; the server's output is MP4.
    containers: containers.length > 0 ? containers : ["mp4"],
    max_resolution: await probeMaxDecodeResolution(),
    hdr: false,
  };
}
