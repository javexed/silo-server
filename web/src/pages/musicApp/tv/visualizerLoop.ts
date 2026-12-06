/** Frames of the canvas styles are drawn this far apart: half a television's refresh is plenty. */
export const VISUALIZER_FRAME_MS = 1000 / 30;
/** After the music stops, a style goes on this long, so that it comes to rest and is not cut off. */
const SETTLE_MS = 1200;

/**
 * Calls `draw` for each frame while there is something to draw: the page
 * shows and the audio plays, or stopped a moment ago. Otherwise no frame is
 * asked for at all, so a paused or hidden television does no work. `host`
 * says in `data-frames` how many frames were drawn and in `data-drawing`
 * whether more are coming; a `draw` that answers false drew nothing, and is
 * not counted. Returns what stops it.
 */
export function runVisualizerFrames(
  audio: HTMLAudioElement,
  host: HTMLElement,
  draw: (now: number) => void | boolean,
  {
    frameMs = VISUALIZER_FRAME_MS,
    settleMs = SETTLE_MS,
  }: { /** 0 for every frame the browser offers. */ frameMs?: number; settleMs?: number } = {},
): () => void {
  let frame = 0;
  let last = 0;
  let frames = 0;
  let stoppedAt = performance.now();
  const wanted = (now: number) => !document.hidden && (!audio.paused || now - stoppedAt < settleMs);
  const render = (now: number) => {
    frame = 0;
    if (!wanted(now)) {
      host.dataset.drawing = "false";
      return;
    }
    frame = window.requestAnimationFrame(render);
    // A little under the interval: a frame that comes a hair early is drawn, not skipped.
    if (now - last < frameMs - 4) return;
    last = now;
    if (draw(now) === false) return;
    frames += 1;
    host.dataset.frames = String(frames);
  };
  const wake = () => {
    if (document.hidden) {
      // No frame comes while the page is hidden; do not keep one asked for.
      window.cancelAnimationFrame(frame);
      frame = 0;
      host.dataset.drawing = "false";
      return;
    }
    if (audio.paused) stoppedAt = performance.now();
    if (frame !== 0 || !wanted(performance.now())) return;
    host.dataset.drawing = "true";
    frame = window.requestAnimationFrame(render);
  };
  const events = ["play", "playing", "pause", "ended", "emptied"] as const;
  for (const event of events) audio.addEventListener(event, wake);
  document.addEventListener("visibilitychange", wake);
  host.dataset.frames = "0";
  host.dataset.drawing = "false";
  wake();
  return () => {
    window.cancelAnimationFrame(frame);
    for (const event of events) audio.removeEventListener(event, wake);
    document.removeEventListener("visibilitychange", wake);
  };
}
