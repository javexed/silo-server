/* Ring: built from web/src/visualizerPacks/ring by web/scripts/build-visualizer-packs.mjs. Do not edit; run make visualizer-packs. */
(function(){"use strict";const F=[["#7a2e1f","#f6d7c3"],["#1f4e5f","#cde8f0"],["#5b4a1e","#f3e6b8"],["#2f2a5a","#d9d4ff"],["#1f5a3a","#cff0dc"],["#6a1f4a","#f7cfe6"],["#3a3a40","#e8e8ee"],["#7a5a12","#fbe7b0"],["#123f6a","#cfe3ff"],["#4a2a1a","#f1d9c8"],["#4f1f1f","#ffd6d6"],["#1d4d4a","#c9f2ec"]];function _(t){let n=2166136261;for(let o=0;o<t.length;o++)n^=t.charCodeAt(o),n=Math.imul(n,16777619);return n>>>0}function O(t){return t.trim().replace(/^the\s+/i,"").split(/[\s/]+/).map(n=>/[\p{L}\p{N}]/u.exec(n)?.[0]??"").filter(Boolean).slice(0,2).join("").toLocaleUpperCase()}function V(t){const n=t.trim().toLocaleLowerCase(),[o,r]=F[_(n)%F.length];return{background:o,foreground:r,initials:O(t)}}const E=[[255,255,255],[198,208,224]];function w(t,n=1){return`rgb(${t[0]} ${t[1]} ${t[2]} / ${n})`}const z=`
html { font-size: clamp(14px, 1.25vw, 48px); }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
.center {
  position: absolute;
  top: 45%;
  left: 50%;
  height: 72%;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  transform: translate(-50%, -50%);
}
/* With the words under it, the cover makes room for them. */
.center[data-lyrics] { top: 38%; height: 62%; }
.glow {
  position: absolute;
  inset: -14%;
  border-radius: 50%;
  background: radial-gradient(closest-side, var(--glow-a) 0%, var(--glow-b) 46%, transparent 100%);
  opacity: calc(0.22 + var(--pulse, 0) * 0.78);
  transform: scale(calc(0.9 + var(--pulse, 0) * 0.1 + var(--breath, 0) * 0.04));
}
.cover {
  position: relative;
  width: 56%;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 1.2em;
  background: #111;
  box-shadow: 0 1.6em 4em -1em rgb(0 0 0 / 0.9);
  transform: scale(calc(1 + var(--pulse, 0) * 0.022 + var(--breath, 0) * 0.014));
}
.cover[data-round] { width: 50%; border-radius: 50%; }
.cover canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.placeholder {
  container-type: inline-size;
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  overflow: hidden;
  font-family: system-ui, sans-serif;
}
.placeholder span {
  padding: 9cqw;
  font-size: 34cqw;
  line-height: 1;
  font-weight: 700;
  letter-spacing: -0.025em;
  white-space: nowrap;
}
/* For Pulse each on a layer of its own: they move every frame, and a repaint
   of the glow's gradient and the cover's shadow is more than a frame's time. */
.center[data-moving] :is(.glow, .cover) { will-change: transform, opacity; }
/* Motion spared: the cover stands still, and only the glow's strength follows the music. */
.center[data-gentle] :is(.glow, .cover) { transform: none; }
.ring { position: absolute; inset: 0; width: 100%; height: 100%; }
`;function U({round:t,gentle:n,moving:o}){const r=document.createElement("style");r.textContent=z,document.head.append(r);const a=document.createElement("div");a.className="center";const s=document.createElement("div");s.className="glow";const l=document.createElement("div");l.className="cover",l.dataset.round="",a.append(s,l),document.body.append(a);const p=e=>{const c=e[0]??E[0];a.style.setProperty("--glow-a",w(c,.85)),a.style.setProperty("--glow-b",w(e[1]??c,.5))};p(E);let d=null;return{center:a,pulse(e,c){a.style.setProperty("--pulse",e.toFixed(3)),a.style.setProperty("--breath",c.toFixed(3))},track(e){if(p(e.colors),d?.close(),d=e.cover,l.replaceChildren(),e.cover){const u=document.createElement("canvas");u.width=e.cover.width,u.height=e.cover.height,u.getContext("2d")?.drawImage(e.cover,0,0),l.append(u);return}const c=V(e.album||e.artist||e.title),h=document.createElement("div");h.className="placeholder",h.style.backgroundColor=c.background,h.style.color=c.foreground;const f=document.createElement("span");f.textContent=c.initials,h.append(f),l.append(h)},lyrics(e){e?a.dataset.lyrics="":delete a.dataset.lyrics}}}function W(t){let n=E;return t.on("track",o=>{o.colors.length>=2?n=o.colors:o.colors.length===1?n=[o.colors[0],E[0]]:n=E}),()=>n}const G={ring:{width:540,height:540},waveform:{width:960,height:540},particles:{width:960,height:540}},$=.72;function B(t,n,o){const r=t.length*$/n;for(let a=0;a<n;a++){let s=0;const l=Math.floor(a*r),p=Math.max(l+1,Math.floor((a+1)*r));for(let d=l;d<p;d++)s+=t[d];o[a]=s/(p-l)/255}return o}function Y(t,n){const o=(n%1+1)%1*t.length,r=t[Math.floor(o)%t.length],a=t[(Math.floor(o)+1)%t.length],s=o-Math.floor(o);return[Math.round(r[0]+(a[0]-r[0])*s),Math.round(r[1]+(a[1]-r[1])*s),Math.round(r[2]+(a[2]-r[2])*s)]}const A=40,j=.285,q=.2;function D(){const t=new Float32Array(A);let n=null,o=[];return({draw:r,width:a,height:s,levels:l,bass:p,colors:d})=>{n!==d&&(n=d,o=Array.from({length:A*2},(f,u)=>w(Y(d,u/(A*2))))),r.clearRect(0,0,a,s),B(l,A,t);const e=Math.min(a,s),c=e*j*(1+p*.035),h=A*2;r.lineCap="round",r.lineWidth=2*Math.PI*c/h*.56;for(let f=0;f<h;f++){const u=t[f<A?f:h-1-f],v=c+Math.max(.004,u*u*q)*e,C=(f+.5)/h*2*Math.PI-Math.PI/2,y=Math.cos(C),x=Math.sin(C);r.strokeStyle=o[f],r.globalAlpha=.55+u*.45,r.beginPath(),r.moveTo(a/2+y*c,s/2+x*c),r.lineTo(a/2+y*v,s/2+x*v),r.stroke()}r.globalAlpha=1}}const N=240,X=[[18,.1],[9,.22],[3,1]];function H(){let t=null,n=null;return({draw:o,width:r,height:a,wave:s,colors:l})=>{if(t!==l||!n){t=l,n=o.createLinearGradient(0,0,r,0);const e=[...l,l[0]];e.forEach((c,h)=>n.addColorStop(h/(e.length-1),w(c)))}o.clearRect(0,0,r,a);const p=s.length>>1;let d=0;for(let e=1;e<p;e++)if(s[e-1]<128&&s[e]>=128){d=e;break}o.beginPath();for(let e=0;e<=N;e++){const c=s[d+Math.floor(e/N*(p-1))],h=e/N*r,f=a/2+(c-128)/128*a*.4;e===0?o.moveTo(h,f):o.lineTo(h,f)}o.lineJoin="round",o.lineCap="round",o.strokeStyle=n,o.globalCompositeOperation="lighter";for(const[e,c]of X)o.lineWidth=e,o.globalAlpha=c,o.stroke();o.globalAlpha=1,o.globalCompositeOperation="source-over"}}const m=110;function J(){const t=new Float32Array(m),n=new Float32Array(m),o=new Float32Array(m),r=new Float32Array(m),a=new Float32Array(m),s=new Float32Array(m),l=new Float32Array(m);for(let e=0;e<m;e++){t[e]=Math.random(),n[e]=Math.random();const c=Math.random()*2*Math.PI,h=.006+Math.random()*.014;o[e]=Math.cos(c)*h,r[e]=Math.sin(c)*h,l[e]=1.2+Math.random()*2.6}let p=0,d=0;return({draw:e,width:c,height:h,bass:f,beat:u,now:v,colors:C})=>{const y=p===0?0:Math.min(.1,(v-p)/1e3);if(p=v,u){d=1;const i=.1+f*.22;for(let g=0;g<m;g++){const M=t[g]-.5,b=n[g]-.5,S=Math.hypot(M,b)||1,I=i*(.5+Math.random());a[g]=a[g]+M/S*I,s[g]=s[g]+b/S*I}}d*=Math.exp(-y*5);const x=Math.exp(-y*2.4),L=1+f*1.6;for(let i=0;i<m;i++)a[i]=a[i]*x,s[i]=s[i]*x,t[i]=t[i]+(o[i]*L+a[i])*y,n[i]=n[i]+(r[i]*L+s[i])*y,(t[i]<-.02||t[i]>1.02||n[i]<-.02||n[i]>1.02)&&(t[i]=Math.random(),n[i]=Math.random(),a[i]=0,s[i]=0);e.clearRect(0,0,c,h);const Q=1+d*.7+f*.4;for(const[i,g]of[[2.6,.14],[1,.9]]){e.globalAlpha=g;for(let M=0;M<C.length;M++){e.fillStyle=w(C[M]),e.beginPath();for(let b=M;b<m;b+=C.length){const S=t[b]*c,I=n[b]*h,k=l[b]*Q*i;e.moveTo(S+k,I),e.arc(S,I,k,0,2*Math.PI)}e.fill()}}e.globalAlpha=1}}function Z(t){switch(t){case"ring":return D();case"waveform":return H();case"particles":return J()}}function T(){return window.SiloVis}function K(t,n,o=null){const r=T(),{width:a,height:s}=G[t],l=document.createElement("canvas");l.width=a,l.height=s,l.className=t,l.dataset.visualizerStyle=t,n.insertBefore(l,o);const p=l.getContext("2d");if(!p){r.fail("no 2d canvas");return}const d=W(r),e=new Uint8Array(1024).fill(128),c=Z(t);let h=0;r.onFrame(f=>{c({draw:p,width:a,height:s,levels:f.spectrum,wave:e,bass:f.bass,beat:f.beat,now:f.time,colors:d()});let u=0;for(const v of f.spectrum)v>u&&(u=v);l.dataset.level=String(u),f.beat&&(l.dataset.beats=String(++h))}),r.ready()}const R=T(),P=U({round:!0,gentle:!1,moving:!1});R.on("track",t=>P.track(t)),R.on("init",t=>P.lyrics(t.view.lyrics)),R.on("view",t=>P.lyrics(t.lyrics)),K("ring",P.center,P.center.lastElementChild)})();
