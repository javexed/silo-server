import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";

import type { MusicLyrics } from "@/hooks/queries/musicLyrics";
import type { MusicTvVisualizerStyle } from "@/lib/music/tvSettings";
import { packOfStyle } from "@/lib/music/visualizerPacks";
import { rgbCss, useCoverColors, type Rgb } from "./coverColors";
import TvAurora from "./TvAurora";
import TvPack from "./TvPack";
import { TvArt } from "./TvParts";
import { runVisualizerFrames } from "./visualizerLoop";
import {
  createVisualizerPainter,
  VISUALIZER_CANVASES,
  type CanvasVisualizerStyle,
} from "./visualizerPainters";
import {
  giveUpFlythrough,
  giveUpFluid,
  giveUpMilkdrop,
  giveUpParticlesHd,
  type CapturingAudio,
} from "./visualizerSupport";
import { bassLevel, beatDetector, lowPower, visualizerTapOf } from "./visualizerTap";

// The sound, drawn in the ambient view. The styles listen to the audio
// element through one tap (visualizerTap.ts) and draw only while the view is
// open, the page shows and the music plays (visualizerLoop.ts). Milkdrop is
// code of its own, fetched when one of its two styles is first chosen, and so
// are Fluid, Particles HD and Flythrough. The lyric video is Aurora here; the
// view sets the words over it. Bars, and every style that was never part of
// the app, is a visualizer pack, drawn by its own document in a frame
// (TvPack.tsx).

const TvMilkdrop = lazy(() => import("./TvMilkdrop"));
const TvFluid = lazy(() => import("./TvFluid"));
const TvParticlesHd = lazy(() => import("./TvParticlesHd"));
const TvFlythrough = lazy(() => import("./TvFlythrough"));

/** What a style needs to know of the track that plays. */
export interface VisualizerCover {
  url?: string;
  title: string;
  thumbhash?: string | null;
  /** Changes with the track. */
  trackKey: string;
  /** What a visualizer pack is told of the track besides. */
  track?: { title: string; artist?: string; album?: string; duration: number };
}

/** A canvas style: the analyser's spectrum and waveform, painted about thirty times a second. */
function TvCanvasVisualizer({
  audioRef,
  style,
  colors,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  style: CanvasVisualizerStyle;
  colors: readonly Rgb[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorsRef = useRef(colors);
  useEffect(() => {
    colorsRef.current = colors;
  }, [colors]);

  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const canvas = canvasRef.current;
    if (!audio || !canvas) return;
    const tap = visualizerTapOf(audio);
    const draw = canvas.getContext("2d");
    if (!tap || !draw) return;
    void tap.context.resume().catch(() => {});

    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    const wave = new Uint8Array(tap.analyser.fftSize);
    // Only the particles move on beats.
    const decibels = style === "particles" ? new Float32Array(tap.beats.frequencyBinCount) : null;
    const heardBeat = beatDetector();
    const paint = createVisualizerPainter(style);
    return runVisualizerFrames(audio, canvas, (now) => {
      tap.analyser.getByteFrequencyData(levels);
      if (style === "waveform") tap.analyser.getByteTimeDomainData(wave);
      let beat = false;
      if (decibels) {
        tap.beats.getFloatFrequencyData(decibels);
        beat = heardBeat(lowPower(decibels, tap.context.sampleRate), now);
        if (beat) canvas.dataset.beats = String(Number(canvas.dataset.beats ?? 0) + 1);
      }
      paint({
        draw,
        width: canvas.width,
        height: canvas.height,
        levels,
        wave,
        bass: bassLevel(levels, tap.context.sampleRate),
        beat,
        now,
        colors: colorsRef.current,
      });
      let peak = 0;
      for (const level of levels) if (level > peak) peak = level;
      canvas.dataset.level = String(peak);
    });
  }, [audioRef, style]);

  const { width, height, className } = VISUALIZER_CANVASES[style];
  return (
    <canvas
      // A canvas of its own for each style: its size and what was drawn do not carry over.
      key={style}
      ref={canvasRef}
      className={className}
      data-visualizer-style={style}
      width={width}
      height={height}
      aria-hidden="true"
    />
  );
}

/** How fast the pulse follows the low end up and down, and how slowly when motion is to be spared. */
const PULSE_RISE = 0.45;
const PULSE_FALL = 0.1;
const PULSE_GENTLE = 0.02;
/** How much a beat that stands out of the low end counts over the low end itself. */
const PULSE_BEAT = 2.5;
/** The cover breathes once in this long. */
const BREATH_MS = 7000;

/**
 * The middle of the ambient view for the styles that have the cover there:
 * the cover, a glow in its colours behind it, and for Ring its canvas around
 * it. With `pulse` the glow brightens with the low end and the cover
 * breathes; `gentle` leaves the cover still and lets the glow follow slowly.
 */
function TvCoverCenter({
  audioRef,
  cover,
  colors,
  pulse,
  gentle = false,
  round = false,
  children,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  cover: VisualizerCover;
  colors: readonly Rgb[];
  pulse: boolean;
  gentle?: boolean;
  round?: boolean;
  children?: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const audio = audioRef.current as CapturingAudio | null;
    const host = hostRef.current;
    if (!pulse || !audio || !host) return;
    const tap = visualizerTapOf(audio);
    if (!tap) return;
    void tap.context.resume().catch(() => {});

    const levels = new Uint8Array(tap.analyser.frequencyBinCount);
    let level = 0;
    let usual = 0;
    const stop = runVisualizerFrames(audio, host, (now) => {
      tap.analyser.getByteFrequencyData(levels);
      const bass = bassLevel(levels, tap.context.sampleRate);
      // A steady bass line glows steadily; what makes the glow move is a
      // beat above it.
      usual += (bass - usual) * 0.05;
      const heard = gentle
        ? bass
        : Math.min(1, bass * 0.55 + Math.max(0, bass - usual) * PULSE_BEAT);
      level += (heard - level) * (gentle ? PULSE_GENTLE : heard > level ? PULSE_RISE : PULSE_FALL);
      const breath = gentle ? 0 : 0.5 + 0.5 * Math.sin((now / BREATH_MS) * 2 * Math.PI);
      host.style.setProperty("--tv-pulse", Math.min(1, level).toFixed(3));
      host.style.setProperty("--tv-breath", breath.toFixed(3));
    });
    return () => {
      stop();
      host.style.removeProperty("--tv-pulse");
      host.style.removeProperty("--tv-breath");
    };
  }, [audioRef, gentle, pulse]);

  return (
    <div
      ref={hostRef}
      className="tv-ambient-center"
      data-visualizer-style={pulse ? "pulse" : undefined}
      data-gentle={gentle || undefined}
      style={
        {
          "--tv-glow-a": rgbCss(colors[0]!, 0.85),
          "--tv-glow-b": rgbCss(colors[1] ?? colors[0]!, 0.5),
        } as CSSProperties
      }
      aria-hidden="true"
    >
      <div className="tv-ambient-glow" />
      {children}
      <div className="tv-ambient-cover" data-round={round || undefined}>
        <TvArt url={cover.url} title={cover.title} />
      </div>
    </div>
  );
}

/** The code or the picture of Milkdrop, or of a full style, failing is that style given up, not a broken screen. */
class StyleBoundary extends Component<
  { giveUp: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.props.giveUp();
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Draws the playing audio in the ambient view, in the style given. Under
 * reduced motion every style is the still cover with its glow.
 */
export default function TvVisualizer({
  audioRef,
  style,
  cover,
  lyrics,
  reducedMotion,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  style: MusicTvVisualizerStyle;
  cover: VisualizerCover;
  lyrics?: MusicLyrics | null;
  reducedMotion: boolean;
}) {
  const colors = useCoverColors(cover.url, cover.thumbhash);
  if (reducedMotion) {
    return <TvCoverCenter audioRef={audioRef} cover={cover} colors={colors} pulse gentle />;
  }
  const pack = packOfStyle(style);
  if (pack) {
    return (
      <TvPack
        audioRef={audioRef}
        pack={pack}
        styleName={style}
        colors={colors}
        track={{
          key: cover.trackKey,
          title: cover.track?.title ?? cover.title,
          artist: cover.track?.artist,
          album: cover.track?.album,
          duration: cover.track?.duration ?? 0,
          coverUrl: cover.url,
        }}
        lyrics={lyrics}
      />
    );
  }
  switch (style) {
    case "pulse":
      return <TvCoverCenter audioRef={audioRef} cover={cover} colors={colors} pulse />;
    case "ring":
      return (
        <TvCoverCenter audioRef={audioRef} cover={cover} colors={colors} pulse={false} round>
          <TvCanvasVisualizer audioRef={audioRef} style="ring" colors={colors} />
        </TvCoverCenter>
      );
    case "aurora":
    case "lyric_video":
      return <TvAurora audioRef={audioRef} colors={colors} styleName={style} />;
    case "fluid":
      return (
        <StyleBoundary giveUp={giveUpFluid}>
          <Suspense fallback={null}>
            <TvFluid audioRef={audioRef} colors={colors} />
          </Suspense>
        </StyleBoundary>
      );
    case "particles_hd":
      return (
        <StyleBoundary giveUp={giveUpParticlesHd}>
          <Suspense fallback={null}>
            <TvParticlesHd audioRef={audioRef} colors={colors} />
          </Suspense>
        </StyleBoundary>
      );
    case "flythrough":
      return (
        <StyleBoundary giveUp={giveUpFlythrough}>
          <Suspense fallback={null}>
            <TvFlythrough audioRef={audioRef} colors={colors} />
          </Suspense>
        </StyleBoundary>
      );
    case "milkdrop_calm":
    case "milkdrop":
      // One picture for both: going from one to the other blends.
      return (
        <StyleBoundary giveUp={giveUpMilkdrop}>
          <Suspense fallback={null}>
            <TvMilkdrop audioRef={audioRef} styleName={style} trackKey={cover.trackKey} />
          </Suspense>
        </StyleBoundary>
      );
    case "waveform":
    case "particles":
      return <TvCanvasVisualizer audioRef={audioRef} style={style} colors={colors} />;
    default:
      // A pack that is not there: the view does not ask for it.
      return null;
  }
}
