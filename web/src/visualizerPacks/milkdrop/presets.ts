// The Milkdrop presets the television draws, of the butterchurn-presets
// package, in two sets, each a style of its own. A preset stays for minutes
// (main.ts); then the next of its set is blended in.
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
// Each is the package's JSON, its equations as strings of JavaScript that
// Butterchurn compiles when it loads the preset. The pack's document may
// compile code (its own Content-Security-Policy has 'unsafe-eval', inside the
// sandbox); the app's own may not, and has none of this.
import mindblob from "butterchurn-presets/presets/converted/Flexi - mindblob mix.json";
import organic from "butterchurn-presets/presets/converted/flexi + amandio c - organic [random mashup].json";
import piercing from "butterchurn-presets/presets/converted/Flexi + amandio c - piercing 05 - Kopie (2) - Kopie.json";
import patternton from "butterchurn-presets/presets/converted/flexi - patternton, district of media, capitol of the united abstractions of fractopia.json";
import predatorPrey from "butterchurn-presets/presets/converted/Flexi - predator-prey-spirals.json";
import wormholePillars from "butterchurn-presets/presets/converted/Unchained & Rovastar - Wormhole Pillars (Hall of Shadows mix).json";
import mandalaChasers from "butterchurn-presets/presets/converted/Phat+fiShbRaiN+Eo.S_Mandala_Chasers_remix.json";
import cascadingDecay from "butterchurn-presets/presets/converted/Flexi + Martin - cascading decay swing.json";
import swingOut from "butterchurn-presets/presets/converted/flexi - swing out on the spiral.json";
import witchcraft from "butterchurn-presets/presets/converted/fiShbRaiN + Flexi - witchcraft 2.0.json";
import castleInTheAir from "butterchurn-presets/presets/converted/martin - castle in the air.json";
import jellyStrike from "butterchurn-presets/presets/converted/flexi + stahlregen - jelly strike.json";
import stitchcraft from "butterchurn-presets/presets/converted/fishbrain + flexi - stitchcraft.json";
import strangeAttractor from "butterchurn-presets/presets/converted/cope - strange attractor [flexis let it grow mix] (Jelly 5.56 [volume noise zoom-in]).json";
import alienCanvas from "butterchurn-presets/presets/converted/flexi - alien canvas [learning].json";
import operationFatcap from "butterchurn-presets/presets/converted/Flexi + fiShbRaiN - operation fatcap II.json";
// The file's name ends in a space.
import swarmInPond from "butterchurn-presets/presets/converted/martin - Flexis swarm in Martins pond [not yet a boid implementation] .json";
import alternativeVarnish from "butterchurn-presets/presets/converted/cope, martin + flexi - the slickery of alternative varnish.json";

import type { MilkdropSet } from "./scenes";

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
export const MILKDROP_PRESETS: Record<MilkdropSet, readonly MilkdropPreset[]> = {
  milkdrop_calm: CALM,
  milkdrop: WILD,
};
