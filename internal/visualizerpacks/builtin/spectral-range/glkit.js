// Small WebGL2 helpers: programs, float targets, and an HDR post chain
// (bloom, ACES tone mapping, vignette, grain, a little chromatic aberration).
// The same file in every hand-written pack that has it
// (TestBuiltinSharedFilesAlike).
(function () {
"use strict";

function initGL(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is not available in this browser");
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("EXT_color_buffer_float is missing");
  gl.getExtension("OES_texture_float_linear");
  gl.getExtension("EXT_float_blend");
  return gl;
}

const VS = `#version 300 es
out vec2 uv;
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

function program(gl, fs, vs = VS) {
  const mk = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      console.error(log + "\n" + src.split("\n").map((l, i) => `${i + 1}: ${l}`).join("\n"));
      throw new Error("shader compile: " + log);
    }
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("program link: " + gl.getProgramInfoLog(p));
  const u = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    u[info.name.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

function texture(gl, w, h, { internal = gl.RGBA16F, format = gl.RGBA, type = gl.HALF_FLOAT, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE, wrapT = wrap, data = null } = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
  return tex;
}

function target(gl, w, h, opts = {}) {
  const tex = texture(gl, w, h, opts);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("framebuffer incomplete");
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fbo, w, h, free() { gl.deleteTexture(tex); gl.deleteFramebuffer(fbo); } };
}

/** A texture from an image or canvas, sRGB decoded by the sampler, mipmapped. */
function imageTexture(gl, img, { srgb = true, flip = true } = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
  gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const ext = gl.getExtension("EXT_texture_filter_anisotropic");
  if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return tex;
}

const draw = (gl) => gl.drawArrays(gl.TRIANGLES, 0, 3);

function bind(gl, unit, tex, loc) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  if (loc) gl.uniform1i(loc, unit);
}

const HEAD = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
`;

class Post {
  constructor(gl, levels = 6) {
    this.gl = gl; this.levels = levels; this.mips = []; this.scene = null;
    this.down = program(gl, HEAD + `uniform sampler2D T; uniform vec2 px; uniform float thr;
      void main(){
        vec3 c = (texture(T, uv + px * vec2(-1,-1)).rgb + texture(T, uv + px * vec2(1,-1)).rgb + texture(T, uv + px * vec2(-1,1)).rgb + texture(T, uv + px * vec2(1,1)).rgb) * 0.25;
        c = min(c, vec3(60.0));
        if (thr > 0.0) { float b = max(c.r, max(c.g, c.b)); c *= smoothstep(thr * 0.6, thr * 1.6, b); }
        o = vec4(c, 1.0);
      }`);
    this.up = program(gl, HEAD + `uniform sampler2D T; uniform vec2 px;
      void main(){
        vec3 c = texture(T, uv).rgb * 4.0;
        c += (texture(T, uv + px * vec2(-2,0)).rgb + texture(T, uv + px * vec2(2,0)).rgb + texture(T, uv + px * vec2(0,-2)).rgb + texture(T, uv + px * vec2(0,2)).rgb) * 2.0;
        c += texture(T, uv + px * vec2(-1,-1)).rgb + texture(T, uv + px * vec2(1,-1)).rgb + texture(T, uv + px * vec2(-1,1)).rgb + texture(T, uv + px * vec2(1,1)).rgb;
        o = vec4(c / 16.0, 1.0);
      }`);
    this.final = program(gl, HEAD + `uniform sampler2D S, B; uniform float exposure, bloom, time, grain, aberr, vig;
      vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + time * 7.13) * 43758.5453); }
      void main(){
        vec2 d = (uv - 0.5) * aberr;
        vec3 c = vec3(texture(S, uv - d).r, texture(S, uv).g, texture(S, uv + d).b);
        c += texture(B, uv).rgb * bloom;
        c *= exposure;
        float r = length(uv - 0.5);
        c *= mix(1.0, smoothstep(0.95, 0.25, r), vig);
        c = pow(aces(c), vec3(1.0 / 2.2));
        c += (h(gl_FragCoord.xy) - 0.5) * grain;
        o = vec4(c, 1.0);
      }`);
  }
  resize(w, h) {
    const gl = this.gl;
    this.scene?.free(); this.mips.forEach((m) => m.free());
    this.scene = target(gl, w, h);
    this.mips = [];
    for (let i = 0; i < this.levels; i++) {
      w = Math.max(2, w >> 1); h = Math.max(2, h >> 1);
      this.mips.push(target(gl, w, h));
    }
  }
  /** Bind the HDR scene target; draw the scene after this. */
  begin() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo); gl.viewport(0, 0, this.scene.w, this.scene.h); }
  end({ exposure = 1, bloom = 0.6, threshold = 1.0, time = 0, grain = 0.025, aberr = 0.0015, vig = 0.6 } = {}) {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.useProgram(this.down.p);
    let src = this.scene;
    this.mips.forEach((m, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo); gl.viewport(0, 0, m.w, m.h);
      bind(gl, 0, src.tex, this.down.u.T);
      gl.uniform2f(this.down.u.px, 0.5 / src.w, 0.5 / src.h);
      gl.uniform1f(this.down.u.thr, i === 0 ? threshold : 0);
      draw(gl); src = m;
    });
    gl.useProgram(this.up.p);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.mips.length - 1; i > 0; i--) {
      const dst = this.mips[i - 1], s = this.mips[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo); gl.viewport(0, 0, dst.w, dst.h);
      bind(gl, 0, s.tex, this.up.u.T);
      gl.uniform2f(this.up.u.px, 0.5 / s.w, 0.5 / s.h);
      draw(gl);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(this.final.p);
    bind(gl, 0, this.scene.tex, this.final.u.S); bind(gl, 1, this.mips[0].tex, this.final.u.B);
    gl.uniform1f(this.final.u.exposure, exposure); gl.uniform1f(this.final.u.bloom, bloom / this.mips.length * 2.0);
    gl.uniform1f(this.final.u.time, time % 100); gl.uniform1f(this.final.u.grain, grain); gl.uniform1f(this.final.u.aberr, aberr); gl.uniform1f(this.final.u.vig, vig);
    draw(gl);
  }
}

// Value noise and hashes for shaders that want them.
const NOISE = `
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1,0)), f.x), mix(hash21(i + vec2(0,1)), hash21(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

window.GLKit = { initGL, program, texture, target, imageTexture, draw, bind, Post, NOISE };
})();
