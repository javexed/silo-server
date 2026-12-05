import { useEffect, useRef, type RefObject } from "react";
import butterchurn, { type ButterchurnVisualizer } from "butterchurn";

import { MILKDROP_PRESETS } from "./milkdropPresets";
import { runVisualizerFrames } from "./visualizerLoop";
import { giveUpMilkdrop, type CapturingAudio } from "./visualizerSupport";
import { visualizerTapOf } from "./visualizerTap";

// Milkdrop, by Butterchurn, on WebGL 2. This file and what it imports are a
// chunk of their own, fetched when the style is first chosen.

/** The picture is drawn at this many lines at most and stretched: a television's processor is small. */
const MAX_LINES = 720;
/** A new track's preset is blended in over this many seconds. */
const BLEND_SECONDS = 3;

// The package is a CommonJS bundle of an ES module: which of the two a bundler
// hands over as its default depends on the bundler.
const { createVisualizer } =
  (butterchurn as typeof butterchurn & { default?: typeof butterchurn }).default ?? butterchurn;

function sizeOf(host: HTMLElement): { width: number; height: number } {
  const lines = Math.max(180, Math.min(MAX_LINES, Math.round(host.clientHeight)));
  const aspect = host.clientHeight > 0 ? host.clientWidth / host.clientHeight : 16 / 9;
  return { width: Math.round(lines * aspect), height: lines };
}

/**
 * Milkdrop across the ambient view: every frame the browser offers while the
 * music plays and the page shows, none otherwise, and another preset, blended
 * in, with each track. When it cannot be drawn it gives itself up, and the
 * view draws another style.
 */
export default function TvMilkdrop({
  audioRef,
  trackKey,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  trackKey: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const load = useRef<((blendSeconds: number) => void) | null>(null);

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
    canvas.dataset.visualizerStyle = "milkdrop";
    canvas.setAttribute("aria-hidden", "true");
    host.append(canvas);
    const release = () => {
      canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };

    let visualizer: ButterchurnVisualizer;
    let shown = -1;
    try {
      const size = sizeOf(host);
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
    load.current = (blendSeconds) => {
      // Another preset than the one showing.
      let next = Math.floor(Math.random() * (MILKDROP_PRESETS.length - 1));
      if (next >= shown && shown >= 0) next += 1;
      shown = next % MILKDROP_PRESETS.length;
      const { name, preset } = MILKDROP_PRESETS[shown]!;
      try {
        visualizer.loadPreset(preset, blendSeconds);
        canvas.dataset.preset = name;
      } catch {
        giveUpMilkdrop();
      }
    };
    load.current(0);

    const lost = () => giveUpMilkdrop();
    canvas.addEventListener("webglcontextlost", lost);
    const resize = new ResizeObserver(() => {
      const size = sizeOf(host);
      if (size.width === canvas.width && size.height === canvas.height) return;
      canvas.width = size.width;
      canvas.height = size.height;
      visualizer.setRendererSize(size.width, size.height);
    });
    resize.observe(host);
    const stop = runVisualizerFrames(
      audio,
      canvas,
      () => {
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
      load.current = null;
      try {
        visualizer.disconnectAudio(tap.bus);
      } catch {
        // Already apart.
      }
      release();
    };
  }, [audioRef]);

  // Each track gets another preset.
  const shownFor = useRef(trackKey);
  useEffect(() => {
    if (shownFor.current === trackKey) return;
    shownFor.current = trackKey;
    load.current?.(BLEND_SECONDS);
  }, [trackKey]);

  return <div ref={hostRef} className="tv-milkdrop" />;
}
