import { useEffect, useRef, type RefObject } from "react";
import butterchurn, { type ButterchurnVisualizer } from "butterchurn";

import { musicTvSettings, setMusicTvSettings, useMusicTvSettings } from "@/lib/music/tvSettings";
import {
  giveUpFullGraphics,
  qualityGuard,
  useGraphicsTier,
  type GraphicsTier,
} from "./graphicsTier";
import { MILKDROP_PRESETS, type MilkdropPreset } from "./milkdropPresets";
import {
  canHideScene,
  hiddenScenesOf,
  milkdropScene,
  nextSceneTurn,
  setMilkdropScene,
  setMilkdropSceneActor,
  withSceneHidden,
} from "./milkdropScenes";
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
 * A graphics card for the full styles (graphicsTier.ts) draws both sets at
 * the screen's own size, up to the first of these lines, and on a finer grid.
 * When it does not keep up it gets the next, and after the last the sizes
 * above.
 */
const FULL_MAX_LINES = [2160, 1440, 1080] as const;
/** The grid a preset's per-vertex equations are worked out on: Butterchurn's own, and the finer one. */
const MESH = { width: 48, height: 36 };
const FULL_MESH = { width: 64, height: 48 };
/**
 * A preset stays this long, over as many tracks as that takes: the first
 * track to start after it gets another. One track longer than the second
 * figure gets another without waiting for its end.
 */
const HOLD_MS = 5 * 60_000;
const LONGEST_HOLD_MS = 12 * 60_000;
/**
 * Another preset is blended in over this many seconds, and the other set's,
 * or one asked for by hand, over these.
 */
const BLEND_SECONDS = 8;
const SET_BLEND_SECONDS = 3;
const ASKED_BLEND_SECONDS = 3;

const NAMES: Record<MilkdropStyle, readonly string[]> = {
  milkdrop_calm: MILKDROP_PRESETS.milkdrop_calm.map((preset) => preset.name),
  milkdrop: MILKDROP_PRESETS.milkdrop.map((preset) => preset.name),
};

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

/** The picture's size: `level` is how far down the full sizes the card has been taken; null is the light sizes. */
function sizeOf(
  host: HTMLElement,
  set: MilkdropStyle,
  level: number | null,
): { width: number; height: number } {
  const most =
    level === null
      ? Math.min(MAX_LINES[set], Math.round(host.clientHeight))
      : Math.min(
          FULL_MAX_LINES[level]!,
          Math.round(host.clientHeight * (window.devicePixelRatio || 1)),
        );
  const lines = Math.max(180, most);
  const aspect = host.clientHeight > 0 ? host.clientWidth / host.clientHeight : 16 / 9;
  return { width: Math.round(lines * aspect), height: lines };
}

/**
 * Milkdrop across the ambient view, with the presets of the style's set:
 * every frame the browser offers while the music plays and the page shows,
 * none otherwise. A preset stays for minutes, and the next one, each of the
 * set in its turn, is blended in slowly when a track starts, or at once when
 * it is asked for (milkdropScenes.ts); the ones hidden on this television are
 * passed over. When Milkdrop cannot be drawn it gives itself up, and the view
 * draws another style.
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
    /** The graphics tier changed: the picture's size and grid with it. */
    tier: (tier: GraphicsTier) => void;
    /** Says again which scene shows: whether it can be hidden may have changed. */
    tell: () => void;
  } | null>(null);
  const chosen = useRef(styleName);
  const tier = useGraphicsTier();
  const tierRef = useRef(tier);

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
    // How far down the full sizes the card has been taken; null on the light tier.
    let level: number | null = tierRef.current === "full" ? 0 : null;
    try {
      const size = sizeOf(host, set, level);
      const mesh = level === null ? MESH : FULL_MESH;
      canvas.width = size.width;
      canvas.height = size.height;
      visualizer = createVisualizer(tap.context, canvas, {
        ...size,
        meshWidth: mesh.width,
        meshHeight: mesh.height,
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
      const size = sizeOf(host, set, level);
      canvas.dataset.quality = level === null ? "light" : String(level);
      if (size.width === canvas.width && size.height === canvas.height) return;
      canvas.width = size.width;
      canvas.height = size.height;
      visualizer.setRendererSize(size.width, size.height);
    };
    const refit = () => {
      try {
        fit();
      } catch {
        giveUpMilkdrop();
      }
    };
    // A card that does not keep up at the full sizes: the next smaller, and
    // after the smallest the light tier, unless the full one was asked for by
    // hand. The tier's change comes back here as any other does.
    const watch = () =>
      qualityGuard(FULL_MAX_LINES.length, (next) => {
        if (next === null) {
          giveUpFullGraphics();
          return;
        }
        level = next;
        refit();
      });
    let guard = watch();
    const gl = canvas.getContext("webgl2");
    const onTier = (to: GraphicsTier) => {
      if ((to === "full") === (level !== null)) return;
      level = to === "full" ? 0 : null;
      guard = watch();
      const mesh = level === null ? MESH : FULL_MESH;
      try {
        visualizer.setInternalMeshSize(mesh.width, mesh.height);
      } catch {
        giveUpMilkdrop();
      }
      refit();
    };
    let shown: MilkdropPreset | null = null;
    const tell = (asked = false) => {
      if (!shown) return;
      const before = milkdropScene()?.asked ?? 0;
      setMilkdropScene({
        set,
        name: shown.name,
        title: shown.title,
        canHide: canHideScene(set, NAMES[set], musicTvSettings().hiddenScenes, shown.name),
        asked: asked ? Date.now() : before,
      });
    };
    const load = (to: MilkdropStyle, blendSeconds: number, asked = false) => {
      set = to;
      const order = orders[to];
      const hidden = hiddenScenesOf(to, NAMES[to], musicTvSettings().hiddenScenes);
      const turn = nextSceneTurn(
        order.map((preset) => preset.name),
        turns[to],
        hidden,
      );
      turns[to] = turn + 1;
      const next = order[turn % order.length]!;
      try {
        fit();
        visualizer.loadPreset(next.preset, blendSeconds);
        shownAt = Date.now();
        shown = next;
        canvas.dataset.visualizerStyle = to;
        canvas.dataset.preset = next.name;
        tell(asked);
      } catch {
        giveUpMilkdrop();
      }
    };
    picture.current = {
      load,
      since: () => Date.now() - shownAt,
      tell: () => tell(),
      tier: onTier,
    };
    load(set, 0);
    setMilkdropSceneActor((command) => {
      if (command === "hide") {
        const kept = musicTvSettings().hiddenScenes;
        if (!shown || !canHideScene(set, NAMES[set], kept, shown.name)) return;
        setMusicTvSettings({ hiddenScenes: withSceneHidden(kept, set, shown.name) });
      }
      load(set, ASKED_BLEND_SECONDS, true);
    });

    const lost = () => giveUpMilkdrop();
    canvas.addEventListener("webglcontextlost", lost);
    const resize = new ResizeObserver(refit);
    resize.observe(host);
    const stop = runVisualizerFrames(
      audio,
      canvas,
      (now) => {
        const from = performance.now();
        if (Date.now() - shownAt >= LONGEST_HOLD_MS) load(set, BLEND_SECONDS);
        try {
          visualizer.render();
        } catch {
          giveUpMilkdrop();
        }
        if (level === null) return;
        guard(now, () => {
          // Reading a pixel back waits for the frame to be drawn.
          gl?.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
          return performance.now() - from;
        });
      },
      // A paused picture stands still at once, as it is.
      { frameMs: 0, settleMs: 0 },
    );
    return () => {
      stop();
      resize.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      picture.current = null;
      setMilkdropSceneActor(null);
      setMilkdropScene(null);
      try {
        visualizer.disconnectAudio(tap.bus);
      } catch {
        // Already apart.
      }
      release();
    };
  }, [audioRef]);

  // Another graphics tier is another size of picture.
  useEffect(() => {
    tierRef.current = tier;
    picture.current?.tier(tier);
  }, [tier]);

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

  // Scenes hidden or shown again: whether this one can be hidden is said anew.
  const { hiddenScenes } = useMusicTvSettings();
  useEffect(() => {
    picture.current?.tell();
  }, [hiddenScenes]);

  return <div ref={hostRef} className="tv-milkdrop" />;
}
