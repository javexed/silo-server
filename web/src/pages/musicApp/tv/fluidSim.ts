// The fluid of the Fluid style: ink in water, on WebGL 2.
//
// The simulation (the shaders and the order of its passes: curl, vorticity,
// divergence, pressure, gradient subtraction, advection) is taken from
// WebGL-Fluid-Simulation by Pavel Dobryakov,
// https://github.com/PavelDoGreat/WebGL-Fluid-Simulation, under the MIT
// License:
//
//   Copyright (c) 2017 Pavel Dobryakov
//
//   Permission is hereby granted, free of charge, to any person obtaining a copy
//   of this software and associated documentation files (the "Software"), to deal
//   in the Software without restriction, including without limitation the rights
//   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//   copies of the Software, and to permit persons to whom the Software is
//   furnished to do so, subject to the following conditions:
//
//   The above copyright notice and this permission notice shall be included in all
//   copies or substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//   SOFTWARE.
//
// Left out are what a visualizer has no use for: the pointer, the settings
// panel, bloom, sun rays, the screenshot, WebGL 1. What draws the dye to the
// screen is this file's own: the dye is summed light, and a screen full of it
// would burn out to white, so its colour is kept and its light bounded.

/** How finely the fluid is worked out: the lines of its velocity and of its dye, and the pressure's passes. */
export interface FluidQuality {
  sim: number;
  dye: number;
  pressureIterations: number;
}

/** The qualities there are, the best first: the watch over the frames goes down them. */
export const FLUID_LEVELS = 3;
/** The picture has this many lines at most, and the dye, which is soft, fewer. */
export const FLUID_MAX_LINES = 2160;
const DYE_MAX_LINES = 1440;

/** The quality of a level, for a picture of so many lines. */
export function fluidQuality(level: number, lines: number): FluidQuality {
  const dye = Math.min(DYE_MAX_LINES, Math.max(720, lines));
  if (level <= 0) return { sim: 256, dye, pressureIterations: 20 };
  if (level === 1) return { sim: 192, dye: Math.round(dye * 0.7), pressureIterations: 16 };
  return { sim: 128, dye: Math.round(dye * 0.5), pressureIterations: 12 };
}

/** The canvas for a screen, or a box on one, of this size in its own pixels. */
export function fluidCanvasSize(width: number, height: number): { width: number; height: number } {
  const lines = Math.max(180, Math.min(FLUID_MAX_LINES, Math.round(height)));
  const aspect = height > 0 ? width / height : 16 / 9;
  return { width: Math.round(lines * aspect), height: lines };
}

// Slow ink: the dye stays for some seconds, long enough to drift and short
// enough for new ink to show against it, and the water comes to rest within
// a second or so: a push is an event, and what is left is a slow drift.
/** How fast the dye fades and the water slows, a second. */
const DENSITY_DISSIPATION = 0.5;
const VELOCITY_DISSIPATION = 1.3;
/** How much of the last frame's pressure the next starts from. */
const PRESSURE = 0.8;
/** How strongly the whirls are kept up. */
const CURL = 7;
/** The light of the brightest dye, of full white, and how fast the light grows with the dye. */
const LIGHT_CEILING = 0.72;
const LIGHT_GAIN = 2.6;
/** How much brighter the ink is at the height of a beat's glow: a third, so the brightest is still a colour. */
const GLOW_LIGHT = 0.32;

const BASE_VERTEX = `
precision highp float;
attribute vec2 aPosition;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform vec2 texelSize;
void main () {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const COPY = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
uniform sampler2D uTexture;
void main () {
  gl_FragColor = texture2D(uTexture, vUv);
}`;

const CLEAR = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
uniform sampler2D uTexture;
uniform float value;
void main () {
  gl_FragColor = value * texture2D(uTexture, vUv);
}`;

const SPLAT = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D uTarget;
uniform float aspectRatio;
uniform vec3 color;
uniform vec2 point;
uniform float radius;
void main () {
  vec2 p = vUv - point.xy;
  p.x *= aspectRatio;
  vec3 splat = exp(-dot(p, p) / radius) * color;
  vec3 base = texture2D(uTarget, vUv).xyz;
  gl_FragColor = vec4(base + splat, 1.0);
}`;

const ADVECTION = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform float dt;
uniform float dissipation;
void main () {
  vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
  vec4 result = texture2D(uSource, coord);
  float decay = 1.0 + dissipation * dt;
  gl_FragColor = result / decay;
}`;

const DIVERGENCE = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uVelocity, vL).x;
  float R = texture2D(uVelocity, vR).x;
  float T = texture2D(uVelocity, vT).y;
  float B = texture2D(uVelocity, vB).y;
  vec2 C = texture2D(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; }
  if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; }
  if (vB.y < 0.0) { B = -C.y; }
  float div = 0.5 * (R - L + T - B);
  gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
}`;

const CURL_SOURCE = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uVelocity, vL).y;
  float R = texture2D(uVelocity, vR).y;
  float T = texture2D(uVelocity, vT).x;
  float B = texture2D(uVelocity, vB).x;
  float vorticity = R - L - T + B;
  gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
}`;

const VORTICITY = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float curl;
uniform float dt;
void main () {
  float L = texture2D(uCurl, vL).x;
  float R = texture2D(uCurl, vR).x;
  float T = texture2D(uCurl, vT).x;
  float B = texture2D(uCurl, vB).x;
  float C = texture2D(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 velocity = texture2D(uVelocity, vUv).xy;
  velocity += force * dt;
  velocity = min(max(velocity, -1000.0), 1000.0);
  gl_FragColor = vec4(velocity, 0.0, 1.0);
}`;

const PRESSURE_SOURCE = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
void main () {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  float divergence = texture2D(uDivergence, vUv).x;
  float pressure = (L + R + B + T - divergence) * 0.25;
  gl_FragColor = vec4(pressure, 0.0, 0.0, 1.0);
}`;

const GRADIENT_SUBTRACT = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  vec2 velocity = texture2D(uVelocity, vUv).xy;
  velocity.xy -= vec2(R - L, T - B);
  gl_FragColor = vec4(velocity, 0.0, 1.0);
}`;

// The dye on the screen. The shading by the dye's slope is the original's.
// Then the dye's colour is kept, a little stronger, and its light bounded: it
// grows with the dye towards a ceiling under white, so that where much ink
// has run together the picture is deep in colour and not burnt out, and
// where inks have mixed to no colour at all it is held to half of that. A grain
// of noise a step of colour deep hides the bands of a slow gradient.
const DISPLAY = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uTexture;
uniform vec2 texelSize;
uniform float glow;
void main () {
  vec3 c = max(texture2D(uTexture, vUv).rgb, vec3(0.0));
  vec3 lc = texture2D(uTexture, vL).rgb;
  vec3 rc = texture2D(uTexture, vR).rgb;
  vec3 tc = texture2D(uTexture, vT).rgb;
  vec3 bc = texture2D(uTexture, vB).rgb;
  float dx = length(rc) - length(lc);
  float dy = length(tc) - length(bc);
  vec3 n = normalize(vec3(dx, dy, length(texelSize)));
  float diffuse = clamp(n.z + 0.7, 0.7, 1.0);
  float top = max(c.r, max(c.g, c.b));
  vec3 hue = c / max(top, 0.0001);
  float grey = dot(hue, vec3(0.299, 0.587, 0.114));
  hue = clamp(mix(vec3(grey), hue, 1.25), 0.0, 1.0);
  float colour = 1.0 - min(hue.r, min(hue.g, hue.b)) / max(max(hue.r, max(hue.g, hue.b)), 0.0001);
  float light = ${LIGHT_CEILING.toFixed(3)} * (1.0 - exp(-top * ${LIGHT_GAIN.toFixed(3)})) * diffuse * (0.45 + 0.55 * colour) * (1.0 + ${GLOW_LIGHT.toFixed(3)} * glow);
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor = vec4(hue * light + (grain - 0.5) / 255.0, 1.0);
}`;

interface Target {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
}

interface DoubleTarget {
  read: Target;
  write: Target;
}

interface Format {
  internalFormat: number;
  format: number;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;

interface Program {
  program: WebGLProgram;
  uniforms: Uniforms;
}

export interface FluidSim {
  /**
   * Ink and a push at a place: `x` and `y` from 0 to 1, from the left and
   * from the bottom; the push in heights of the picture a second; the ink as
   * light to add; the radius as a share of the picture's height, squared.
   */
  splat(
    x: number,
    y: number,
    dx: number,
    dy: number,
    color: readonly [number, number, number],
    radius: number,
  ): void;
  /** The fluid `dt` seconds on. */
  step(dt: number): void;
  /** The dye, onto the canvas; `glow` (0 to 1) is a beat's, which brightens the ink for a moment. */
  render(glow?: number): void;
  /** Waits until what was drawn is drawn: for timing a frame. */
  finish(): void;
  /** Another quality; what is in the fluid stays. */
  setQuality(quality: FluidQuality): void;
  /** The size of the velocity and of the dye, for whoever looks. */
  sizes(): { sim: [number, number]; dye: [number, number] };
  dispose(): void;
}

/** A fluid on the canvas; null where it cannot be drawn. The canvas's size is the picture's. */
export function createFluidSim(canvas: HTMLCanvasElement, quality: FluidQuality): FluidSim | null {
  const context = canvas.getContext("webgl2", {
    alpha: false,
    depth: false,
    stencil: false,
    antialias: false,
    preserveDrawingBuffer: false,
    powerPreference: "high-performance",
  });
  if (!context) return null;
  const gl: WebGL2RenderingContext = context;
  // Drawing into half-float textures is one of two extensions; without either there is no fluid.
  if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float"))
    return null;

  const drawable = (internalFormat: number, format: number): boolean => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, gl.HALF_FLOAT, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(texture);
    return complete;
  };
  const formatOf = (candidates: readonly Format[]): Format | null =>
    candidates.find(({ internalFormat, format }) => drawable(internalFormat, format)) ?? null;
  const rgba: Format = { internalFormat: gl.RGBA16F, format: gl.RGBA };
  const rg: Format = { internalFormat: gl.RG16F, format: gl.RG };
  const r: Format = { internalFormat: gl.R16F, format: gl.RED };
  const formats = {
    rgba: formatOf([rgba]),
    rg: formatOf([rg, rgba]),
    r: formatOf([r, rg, rgba]),
  };
  if (!formats.rgba || !formats.rg || !formats.r) return null;
  const { rgba: dyeFormat, rg: velocityFormat, r: scalarFormat } = formats;

  const shader = (kind: number, source: string): WebGLShader | null => {
    const made = gl.createShader(kind);
    if (!made) return null;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return gl.getShaderParameter(made, gl.COMPILE_STATUS) ? made : null;
  };
  const vertex = shader(gl.VERTEX_SHADER, BASE_VERTEX);
  const program = (source: string): Program | null => {
    const fragment = shader(gl.FRAGMENT_SHADER, source);
    const made = gl.createProgram();
    if (!vertex || !fragment || !made) return null;
    gl.attachShader(made, vertex);
    gl.attachShader(made, fragment);
    gl.bindAttribLocation(made, 0, "aPosition");
    gl.linkProgram(made);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) return null;
    const uniforms: Uniforms = {};
    const count = gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS) as number;
    for (let index = 0; index < count; index++) {
      const name = gl.getActiveUniform(made, index)?.name;
      if (name) uniforms[name] = gl.getUniformLocation(made, name);
    }
    return { program: made, uniforms };
  };
  const programs = {
    copy: program(COPY),
    clear: program(CLEAR),
    splat: program(SPLAT),
    advection: program(ADVECTION),
    divergence: program(DIVERGENCE),
    curl: program(CURL_SOURCE),
    vorticity: program(VORTICITY),
    pressure: program(PRESSURE_SOURCE),
    gradientSubtract: program(GRADIENT_SUBTRACT),
    display: program(DISPLAY),
  };
  if (Object.values(programs).some((made) => made === null)) return null;
  const copy = programs.copy!;
  const clear = programs.clear!;
  const splatProgram = programs.splat!;
  const advection = programs.advection!;
  const divergenceProgram = programs.divergence!;
  const curlProgram = programs.curl!;
  const vorticity = programs.vorticity!;
  const pressureProgram = programs.pressure!;
  const gradientSubtract = programs.gradientSubtract!;
  const display = programs.display!;

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 1);

  const blit = (target: Target | null) => {
    if (target) {
      gl.viewport(0, 0, target.width, target.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    } else {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  };
  const attach = (target: Target, unit: number): number => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    return unit;
  };

  const createTarget = (width: number, height: number, format: Format, filter: number): Target => {
    gl.activeTexture(gl.TEXTURE0);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      format.internalFormat,
      width,
      height,
      0,
      format.format,
      gl.HALF_FLOAT,
      null,
    );
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, fbo, width, height };
  };
  const release = (target: Target) => {
    gl.deleteFramebuffer(target.fbo);
    gl.deleteTexture(target.texture);
  };
  const createDouble = (
    width: number,
    height: number,
    format: Format,
    filter: number,
  ): DoubleTarget => ({
    read: createTarget(width, height, format, filter),
    write: createTarget(width, height, format, filter),
  });
  const swap = (target: DoubleTarget) => {
    [target.read, target.write] = [target.write, target.read];
  };
  /** The same field at another size, with what was in it. */
  const resized = (
    target: DoubleTarget,
    width: number,
    height: number,
    format: Format,
  ): DoubleTarget => {
    if (target.read.width === width && target.read.height === height) return target;
    const next = createDouble(width, height, format, gl.LINEAR);
    gl.useProgram(copy.program);
    gl.uniform1i(copy.uniforms.uTexture!, attach(target.read, 0));
    blit(next.read);
    release(target.read);
    release(target.write);
    return next;
  };

  /** A field of `lines` lines, as wide as the picture is. */
  const sized = (lines: number): [number, number] => {
    const aspect = gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight);
    return aspect >= 1
      ? [Math.round(lines * aspect), Math.round(lines)]
      : [Math.round(lines), Math.round(lines / aspect)];
  };

  let iterations = quality.pressureIterations;
  let [simWidth, simHeight] = sized(quality.sim);
  let [dyeWidth, dyeHeight] = sized(quality.dye);
  let dye = createDouble(dyeWidth, dyeHeight, dyeFormat, gl.LINEAR);
  let velocity = createDouble(simWidth, simHeight, velocityFormat, gl.LINEAR);
  let divergence = createTarget(simWidth, simHeight, scalarFormat, gl.NEAREST);
  let curl = createTarget(simWidth, simHeight, scalarFormat, gl.NEAREST);
  let pressure = createDouble(simWidth, simHeight, scalarFormat, gl.NEAREST);

  return {
    splat(x, y, dx, dy, color, radius) {
      const aspect = gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight);
      gl.useProgram(splatProgram.program);
      gl.uniform1i(splatProgram.uniforms.uTarget!, attach(velocity.read, 0));
      gl.uniform1f(splatProgram.uniforms.aspectRatio!, aspect);
      gl.uniform2f(splatProgram.uniforms.point!, x, y);
      // The velocity is kept in cells a second.
      gl.uniform3f(splatProgram.uniforms.color!, dx * simHeight, dy * simHeight, 0);
      gl.uniform1f(splatProgram.uniforms.radius!, radius);
      blit(velocity.write);
      swap(velocity);
      gl.uniform1i(splatProgram.uniforms.uTarget!, attach(dye.read, 0));
      gl.uniform3f(splatProgram.uniforms.color!, color[0], color[1], color[2]);
      blit(dye.write);
      swap(dye);
    },
    step(dt) {
      const texelX = 1 / simWidth;
      const texelY = 1 / simHeight;

      gl.useProgram(curlProgram.program);
      gl.uniform2f(curlProgram.uniforms.texelSize!, texelX, texelY);
      gl.uniform1i(curlProgram.uniforms.uVelocity!, attach(velocity.read, 0));
      blit(curl);

      gl.useProgram(vorticity.program);
      gl.uniform2f(vorticity.uniforms.texelSize!, texelX, texelY);
      gl.uniform1i(vorticity.uniforms.uVelocity!, attach(velocity.read, 0));
      gl.uniform1i(vorticity.uniforms.uCurl!, attach(curl, 1));
      gl.uniform1f(vorticity.uniforms.curl!, CURL);
      gl.uniform1f(vorticity.uniforms.dt!, dt);
      blit(velocity.write);
      swap(velocity);

      gl.useProgram(divergenceProgram.program);
      gl.uniform2f(divergenceProgram.uniforms.texelSize!, texelX, texelY);
      gl.uniform1i(divergenceProgram.uniforms.uVelocity!, attach(velocity.read, 0));
      blit(divergence);

      gl.useProgram(clear.program);
      gl.uniform1i(clear.uniforms.uTexture!, attach(pressure.read, 0));
      gl.uniform1f(clear.uniforms.value!, PRESSURE);
      blit(pressure.write);
      swap(pressure);

      gl.useProgram(pressureProgram.program);
      gl.uniform2f(pressureProgram.uniforms.texelSize!, texelX, texelY);
      gl.uniform1i(pressureProgram.uniforms.uDivergence!, attach(divergence, 0));
      for (let pass = 0; pass < iterations; pass++) {
        gl.uniform1i(pressureProgram.uniforms.uPressure!, attach(pressure.read, 1));
        blit(pressure.write);
        swap(pressure);
      }

      gl.useProgram(gradientSubtract.program);
      gl.uniform2f(gradientSubtract.uniforms.texelSize!, texelX, texelY);
      gl.uniform1i(gradientSubtract.uniforms.uPressure!, attach(pressure.read, 0));
      gl.uniform1i(gradientSubtract.uniforms.uVelocity!, attach(velocity.read, 1));
      blit(velocity.write);
      swap(velocity);

      gl.useProgram(advection.program);
      gl.uniform2f(advection.uniforms.texelSize!, texelX, texelY);
      const moved = attach(velocity.read, 0);
      gl.uniform1i(advection.uniforms.uVelocity!, moved);
      gl.uniform1i(advection.uniforms.uSource!, moved);
      gl.uniform1f(advection.uniforms.dt!, dt);
      gl.uniform1f(advection.uniforms.dissipation!, VELOCITY_DISSIPATION);
      blit(velocity.write);
      swap(velocity);

      gl.uniform1i(advection.uniforms.uVelocity!, attach(velocity.read, 0));
      gl.uniform1i(advection.uniforms.uSource!, attach(dye.read, 1));
      gl.uniform1f(advection.uniforms.dissipation!, DENSITY_DISSIPATION);
      blit(dye.write);
      swap(dye);
    },
    render(glow = 0) {
      gl.useProgram(display.program);
      gl.uniform1f(display.uniforms.glow!, glow);
      gl.uniform2f(
        display.uniforms.texelSize!,
        1 / gl.drawingBufferWidth,
        1 / gl.drawingBufferHeight,
      );
      gl.uniform1i(display.uniforms.uTexture!, attach(dye.read, 0));
      blit(null);
    },
    finish() {
      // Reading a pixel back waits for everything asked for before it.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    },
    setQuality(next) {
      iterations = next.pressureIterations;
      [simWidth, simHeight] = sized(next.sim);
      [dyeWidth, dyeHeight] = sized(next.dye);
      dye = resized(dye, dyeWidth, dyeHeight, dyeFormat);
      velocity = resized(velocity, simWidth, simHeight, velocityFormat);
      if (divergence.width !== simWidth || divergence.height !== simHeight) {
        for (const target of [divergence, curl, pressure.read, pressure.write]) release(target);
        divergence = createTarget(simWidth, simHeight, scalarFormat, gl.NEAREST);
        curl = createTarget(simWidth, simHeight, scalarFormat, gl.NEAREST);
        pressure = createDouble(simWidth, simHeight, scalarFormat, gl.NEAREST);
      }
    },
    sizes: () => ({ sim: [simWidth, simHeight], dye: [dyeWidth, dyeHeight] }),
    dispose() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/** Frames drawn before the timed ones: the shaders are built and the textures made in them. */
const WARM_UP_FRAMES = 20;
/** The fluid is timed for this long, or this many frames. */
const TIMED_MS = 1500;
const TIMED_FRAMES = 120;
/**
 * When the frames after the first two, which build the shaders, each take
 * this long there is nothing more to learn: those few are the answer.
 */
const HOPELESS_MS = 60;
const HOPELESS_FROM = 2;
const HOPELESS_FRAMES = 6;

/**
 * Draws the fluid at its best quality for a screen of this size, on a canvas
 * that is not on the page, and says how long each frame took from asking to
 * drawn: one frame in each of the page's own, so that the page goes on. No
 * times where the fluid cannot be drawn.
 */
export function timeFluidFrames(screen: { width: number; height: number }): Promise<number[]> {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, fluidCanvasSize(screen.width, screen.height));
  const sim = createFluidSim(canvas, fluidQuality(0, canvas.height));
  if (!sim) return Promise.resolve([]);
  return new Promise((resolve) => {
    const early: number[] = [];
    const times: number[] = [];
    let frames = 0;
    let since = 0;
    let lost = false;
    canvas.addEventListener("webglcontextlost", () => {
      lost = true;
    });
    const done = (measured: number[]) => {
      sim.dispose();
      resolve(lost ? [] : measured);
    };
    const frame = () => {
      if (lost) return done([]);
      const from = performance.now();
      if (frames === WARM_UP_FRAMES) since = from;
      // Ink goes in all the time, as much as loud music puts in: four places that go round.
      const turn = frames * 0.21;
      for (let place = 0; place < 4; place++) {
        const angle = turn + (place * Math.PI) / 2;
        sim.splat(
          0.5 + 0.3 * Math.cos(angle),
          0.5 + 0.3 * Math.sin(angle * 1.3),
          -Math.sin(angle) * 0.02,
          Math.cos(angle) * 0.02,
          place % 2 === 0 ? [0.012, 0.003, 0.02] : [0.002, 0.014, 0.016],
          0.004,
        );
      }
      sim.step(1 / 60);
      sim.render();
      sim.finish();
      const took = performance.now() - from;
      frames += 1;
      if (frames > WARM_UP_FRAMES) times.push(took);
      else if (frames > HOPELESS_FROM && early.push(took) === HOPELESS_FRAMES) {
        if (early.every((time) => time >= HOPELESS_MS)) return done(early);
      }
      if (times.length >= TIMED_FRAMES || (since > 0 && from - since >= TIMED_MS)) {
        return done(times);
      }
      window.requestAnimationFrame(frame);
    };
    window.requestAnimationFrame(frame);
  });
}
