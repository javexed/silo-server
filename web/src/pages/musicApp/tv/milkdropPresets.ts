// The Milkdrop presets the television draws, of the butterchurn-presets
// package: one of them, another than the last, with each track.
//
// They are the ones of the package's base pack that passed two runs against
// music (a rock track and an electronic one), in which the picture's
// brightness was measured frame by frame, as a whole and in its quarters: in
// no second did any of these swing by a tenth of full brightness more than
// once, so none comes near the three flashes a second that accessibility
// guidelines give as the limit, where a flash is two such swings, there and
// back. Presets that strobe, that are mostly white, or that were far slower
// to draw than the rest were left out. A preset added here should be
// watched, and measured, the same way.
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

export const MILKDROP_PRESETS: readonly { name: string; preset: object }[] = [
  { name: "Flexi - mindblob mix", preset: mindblob },
  { name: "flexi + amandio c - organic [random mashup]", preset: organic },
  { name: "Flexi + amandio c - piercing 05 - Kopie (2) - Kopie", preset: piercing },
  {
    name: "flexi - patternton, district of media, capitol of the united abstractions of fractopia",
    preset: patternton,
  },
  { name: "Flexi - predator-prey-spirals", preset: predatorPrey },
  {
    name: "Unchained & Rovastar - Wormhole Pillars (Hall of Shadows mix)",
    preset: wormholePillars,
  },
  { name: "Phat+fiShbRaiN+Eo.S_Mandala_Chasers_remix", preset: mandalaChasers },
  { name: "Flexi + Martin - cascading decay swing", preset: cascadingDecay },
  { name: "flexi - swing out on the spiral", preset: swingOut },
  { name: "fiShbRaiN + Flexi - witchcraft 2.0", preset: witchcraft },
];
