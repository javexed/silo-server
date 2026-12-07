import { coverCenter } from "../kit/coverCenter";
import { siloVis } from "../kit/siloVis";

// Pulse and glow: the cover in the middle with a glow in its colours behind
// it; the glow brightens with the low end and the cover breathes. Where
// motion is to be spared (`reducedMotion`) the cover stands still and the
// glow follows slowly: what the television shows for every style then.

/** How fast the pulse follows the low end up and down, and how slowly when motion is to be spared. */
const PULSE_RISE = 0.45;
const PULSE_FALL = 0.1;
const PULSE_GENTLE = 0.02;
/** How much a beat that stands out of the low end counts over the low end itself. */
const PULSE_BEAT = 2.5;
/** The cover breathes once in this long. */
const BREATH_MS = 7000;

const vis = siloVis();
vis.on("init", (init) => {
  const gentle = init.reducedMotion;
  const middle = coverCenter({ round: false, gentle, moving: true });
  middle.center.dataset.visualizerStyle = "pulse";
  vis.on("track", (track) => middle.track(track));
  middle.lyrics(init.view.lyrics);
  vis.on("view", (view) => middle.lyrics(view.lyrics));
  let level = 0;
  let usual = 0;
  vis.onFrame((music) => {
    const { bass } = music;
    // A steady bass line glows steadily; what makes the glow move is a beat above it.
    usual += (bass - usual) * 0.05;
    const heard = gentle ? bass : Math.min(1, bass * 0.55 + Math.max(0, bass - usual) * PULSE_BEAT);
    level += (heard - level) * (gentle ? PULSE_GENTLE : heard > level ? PULSE_RISE : PULSE_FALL);
    const breath = gentle ? 0 : 0.5 + 0.5 * Math.sin((music.time / BREATH_MS) * 2 * Math.PI);
    middle.pulse(Math.min(1, level), breath);
  });
  vis.ready();
});
