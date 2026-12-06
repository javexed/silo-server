// A small pack to start from: rays round a ring, as long as their part of
// the spectrum is loud, in the colours of the cover. Everything the
// television says comes through SiloVis (silo-vis.js, silo-vis.d.ts).
(function () {
  "use strict";
  var canvas = document.getElementById("view");
  var draw = canvas.getContext("2d");
  var colors = [[255, 255, 255], [120, 160, 255]];
  var pulse = 0;

  function fit(size) {
    canvas.width = Math.round(size.width * size.dpr);
    canvas.height = Math.round(size.height * size.dpr);
  }
  SiloVis.on("init", function (init) { fit(init.size); });
  SiloVis.on("size", fit);
  SiloVis.on("track", function (track) { colors = track.colors; });

  SiloVis.onFrame(function (music) {
    var width = canvas.width;
    var height = canvas.height;
    var rays = SiloVis.state.settings.rays || 96;
    var radius = Math.min(width, height) * 0.22;
    pulse = music.beat ? 1 : pulse * 0.9;
    draw.fillStyle = "rgba(0, 0, 0, 0.25)";
    draw.fillRect(0, 0, width, height);
    draw.lineWidth = Math.max(2, (radius * 2 * Math.PI) / rays * 0.5);
    draw.lineCap = "round";
    for (var ray = 0; ray < rays; ray++) {
      // The lower two thirds of the spectrum, once round.
      var level = music.spectrum[Math.floor((ray / rays) * music.spectrum.length * 0.66)] / 255;
      var color = colors[ray % colors.length];
      var angle = (ray / rays) * 2 * Math.PI - Math.PI / 2;
      var from = radius * (1 + 0.08 * music.bass + 0.04 * pulse);
      var to = from + level * level * radius * 1.4 + 2;
      draw.strokeStyle = "rgb(" + color[0] + "," + color[1] + "," + color[2] + ")";
      draw.beginPath();
      draw.moveTo(width / 2 + Math.cos(angle) * from, height / 2 + Math.sin(angle) * from);
      draw.lineTo(width / 2 + Math.cos(angle) * to, height / 2 + Math.sin(angle) * to);
      draw.stroke();
    }
  });
  SiloVis.ready();
})();
