import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setMusicTvSettings } from "@/lib/music/tvSettings";
import {
  canChooseGraphics,
  decideGraphicsTier,
  frameWatchdog,
  FULL_FRAME_MS,
  giveUpFullGraphics,
  graphicsCacheKey,
  graphicsDevice,
  graphicsExclusion,
  graphicsOverridable,
  graphicsTier,
  measuredTier,
  parseGraphicsRecord,
  percentile,
  qualityGuard,
  resetGraphicsTier,
  webGpuVerdict,
  type GraphicsDevice,
  type GraphicsRecord,
} from "./graphicsTier";
import { drawnVisualizerStyle, visualizerStyles } from "./visualizerSupport";

const DESKTOP: GraphicsDevice = {
  userAgent:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  coarsePointer: false,
  deviceMemory: 8,
  webgl2: true,
  unhindered: true,
  renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786), OpenGL 4.6)",
  screen: { width: 3840, height: 2160 },
};
const SHIELD =
  "Mozilla/5.0 (Linux; Android 11; SHIELD Android TV Build/RQ1A.210105.003; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Safari/537.36";

const record = (tier: GraphicsRecord["tier"], key = graphicsCacheKey(DESKTOP)): GraphicsRecord => ({
  key,
  tier,
  reason: "benchmark",
  p95: 5,
  webgpu: "adapter",
  at: 1,
});

describe("graphicsExclusion", () => {
  it("lets a desktop with a graphics card through", () => {
    expect(graphicsExclusion(DESKTOP)).toBeNull();
    // A browser that does not say how much memory there is, is not held to it.
    expect(graphicsExclusion({ ...DESKTOP, deviceMemory: undefined })).toBeNull();
  });

  it("rules out the Shield, other televisions and phones by what they say they are", () => {
    expect(graphicsExclusion({ ...DESKTOP, userAgent: SHIELD })).toBe("device");
    for (const userAgent of [
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 Chrome/94.0 TV Safari/537.36",
      "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/108.0 Safari/537.36",
      "Mozilla/5.0 (Linux; Android 9; AFTKA) AppleWebKit/537.36 Silk/120.0",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    ]) {
      expect(graphicsExclusion({ ...DESKTOP, userAgent })).toBe("device");
    }
  });

  it("rules out each of the other signs of a weak device", () => {
    expect(graphicsExclusion({ ...DESKTOP, webgl2: false, unhindered: false })).toBe("webgl2");
    expect(graphicsExclusion({ ...DESKTOP, coarsePointer: true })).toBe("pointer");
    expect(graphicsExclusion({ ...DESKTOP, deviceMemory: 4 })).toBe("memory");
    expect(graphicsExclusion({ ...DESKTOP, deviceMemory: 2 })).toBe("memory");
    expect(graphicsExclusion({ ...DESKTOP, unhindered: false })).toBe("caveat");
    for (const renderer of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "llvmpipe (LLVM 19.1.0, 256 bits)",
      "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)",
    ]) {
      expect(graphicsExclusion({ ...DESKTOP, renderer })).toBe("software");
    }
  });

  it("a Shield fails for what it is even when everything else about it were a desktop's", () => {
    const shield = { ...DESKTOP, userAgent: SHIELD };
    expect(graphicsExclusion(shield)).toBe("device");
    // And as it is, it fails the other signs as well.
    const { userAgent: _, ...rest } = shield;
    expect(
      graphicsExclusion({
        ...rest,
        userAgent: DESKTOP.userAgent,
        coarsePointer: true,
        deviceMemory: 2,
      }),
    ).toBe("pointer");
  });

  it("offers the choice by hand everywhere but on a television or phone, or without WebGL 2", () => {
    expect(graphicsOverridable(null)).toBe(true);
    expect(graphicsOverridable("memory")).toBe(true);
    expect(graphicsOverridable("pointer")).toBe(true);
    expect(graphicsOverridable("caveat")).toBe(true);
    expect(graphicsOverridable("software")).toBe(true);
    expect(graphicsOverridable("device")).toBe(false);
    expect(graphicsOverridable("webgl2")).toBe(false);
  });
});

describe("decideGraphicsTier", () => {
  it("is light and measures a desktop that was not measured yet", () => {
    expect(decideGraphicsTier({ choice: "auto", exclusion: null, record: null })).toEqual({
      tier: "light",
      measure: true,
    });
  });

  it("takes what was measured before, and does not measure again", () => {
    for (const tier of ["light", "full"] as const) {
      expect(decideGraphicsTier({ choice: "auto", exclusion: null, record: record(tier) })).toEqual(
        { tier, measure: false },
      );
    }
  });

  it("does not measure a device that is ruled out, whatever is kept for it", () => {
    for (const exclusion of ["memory", "pointer", "caveat", "software"] as const) {
      expect(decideGraphicsTier({ choice: "auto", exclusion, record: record("full") })).toEqual({
        tier: "light",
        measure: false,
      });
    }
  });

  it("puts the choice made by hand before what was measured and before the weak signs", () => {
    expect(
      decideGraphicsTier({ choice: "light", exclusion: null, record: record("full") }),
    ).toEqual({ tier: "light", measure: false });
    expect(
      decideGraphicsTier({ choice: "full", exclusion: null, record: record("light") }),
    ).toEqual({ tier: "full", measure: false });
    expect(decideGraphicsTier({ choice: "full", exclusion: "software", record: null })).toEqual({
      tier: "full",
      measure: false,
    });
    expect(decideGraphicsTier({ choice: "full", exclusion: "memory", record: null }).tier).toBe(
      "full",
    );
  });

  it("never gives a television, a phone or a browser without WebGL 2 the full styles", () => {
    for (const exclusion of ["device", "webgl2"] as const) {
      for (const choice of ["auto", "light", "full"] as const) {
        expect(decideGraphicsTier({ choice, exclusion, record: record("full") })).toEqual({
          tier: "light",
          measure: false,
        });
      }
    }
  });
});

describe("the kept record", () => {
  it("is kept by the card's name and the screen's size", () => {
    const key = graphicsCacheKey(DESKTOP);
    expect(key).toContain("RTX 4070");
    expect(key).toContain("3840x2160");
    expect(graphicsCacheKey({ ...DESKTOP, screen: { width: 1920, height: 1080 } })).not.toBe(key);
    expect(graphicsCacheKey({ ...DESKTOP, renderer: "ANGLE (Intel, UHD 620)" })).not.toBe(key);
    // A browser that does not name its card still has a key.
    expect(graphicsCacheKey({ ...DESKTOP, renderer: "" })).toContain("unnamed");
  });

  it("is read back for the same card and screen only", () => {
    const kept = JSON.stringify(record("full"));
    expect(parseGraphicsRecord(kept, graphicsCacheKey(DESKTOP))).toEqual(record("full"));
    const other = graphicsCacheKey({ ...DESKTOP, screen: { width: 2560, height: 1440 } });
    expect(parseGraphicsRecord(kept, other)).toBeNull();
  });

  it("is nothing when it cannot be read", () => {
    const key = graphicsCacheKey(DESKTOP);
    expect(parseGraphicsRecord(null, key)).toBeNull();
    expect(parseGraphicsRecord("{", key)).toBeNull();
    expect(parseGraphicsRecord(JSON.stringify({ key, tier: "ultra" }), key)).toBeNull();
    expect(parseGraphicsRecord(JSON.stringify({ key, tier: "light" }), key)).toEqual({
      key,
      tier: "light",
      reason: "benchmark",
      p95: null,
      webgpu: "none",
      at: 0,
    });
  });
});

describe("measuredTier", () => {
  it("takes the time all but one frame in twenty stay under", () => {
    const times = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentile(times, 0.95)).toBe(95);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([], 0.95)).toBe(Infinity);
  });

  it("is full under eight milliseconds a frame and light from there", () => {
    expect(FULL_FRAME_MS).toBe(8);
    // A desktop's integrated graphics, as measured on a screen of 1080 lines, and a card.
    expect(measuredTier(Array<number>(90).fill(9.5)).tier).toBe("light");
    expect(measuredTier(Array<number>(90).fill(3.9)).tier).toBe("full");
    expect(measuredTier(Array<number>(90).fill(4))).toEqual({ tier: "full", p95: 4 });
    expect(measuredTier(Array<number>(90).fill(FULL_FRAME_MS))).toEqual({
      tier: "light",
      p95: FULL_FRAME_MS,
    });
    // A few slow frames in a hundred do not count; one in ten does.
    const fast = Array<number>(97).fill(5);
    expect(measuredTier([...fast, 40, 40, 40]).tier).toBe("full");
    expect(measuredTier([...Array<number>(90).fill(5), ...Array<number>(10).fill(40)]).tier).toBe(
      "light",
    );
  });

  it("is light when the fluid could not be drawn at all", () => {
    expect(measuredTier([])).toEqual({ tier: "light", p95: null });
  });
});

describe("webGpuVerdict", () => {
  it("reads the adapter's words only for what rules it out", () => {
    expect(webGpuVerdict(null)).toBe("none");
    expect(webGpuVerdict({})).toBe("adapter");
    expect(webGpuVerdict({ vendor: "nvidia", architecture: "lovelace" })).toBe("adapter");
    expect(webGpuVerdict({ vendor: "google", architecture: "swiftshader" })).toBe("software");
    expect(webGpuVerdict({ description: "llvmpipe (LLVM 19.1.0, 256 bits)" })).toBe("software");
  });
});

/** Feeds frames `every` milliseconds apart for `forMs`, and says at which times the watch barked. */
function frames(late: (now: number) => boolean, from: number, forMs: number, every: number) {
  const barked: number[] = [];
  let now = from;
  for (; now <= from + forMs; now += every) if (late(now)) barked.push(now);
  return { barked, now };
}

describe("frameWatchdog", () => {
  it("is quiet while frames come on time", () => {
    expect(frames(frameWatchdog(), 0, 20_000, 1000 / 60).barked).toEqual([]);
  });

  it("barks once frames have come late for four seconds on end, and again after four more", () => {
    const { barked } = frames(frameWatchdog(), 0, 9000, 33);
    expect(barked.length).toBe(2);
    expect(barked[0]).toBeGreaterThanOrEqual(4000);
    expect(barked[0]).toBeLessThan(4100);
  });

  it("does not bark at a few late frames among timely ones", () => {
    const late = frameWatchdog();
    const barked: number[] = [];
    let now = 0;
    for (let frame = 0; frame < 600; frame++) {
      now += frame % 10 === 0 ? 50 : 1000 / 60;
      if (late(now)) barked.push(now);
    }
    expect(barked).toEqual([]);
  });

  it("starts over after a pause: the gap is not a late frame, and what was before is forgotten", () => {
    const late = frameWatchdog();
    const first = frames(late, 0, 3500, 33);
    expect(first.barked).toEqual([]);
    // Paused for a minute, then slow again: four seconds from there.
    const second = frames(late, first.now + 60_000, 3900, 33);
    expect(second.barked).toEqual([]);
    expect(frames(late, second.now, 300, 33).barked.length).toBe(1);
  });
});

describe("qualityGuard", () => {
  afterEach(() => {
    delete (window as { __siloTvGraphics?: unknown }).__siloTvGraphics;
  });

  it("goes down the levels one by one while the frames come late and cost much, then gives up", () => {
    const changes: (number | null)[] = [];
    const guard = qualityGuard(3, (level) => changes.push(level));
    for (let now = 0; now <= 30_000; now += 33) guard(now, () => 30);
    expect(changes).toEqual([1, 2, null]);
  });

  it("takes about four seconds a level", () => {
    const at: number[] = [];
    let clock = 0;
    const guard = qualityGuard(3, () => at.push(clock));
    for (; clock <= 14_000; clock += 33) guard(clock, () => 30);
    expect(at.length).toBe(3);
    expect(at[0]).toBeGreaterThanOrEqual(4000);
    expect(at[2]).toBeLessThan(12_500);
  });

  it("leaves a card alone that keeps up", () => {
    const changes: (number | null)[] = [];
    const guard = qualityGuard(3, (level) => changes.push(level));
    let asked = 0;
    for (let now = 0; now <= 30_000; now += 1000 / 60) {
      guard(now, () => {
        asked += 1;
        return 4;
      });
    }
    expect(changes).toEqual([]);
    // The frame is only waited for when frames came late.
    expect(asked).toBe(0);
  });

  it("does nothing about a screen that asks for thirty frames a second of a card that draws them fast", () => {
    const changes: (number | null)[] = [];
    let asked = 0;
    const guard = qualityGuard(3, (level) => changes.push(level));
    for (let now = 0; now <= 30_000; now += 33.3) {
      guard(now, () => {
        asked += 1;
        return 3;
      });
    }
    expect(changes).toEqual([]);
    expect(asked).toBe(1);
  });

  it("the browser checks' hook has frames taken for slow ones", () => {
    (window as { __siloTvGraphics?: unknown }).__siloTvGraphics = { frameMs: 40 };
    const changes: (number | null)[] = [];
    const guard = qualityGuard(2, (level) => changes.push(level));
    // Timely frames by the clock, a hundred and one of forty milliseconds by the hook: four seconds.
    for (let frame = 0; frame < 101; frame++) guard(frame * 16, () => 1);
    expect(changes).toEqual([1]);
    for (let frame = 101; frame < 210; frame++) guard(frame * 16, () => 1);
    expect(changes).toEqual([1, null]);
  });
});

describe("this browser's tier", () => {
  const RENDERER = 0x9246;
  /** A browser whose WebGL 2 is drawn by the card named, or that has none. */
  const browser = (renderer: string | null, userAgent?: string) => {
    resetGraphicsTier();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
      kind === "webgl2" && renderer !== null
        ? {
            getExtension: (name: string) =>
              name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: RENDERER } : null,
            getParameter: (name: number) => (name === RENDERER ? renderer : null),
          }
        : null) as never);
    if (userAgent) vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  };
  const keep = (tier: "light" | "full") =>
    localStorage.setItem(
      "silo-music-tv-graphics",
      JSON.stringify({ ...record(tier), key: graphicsCacheKey(graphicsDevice()) }),
    );
  const kept = () =>
    JSON.parse(localStorage.getItem("silo-music-tv-graphics") ?? "null") as GraphicsRecord | null;

  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetGraphicsTier();
  });

  it("is light, with no Fluid among its styles, until the card was measured to be for more", () => {
    browser(DESKTOP.renderer);
    expect(graphicsTier()).toBe("light");
    expect(visualizerStyles()).not.toContain("fluid");
    expect(visualizerStyles()).toContain("milkdrop_calm");
    keep("full");
    resetGraphicsTier();
    expect(graphicsTier()).toBe("full");
    const styles = visualizerStyles();
    expect(styles.indexOf("fluid")).toBe(styles.indexOf("aurora") + 1);
    // The same answer is the same list: a view that reads it does not render for nothing.
    expect(visualizerStyles()).toBe(styles);
  });

  it("measures anew for another card: what is kept for one says nothing of the next", () => {
    browser(DESKTOP.renderer);
    keep("full");
    browser("ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)");
    expect(graphicsTier()).toBe("light");
  });

  it("draws Aurora for a Fluid that was chosen where it cannot be drawn", () => {
    browser(DESKTOP.renderer);
    expect(drawnVisualizerStyle("fluid", visualizerStyles())).toBe("aurora");
    expect(drawnVisualizerStyle("fluid", ["bars", "ring"])).toBe("bars");
    keep("full");
    resetGraphicsTier();
    expect(drawnVisualizerStyle("fluid", visualizerStyles())).toBe("fluid");
  });

  it("remembers a card that did not keep up as light", () => {
    browser(DESKTOP.renderer);
    keep("full");
    resetGraphicsTier();
    expect(giveUpFullGraphics()).toBe(true);
    expect(graphicsTier()).toBe("light");
    expect(visualizerStyles()).not.toContain("fluid");
    expect(kept()).toMatchObject({ tier: "light", reason: "watchdog" });
    resetGraphicsTier();
    expect(graphicsTier()).toBe("light");
  });

  it("honours the choice made by hand, also against a card that does not keep up", () => {
    browser("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)");
    expect(graphicsTier()).toBe("light");
    expect(canChooseGraphics()).toBe(true);
    setMusicTvSettings({ graphics: "full" });
    expect(graphicsTier()).toBe("full");
    expect(visualizerStyles()).toContain("fluid");
    expect(giveUpFullGraphics()).toBe(false);
    expect(graphicsTier()).toBe("full");
    expect(kept()).toBeNull();
    setMusicTvSettings({ graphics: "light" });
    expect(graphicsTier()).toBe("light");
  });

  it("never gives a Shield the full styles: no choice, and a kept one counts for nothing", () => {
    browser(DESKTOP.renderer, SHIELD);
    keep("full");
    setMusicTvSettings({ graphics: "full" });
    resetGraphicsTier();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SHIELD);
    expect(canChooseGraphics()).toBe(false);
    expect(graphicsTier()).toBe("light");
    expect(visualizerStyles()).not.toContain("fluid");
    expect(drawnVisualizerStyle("fluid", visualizerStyles())).toBe("aurora");
  });

  it("has no Milkdrop and no Fluid without WebGL 2", () => {
    browser(null);
    setMusicTvSettings({ graphics: "full" });
    expect(canChooseGraphics()).toBe(false);
    expect(visualizerStyles()).toEqual([
      "bars",
      "ring",
      "waveform",
      "pulse",
      "particles",
      "aurora",
      "lyric_video",
    ]);
  });
});
