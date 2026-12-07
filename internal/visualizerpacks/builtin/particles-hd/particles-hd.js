/* Particles HD: built from web/src/visualizerPacks/particles-hd by web/scripts/build-visualizer-packs.mjs. Do not edit; run make visualizer-packs. */
(function(){"use strict";function me(e,n,t=2160){const o=Math.min(1,t/Math.max(1,n));return{width:Math.max(1,Math.round(e*o)),height:Math.max(1,Math.round(n*o))}}function pe(e,n,t){const o=Math.min(1,Math.max(0,t));for(let a=0;a<n.length;a++){const s=n[a],i=e[a]??s;e[a]=[i[0]+(s[0]-i[0])*o,i[1]+(s[1]-i[1])*o,i[2]+(s[2]-i[2])*o]}return e.length=n.length,e}const f=4;function ge(e,n,t){for(let o=0;o<f;o++){const a=e[o%e.length];n[o*t]=a[0]/255,n[o*t+1]=a[1]/255,n[o*t+2]=a[2]/255}}const q=e=>e.map(n=>n.map(t=>Math.round(t)).join(",")).join(" "),we=9,ve=2.4;function B(e,n,t){const o=n>e?we:ve;return e+(n-e)*(1-Math.exp(-o*Math.max(0,t)))}const xe=1/20,W=[[255,255,255],[198,208,224]];function ye(e){let n=W;return e.on("track",t=>{t.colors.length>=2?n=t.colors:t.colors.length===1?n=[t.colors[0],W[0]]:n=W}),()=>n}function be(){return window.SiloVis}function Ae(){return window.__siloTvGraphics??{}}function Te(e){return e.state.size?.dpr||window.devicePixelRatio||1}const Me=.18,Ee=[[38,66,150],[22,112,124],[92,52,146]];function $(e){const n=t=>{const o=Math.max(...t);return o>0?(o-Math.min(...t))/o:0};return e.length===0||e.every(t=>n(t)<Me)?[...Ee]:e.map(t=>{const o=(t[0]+t[1]+t[2])/3,a=t.map(r=>Math.max(0,o+(r-o)*1.6)),s=Math.max(...a);if(s===0)return[0,0,0];const i=85+85*Math.min(1,n(t)*1.4);return[a[0]/s*i,a[1]/s*i,a[2]/s*i]})}const _e=.3,K=.65,j=e=>{const n=Math.max(...e);return n>0?(n-Math.min(...e))/n:0};function Y(e){const n=$(e).filter(t=>j(t)>=_e).map(t=>{const o=j(t);if(o>=K)return t;const a=Math.max(...t),s=K/o;return[a-(a-t[0])*s,a-(a-t[1])*s,a-(a-t[2])*s]});return n.length>0?n:$([])}const Pe=3,X=1e6,Se=4;function O(e,n){const t=n!==null&&n<=Se?X:X/2,o=Math.min(Pe-1,Math.max(0,Math.floor(e)));return t/2**o}const _=5,Q=.68,Le=22;function Oe(e){const n=Math.floor(e),t=Math.min(1,Math.max(0,(e-n-Q)/(1-Q))),o=(n%_+_)%_;return{from:o,to:(o+1)%_,blend:t*t*(3-2*t)}}const J=10,Ge=.05,Ue=.11,Re=.35,ze=.9;function Ce(e=Math.random){let n=e()*600,t=Math.floor(e()*_),o=e()*2*Math.PI,a=0,s=0,i=0,r=0,d=0,w=J,A=0;return({dt:T,beat:M,bands:v})=>{const u=Math.min(xe,Math.max(0,T));a=B(a,Math.min(1,v[0]),u),s=B(s,Math.min(1,v[1]),u),i=B(i,Math.min(1,v[2]),u);const S=.5*a+.3*s+.2*i;if(n+=u*(Re+ze*S),t+=u/Le*(.5+S),o+=u*(Ge+Ue*s),r*=Math.exp(-3.2*u),d*=Math.exp(-12*u),w=Math.min(J,w+u),M){const E=.5+.5*Math.min(1,v[0]);r=Math.max(r,E),d=Math.max(d,E),w=0,A=E}return{seconds:n,dt:u,...Oe(t),bass:a,middle:s,top:i,pulse:r,glow:d,beatAge:w,beatStrength:A,turn:o}}}const Z=32,ee=256,Ie=9,ke=.075,Fe=3,Be=1.5,We=1.1,De=.8,Ve=.9,te=`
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
  colors: array<vec4f, ${f}>,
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
`,Ne=`
${te}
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

@compute @workgroup_size(${ee})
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
`,He=`
${te}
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
  let along = fract(unit(index * 3u + 1u) + 0.013 * frame.clock.x) * ${f}.0;
  let first = u32(along) % ${f}u;
  let part = fract(along);
  let color = mix(
    frame.colors[first].rgb,
    frame.colors[(first + 1u) % ${f}u].rgb,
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
`,qe=`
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
  let lit = ${De} * (1.0 - exp(-most * ${Ve})) * (0.45 + 0.55 * colour);
  let grain = fract(sin(dot(at.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  return vec4f(hue * lit + (grain - 0.5) / 255.0, 1.0);
}
`;async function $e(e,n,{software:t=!1}={}){const o=navigator.gpu;if(!o)return null;let a=null;try{const s=await o.requestAdapter({powerPreference:"high-performance"});if(!s||!t&&s.info?.isFallbackAdapter)return null;const i=n*Z;if(i>s.limits.maxStorageBufferBindingSize||i>s.limits.maxBufferSize)return null;a=await s.requestDevice();const r=a,d=e.getContext("webgpu");if(!d)throw new Error("no WebGPU context");const w=o.getPreferredCanvasFormat();d.configure({device:r,format:w,alphaMode:"opaque"}),r.pushErrorScope("validation"),r.pushErrorScope("out-of-memory");const A=r.createBuffer({size:i,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.VERTEX}),T=r.createBuffer({size:16*(5+f),usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),M=r.createShaderModule({code:qe}),v=r.createShaderModule({code:He}),u="rgba16float",[S,E,tt,ce]=await Promise.all([r.createComputePipelineAsync({layout:"auto",compute:{module:r.createShaderModule({code:Ne}),entryPoint:"advance"}}),r.createRenderPipelineAsync({layout:"auto",vertex:{module:v,entryPoint:"dot_at",buffers:[{arrayStride:Z,stepMode:"instance",attributes:[{shaderLocation:0,offset:0,format:"float32x4"}]}]},fragment:{module:v,entryPoint:"dot_light",targets:[{format:u,blend:{color:{srcFactor:"one",dstFactor:"one"},alpha:{srcFactor:"one",dstFactor:"one"}}}]},primitive:{topology:"triangle-strip"}}),r.createRenderPipelineAsync({layout:"auto",vertex:{module:M,entryPoint:"whole"},fragment:{module:M,entryPoint:"fade",targets:[{format:u,blend:{color:{srcFactor:"zero",dstFactor:"constant"},alpha:{srcFactor:"zero",dstFactor:"constant"}}}]}}),r.createRenderPipelineAsync({layout:"auto",vertex:{module:M,entryPoint:"whole"},fragment:{module:M,entryPoint:"show",targets:[{format:w}]}})]),nt=r.createBindGroup({layout:S.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:T}},{binding:1,resource:{buffer:A}}]}),ot=r.createBindGroup({layout:E.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:T}}]});let U=null,R=null,N=null,H=!0;const le=()=>{U?.destroy(),U=r.createTexture({size:[e.width,e.height],format:u,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}),R=U.createView(),N=r.createBindGroup({layout:ce.getBindGroupLayout(0),entries:[{binding:0,resource:R}]}),H=!0};le();const ue=await r.popErrorScope(),de=await r.popErrorScope();if(ue||de)throw new Error((ue??de).message);let z=!1,L=n,fe=!1;const x=new Float32Array(4*(5+f));return{device:r,lost:new Promise(c=>{r.lost.then(()=>{z||c()})}),setCount(c){L=Math.max(1,Math.min(n,Math.round(c)))},resize:le,draw(c,rt){if(z||!R||!N)return;const he=e.height;x.set([c.seconds,c.dt,L,fe?0:1],0),x.set([c.bass,c.middle,c.top,c.pulse],4),x.set([e.width/he,c.turn,Be/1080,We/he],8);const at=ke*(1e6/L)*Math.min(3,c.dt*60)*(1+Fe*c.glow);x.set([c.from,c.to,c.blend,at],12),x.set([c.beatAge,c.beatStrength,0,0],16),x.set(rt.subarray(0,4*f),20),r.queue.writeBuffer(T,0,x),fe=!0;const C=r.createCommandEncoder(),I=C.beginComputePass();I.setPipeline(S),I.setBindGroup(0,nt),I.dispatchWorkgroups(Math.ceil(L/ee)),I.end();const g=C.beginRenderPass({colorAttachments:[{view:R,loadOp:H?"clear":"load",clearValue:[0,0,0,1],storeOp:"store"}]});H=!1;const k=Math.exp(-Ie*c.dt);g.setBlendConstant([k,k,k,k]),g.setPipeline(tt),g.draw(3),g.setPipeline(E),g.setBindGroup(0,ot),g.setVertexBuffer(0,A),g.draw(4,L),g.end();const F=C.beginRenderPass({colorAttachments:[{view:d.getCurrentTexture().createView(),loadOp:"clear",clearValue:[0,0,0,1],storeOp:"store"}]});F.setPipeline(ce),F.setBindGroup(0,N),F.draw(3),F.end(),r.queue.submit([C.finish()])},drawn:()=>r.queue.onSubmittedWorkDone(),dispose(){z||(z=!0,U?.destroy(),A.destroy(),T.destroy(),r.destroy())}}}catch{return a?.destroy(),null}}const Ke=.9,je=5,Ye=1e3,h=be(),Xe=ye(h),D=Ae(),ne=new Float32Array(4*f),Qe=Ce(),Je=[],p=[];let G=Y([]),oe=null,l=null,m=null,y=0,P=null,b=0,V=0,re=!1,Ze=0;const ae=()=>{const e=Te(h);return me(window.innerWidth*e,window.innerHeight*e)},se=()=>{l&&(l.dataset.quality=String(y),l.dataset.count=String(O(y,P)))};h.on("quality",e=>{y=e,m?.setCount(O(y,P)),p.length=0,se()}),h.on("size",()=>{const e=ae();l&&m&&(e.width!==l.width||e.height!==l.height)&&(Object.assign(l,e),m.resize())});const et=()=>{const e=m;m=null,e?.dispose(),l?.remove(),l=null,p.length=0,b=0},ie=async()=>{et();const e=++V,n=document.createElement("canvas");Object.assign(n,ae());const t=await $e(n,O(0,P),{software:D.softwareWebGpu});return e!==V?(t?.dispose(),!1):t?(t.setCount(O(y,P)),t.lost.then(()=>{if(m===t){if(re){h.fail("the dots' device was lost twice");return}re=!0,ie()}}),D.device?.(t.device),l=n,m=t,n.dataset.visualizerStyle="particles_hd",n.dataset.inks=q(G),document.body.append(n),se(),!0):(h.fail("no WebGPU for the dots"),!1)};h.onFrame(e=>{const n=m;if(!n||!l)return!1;const t=performance.now();if(b>0&&t-b<Ye)return!1;const o=e.dt,a=e.playing,s=a?e.bass:0,i=Xe();oe!==i&&(oe=i,G=Y(i),l.dataset.inks=q(G)),ge(pe(Je,G,Ke*Math.min(1,o)),ne,4);const r=Qe({dt:o,beat:e.beat,bands:[s,a?e.mid:0,a?e.high:0]});n.draw(r,ne),l.dataset.level=s.toFixed(3),l.dataset.shape=`${r.from}>${r.to}`,e.beat&&(l.dataset.beats=String(++Ze)),b=t;const d=l;n.drawn().then(()=>{m===n&&(p.push(performance.now()-t),p.length>je&&p.shift(),D.timed&&(d.dataset.cost=p.at(-1).toFixed(2)))}).catch(()=>{}).finally(()=>{b===t&&(b=0)})},{cost:()=>p.length>0?Math.min(...p):null}),h.on("init",e=>{V>0||(P=e.measuredFrameMs,y=e.quality,ie().then(n=>{n&&h.ready()}))})})();
