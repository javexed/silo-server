import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { useT } from "@/i18n";
import { saveOfflinePosition } from "@/lib/offlineVideo/engine";
import {
  readEntry,
  readFile,
  rememberedProfileId,
  type OfflineEntry,
} from "@/lib/offlineVideo/store";
import { offlineSubtitleCues } from "@/lib/offlineVideo/subtitles";

/** How often the watch position is written down while playing. */
const SAVE_EVERY_SECONDS = 10;
/** Closer to the end than this, a title starts from the beginning again. */
const RESTART_NEAR_END_SECONDS = 60;

/**
 * Plays a downloaded title from this device, with no server: a plain video
 * element over the stored file, its text subtitles, and the place it stopped.
 */
export default function DownloadedPlayer() {
  const t = useT();
  const { id = "" } = useParams();
  const video = useRef<HTMLVideoElement>(null);
  const [entry, setEntry] = useState<OfflineEntry | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let current = true;
    let url: string | null = null;
    void (async () => {
      const found = await readEntry(id);
      // Only the remembered profile's own downloads play here.
      const own = found && found.profileId === rememberedProfileId() ? found : null;
      const file = own?.state === "ready" ? await readFile(id, "media") : null;
      if (!current) return;
      if (!own || !file) {
        setMissing(true);
        return;
      }
      url = URL.createObjectURL(file);
      setEntry(own);
      setSrc(url);
    })();
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  // Subtitles: cues added to tracks of their own, offered by the browser's controls.
  useEffect(() => {
    const element = video.current;
    if (!element || !entry || !src) return;
    let current = true;
    void (async () => {
      for (const subtitle of entry.subtitles) {
        const file = await readFile(entry.id, subtitle.file);
        if (!current || !file) continue;
        const track = element.addTextTrack("subtitles", subtitle.label, subtitle.language ?? "");
        track.mode = subtitle.forced ? "showing" : "disabled";
        for (const cue of offlineSubtitleCues(await file.text())) {
          track.addCue(new VTTCue(cue.start, cue.end, cue.text));
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [entry, src]);

  // The place it stopped: restored on start, written down as it plays.
  useEffect(() => {
    const element = video.current;
    if (!element || !entry || !src) return;
    let lastSaved = entry.position ?? 0;
    // Nothing is written down until it has played: opening and closing a
    // title (or one that can't play) leaves its place as it was.
    let played = false;
    const onPlaying = () => {
      played = true;
    };
    const save = () => {
      if (!played) return;
      const position = element.ended ? element.duration : element.currentTime;
      if (!Number.isFinite(position) || Math.abs(position - lastSaved) < 1) return;
      lastSaved = position;
      void saveOfflinePosition(entry.id, position);
    };
    const onLoaded = () => {
      const position = entry.position ?? 0;
      if (position > 0 && position < element.duration - RESTART_NEAR_END_SECONDS) {
        element.currentTime = position;
      }
      lastSaved = element.currentTime;
    };
    const onTime = () => {
      if (Math.abs(element.currentTime - lastSaved) >= SAVE_EVERY_SECONDS) save();
    };
    // A local file can be ready before this runs.
    if (element.readyState >= HTMLMediaElement.HAVE_METADATA) onLoaded();
    else element.addEventListener("loadedmetadata", onLoaded, { once: true });
    element.addEventListener("playing", onPlaying);
    element.addEventListener("timeupdate", onTime);
    element.addEventListener("pause", save);
    element.addEventListener("ended", save);
    window.addEventListener("pagehide", save);
    return () => {
      save();
      element.removeEventListener("loadedmetadata", onLoaded);
      element.removeEventListener("playing", onPlaying);
      element.removeEventListener("timeupdate", onTime);
      element.removeEventListener("pause", save);
      element.removeEventListener("ended", save);
      window.removeEventListener("pagehide", save);
    };
  }, [entry, src]);

  const heading = entry?.seriesTitle
    ? t("web.downloads.offline.titleWithContext", {
        context: entry.seriesTitle,
        title: entry.title,
      })
    : entry?.title;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div
        className="flex items-center gap-3 px-3 py-2"
        style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
      >
        <Link
          to="/downloaded"
          className="inline-flex size-10 items-center justify-center rounded-full hover:bg-white/10"
          aria-label={t("web.downloads.offline.back")}
        >
          <ArrowLeft className="size-5" />
        </Link>
        {heading && <span className="truncate text-sm font-medium">{heading}</span>}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {missing ? (
          <p className="text-sm text-white/70">{t("web.downloads.offline.missing")}</p>
        ) : src ? (
          <video ref={video} src={src} controls autoPlay playsInline className="h-full w-full" />
        ) : null}
      </div>
    </div>
  );
}
