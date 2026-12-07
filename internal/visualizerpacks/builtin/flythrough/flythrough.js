/* Flythrough: built from web/src/visualizerPacks/flythrough by web/scripts/build-visualizer-packs.mjs. Do not edit; run make visualizer-packs. */
(function(){"use strict";function X(e,t,o=2160){const n=Math.min(1,o/Math.max(1,t));return{width:Math.max(1,Math.round(e*n)),height:Math.max(1,Math.round(t*n))}}function V(e,t,o){const n=Math.min(1,Math.max(0,o));for(let r=0;r<t.length;r++){const a=t[r],i=e[r]??a;e[r]=[i[0]+(a[0]-i[0])*n,i[1]+(a[1]-i[1])*n,i[2]+(a[2]-i[2])*n]}return e.length=t.length,e}const v=4;function k(e,t,o){for(let n=0;n<v;n++){const r=e[n%e.length];t[n*o]=r[0]/255,t[n*o+1]=r[1]/255,t[n*o+2]=r[2]/255}}const b=e=>e.map(t=>t.map(o=>Math.round(o)).join(",")).join(" "),q=9,B=2.4;function y(e,t,o){const n=t>e?q:B;return e+(t-e)*(1-Math.exp(-n*Math.max(0,o)))}const Y=1/20,M=[[255,255,255],[198,208,224]];function j(e){let t=M;return e.on("track",o=>{o.colors.length>=2?t=o.colors:o.colors.length===1?t=[o.colors[0],M[0]]:t=M}),()=>t}function K(){return window.SiloVis}function W(){return window.__siloTvGraphics??{}}function $(e){return e.state.size?.dpr||window.devicePixelRatio||1}const Q=.18,Z=[[38,66,150],[22,112,124],[92,52,146]];function S(e){const t=o=>{const n=Math.max(...o);return n>0?(n-Math.min(...o))/n:0};return e.length===0||e.every(o=>t(o)<Q)?[...Z]:e.map(o=>{const n=(o[0]+o[1]+o[2])/3,r=o.map(l=>Math.max(0,n+(l-n)*1.6)),a=Math.max(...r);if(a===0)return[0,0,0];const i=85+85*Math.min(1,t(o)*1.4);return[r[0]/a*i,r[1]/a*i,r[2]/a*i]})}const J=.3,U=.65,I=e=>{const t=Math.max(...e);return t>0?(t-Math.min(...e))/t:0};function z(e){const t=S(e).filter(o=>I(o)>=J).map(o=>{const n=I(o);if(n>=U)return o;const r=Math.max(...o),a=U/n;return[r-(r-o[0])*a,r-(r-o[1])*a,r-(r-o[2])*a]});return t.length>0?t:S([])}const A=[1080,720,540],tt=A.length;function et(e,t){const o=Math.min(tt-1,Math.max(0,Math.floor(e)));return Math.max(1,Math.min(Math.round(t),A[o]))}const p=64,ot=[40,12e3],P=.3;function nt(e,t,o){const n=t/(e.length*2),[r,a]=ot,i=Math.log2(a/r);for(let l=0;l<o.length;l++){const w=r*2**(i*l/o.length),f=r*2**(i*(l+1)/o.length),c=Math.min(e.length-1,Math.max(1,Math.floor(w/n))),x=Math.min(e.length,Math.max(c+1,Math.ceil(f/n)));let _=0;for(let d=c;d<x;d++)e[d]>_&&(_=e[d]);const u=Math.max(0,_/255-P)/(1-P);o[l]=Math.round(255*Math.pow(u,1.5))}return o}const N=2e3*Math.PI,at=.55,rt=.75,it=.025,st=.06;function lt(e=Math.random){let t=e()*N,o=0,n=0,r=0,a=0,i=0;return({dt:l,beat:w,bands:f})=>{const c=Math.min(Y,Math.max(0,l));r=y(r,Math.min(1,f[0]),c),a=y(a,Math.min(1,f[1]),c),i=y(i,Math.min(1,f[2]),c);const x=.5*r+.3*a+.2*i;return t=(t+c*2*(at+rt*x))%N,o=(o+c*(it+st*a))%(2*Math.PI),n*=Math.exp(-2.2*c),w&&(n=Math.max(n,.5+.5*Math.min(1,f[0]))),{way:t,roll:o,pulse:n,bass:r,middle:a,top:i}}}const ct=48,ht=.8,ut=1.1,ft=`#version 300 es
void main() {
  // One triangle over the whole picture.
  gl_Position = vec4(float(gl_VertexID & 1) * 4.0 - 1.0, float(gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`,dt=`#version 300 es
precision highp float;
uniform vec2 u_size;
// How far down the tunnel, the roll, the beat as it dies away, the low end.
uniform vec4 u_flight;
// The middle and the top of the sound.
uniform vec2 u_sound;
uniform vec3 u_colors[${v}];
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
  for (int i = 0; i < ${ct}; i++) {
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
  float lit = ${ht.toFixed(3)} * (1.0 - exp(-most * ${ut.toFixed(3)})) * (0.45 + 0.55 * colour);
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  o_color = vec4(hue * lit + (grain - 0.5) / 255.0, 1.0);
}`;function mt(e){const t=e.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,stencil:!1,powerPreference:"high-performance"});if(!t)return null;const o=(u,d)=>{const g=t.createShader(u);return g?(t.shaderSource(g,d),t.compileShader(g),g):null},n=o(t.VERTEX_SHADER,ft),r=o(t.FRAGMENT_SHADER,dt),a=t.createProgram();if(!n||!r||!a||(t.attachShader(a,n),t.attachShader(a,r),t.linkProgram(a),!t.getProgramParameter(a,t.LINK_STATUS)))return null;t.useProgram(a);const i=t.createVertexArray();t.bindVertexArray(i);const l=t.createTexture();t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,l),t.pixelStorei(t.UNPACK_ALIGNMENT,1),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MIN_FILTER,t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MAG_FILTER,t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_S,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_T,t.CLAMP_TO_EDGE),t.texImage2D(t.TEXTURE_2D,0,t.R8,p,1,0,t.RED,t.UNSIGNED_BYTE,new Uint8Array(p)),t.uniform1i(t.getUniformLocation(a,"u_spectrum"),0);const w=t.getUniformLocation(a,"u_size"),f=t.getUniformLocation(a,"u_flight"),c=t.getUniformLocation(a,"u_sound"),x=t.getUniformLocation(a,"u_colors"),_=new Uint8Array(4);return{draw(u,d,g){t.viewport(0,0,e.width,e.height),t.texSubImage2D(t.TEXTURE_2D,0,0,0,p,1,t.RED,t.UNSIGNED_BYTE,g),t.uniform2f(w,e.width,e.height),t.uniform4f(f,u.way,u.roll,u.pulse,u.bass),t.uniform2f(c,u.middle,u.top),t.uniform3fv(x,d),t.drawArrays(t.TRIANGLES,0,3)},finish(){t.readPixels(0,0,1,1,t.RGBA,t.UNSIGNED_BYTE,_)},dispose(){t.deleteTexture(l),t.deleteProgram(a),t.deleteShader(n),t.deleteShader(r),t.deleteVertexArray(i),t.getExtension("WEBGL_lose_context")?.loseContext()}}}const gt=.9,h=K(),wt=j(h),xt=W().timed===!0,R=new Uint8Array(p),O=new Float32Array(3*v),_t=lt(),pt=[];let E=z([]),D=null,s=null,m=null,T=0,G=!1,Et=0;const L=()=>{const e=$(h),t=window.innerHeight*e;return X(window.innerWidth*e,t,et(T,t))},C=e=>{T=e,s&&(Object.assign(s,L()),s.dataset.quality=String(T))};h.on("init",e=>C(e.quality)),h.on("quality",C),h.on("size",()=>{const e=L();s&&(e.width!==s.width||e.height!==s.height)&&Object.assign(s,e)});const F=e=>{if(e.preventDefault(),G){h.fail("the flight's picture was lost twice");return}G=!0,H()},Tt=()=>{s?.removeEventListener("webglcontextlost",F),m?.dispose(),s?.remove(),s=null,m=null},H=()=>{Tt();const e=document.createElement("canvas");Object.assign(e,L());const t=mt(e);return t?(s=e,m=t,e.dataset.visualizerStyle="flythrough",e.dataset.quality=String(T),e.dataset.inks=b(E),e.addEventListener("webglcontextlost",F),document.body.append(e),!0):(h.fail("no flight on this card"),!1)};h.onFrame(e=>{if(!m||!s)return!1;const t=performance.now(),o=e.dt,n=e.playing,r=n?e.bass:0;n?nt(e.spectrum,h.state.init?.audio.sampleRate??48e3,R):R.fill(0);const a=wt();D!==a&&(D=a,E=z(a),s.dataset.inks=b(E)),k(V(pt,E,gt*Math.min(1,o)),O,3);const i=_t({dt:o,beat:e.beat,bands:[r,n?e.mid:0,n?e.high:0]});m.draw(i,O,R),s.dataset.level=r.toFixed(3),s.dataset.way=i.way.toFixed(2),e.beat&&(s.dataset.beats=String(++Et)),xt&&(m.finish(),s.dataset.cost=(performance.now()-t).toFixed(2))},{finish:()=>m?.finish()}),H()&&h.ready()})();
