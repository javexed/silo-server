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
  var state = {
    init: null,
    track: null,
    lyrics: null,
    size: null,
    quality: 0,
    settings: {},
    tier: null,
    hidden: [],
    view: { lyrics: false },
  };
  var newest = null;
  var asked = 0;
  var draw = null;
  var finish = null;
  var cost = null;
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
    var drew;
    try {
      drew = draw(music);
      // A pack that drew nothing in this frame says so by answering false:
      // nothing is told, and a measure asked for waits for a frame drawn.
      if (drew === false) return;
      // Asked what a frame costs, a pack that draws on a graphics card waits
      // for the card here, so that the answer is the card's too.
      if (measure && finish) finish();
    } catch (error) {
      fail(error);
      return;
    }
    var measured = measure;
    measure = false;
    var took = performance.now() - from;
    // A pack that cannot wait for its card in the frame (WebGPU) says what
    // its frames cost by itself.
    if (measured && cost) {
      var own = cost();
      if (typeof own === "number" && isFinite(own) && own >= 0) took = own;
    }
    post("drawn", { frame: music.frame, cost: took, measured: measured });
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
        state.tier = message.tier;
        state.hidden = message.hiddenScenes || [];
        state.view = message.view || { lyrics: false };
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
      case "tier":
        state.tier = message.tier;
        state.quality = 0;
        emit("tier", message.tier);
        break;
      case "hidden":
        state.hidden = message.keys || [];
        emit("hidden", state.hidden);
        break;
      case "view":
        state.view = { lyrics: message.lyrics === true };
        emit("view", state.view);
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
     * "settings", "scene", "tier", "hidden" and "view". One added after its
     * message came is called with what there is at once (for "init",
     * "track", "lyrics", "size", and "settings" once init has come), so the
     * order of a pack's code does not matter. "settings" comes whenever the
     * viewer changes a setting, with all of the values.
     */
    on: function (name, listener) {
      (listeners[name] = listeners[name] || []).push(listener);
      var had =
        name === "init" ? state.init
        : name === "track" ? state.track
        : name === "lyrics" ? state.lyrics
        : name === "size" ? state.size
        : name === "settings" && state.init ? state.settings
        : null;
      if (had) listener(had);
    },
    /**
     * Calls `callback` with each frame of music, once a screen refresh at
     * most; no frames come while the music is paused or the screen hidden.
     * A callback that drew nothing answers false. `options.finish` is called
     * when the television asks what a frame costs: a WebGL pack passes
     * `function () { gl.finish(); }`. `options.cost`, for a pack that cannot
     * wait for its card in the frame, answers what its frames cost of late,
     * in milliseconds.
     */
    onFrame: function (callback, options) {
      draw = callback;
      finish = (options && options.finish) || null;
      cost = (options && options.cost) || null;
    },
    /** Says the pack can draw. The television sends no frames before. */
    ready: function () {
      post("ready", {});
    },
    /** Says the pack cannot go on: the television draws another style. */
    fail: fail,
    /**
     * Says which of its scenes the pack shows, for the television and the
     * remote; `name` null for none. `more.key` is what the scene is hidden
     * by, and `more.canHide` whether the viewer may hide it now: a pack that
     * gives both is offered Hide scene, and is told the keys hidden on the
     * screen ("hidden"). The television shows a scene's name when it
     * changes; `more.announce` false leaves it off the screen.
     */
    scene: function (name, canNext, more) {
      var message = { name: name === null ? null : String(name).slice(0, 80), canNext: canNext !== false };
      if (more && typeof more.key === "string") {
        message.key = more.key.slice(0, 200);
        message.canHide = more.canHide === true;
      }
      if (more && more.announce === false) message.announce = false;
      post("scene", message);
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
    /** A blob: address for a file of the pack, for an image or a worker (a font: new FontFace(name, bytes(path))). */
    url: function (path) {
      return URL.createObjectURL(new Blob([bytes(path)], { type: file(path).type }));
    },
  };

  post("hello", {});
})();
