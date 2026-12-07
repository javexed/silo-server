import { PALETTE_COLORS } from "../kit/fullStyleParts";
import { SPECTRUM_BINS, type FlightFrame } from "./flythroughFlight";

// Flythrough on the graphics card: one fragment shader over one triangle,
// which walks a ray for each pixel down a tunnel and sums the light it comes
// by. The tunnel winds, its bore has three slow lobes, and its wall is
// raised into ribs by the spectrum: the low notes on one side, the high on
// the other. Nothing is lit by a lamp; the wall glows where the sound is, in
// the cover's colours, and a beat sends a ring of light ahead. The summed
// light is brought to the screen as Fluid's and the dots' is: its colour
// kept, its brightness bounded. The shader is written for this.

/** Steps a ray takes at most; one that has not met the wall by then ends in the dark far off. */
const STEPS = 48;
/** The brightest a place gets, of full; and how fast it gets there with the light summed. */
const LIGHT_CEILING = 0.8;
const LIGHT_GAIN = 1.1;

const VERTEX = `#version 300 es
void main() {
  // One triangle over the whole picture.
  gl_Position = vec4(float(gl_VertexID & 1) * 4.0 - 1.0, float(gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

// Every wave along the tunnel goes a whole number of times into 2000π
// (FLIGHT_LOOP): its numbers are thousandths.
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 u_size;
// How far down the tunnel, the roll, the beat as it dies away, the low end.
uniform vec4 u_flight;
// The middle and the top of the sound.
uniform vec2 u_sound;
uniform vec3 u_colors[${PALETTE_COLORS}];
uniform sampler2D u_spectrum;
out vec4 o_color;

const float PI = 3.14159265;

// The tunnel's middle at a depth.
vec2 middle(float z) {
  return vec2(
    sin(z * 0.19) * 1.7 + sin(z * 0.071) * 2.4,
    cos(z * 0.15) * 1.3 + sin(z * 0.053 + 1.7) * 1.7
  );
}

// How far inside the wall a place is; how loud its part of the wall is; where
// round the tunnel it lies; and where between two ribs, as a wave.
vec4 wall(vec3 p) {
  vec2 q = p.xy - middle(p.z);
  float angle = atan(q.y, q.x);
  // The low notes at one side, the high at the other, the same above as below.
  float heard = texture(u_spectrum, vec2(abs(angle) / PI, 0.5)).r;
  float wave = cos(p.z * 2.6);
  float rib = 0.5 + 0.5 * wave;
  rib *= rib;
  float bore = 2.0 + 0.24 * sin(angle * 3.0 + p.z * 0.31) + 0.12 * u_flight.w;
  return vec4(bore - heard * (0.18 + 0.82 * rib) * 0.75 - length(q), heard * rib, angle, wave);
}

// The cover's four colours in turn, going over into each other: each has a
// quarter of the round, as the cube of a wave.
vec3 colored(float turn) {
  vec2 round = 0.5 * vec2(cos(turn), sin(turn));
  vec4 weights = vec4(0.5 + round.x, 0.5 + round.y, 0.5 - round.x, 0.5 - round.y);
  weights *= weights * weights;
  return (u_colors[0] * weights.x + u_colors[1] * weights.y + u_colors[2] * weights.z + u_colors[3] * weights.w) /
    (weights.x + weights.y + weights.z + weights.w);
}

void main() {
  vec2 at = (gl_FragCoord.xy * 2.0 - u_size) / u_size.y;
  float way = u_flight.x;
  vec3 eye = vec3(middle(way), way);
  vec3 ahead = normalize(vec3(middle(way + 2.5), way + 2.5) - eye);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), ahead));
  vec3 up = cross(ahead, right);
  float c = cos(u_flight.y);
  float s = sin(u_flight.y);
  vec3 ray = normalize(ahead * 1.1 + right * (at.x * c - at.y * s) + up * (at.x * s + at.y * c));

  // The beat's ring runs ahead of the eye as the beat dies away.
  float ringAt = 1.5 + (1.0 - u_flight.z) * 15.0;
  vec3 light = vec3(0.0);
  float far = 0.06;
  for (int i = 0; i < ${STEPS}; i++) {
    vec3 p = eye + ray * far;
    vec4 w = wall(p);
    float inside = max(w.x, 0.0);
    float stride = max(0.035, inside * 0.55);
    float deep = p.z - way;
    float rib = smoothstep(0.86, 1.0, w.w);
    float line = smoothstep(0.93, 1.0, cos(w.z * 12.0));
    float ring = u_flight.z * exp(-abs(deep - ringAt) * 1.1);
    float lit = 0.035 + 0.32 * rib + 0.1 * line * (0.4 + u_sound.y) + 1.5 * w.y + 1.1 * ring;
    // Light gathers near the wall, and less of it comes back from far off.
    float fog = exp(-far * 0.06);
    vec3 color = colored(p.z * 0.11 + w.z + 0.6 * u_sound.x);
    if (w.x < 0.004) {
      light += color * lit * fog * 2.2;
      break;
    }
    light += color * lit * fog * exp(-inside * 9.0) * stride * 1.6;
    far += stride;
  }

  float most = max(light.r, max(light.g, light.b));
  vec3 hue = light / max(most, 0.0001);
  float grey = dot(hue, vec3(0.299, 0.587, 0.114));
  hue = clamp(mix(vec3(grey), hue, 1.25), 0.0, 1.0);
  float colour = 1.0 - min(hue.r, min(hue.g, hue.b)) / max(max(hue.r, max(hue.g, hue.b)), 0.0001);
  float lit = ${LIGHT_CEILING.toFixed(3)} * (1.0 - exp(-most * ${LIGHT_GAIN.toFixed(3)})) * (0.45 + 0.55 * colour);
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  o_color = vec4(hue * lit + (grain - 0.5) / 255.0, 1.0);
}`;

/** The flight on a canvas. */
export interface Flythrough {
  /** Draws a frame: the cover's colours ({@link fillPalette}, three numbers each) and the spectrum's bins. */
  draw(flight: FlightFrame, colors: Float32Array, spectrum: Uint8Array): void;
  /** Waits until the card has drawn what it was given. */
  finish(): void;
  dispose(): void;
}

/** The flight on a canvas whose size is set, or null where WebGL 2 or the shader is not to be had. */
export function createFlythrough(canvas: HTMLCanvasElement): Flythrough | null {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!gl) return null;
  const shader = (type: number, source: string) => {
    const made = gl.createShader(type);
    if (!made) return null;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return made;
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
  const array = gl.createVertexArray();
  gl.bindVertexArray(array);

  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.R8,
    SPECTRUM_BINS,
    1,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    new Uint8Array(SPECTRUM_BINS),
  );
  gl.uniform1i(gl.getUniformLocation(program, "u_spectrum"), 0);
  const size = gl.getUniformLocation(program, "u_size");
  const flown = gl.getUniformLocation(program, "u_flight");
  const sound = gl.getUniformLocation(program, "u_sound");
  const palette = gl.getUniformLocation(program, "u_colors");
  const pixel = new Uint8Array(4);

  return {
    draw(flight, colors, spectrum) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        SPECTRUM_BINS,
        1,
        gl.RED,
        gl.UNSIGNED_BYTE,
        spectrum,
      );
      gl.uniform2f(size, canvas.width, canvas.height);
      gl.uniform4f(flown, flight.way, flight.roll, flight.pulse, flight.bass);
      gl.uniform2f(sound, flight.middle, flight.top);
      gl.uniform3fv(palette, colors);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    finish() {
      // Reading a pixel back waits for the card, which finish() alone does not everywhere.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    },
    dispose() {
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      gl.deleteVertexArray(array);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
