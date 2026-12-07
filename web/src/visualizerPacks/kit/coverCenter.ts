import { musicPlaceholder } from "@/lib/music/placeholder";
import { NEUTRAL_COVER_COLORS, rgbCss, type Rgb } from "./colors";
import type { SiloVisTrack } from "./siloVis";

// The middle of the view for the packs that have the cover there, Pulse and
// glow and Ring: the cover, a glow in its colours behind it, and for Ring
// its canvas around it. The page is the ambient view's own size, and is
// sized in em from the width as the television's frame is (musicTv.css),
// so the cover sits where it sat when these styles were part of the app.

const STYLE = `
html { font-size: clamp(14px, 1.25vw, 48px); }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
.center {
  position: absolute;
  top: 45%;
  left: 50%;
  height: 72%;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  transform: translate(-50%, -50%);
}
/* With the words under it, the cover makes room for them. */
.center[data-lyrics] { top: 38%; height: 62%; }
.glow {
  position: absolute;
  inset: -14%;
  border-radius: 50%;
  background: radial-gradient(closest-side, var(--glow-a) 0%, var(--glow-b) 46%, transparent 100%);
  opacity: calc(0.22 + var(--pulse, 0) * 0.78);
  transform: scale(calc(0.9 + var(--pulse, 0) * 0.1 + var(--breath, 0) * 0.04));
}
.cover {
  position: relative;
  width: 56%;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 1.2em;
  background: #111;
  box-shadow: 0 1.6em 4em -1em rgb(0 0 0 / 0.9);
  transform: scale(calc(1 + var(--pulse, 0) * 0.022 + var(--breath, 0) * 0.014));
}
.cover[data-round] { width: 50%; border-radius: 50%; }
.cover canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.placeholder {
  container-type: inline-size;
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  overflow: hidden;
  font-family: system-ui, sans-serif;
}
.placeholder span {
  padding: 9cqw;
  font-size: 34cqw;
  line-height: 1;
  font-weight: 700;
  letter-spacing: -0.025em;
  white-space: nowrap;
}
/* For Pulse each on a layer of its own: they move every frame, and a repaint
   of the glow's gradient and the cover's shadow is more than a frame's time. */
.center[data-moving] :is(.glow, .cover) { will-change: transform, opacity; }
/* Motion spared: the cover stands still, and only the glow's strength follows the music. */
.center[data-gentle] :is(.glow, .cover) { transform: none; }
.ring { position: absolute; inset: 0; width: 100%; height: 100%; }
`;

export interface CoverCenter {
  /** The cover's box, for a canvas around it. */
  center: HTMLElement;
  /** The low end, 0 to 1, and the slow swell, 0 to 1. */
  pulse(level: number, breath: number): void;
  /** The track: its colours for the glow, its cover or the placeholder of its title. */
  track(track: SiloVisTrack): void;
  /** Whether the television sets the sung line under the cover. */
  lyrics(on: boolean): void;
}

/** Makes the middle of the view in `body`: round for Ring, still where motion is spared. */
export function coverCenter({
  round,
  gentle,
  moving,
}: {
  round: boolean;
  gentle: boolean;
  moving: boolean;
}): CoverCenter {
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);
  const center = document.createElement("div");
  center.className = "center";
  if (gentle) center.dataset.gentle = "";
  if (moving) center.dataset.moving = "";
  const glow = document.createElement("div");
  glow.className = "glow";
  const cover = document.createElement("div");
  cover.className = "cover";
  if (round) cover.dataset.round = "";
  center.append(glow, cover);
  document.body.append(center);
  const colors = (inks: readonly Rgb[]) => {
    const first = inks[0] ?? NEUTRAL_COVER_COLORS[0]!;
    center.style.setProperty("--glow-a", rgbCss(first, 0.85));
    center.style.setProperty("--glow-b", rgbCss(inks[1] ?? first, 0.5));
  };
  colors(NEUTRAL_COVER_COLORS);
  let shown: ImageBitmap | null = null;
  return {
    center,
    pulse(level, breath) {
      center.style.setProperty("--pulse", level.toFixed(3));
      center.style.setProperty("--breath", breath.toFixed(3));
    },
    track(track) {
      colors(track.colors);
      shown?.close();
      shown = track.cover;
      cover.replaceChildren();
      if (track.cover) {
        const picture = document.createElement("canvas");
        picture.width = track.cover.width;
        picture.height = track.cover.height;
        picture.getContext("2d")?.drawImage(track.cover, 0, 0);
        cover.append(picture);
        return;
      }
      // A track without a cover: the placeholder the app draws, from the album's title (a loose track's artist).
      const placeholder = musicPlaceholder(track.album || track.artist || track.title);
      const box = document.createElement("div");
      box.className = "placeholder";
      box.style.backgroundColor = placeholder.background;
      box.style.color = placeholder.foreground;
      const initials = document.createElement("span");
      initials.textContent = placeholder.initials;
      box.append(initials);
      cover.append(box);
    },
    lyrics(on) {
      if (on) center.dataset.lyrics = "";
      else delete center.dataset.lyrics;
    },
  };
}
