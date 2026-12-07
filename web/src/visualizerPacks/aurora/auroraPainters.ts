import type { Rgb } from "../kit/colors";

// Aurora: a few large, soft blobs in the cover's colours that wander slowly
// over the whole view and swell a little with the music. It is drawn by a
// fragment shader where the browser has WebGL, and else as a handful of
// radial gradients; either way on a small canvas that the browser stretches,
// which costs nothing to see in a picture without edges.

export const AURORA_BLOBS = 5;
/** The canvases: the shader's, and the smaller one of the gradients. */
export const AURORA_GL_SIZE = { width: 256, height: 144 };
export const AURORA_2D_SIZE = { width: 160, height: 90 };

export interface AuroraBlob {
  /** The middle, 0 to 1 of the width and of the height. */
  x: number;
  y: number;
  /** The radius, in heights. */
  radius: number;
}

/**
 * Where the blobs are `seconds` into their wandering, `swell` (0 to 1) being
 * how much the music has them swollen. Each goes round on two slow sines of
 * its own, a turn taking from one to three minutes.
 */
export function auroraBlobs(seconds: number, swell: number, into: AuroraBlob[]): AuroraBlob[] {
  for (let blob = 0; blob < AURORA_BLOBS; blob++) {
    const turn = seconds * (0.035 + blob * 0.011);
    const place = (into[blob] ??= { x: 0, y: 0, radius: 0 });
    place.x = 0.5 + 0.4 * Math.sin(turn * 1.3 + blob * 2.4) * Math.cos(turn * 0.7 + blob);
    place.y = 0.5 + 0.36 * Math.cos(turn + blob * 1.7);
    place.radius =
      (0.44 + 0.07 * Math.sin(turn * 2.1 + blob * 0.9)) * (1 + 0.2 * swell) * (1 - blob * 0.04);
  }
  return into;
}

/** Below this a colour counts as grey; a cover of nothing else gets the night colours. */
const GREY = 0.18;
const NIGHT: readonly Rgb[] = [
  [38, 66, 150],
  [22, 112, 124],
  [92, 52, 146],
];

/**
 * The cover's colours for a whole screen of them. The cover's colours are
 * raised to draw lines with on black, which by the square metre is near
 * white, so each is made stronger and brought down to a brightness that
 * goes with how much colour it has: a strong colour at two thirds, a grey at
 * a third. A cover of greys alone, or no cover, gets deep blues and violet.
 */
export function auroraColors(colors: readonly Rgb[]): Rgb[] {
  const saturation = (color: Rgb) => {
    const top = Math.max(...color);
    return top > 0 ? (top - Math.min(...color)) / top : 0;
  };
  if (colors.length === 0 || colors.every((color) => saturation(color) < GREY)) return [...NIGHT];
  return colors.map((color) => {
    const grey = (color[0] + color[1] + color[2]) / 3;
    const strong = color.map((value) => Math.max(0, grey + (value - grey) * 1.6));
    const top = Math.max(...strong);
    if (top === 0) return [0, 0, 0];
    const bright = 85 + 85 * Math.min(1, saturation(color) * 1.4);
    return [
      (strong[0]! / top) * bright,
      (strong[1]! / top) * bright,
      (strong[2]! / top) * bright,
    ] as Rgb;
  });
}

export type AuroraPainter = (seconds: number, swell: number, colors: readonly Rgb[]) => void;

/** How fast the light grows with the blobs' weight, at rest and with the music at its loudest. */
const GAIN = 0.7;
const GAIN_SWELL = 0.5;
/** The share of its light the picture has where no blob is near. */
const FLOOR = 0.1;

const VERTEX = `
attribute vec2 a_corner;
varying vec2 v_at;
void main() {
  v_at = a_corner * 0.5 + 0.5;
  gl_Position = vec4(a_corner, 0.0, 1.0);
}`;

// Each blob weighs in with its colour, falling off as a bell from its middle.
// Where blobs meet, the colour is their mix and not their sum, so nothing
// burns out to white; how much light there is grows with their weight, from a
// little everywhere. A grain of noise a step of colour deep hides the bands a
// slow gradient shows.
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_at;
uniform float u_aspect;
uniform float u_gain;
uniform vec3 u_blobs[${AURORA_BLOBS}];
uniform vec3 u_colors[${AURORA_BLOBS}];
void main() {
  vec2 at = vec2(v_at.x * u_aspect, v_at.y);
  vec3 mixed = vec3(0.0);
  float weight = 0.0;
  for (int blob = 0; blob < ${AURORA_BLOBS}; blob++) {
    vec2 from = at - vec2(u_blobs[blob].x * u_aspect, u_blobs[blob].y);
    float radius = u_blobs[blob].z;
    float bell = exp(-dot(from, from) / (radius * radius));
    mixed += u_colors[blob] * bell;
    weight += bell;
  }
  vec3 color = (mixed / max(weight, 0.0001)) * (${FLOOR} + ${1 - FLOOR} * (1.0 - exp(-weight * u_gain)));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor = vec4(color + (grain - 0.5) / 255.0, 1.0);
}`;

/** The shader; null where there is no WebGL or the program does not build. */
export function auroraGlPainter(canvas: HTMLCanvasElement): AuroraPainter | null {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false });
  if (!gl) return null;
  const shader = (kind: number, source: string) => {
    const made = gl.createShader(kind);
    if (!made) return null;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return gl.getShaderParameter(made, gl.COMPILE_STATUS) ? made : null;
  };
  const vertex = shader(gl.VERTEX_SHADER, VERTEX);
  const fragment = shader(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "a_corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1f(gl.getUniformLocation(program, "u_aspect"), canvas.width / canvas.height);
  const gain = gl.getUniformLocation(program, "u_gain");
  const blobsAt = gl.getUniformLocation(program, "u_blobs");
  const colorsAt = gl.getUniformLocation(program, "u_colors");
  const blobs: AuroraBlob[] = [];
  const places = new Float32Array(AURORA_BLOBS * 3);
  const tints = new Float32Array(AURORA_BLOBS * 3);
  return (seconds, swell, colors) => {
    auroraBlobs(seconds, swell, blobs);
    for (let blob = 0; blob < AURORA_BLOBS; blob++) {
      const { x, y, radius } = blobs[blob]!;
      places.set([x, y, radius], blob * 3);
      const color = colors[blob % colors.length]!;
      tints.set([color[0] / 255, color[1] / 255, color[2] / 255], blob * 3);
    }
    gl.uniform3fv(blobsAt, places);
    gl.uniform3fv(colorsAt, tints);
    gl.uniform1f(gain, GAIN + GAIN_SWELL * swell);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
}

/** The same picture, near enough, from radial gradients laid one over the other. */
export function aurora2dPainter(canvas: HTMLCanvasElement): AuroraPainter | null {
  const draw = canvas.getContext("2d");
  if (!draw) return null;
  const blobs: AuroraBlob[] = [];
  return (seconds, swell, colors) => {
    const { width, height } = canvas;
    auroraBlobs(seconds, swell, blobs);
    draw.fillStyle = "#000";
    draw.fillRect(0, 0, width, height);
    const strength = Math.min(1, GAIN + GAIN_SWELL * swell) * 0.8;
    for (let blob = 0; blob < AURORA_BLOBS; blob++) {
      const { x, y, radius } = blobs[blob]!;
      const [r, g, b] = colors[blob % colors.length]!;
      // A bell's worth of light falls within twice its radius.
      const reach = radius * height * 2;
      const glow = draw.createRadialGradient(
        x * width,
        y * height,
        0,
        x * width,
        y * height,
        reach,
      );
      glow.addColorStop(0, `rgb(${r} ${g} ${b} / ${strength.toFixed(3)})`);
      glow.addColorStop(0.45, `rgb(${r} ${g} ${b} / ${(strength * 0.45).toFixed(3)})`);
      glow.addColorStop(1, `rgb(${r} ${g} ${b} / 0)`);
      draw.fillStyle = glow;
      draw.fillRect(0, 0, width, height);
    }
  };
}
