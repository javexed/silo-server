// silo-vis.js: what a visualizer pack talks to the television with.
// Protocol silo-vis/1. The pack's page includes it first, with a script
// element whose src is silo-vis.js.
//
// A pack runs in a frame of its own with no network and no storage. The
// television sends it the music, frame by frame, and what plays; this file
// keeps the newest of each and hands it to the pack. See README.md beside
// this file, and silo-vis.d.ts for the shapes.
(function () {
  "use strict";
  var PROTOCOL = "silo-vis/1";
  var host = window.parent;
  var listeners = {};
  var state = { init: null, track: null, lyrics: null, size: null, quality: 0, settings: {} };
  var newest = null;
  var asked = 0;
  var draw = null;
  var finish = null;
  var measure = false;
  var failed = false;
  var files = null;

  function post(type, data) {
    var message = { silo: PROTOCOL, type: type };
    for (var key in data || {}) message[key] = data[key];
    host.postMessage(message, "*");
  }

  function fail(reason) {
    if (failed) return;
    failed = true;
    draw = null;
    var message = reason && reason.message ? reason.message : String(reason);
    post("error", { message: message.slice(0, 500) });
  }

  function emit(name, value) {
    var list = listeners[name] || [];
    for (var index = 0; index < list.length; index++) {
      try {
        list[index](value);
      } catch (error) {
        fail(error);
      }
    }
  }

  function frame() {
    asked = 0;
    var music = newest;
    newest = null;
    if (!music || !draw || failed) return;
    var from = performance.now();
    var measured = measure;
    measure = false;
    try {
      draw(music);
      // Asked what a frame costs, a pack that draws on a graphics card waits
      // for the card here, so that the answer is the card's too.
      if (measured && finish) finish();
    } catch (error) {
      fail(error);
      return;
    }
    post("drawn", { frame: music.frame, cost: performance.now() - from, measured: measured });
  }

  window.addEventListener("message", function (event) {
    var message = event.data;
    if (event.source !== host || !message || message.silo !== PROTOCOL || failed) return;
    switch (message.type) {
      case "init":
        state.init = message;
        state.size = message.size;
        state.quality = message.quality;
        state.settings = message.settings || {};
        emit("init", message);
        break;
      case "track":
        state.track = message;
        emit("track", message);
        break;
      case "lyrics":
        state.lyrics = message;
        emit("lyrics", message);
        break;
      case "size":
        state.size = message;
        emit("size", message);
        break;
      case "quality":
        state.quality = message.level;
        emit("quality", message.level);
        break;
      case "settings":
        state.settings = message.values || {};
        emit("settings", state.settings);
        break;
      case "scene":
        emit("scene", message.action);
        break;
      case "measure":
        measure = true;
        break;
      case "frame":
        newest = message;
        if (!asked) asked = window.requestAnimationFrame(frame);
        break;
    }
  });
  window.addEventListener("error", function (event) {
    fail(event.message || "script error");
  });
  window.addEventListener("unhandledrejection", function (event) {
    fail(event.reason || "unhandled rejection");
  });

  function file(path) {
    if (!files) {
      files = {};
      var element = document.getElementById("silo-vis-files");
      var list = element ? JSON.parse(element.textContent) : [];
      for (var index = 0; index < list.length; index++) files[list[index].path] = list[index];
    }
    var found = files[path];
    if (!found) throw new Error("silo-vis: the pack has no file " + path);
    return found;
  }

  function bytes(path) {
    var found = file(path);
    if (found.base64 === undefined) return new TextEncoder().encode(found.text || "");
    var binary = atob(found.base64);
    var out = new Uint8Array(binary.length);
    for (var index = 0; index < binary.length; index++) out[index] = binary.charCodeAt(index);
    return out;
  }

  window.SiloVis = {
    protocol: PROTOCOL,
    /** The newest of what the television said: init, track, lyrics, size, quality, settings. */
    state: state,
    /**
     * Calls `listener` on "init", "track", "lyrics", "size", "quality",
     * "settings" and "scene". One added after its message came is called
     * with what there is at once, so the order of a pack's code does not matter.
     */
    on: function (name, listener) {
      (listeners[name] = listeners[name] || []).push(listener);
      var had =
        name === "init" ? state.init
        : name === "track" ? state.track
        : name === "lyrics" ? state.lyrics
        : name === "size" ? state.size
        : null;
      if (had) listener(had);
    },
    /**
     * Calls `callback` with each frame of music, once a screen refresh at
     * most; no frames come while the music is paused or the screen hidden.
     * `options.finish` is called when the television asks what a frame costs:
     * a WebGL pack passes `function () { gl.finish(); }`.
     */
    onFrame: function (callback, options) {
      draw = callback;
      finish = (options && options.finish) || null;
    },
    /** Says the pack can draw. The television sends no frames before. */
    ready: function () {
      post("ready", {});
    },
    /** Says the pack cannot go on: the television draws another style. */
    fail: fail,
    /** Says which of its scenes the pack shows, for the television and the remote; `name` null for none. */
    scene: function (name, canNext) {
      post("scene", { name: name === null ? null : String(name).slice(0, 80), canNext: canNext !== false });
    },
    /** A file of the pack as text. */
    text: function (path) {
      var found = file(path);
      return found.base64 === undefined ? found.text || "" : new TextDecoder().decode(bytes(path));
    },
    /** A file of the pack as JSON. */
    json: function (path) {
      return JSON.parse(window.SiloVis.text(path));
    },
    /** A file of the pack as bytes. */
    bytes: bytes,
    /** A blob: address for a file of the pack, for an image, a font or a worker. */
    url: function (path) {
      return URL.createObjectURL(new Blob([bytes(path)], { type: file(path).type }));
    },
  };

  post("hello", {});
})();
