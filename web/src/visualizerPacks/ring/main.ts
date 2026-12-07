import { coverCenter } from "../kit/coverCenter";
import { runCanvasPack } from "../kit/canvasPack";
import { siloVis } from "../kit/siloVis";

// Ring: the cover in the middle, round, with the spectrum as bars in a circle
// round it (kit/painters.ts), over the collage of covers.
const vis = siloVis();
const middle = coverCenter({ round: true, gentle: false, moving: false });
vis.on("track", (track) => middle.track(track));
vis.on("init", (init) => middle.lyrics(init.view.lyrics));
vis.on("view", (view) => middle.lyrics(view.lyrics));
// The ring stands round the cover, between the glow and the cover.
runCanvasPack("ring", middle.center, middle.center.lastElementChild);
