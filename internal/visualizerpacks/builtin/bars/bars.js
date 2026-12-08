// Bars: the spectrum as white bars along the bottom. Written for a
// television's small processor: a canvas of a quarter of the screen's
// pixels that the browser stretches, and four dozen rectangles a frame.
// Settings: how many bars, and whether they take the cover's colours.
(function () {
  "use strict";
  var BARS = 48;
  var MOST_BARS = 96;
  // The share of the spectrum drawn: the top is near silent in most music.
  var USED_SPECTRUM = 0.72;
  var canvas = document.getElementById("bars");
  var draw = canvas.getContext("2d");
  if (!draw) {
    SiloVis.fail("no 2d canvas");
    return;
  }
  var heights = new Float32Array(MOST_BARS);
  var WHITE = "rgba(255, 255, 255, 0.82)";

  // The cover's colours along the row, from the first at the left to the last at the right.
  function inkAt(colors, along) {
    if (!colors || colors.length === 0) return WHITE;
    var at = along * (colors.length - 1);
    var from = colors[Math.floor(at)];
    var to = colors[Math.min(colors.length - 1, Math.floor(at) + 1)];
    var mix = at - Math.floor(at);
    var channel = function (index) {
      return Math.round(from[index] + (to[index] - from[index]) * mix);
    };
    return "rgba(" + channel(0) + ", " + channel(1) + ", " + channel(2) + ", 0.82)";
  }

  SiloVis.onFrame(function (music) {
    var settings = SiloVis.state.settings;
    var count = Math.round(settings.bars || BARS);
    count = Math.max(1, Math.min(MOST_BARS, count));
    var colors = settings.cover_colors === true && SiloVis.state.track ? SiloVis.state.track.colors : null;
    var levels = music.spectrum;
    var width = canvas.width;
    var height = canvas.height;
    var step = (levels.length * USED_SPECTRUM) / count;
    for (var band = 0; band < count; band++) {
      var from = Math.floor(band * step);
      var to = Math.max(from + 1, Math.floor((band + 1) * step));
      var sum = 0;
      for (var bin = from; bin < to; bin++) sum += levels[bin];
      heights[band] = sum / (to - from) / 255;
    }
    draw.clearRect(0, 0, width, height);
    draw.fillStyle = WHITE;
    var slot = width / count;
    for (var bar = 0; bar < count; bar++) {
      if (colors) draw.fillStyle = inkAt(colors, count > 1 ? bar / (count - 1) : 0);
      var level = heights[bar];
      var barHeight = Math.max(2, level * level * height);
      draw.fillRect(bar * slot + slot * 0.18, height - barHeight, slot * 0.64, barHeight);
    }
  });
  SiloVis.ready();
})();
