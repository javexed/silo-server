import { useEffect, useRef, type RefObject } from "react";
import butterchurn, { type ButterchurnVisualizer } from "butterchurn";

import { MILKDROP_PRESETS, type MilkdropPreset } from "./milkdropPresets";
import { runVisualizerFrames } from "./visualizerLoop";
import { giveUpMilkdrop, type CapturingAudio, type MilkdropStyle } from "./visualizerSupport";
import { visualizerTapOf } from "./visualizerTap";

// Milkdrop, by Butterchurn, on WebGL 2. This file and what it imports are a
// chunk of their own, fetched when one of its two styles is first chosen.

/**
 * The picture is drawn at this many lines at most and stretched: a
 * television's processor is small. The calm presets are the costlier ones to
 * draw, and soft enough to be stretched further.
 */
const MAX_LINES: Record<MilkdropStyle, number> = { milkdrop_calm: 540, milkdrop: 720 };
/**
 * A preset stays this long, over as many tracks as that takes: the first
 * track to start after it gets another. One track longer than the second
 * figure gets another without waiting for its end.
 */
const HOLD_MS = 5 * 60_000;
const LONGEST_HOLD_MS = 12 * 60_000;
/** Another preset is blended in over this many seconds, and the other set's over these. */
const BLEND_SECONDS = 8;
const SET_BLEND_SECONDS = 3;

/** The presets in an order of this page's own. */
function shuffled(presets: readonly MilkdropPreset[]): MilkdropPreset[] {
  const order = [...presets];
  for (let at = order.length - 1; at > 0; at--) {
    const other = Math.floor(Math.random() * (at + 1));
    [order[at], order[other]] = [order[other]!, order[at]!];
  }
  return order;
}

// The package is a CommonJS bundle of an ES module: which of the two a bundler
// hands over as its default depends on the bundler.
const { createVisualizer } =
  (butterchurn as typeof butterchurn & { default?: typeof butterchurn }).default ?? butterchurn;

function sizeOf(host: HTMLElement, set: MilkdropStyle): { width: number; height: number } {
  const lines = Math.max(180, Math.min(MAX_LINES[set], Math.round(host.clientHeight)));
  const aspect = host.clientHeight > 0 ? host.clientWidth / host.clientHeight : 16 / 9;
  return { width: Math.round(lines * aspect), height: lines };
}

/**
 * Milkdrop across the ambient view, with the presets of the style's set:
 * every frame the browser offers while the music plays and the page shows,
 * none otherwise. A preset stays for minutes, and the next one, each of the
 * set in its turn, is blended in slowly when a track starts. When Milkdrop
 * cannot be drawn it gives itself up, and the view draws another style.
 */
export default function TvMilkdrop({
  audioRef,
  styleName,
  trackKey,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  styleName: MilkdropStyle;
  trackKey: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const picture = useRef<{
    load: (set: MilkdropStyle, blendSeconds: number) => void;
    since: () => number;
  } | null>(null);
  const chosen = useRef(styleName);

  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const host = hostRef.current;
    if (!audio || !host) return;
    const tap = visualizerTapOf(audio);
    if (!tap) {
      giveUpMilkdrop();
      return;
    }
    void tap.context.resume().catch(() => {});

    // A canvas of this effect's own: its WebGL context is given back when the effect ends.
    const canvas = document.createElement("canvas");
    canvas.className = "tv-visualizer tv-visualizer-full";
    canvas.setAttribute("aria-hidden", "true");
    host.append(canvas);
    const release = () => {
      canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };

    let visualizer: ButterchurnVisualizer;
    // Each set is gone through in an order of its own, and around again.
    const orders = {
      milkdrop_calm: shuffled(MILKDROP_PRESETS.milkdrop_calm),
      milkdrop: shuffled(MILKDROP_PRESETS.milkdrop),
    };
    const turns = { milkdrop_calm: 0, milkdrop: 0 };
    let set = chosen.current;
    let shownAt = 0;
    try {
      const size = sizeOf(host, set);
      canvas.width = size.width;
      canvas.height = size.height;
      visualizer = createVisualizer(tap.context, canvas, {
        ...size,
        pixelRatio: 1,
        textureRatio: 1,
      });
      visualizer.connectAudio(tap.bus);
    } catch {
      release();
      giveUpMilkdrop();
      return;
    }
    const fit = () => {
      const size = sizeOf(host, set);
      if (size.width === canvas.width && size.height === canvas.height) return;
      canvas.width = size.width;
      canvas.height = size.height;
      visualizer.setRendererSize(size.width, size.height);
    };
    const load = (to: MilkdropStyle, blendSeconds: number) => {
      set = to;
      const order = orders[to];
      const { name, preset } = order[turns[to]++ % order.length]!;
      try {
        fit();
        visualizer.loadPreset(preset, blendSeconds);
        shownAt = Date.now();
        canvas.dataset.visualizerStyle = to;
        canvas.dataset.preset = name;
      } catch {
        giveUpMilkdrop();
      }
    };
    picture.current = { load, since: () => Date.now() - shownAt };
    load(set, 0);

    const lost = () => giveUpMilkdrop();
    canvas.addEventListener("webglcontextlost", lost);
    const resize = new ResizeObserver(() => {
      try {
        fit();
      } catch {
        giveUpMilkdrop();
      }
    });
    resize.observe(host);
    const stop = runVisualizerFrames(
      audio,
      canvas,
      () => {
        if (Date.now() - shownAt >= LONGEST_HOLD_MS) load(set, BLEND_SECONDS);
        try {
          visualizer.render();
        } catch {
          giveUpMilkdrop();
        }
      },
      // A paused picture stands still at once, as it is.
      { frameMs: 0, settleMs: 0 },
    );
    return () => {
      stop();
      resize.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      picture.current = null;
      try {
        visualizer.disconnectAudio(tap.bus);
      } catch {
        // Already apart.
      }
      release();
    };
  }, [audioRef]);

  // The other set's presets when the style changes to it.
  useEffect(() => {
    if (chosen.current === styleName) return;
    chosen.current = styleName;
    picture.current?.load(styleName, SET_BLEND_SECONDS);
  }, [styleName]);

  // A track that starts when the preset has had its time gets another.
  const shownFor = useRef(trackKey);
  useEffect(() => {
    if (shownFor.current === trackKey) return;
    shownFor.current = trackKey;
    if (picture.current && picture.current.since() >= HOLD_MS) {
      picture.current.load(chosen.current, BLEND_SECONDS);
    }
  }, [trackKey]);

  return <div ref={hostRef} className="tv-milkdrop" />;
}
