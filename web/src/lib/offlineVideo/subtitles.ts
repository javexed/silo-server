import { parseVTT, type ParsedCue } from "@/player/utils/parseVTT";

/** Subtitle formats an offline copy keeps: plain text cues, shown by the browser. */
const TEXT_FORMATS = new Set(["srt", "subrip", "vtt", "webvtt"]);

export function isOfflineTextSubtitle(format: string): boolean {
  return TEXT_FORMATS.has(format.toLowerCase());
}

// SRT writes "00:01:02,500"; WebVTT "00:01:02.500". Only timing lines change.
const SRT_TIMING = /^(\s*[\d:]+),(\d+\s*-->\s*[\d:]+),(\d+)/;

/**
 * Cues from a stored SRT or WebVTT file. Markup the browser would show as
 * text (`<i>`, `{\an8}`) is taken out; line breaks stay.
 */
export function offlineSubtitleCues(text: string): ParsedCue[] {
  const normalized = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.replace(SRT_TIMING, "$1.$2.$3"))
    .join("\n");
  return parseVTT(normalized)
    .map((cue) => ({
      ...cue,
      text: cue.text
        .replace(/<[^>]*>/g, "")
        .replace(/\{\\[^}]*\}/g, "")
        .trim(),
    }))
    .filter((cue) => cue.text !== "" && cue.end > cue.start);
}
