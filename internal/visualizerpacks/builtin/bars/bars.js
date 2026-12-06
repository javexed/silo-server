// Bars: the spectrum as white bars along the bottom. Written for a
// television's small processor: a canvas of a quarter of the screen's
// pixels that the browser stretches, and four dozen rectangles a frame.
(function () {
  "use strict";
  var BARS = 48;
  // The share of the spectrum drawn: the top is near silent in most music.
  var USED_SPECTRUM = 0.72;
  var canvas = document.getElementById("bars");
  var draw = canvas.getContext("2d");
  if (!draw) {
    SiloVis.fail("no 2d canvas");
    return;
  }
  var heights = new Float32Array(BARS);

  SiloVis.onFrame(function (music) {
    var levels = music.spectrum;
    var width = canvas.width;
    var height = canvas.height;
    var step = (levels.length * USED_SPECTRUM) / BARS;
    for (var band = 0; band < BARS; band++) {
      var from = Math.floor(band * step);
      var to = Math.max(from + 1, Math.floor((band + 1) * step));
      var sum = 0;
      for (var bin = from; bin < to; bin++) sum += levels[bin];
      heights[band] = sum / (to - from) / 255;
    }
    draw.clearRect(0, 0, width, height);
    draw.fillStyle = "rgba(255, 255, 255, 0.82)";
    var slot = width / BARS;
    for (var bar = 0; bar < BARS; bar++) {
      var level = heights[bar];
      var barHeight = Math.max(2, level * level * height);
      draw.fillRect(bar * slot + slot * 0.18, height - barHeight, slot * 0.64, barHeight);
    }
  });
  SiloVis.ready();
})();
