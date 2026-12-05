// The Milkdrop presets the television draws, of the butterchurn-presets
// package, in two sets, each a style of its own. A preset stays for minutes
// (TvMilkdrop.tsx); then the next of its set is blended in.
//
// The wild set is ten presets of the package's base pack that passed two runs
// against music (a rock track and an electronic one), in which the picture's
// brightness was measured frame by frame, as a whole and in its quarters: in
// no second did any of these swing by a tenth of full brightness more than
// once, so none comes near the three flashes a second that accessibility
// guidelines give as the limit, where a flash is two such swings, there and
// back. Presets that strobe, that are mostly white, or that were far slower
// to draw than the rest were left out.
//
// The calm set is eight presets of the base and extra packs, chosen for how
// little the picture moves as well, in the same two runs. Two measures, both
// of the picture taken down to 64 by 36 and as a share of full scale: how far
// the average pixel is from where it was a quarter of a second before, which
// does not depend on the frame rate, and how much it changes in a second,
// frame by frame, which counts a flicker in full. By the first the calm eight
// move 0.02 to 0.06, 0.04 on average, and the wild ten 0.03 to 0.19, 0.09 on
// average; by the second 0.1 to 0.5, a quarter on average, against 0.3 to
// 3.5, one on average. So the calm set moves about half as far, and flickers far
// less; the two stillest of the wild set are as still as the calm ones. None
// swings in brightness more than once in any second, and they were looked at:
// clouds, liquids, and shapes that turn slowly. A preset added to either set
// should be watched, and measured, the same way.
//
// Each is imported as a module whose equations are functions
// (vite.config.ts, milkdropPresets): the server's Content-Security-Policy
// does not let Butterchurn compile them from strings in the browser.
import mindblob from "milkdrop-preset:Flexi - mindblob mix";
import organic from "milkdrop-preset:flexi + amandio c - organic [random mashup]";
import piercing from "milkdrop-preset:Flexi + amandio c - piercing 05 - Kopie (2) - Kopie";
import patternton from "milkdrop-preset:flexi - patternton, district of media, capitol of the united abstractions of fractopia";
import predatorPrey from "milkdrop-preset:Flexi - predator-prey-spirals";
import wormholePillars from "milkdrop-preset:Unchained & Rovastar - Wormhole Pillars (Hall of Shadows mix)";
import mandalaChasers from "milkdrop-preset:Phat+fiShbRaiN+Eo.S_Mandala_Chasers_remix";
import cascadingDecay from "milkdrop-preset:Flexi + Martin - cascading decay swing";
import swingOut from "milkdrop-preset:flexi - swing out on the spiral";
import witchcraft from "milkdrop-preset:fiShbRaiN + Flexi - witchcraft 2.0";
import castleInTheAir from "milkdrop-preset:martin - castle in the air";
import jellyStrike from "milkdrop-preset:flexi + stahlregen - jelly strike";
import stitchcraft from "milkdrop-preset:fishbrain + flexi - stitchcraft";
import strangeAttractor from "milkdrop-preset:cope - strange attractor [flexis let it grow mix] (Jelly 5.56 [volume noise zoom-in])";
import alienCanvas from "milkdrop-preset:flexi - alien canvas [learning]";
import operationFatcap from "milkdrop-preset:Flexi + fiShbRaiN - operation fatcap II";
// The file's name ends in a space.
import swarmInPond from "milkdrop-preset:martin - Flexis swarm in Martins pond [not yet a boid implementation] ";
import alternativeVarnish from "milkdrop-preset:cope, martin + flexi - the slickery of alternative varnish";

import type { MilkdropStyle } from "./visualizerSupport";

export interface MilkdropPreset {
  /** The preset's name in its package: what the picture says it shows, and what a hidden scene is kept by. */
  name: string;
  /** The name shown on the screen: the preset's, without its authors and its remarks. */
  title: string;
  preset: object;
}

const WILD: readonly MilkdropPreset[] = [
  { name: "Flexi - mindblob mix", title: "Mindblob", preset: mindblob },
  { name: "flexi + amandio c - organic [random mashup]", title: "Organic", preset: organic },
  {
    name: "Flexi + amandio c - piercing 05 - Kopie (2) - Kopie",
    title: "Piercing",
    preset: piercing,
  },
  {
    name: "flexi - patternton, district of media, capitol of the united abstractions of fractopia",
    title: "Patternton",
    preset: patternton,
  },
  { name: "Flexi - predator-prey-spirals", title: "Predator-Prey Spirals", preset: predatorPrey },
  {
    name: "Unchained & Rovastar - Wormhole Pillars (Hall of Shadows mix)",
    title: "Wormhole Pillars",
    preset: wormholePillars,
  },
  {
    name: "Phat+fiShbRaiN+Eo.S_Mandala_Chasers_remix",
    title: "Mandala Chasers",
    preset: mandalaChasers,
  },
  {
    name: "Flexi + Martin - cascading decay swing",
    title: "Cascading Decay Swing",
    preset: cascadingDecay,
  },
  { name: "flexi - swing out on the spiral", title: "Swing Out on the Spiral", preset: swingOut },
  { name: "fiShbRaiN + Flexi - witchcraft 2.0", title: "Witchcraft 2.0", preset: witchcraft },
];

const CALM: readonly MilkdropPreset[] = [
  { name: "martin - castle in the air", title: "Castle in the Air", preset: castleInTheAir },
  { name: "flexi + stahlregen - jelly strike", title: "Jelly Strike", preset: jellyStrike },
  { name: "fishbrain + flexi - stitchcraft", title: "Stitchcraft", preset: stitchcraft },
  {
    name: "cope - strange attractor [flexis let it grow mix] (Jelly 5.56 [volume noise zoom-in])",
    title: "Strange Attractor",
    preset: strangeAttractor,
  },
  { name: "flexi - alien canvas [learning]", title: "Alien Canvas", preset: alienCanvas },
  {
    name: "Flexi + fiShbRaiN - operation fatcap II",
    title: "Operation Fatcap II",
    preset: operationFatcap,
  },
  {
    name: "martin - Flexis swarm in Martins pond [not yet a boid implementation]",
    title: "Swarm in the Pond",
    preset: swarmInPond,
  },
  {
    name: "cope, martin + flexi - the slickery of alternative varnish",
    title: "The Slickery of Alternative Varnish",
    preset: alternativeVarnish,
  },
];

/** The presets of Milkdrop's two styles. */
export const MILKDROP_PRESETS: Record<MilkdropStyle, readonly MilkdropPreset[]> = {
  milkdrop_calm: CALM,
  milkdrop: WILD,
};
