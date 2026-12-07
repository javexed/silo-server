/// <reference types="@webgpu/types" />

import { PALETTE_COLORS } from "../kit/fullStyleParts";
import type { ParticleFrame } from "./particleField";

// Particles HD on the graphics card: up to a million dots, each moved by a
// compute shader and drawn as a small soft square of light. Every frame is
// three passes. The first moves the dots: each is pulled to its own place on
// a shape, carried by a flow that has no springs or drains (so the dots
// neither bunch up nor thin out in it), and pushed outwards by a beat. The
// second lets the light of the frames before fade a little and adds the
// dots' light to it, which gives each dot a short tail. The third brings
// that light to the screen, keeping its colour and bounding its brightness,
// so that a place where a hundred dots lie on each other is deep in colour
// and not white. The shaders are written for this; the technique, a buffer of
// particles that a compute pass writes and a render pass reads as instances,
// is the usual one in WebGPU.

/** A dot in the buffer: where it is and how fast it goes, then its speed of its own. */
const PARTICLE_BYTES = 32;
const WORKGROUP = 256;
/** The light of the frames before fades this fast, a second: a tail of about a tenth of one. */
const TAIL_FADE = 9;
/** The light a dot adds where a million are drawn sixty times a second; fewer dots are each brighter. */
const DOT_LIGHT = 0.075;
/** How much brighter the dots are at the height of a beat's glow: four times, under the same bound. */
const GLOW_LIGHT = 3;
/** A dot's radius in lines of a picture of 1080, at the middle of the shape, and the least it is drawn at. */
const DOT_RADIUS = 1.5;
const DOT_LEAST = 1.1;
/** The brightest a place gets, of full; and how fast it gets there with the light summed. */
const LIGHT_CEILING = 0.8;
const LIGHT_GAIN = 0.9;

const FRAME = /* wgsl */ `
struct Frame {
  // The flow's seconds, the step in seconds, how many dots, and 1 to place them anew.
  clock: vec4f,
  // The low end, the middle, the top, and the beat as it dies away.
  music: vec4f,
  // Width over height, the turn, a dot's radius and its least, in heights of the picture.
  view: vec4f,
  // The shape, the next, how far over, and the light of one dot.
  shape: vec4f,
  // How long ago the last beat fell, in seconds, and how strong it was.
  beat: vec4f,
  colors: array<vec4f, ${PALETTE_COLORS}>,
}
@group(0) @binding(0) var<uniform> frame: Frame;

// A number's bits well mixed: two rounds of multiply and shift, with the
// constants of Chris Wellons' "lowbias32" (public domain).
fn mixed(n: u32) -> u32 {
  var x = n;
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}
// From 0 to 1, the same for the same number.
fn unit(n: u32) -> f32 {
  return f32(mixed(n) >> 8u) / 16777216.0;
}
`;

const MOVE = /* wgsl */ `
${FRAME}
struct Particle {
  at: vec4f,
  going: vec4f,
}
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;

const TAU = 6.2831853;

// A dot's place on a shape, from three numbers of its own.
fn placed(kind: u32, u: f32, v: f32, w: f32, t: f32) -> vec3f {
  switch kind {
    case 0u: {
      // A shell.
      let y = 2.0 * v - 1.0;
      let r = sqrt(max(0.0, 1.0 - y * y));
      return vec3f(r * cos(TAU * u), y, r * sin(TAU * u)) * (0.96 + 0.1 * w);
    }
    case 1u: {
      // A ring.
      let tube = 0.36 * sqrt(w);
      let r = 1.15 + tube * cos(TAU * v);
      return vec3f(r * cos(TAU * u), tube * sin(TAU * v), r * sin(TAU * u));
    }
    case 2u: {
      // A knot of three loops.
      let a = TAU * u;
      let line = vec3f(sin(a) + 2.0 * sin(2.0 * a), cos(a) - 2.0 * cos(2.0 * a), -sin(3.0 * a));
      let tube = 0.17 * sqrt(w);
      return line * 0.43 + tube * vec3f(cos(TAU * v) * cos(a), sin(TAU * v), cos(TAU * v) * sin(a));
    }
    case 3u: {
      // A disc of three arms that wind.
      let r = 0.12 + 1.5 * sqrt(u);
      let arm = floor(v * 3.0);
      let across = fract(v * 3.0) - 0.5;
      let a = arm * TAU / 3.0 + r * 2.4 + across * (1.5 - 0.5 * r) + t * 0.05;
      return vec3f(r * cos(a), (w - 0.5) * 0.3 / (1.0 + r * r), r * sin(a));
    }
    default: {
      // A sheet with waves going through it.
      let x = (u - 0.5) * 3.4;
      let z = (v - 0.5) * 2.3;
      let y = 0.3 * sin(x * 2.1 + t * 0.6) * cos(z * 2.4 - t * 0.4) + (w - 0.5) * 0.05;
      return vec3f(x, y, z);
    }
  }
}

// A flow without springs or drains: none of its three parts changes along
// its own direction (the flow of Arnold, Beltrami and Childress).
fn flow(p: vec3f, t: f32) -> vec3f {
  return vec3f(
    sin(p.z + t) + cos(p.y - 0.7 * t),
    sin(p.x + 0.8 * t) + cos(p.z + 0.3 * t),
    sin(p.y - 0.5 * t) + cos(p.x + 0.6 * t),
  );
}

@compute @workgroup_size(${WORKGROUP})
fn advance(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x;
  if (index >= u32(frame.clock.z)) {
    return;
  }
  let u = unit(index * 3u + 1u);
  let v = unit(index * 3u + 2u);
  let w = unit(index * 3u + 3u);
  let t = frame.clock.x;
  let dt = frame.clock.y;
  // The low end swells the shape.
  let swell = 1.0 + 0.16 * frame.music.x;
  let home = swell * mix(
    placed(u32(frame.shape.x), u, v, w, t),
    placed(u32(frame.shape.y), u, v, w, t),
    frame.shape.z,
  );
  var at = particles[index].at.xyz;
  var going = particles[index].going.xyz;
  if (frame.clock.w > 0.5) {
    // Placed anew: about its place, to gather.
    at = home * (0.3 + 1.4 * w) + (vec3f(u, v, w) - 0.5) * 0.6;
    going = vec3f(0.0);
  }
  let pull = (home - at) * 2.6;
  // A beat: a puff outwards, each dot by its own measure. (Its wave is drawn, not moved: see the dots.)
  let away = at / max(length(at), 0.05);
  let puff = away * frame.music.w * (0.15 + 0.8 * w * w);
  going = (going + (pull + puff) * dt) * exp(-2.2 * dt);
  // The middle of the sound stirs the wide flow, the top the fine one.
  let drift =
    flow(at * 1.3, t) * (0.05 + 0.3 * frame.music.y) +
    flow(at.zxy * 3.1 + 1.7, t * 1.6) * (0.02 + 0.17 * frame.music.z);
  at += (going + drift) * dt;
  particles[index].at = vec4f(at, length(going + drift));
  particles[index].going = vec4f(going, 0.0);
}
`;

const DOTS = /* wgsl */ `
${FRAME}
// A beat's wave: how fast it runs out, in the shape's radii a second, about;
// how thick it is; how fast it weakens, a second; how far it lifts a dot;
// and how much brighter a dot in it is.
const WAVE_SPEED = 10.0;
const WAVE_WIDTH = 0.34;
const WAVE_FALL = 4.0;
const WAVE_LIFT = 0.45;
const WAVE_LIGHT = 4.0;

struct Dot {
  @builtin(position) at: vec4f,
  @location(0) corner: vec2f,
  @location(1) light: vec3f,
}

@vertex
fn dot_at(
  @builtin(vertex_index) corner_index: u32,
  @builtin(instance_index) index: u32,
  @location(0) placed: vec4f,
) -> Dot {
  let corner = vec2f(f32(corner_index & 1u), f32(corner_index >> 1u)) * 2.0 - 1.0;
  // A beat's wave runs out from the middle: where it is, the dots are lifted
  // outwards and lit, the less the further out it has come. It is drawn and
  // not moved, so that it leaves nothing behind it: within a third of a
  // second it has passed.
  let reach = length(placed.xyz);
  let behind = (reach - frame.beat.x * WAVE_SPEED) / WAVE_WIDTH;
  let wave = frame.beat.y * exp(-behind * behind) * exp(-frame.beat.x * WAVE_FALL);
  let at = vec4f(placed.xyz * (1.0 + WAVE_LIFT * wave / max(reach, 0.2)), placed.w);
  // The eye goes round the dots, looking a little down on them.
  let turn = vec2f(cos(frame.view.y), sin(frame.view.y));
  let tilt = vec2f(cos(0.5), sin(0.5));
  let turned = vec3f(at.x * turn.x + at.z * turn.y, at.y, at.z * turn.x - at.x * turn.y);
  let seen = vec3f(
    turned.x,
    turned.y * tilt.x - turned.z * tilt.y,
    turned.y * tilt.y + turned.z * tilt.x,
  );
  let depth = seen.z + 4.5;
  let lens = 2.3;
  var speck: Dot;
  let radius = max(frame.view.w, frame.view.z * 4.5 / max(depth, 0.5));
  let middle = seen.xy * lens / max(depth, 0.5);
  speck.at = vec4f(
    (middle.x + corner.x * radius * 2.0) / frame.view.x,
    middle.y + corner.y * radius * 2.0,
    // A dot behind the eye is not drawn.
    select(0.5, 2.0, depth < 0.5),
    1.0,
  );
  speck.corner = corner;
  // Its colour goes by its place along the shape, the cover's colours in turn, slowly moving on.
  let along = fract(unit(index * 3u + 1u) + 0.013 * frame.clock.x) * ${PALETTE_COLORS}.0;
  let first = u32(along) % ${PALETTE_COLORS}u;
  let part = fract(along);
  let color = mix(
    frame.colors[first].rgb,
    frame.colors[(first + 1u) % ${PALETTE_COLORS}u].rgb,
    part * part * (3.0 - 2.0 * part),
  );
  // A dot that moves is brighter than one at rest.
  speck.light = color * frame.shape.w * (0.5 + min(1.6, at.w * 1.5)) * (1.0 + WAVE_LIGHT * wave);
  return speck;
}

@fragment
fn dot_light(speck: Dot) -> @location(0) vec4f {
  let off = dot(speck.corner, speck.corner);
  if (off > 1.0) {
    discard;
  }
  return vec4f(speck.light * exp(-3.2 * off), 1.0);
}
`;

const SCREEN = /* wgsl */ `
@vertex
fn whole(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  // One triangle over the whole picture.
  return vec4f(f32(index & 1u) * 4.0 - 1.0, f32(index >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// What is there fades by the blend's constant: this adds nothing.
@fragment
fn fade() -> @location(0) vec4f {
  return vec4f(0.0);
}

@group(0) @binding(0) var light: texture_2d<f32>;

// The summed light as a colour: its hue kept and made a little stronger, its
// brightness bounded, and less of it where the colours have mixed to grey.
@fragment
fn show(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let sum = max(textureLoad(light, vec2i(at.xy), 0).rgb, vec3f(0.0));
  let most = max(sum.r, max(sum.g, sum.b));
  var hue = sum / max(most, 0.0001);
  let grey = dot(hue, vec3f(0.299, 0.587, 0.114));
  hue = clamp(mix(vec3f(grey), hue, 1.25), vec3f(0.0), vec3f(1.0));
  let colour = 1.0 - min(hue.r, min(hue.g, hue.b)) / max(max(hue.r, max(hue.g, hue.b)), 0.0001);
  let lit = ${LIGHT_CEILING} * (1.0 - exp(-most * ${LIGHT_GAIN})) * (0.45 + 0.55 * colour);
  let grain = fract(sin(dot(at.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  return vec4f(hue * lit + (grain - 0.5) / 255.0, 1.0);
}
`;

/** The dots on a canvas. */
export interface ParticleField {
  /** Moves the dots a frame on and draws them, in the colours given ({@link fillPalette}, four numbers each). */
  draw(frame: ParticleFrame, colors: Float32Array): void;
  /** How many of the dots are moved and drawn from here on: at most as many as it was made for. */
  setCount(count: number): void;
  /** The canvas has another size. */
  resize(): void;
  /** Settles when the card has drawn all it was given. */
  drawn(): Promise<void>;
  /** Settles when the device is lost, other than by `dispose`. */
  lost: Promise<void>;
  /** For the browser checks: the device, to take it away. */
  device: unknown;
  dispose(): void;
}

/**
 * The dots, made for `most` of them on a canvas whose size is set. Null
 * where there is no WebGPU on a graphics card, no memory for the dots, or a
 * shader the card will not take. `software` takes an adapter that draws on
 * the processor too, for the browser checks.
 */
export async function createParticleField(
  canvas: HTMLCanvasElement,
  most: number,
  { software = false } = {},
): Promise<ParticleField | null> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return null;
  let device: GPUDevice | null = null;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    if (!software && (adapter.info as GPUAdapterInfo | undefined)?.isFallbackAdapter) return null;
    const bytes = most * PARTICLE_BYTES;
    if (
      bytes > adapter.limits.maxStorageBufferBindingSize ||
      bytes > adapter.limits.maxBufferSize
    ) {
      return null;
    }
    device = await adapter.requestDevice();
    const made = device;
    const context = canvas.getContext("webgpu");
    if (!context) throw new Error("no WebGPU context");
    const format = gpu.getPreferredCanvasFormat();
    context.configure({ device: made, format, alphaMode: "opaque" });

    // Whatever the card will not take is told here, and not on the console frame by frame.
    made.pushErrorScope("validation");
    made.pushErrorScope("out-of-memory");
    const particles = made.createBuffer({
      size: bytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX,
    });
    const uniforms = made.createBuffer({
      size: 16 * (5 + PALETTE_COLORS),
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const screen = made.createShaderModule({ code: SCREEN });
    const dots = made.createShaderModule({ code: DOTS });
    const accumulated: GPUTextureFormat = "rgba16float";
    const [movePipeline, dotPipeline, fadePipeline, showPipeline] = await Promise.all([
      made.createComputePipelineAsync({
        layout: "auto",
        compute: { module: made.createShaderModule({ code: MOVE }), entryPoint: "advance" },
      }),
      made.createRenderPipelineAsync({
        layout: "auto",
        vertex: {
          module: dots,
          entryPoint: "dot_at",
          buffers: [
            {
              arrayStride: PARTICLE_BYTES,
              stepMode: "instance",
              attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }],
            },
          ],
        },
        fragment: {
          module: dots,
          entryPoint: "dot_light",
          targets: [
            {
              format: accumulated,
              // Light on light.
              blend: {
                color: { srcFactor: "one", dstFactor: "one" },
                alpha: { srcFactor: "one", dstFactor: "one" },
              },
            },
          ],
        },
        primitive: { topology: "triangle-strip" },
      }),
      made.createRenderPipelineAsync({
        layout: "auto",
        vertex: { module: screen, entryPoint: "whole" },
        fragment: {
          module: screen,
          entryPoint: "fade",
          targets: [
            {
              format: accumulated,
              blend: {
                color: { srcFactor: "zero", dstFactor: "constant" },
                alpha: { srcFactor: "zero", dstFactor: "constant" },
              },
            },
          ],
        },
      }),
      made.createRenderPipelineAsync({
        layout: "auto",
        vertex: { module: screen, entryPoint: "whole" },
        fragment: { module: screen, entryPoint: "show", targets: [{ format }] },
      }),
    ]);
    const moveGroup = made.createBindGroup({
      layout: movePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniforms } },
        { binding: 1, resource: { buffer: particles } },
      ],
    });
    const dotGroup = made.createBindGroup({
      layout: dotPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniforms } }],
    });

    let light: GPUTexture | null = null;
    let lightView: GPUTextureView | null = null;
    let showGroup: GPUBindGroup | null = null;
    let fresh = true;
    const sized = () => {
      light?.destroy();
      light = made.createTexture({
        size: [canvas.width, canvas.height],
        format: accumulated,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      lightView = light.createView();
      showGroup = made.createBindGroup({
        layout: showPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: lightView }],
      });
      fresh = true;
    };
    sized();
    const memory = await made.popErrorScope();
    const validation = await made.popErrorScope();
    if (memory || validation) throw new Error((memory ?? validation)!.message);

    let disposed = false;
    let count = most;
    let placed = false;
    const values = new Float32Array(4 * (5 + PALETTE_COLORS));
    return {
      device: made,
      lost: new Promise((resolve) => {
        void made.lost.then(() => {
          if (!disposed) resolve();
        });
      }),
      setCount(next) {
        count = Math.max(1, Math.min(most, Math.round(next)));
      },
      resize: sized,
      draw(frame, colors) {
        if (disposed || !lightView || !showGroup) return;
        const lines = canvas.height;
        values.set([frame.seconds, frame.dt, count, placed ? 0 : 1], 0);
        values.set([frame.bass, frame.middle, frame.top, frame.pulse], 4);
        values.set([canvas.width / lines, frame.turn, DOT_RADIUS / 1080, DOT_LEAST / lines], 8);
        // As much light in all with fewer dots, and at any rate of frames.
        const each =
          DOT_LIGHT *
          (1_000_000 / count) *
          Math.min(3, frame.dt * 60) *
          (1 + GLOW_LIGHT * frame.glow);
        values.set([frame.from, frame.to, frame.blend, each], 12);
        values.set([frame.beatAge, frame.beatStrength, 0, 0], 16);
        values.set(colors.subarray(0, 4 * PALETTE_COLORS), 20);
        made.queue.writeBuffer(uniforms, 0, values);
        placed = true;

        const encoder = made.createCommandEncoder();
        const moving = encoder.beginComputePass();
        moving.setPipeline(movePipeline);
        moving.setBindGroup(0, moveGroup);
        moving.dispatchWorkgroups(Math.ceil(count / WORKGROUP));
        moving.end();

        const adding = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: lightView,
              loadOp: fresh ? "clear" : "load",
              clearValue: [0, 0, 0, 1],
              storeOp: "store",
            },
          ],
        });
        fresh = false;
        const stays = Math.exp(-TAIL_FADE * frame.dt);
        adding.setBlendConstant([stays, stays, stays, stays]);
        adding.setPipeline(fadePipeline);
        adding.draw(3);
        adding.setPipeline(dotPipeline);
        adding.setBindGroup(0, dotGroup);
        adding.setVertexBuffer(0, particles);
        adding.draw(4, count);
        adding.end();

        const showing = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: context.getCurrentTexture().createView(),
              loadOp: "clear",
              clearValue: [0, 0, 0, 1],
              storeOp: "store",
            },
          ],
        });
        showing.setPipeline(showPipeline);
        showing.setBindGroup(0, showGroup);
        showing.draw(3);
        showing.end();
        made.queue.submit([encoder.finish()]);
      },
      drawn: () => made.queue.onSubmittedWorkDone(),
      dispose() {
        if (disposed) return;
        disposed = true;
        light?.destroy();
        particles.destroy();
        uniforms.destroy();
        made.destroy();
      },
    };
  } catch {
    device?.destroy();
    return null;
  }
}
