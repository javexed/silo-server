import { useEffect, useRef, useState, type RefObject } from "react";

import type { MusicLyrics } from "@/hooks/queries/musicLyrics";
import { musicTvSettings, setMusicTvSettings, useMusicTvSettings } from "@/lib/music/tvSettings";
import {
  hiddenSceneKey,
  hiddenScenesOfPack,
  packSettingsOfStyle,
  setVisualizerPackScene,
  setVisualizerPackSceneActor,
  visualizerPackScene,
  VISUALIZER_PACK_PROTOCOL,
  type VisualizerPack,
} from "@/lib/music/visualizerPacks";
import { MIDDLE_HZ, TOP_HZ } from "@/visualizerPacks/kit/fullStyleParts";
import type { Rgb } from "./coverColors";
import {
  giveUpFullGraphics,
  graphicsTier,
  measuredFrameMs,
  subscribeGraphicsTier,
} from "./graphicsTier";
import { PACK_READY_MS, PACK_SILENT_MS, packWatch, readPackMessage } from "./packHost";
import { runVisualizerFrames } from "./visualizerLoop";
import { giveUpPack, type CapturingAudio } from "./visualizerSupport";
import {
  bandLevel,
  bassLevel,
  beatDetector,
  lowPower,
  stereoTapOf,
  visualizerTapOf,
} from "./visualizerTap";

// A visualizer pack on the screen (docs/architecture/music-visualizer-packs.md).
// The pack is a document of its own in a frame that may run scripts and
// nothing else: it has an origin that is no site's, so no storage, no
// cookies and no way to this page but messages, and its own
// Content-Security-Policy gives it no network. This component is the whole
// of the television's side: it makes the frame, tells the pack of the music
// frame by frame and of what plays, and watches that the pack draws. Every
// style of the television is drawn so; two styles of one pack (Milkdrop's
// two sets, Aurora and the lyric video) are one frame, told the style's
// settings when it changes.

/** What the pack is told of the track that plays. */
export interface PackTrack {
  /** Changes with the track. */
  key: string;
  title: string;
  artist?: string;
  album?: string;
  /** Seconds; 0 when it is not known. */
  duration: number;
  coverUrl?: string;
}

/** A cover is sent no larger than this: a pack draws it on a television, not in a gallery. */
const COVER_PIXELS = 1024;
/** A stereo pack is sent each channel's newest this many samples. */
const CHANNEL_SAMPLES = 1024;

function isSameOrigin(url: string): boolean {
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/** The cover as a picture that can be handed to another document; null when it cannot be had. */
function coverBitmap(url: string | undefined): Promise<ImageBitmap | null> {
  if (!url || typeof createImageBitmap !== "function") return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    // A picture from elsewhere gives up its pixels only when asked for this way.
    if (!isSameOrigin(url)) image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onerror = () => resolve(null);
    image.onload = () => {
      const scale = Math.min(1, COVER_PIXELS / Math.max(image.naturalWidth, image.naturalHeight));
      createImageBitmap(image, {
        resizeWidth: Math.max(1, Math.round(image.naturalWidth * scale)),
        resizeHeight: Math.max(1, Math.round(image.naturalHeight * scale)),
        resizeQuality: "high",
      }).then(resolve, () => resolve(null));
    };
    image.src = url;
  });
}

/** What the pack is told again when it changes; nothing until the pack has said hello. */
interface PackTelling {
  track: () => void;
  lyrics: () => void;
  settings: () => void;
  hidden: () => void;
  view: () => void;
}
const TELL_NOTHING: PackTelling = {
  track: () => {},
  lyrics: () => {},
  settings: () => {},
  hidden: () => {},
  view: () => {},
};

/**
 * Draws a visualizer pack in the ambient view. `styleName` is the style the
 * pack is chosen by: what the frame says it draws, and which of the pack's
 * settings it is drawn with. A pack that does not come up, fails or stops
 * drawing is given up, with every style it draws, and the view draws
 * another. `reducedMotion` and `wordsOver` (the sung line set over the
 * view's lower middle) are the pack's to follow.
 */
export default function TvPack({
  audioRef,
  pack,
  styleName,
  colors,
  track,
  lyrics,
  reducedMotion = false,
  wordsOver = false,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  pack: VisualizerPack;
  styleName: string;
  colors: readonly Rgb[];
  track: PackTrack;
  lyrics?: MusicLyrics | null;
  reducedMotion?: boolean;
  wordsOver?: boolean;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // What the pack is told when it asks, and again when any of it changes.
  const told = useRef({ colors, track, lyrics, styleName, reducedMotion, wordsOver });
  const tell = useRef<PackTelling>(TELL_NOTHING);
  useEffect(() => {
    told.current = { colors, track, lyrics, styleName, reducedMotion, wordsOver };
  });
  useEffect(() => {
    tell.current.track();
  }, [colors, track.key, track.coverUrl]);
  useEffect(() => {
    tell.current.lyrics();
  }, [lyrics]);
  // Settings set by hand on this screen, or from a remote: the pack is told at once.
  const { hiddenScenes, packSettings } = useMusicTvSettings();
  const keptSettings = packSettings[pack.id];
  useEffect(() => {
    tell.current.settings();
  }, [styleName, keptSettings]);
  useEffect(() => {
    tell.current.view();
  }, [wordsOver]);
  // Scenes hidden or shown again, here or from a remote.
  useEffect(() => {
    tell.current.hidden();
  }, [hiddenScenes]);

  // The document in the frame is the one of the revision it was made with.
  // What the app knows of a ported style before the server's list has come
  // has no revision, and is the same document as the listed one: only a
  // pack that was replaced while it showed is loaded anew.
  const { id } = pack;
  const [revision, setRevision] = useState(pack.revision);
  if (pack.revision && revision && pack.revision !== revision) setRevision(pack.revision);
  const packRef = useRef(pack);
  useEffect(() => {
    packRef.current = pack;
  });
  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const frame = frameRef.current;
    if (!audio || !frame) return;
    const { frameRate, qualityLevels, stereo } = packRef.current;
    const tap = visualizerTapOf(audio);
    if (!tap) {
      giveUpPack(id);
      return;
    }
    void tap.context.resume().catch(() => {});
    const channels = stereo ? stereoTapOf(tap) : null;

    let greeted = false;
    let ready = false;
    let level = 0;
    let sent = 0;
    let drawn = 0;
    // When the first frame was sent that the pack has not answered yet; 0 for none.
    let unanswered = 0;
    let coverTurn = 0;
    let tier = graphicsTier();
    // The scene the pack said last, and how often a name was to be shown.
    let sceneName: string | null = null;
    let announced = 0;
    const post = (type: string, data: object = {}, transfer: Transferable[] = []) => {
      // The pack's origin is no site's: there is no narrower address than "*"
      // for it, and nothing in these messages that another document in that
      // frame should not have.
      frame.contentWindow?.postMessage(
        { silo: VISUALIZER_PACK_PROTOCOL, type, ...data },
        "*",
        transfer,
      );
    };
    const size = () => ({
      width: frame.clientWidth,
      height: frame.clientHeight,
      dpr: window.devicePixelRatio || 1,
    });
    const giveUp = (reason: string) => {
      frame.dataset.failed = reason;
      giveUpPack(id);
    };
    const hiddenKeys = () => hiddenScenesOfPack(id, musicTvSettings().hiddenScenes);
    // The values the pack draws with, and the ones it was told last: it is
    // told again only when they differ.
    const values = () =>
      packSettingsOfStyle(
        packRef.current,
        told.current.styleName,
        musicTvSettings().packSettings[id],
      );
    let toldValues = "";
    /** The values, as the pack is told them now. */
    const tellValues = () => {
      const now = values();
      toldValues = JSON.stringify(now);
      return now;
    };
    const view = () => ({ lyrics: told.current.wordsOver });

    const sendTrack = () => {
      if (!greeted) return;
      const { track: now, colors: inks } = told.current;
      const turn = ++coverTurn;
      void coverBitmap(now.coverUrl).then((cover) => {
        // Another track came while this cover was read.
        if (turn !== coverTurn) {
          cover?.close();
          return;
        }
        post(
          "track",
          {
            id: now.key,
            title: now.title,
            artist: now.artist ?? "",
            album: now.album ?? "",
            duration: now.duration,
            colors: inks.map((ink) => [ink[0], ink[1], ink[2]]),
            cover,
          },
          cover ? [cover] : [],
        );
      });
    };
    const sendLyrics = () => {
      if (!greeted) return;
      const words = told.current.lyrics;
      post("lyrics", {
        synced: words?.synced ?? false,
        lines: (words?.lines ?? []).map((line) => ({
          startMs: line.startMs ?? null,
          text: line.text,
        })),
      });
    };
    tell.current = {
      track: sendTrack,
      lyrics: sendLyrics,
      settings: () => {
        if (!greeted) return;
        const before = toldValues;
        const now = tellValues();
        if (toldValues !== before) post("settings", { values: now });
      },
      hidden: () => {
        if (greeted) post("hidden", { keys: hiddenKeys() });
      },
      view: () => {
        if (greeted) post("view", view());
      },
    };

    // On the full graphics tier a pack that does not keep up gets its next
    // level of quality, as the full styles did when they were the app's;
    // after the last, the screen its light styles, unless the full ones were
    // asked for by hand: then the pack draws on at its last level. A pack of
    // the full tier is not drawn on the light one; another draws on at the
    // light tier's sizes, and is told of it. On the light tier nothing is
    // watched: there is nothing lower to go to.
    const watching = () =>
      packWatch(
        qualityLevels,
        () => post("measure"),
        (next) => {
          if (next === null) {
            giveUpFullGraphics();
            return;
          }
          level = next;
          frame.dataset.quality = String(level);
          post("quality", { level });
        },
      );
    let watch = watching();
    const stopTier = subscribeGraphicsTier(() => {
      const now = graphicsTier();
      if (now === tier) return;
      tier = now;
      level = 0;
      watch = watching();
      delete frame.dataset.quality;
      if (greeted) post("tier", { tier });
    });

    const heard = (event: MessageEvent) => {
      // Only this frame's own window is listened to.
      if (event.source !== frame.contentWindow) return;
      const message = readPackMessage(event.data);
      if (!message) return;
      unanswered = 0;
      switch (message.type) {
        case "hello":
          // The pack's document is there, the first time or anew.
          greeted = true;
          ready = false;
          tier = graphicsTier();
          post("init", {
            protocol: VISUALIZER_PACK_PROTOCOL,
            pack: { id, revision },
            tier,
            quality: level,
            size: size(),
            reducedMotion: told.current.reducedMotion,
            settings: tellValues(),
            measuredFrameMs: measuredFrameMs(),
            hiddenScenes: hiddenKeys(),
            view: view(),
            audio: {
              sampleRate: tap.context.sampleRate,
              spectrumBins: tap.analyser.frequencyBinCount,
              waveformSamples: tap.beats.fftSize,
              stereoBins: channels ? channels.left.frequencyBinCount : 0,
            },
          });
          sendTrack();
          sendLyrics();
          return;
        case "ready":
          ready = true;
          frame.dataset.ready = "true";
          return;
        case "drawn":
          drawn += 1;
          frame.dataset.drawn = String(drawn);
          frame.dataset.cost = message.cost.toFixed(2);
          if (tier === "full") watch(performance.now(), message);
          return;
        case "error":
          giveUp("error");
          return;
        case "scene":
          // A name is shown when it changes, unless the pack says not to.
          if (message.name !== null && message.name !== sceneName && message.announce) {
            announced += 1;
          }
          sceneName = message.name;
          setVisualizerPackScene(
            message.name === null
              ? null
              : {
                  pack: id,
                  name: message.name,
                  canNext: message.canNext,
                  key: message.key,
                  canHide: message.key === null ? null : message.canHide,
                  announced,
                },
          );
          return;
      }
    };
    window.addEventListener("message", heard);
    setVisualizerPackSceneActor((action) => {
      if (action === "hide") {
        // The scene is kept hidden here, the pack is told, and it goes on to another.
        const scene = visualizerPackScene();
        if (scene?.pack !== id || scene.key === null || !scene.canHide) return;
        const kept = musicTvSettings().hiddenScenes;
        const key = hiddenSceneKey(id, scene.key);
        if (!kept.includes(key)) setMusicTvSettings({ hiddenScenes: [...kept, key] });
        post("hidden", { keys: hiddenKeys() });
      }
      post("scene", { action });
    });

    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    const decibels = new Float32Array(tap.beats.frequencyBinCount);
    const samples = channels ? new Float32Array(channels.left.fftSize) : null;
    const heardBeat = beatDetector();
    let last = 0;
    const stop = runVisualizerFrames(
      audio,
      frame,
      (now) => {
        if (!ready) return false;
        // A pack that is sent frames and draws none has stopped.
        // Frames that start again after a pause or a hidden page start the wait again.
        if (now - last > 1000) unanswered = 0;
        if (unanswered === 0) unanswered = now;
        else if (now - unanswered > PACK_SILENT_MS) {
          giveUp("silent");
          return false;
        }
        const dt = last > 0 ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
        last = now;
        const rate = tap.context.sampleRate;
        tap.analyser.getByteFrequencyData(levels);
        tap.beats.getFloatFrequencyData(decibels);
        const waveform = new Float32Array(tap.beats.fftSize);
        tap.beats.getFloatTimeDomainData(waveform);
        const playing = !audio.paused;
        const beat = playing && heardBeat(lowPower(decibels, rate), now);
        // Each frame's arrays are its own: they are handed over, not copied.
        const spectrum = levels.slice();
        const db = decibels.slice();
        const transfer: Transferable[] = [spectrum.buffer, db.buffer, waveform.buffer];
        let left: Float32Array<ArrayBuffer> | null = null;
        let right: Float32Array<ArrayBuffer> | null = null;
        let leftWave: Float32Array<ArrayBuffer> | null = null;
        let rightWave: Float32Array<ArrayBuffer> | null = null;
        if (channels && samples) {
          left = new Float32Array(channels.left.frequencyBinCount);
          right = new Float32Array(channels.right.frequencyBinCount);
          channels.left.getFloatFrequencyData(left);
          channels.right.getFloatFrequencyData(right);
          channels.left.getFloatTimeDomainData(samples);
          leftWave = samples.slice(-CHANNEL_SAMPLES);
          channels.right.getFloatTimeDomainData(samples);
          rightWave = samples.slice(-CHANNEL_SAMPLES);
          transfer.push(left.buffer, right.buffer, leftWave.buffer, rightWave.buffer);
        }
        sent += 1;
        post(
          "frame",
          {
            frame: sent,
            time: now,
            dt,
            position: audio.currentTime,
            playing,
            spectrum,
            db,
            waveform,
            left,
            right,
            leftWave,
            rightWave,
            bass: bassLevel(levels, rate),
            mid: bandLevel(levels, rate, ...MIDDLE_HZ),
            high: bandLevel(levels, rate, ...TOP_HZ),
            beat,
          },
          transfer,
        );
        let peak = 0;
        for (const value of levels) if (value > peak) peak = value;
        frame.dataset.level = String(peak);
        if (beat) frame.dataset.beats = String(Number(frame.dataset.beats ?? 0) + 1);
        return true;
      },
      { frameMs: frameRate === 30 ? undefined : 0 },
    );

    // A pack that never says it can draw: its document did not load, is not
    // a pack's, or failed before it could say so.
    const slow = window.setTimeout(() => {
      if (!ready) giveUp("unready");
    }, PACK_READY_MS);
    const resized = new ResizeObserver(() => {
      if (greeted) post("size", size());
    });
    resized.observe(frame);
    return () => {
      window.clearTimeout(slow);
      resized.disconnect();
      stop();
      stopTier();
      window.removeEventListener("message", heard);
      setVisualizerPackSceneActor(null);
      setVisualizerPackScene(null);
      tell.current = TELL_NOTHING;
    };
  }, [audioRef, id, revision]);

  return (
    <iframe
      // Another pack, or another version of this one, is another document.
      key={`${id}:${revision}`}
      ref={frameRef}
      className="tv-visualizer tv-visualizer-full tv-pack"
      data-visualizer-style={styleName}
      data-pack={id}
      data-covers={pack.coversView || undefined}
      // Scripts, and nothing else: no same-origin, no forms, no popups, no
      // navigating this page. The document's own policy says the same.
      sandbox="allow-scripts"
      src={revision ? `${pack.frameUrl}?v=${revision}` : pack.frameUrl}
      referrerPolicy="no-referrer"
      // No key and no pointer goes to a pack.
      tabIndex={-1}
      inert
      aria-hidden="true"
      title={pack.name}
    />
  );
}
