/* Pulse and glow: built from web/src/visualizerPacks/pulse by web/scripts/build-visualizer-packs.mjs. Do not edit; run make visualizer-packs. */
(function(){"use strict";const p=[["#7a2e1f","#f6d7c3"],["#1f4e5f","#cde8f0"],["#5b4a1e","#f3e6b8"],["#2f2a5a","#d9d4ff"],["#1f5a3a","#cff0dc"],["#6a1f4a","#f7cfe6"],["#3a3a40","#e8e8ee"],["#7a5a12","#fbe7b0"],["#123f6a","#cfe3ff"],["#4a2a1a","#f1d9c8"],["#4f1f1f","#ffd6d6"],["#1d4d4a","#c9f2ec"]];function w(a){let e=2166136261;for(let n=0;n<a.length;n++)e^=a.charCodeAt(n),e=Math.imul(e,16777619);return e>>>0}function y(a){return a.trim().replace(/^the\s+/i,"").split(/[\s/]+/).map(e=>/[\p{L}\p{N}]/u.exec(e)?.[0]??"").filter(Boolean).slice(0,2).join("").toLocaleUpperCase()}function b(a){const e=a.trim().toLocaleLowerCase(),[n,r]=p[w(e)%p.length];return{background:n,foreground:r,initials:y(a)}}const m=[[255,255,255],[198,208,224]];function g(a,e=1){return`rgb(${a[0]} ${a[1]} ${a[2]} / ${e})`}const E=`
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
`;function L({round:a,gentle:e,moving:n}){const r=document.createElement("style");r.textContent=E,document.head.append(r);const t=document.createElement("div");t.className="center",e&&(t.dataset.gentle=""),t.dataset.moving="";const i=document.createElement("div");i.className="glow";const s=document.createElement("div");s.className="cover",t.append(i,s),document.body.append(t);const d=o=>{const c=o[0]??m[0];t.style.setProperty("--glow-a",g(c,.85)),t.style.setProperty("--glow-b",g(o[1]??c,.5))};d(m);let f=null;return{center:t,pulse(o,c){t.style.setProperty("--pulse",o.toFixed(3)),t.style.setProperty("--breath",c.toFixed(3))},track(o){if(d(o.colors),f?.close(),f=o.cover,s.replaceChildren(),o.cover){const u=document.createElement("canvas");u.width=o.cover.width,u.height=o.cover.height,u.getContext("2d")?.drawImage(o.cover,0,0),s.append(u);return}const c=b(o.album||o.artist||o.title),h=document.createElement("div");h.className="placeholder",h.style.backgroundColor=c.background,h.style.color=c.foreground;const v=document.createElement("span");v.textContent=c.initials,h.append(v),s.append(h)},lyrics(o){o?t.dataset.lyrics="":delete t.dataset.lyrics}}}function x(){return window.SiloVis}const C=.45,P=.1,S=.02,M=2.5,N=7e3,l=x();l.on("init",a=>{const e=a.reducedMotion,n=L({round:!1,gentle:e,moving:!0});n.center.dataset.visualizerStyle="pulse",l.on("track",i=>n.track(i)),n.lyrics(a.view.lyrics),l.on("view",i=>n.lyrics(i.lyrics));let r=0,t=0;l.onFrame(i=>{const{bass:s}=i;t+=(s-t)*.05;const d=e?s:Math.min(1,s*.55+Math.max(0,s-t)*M);r+=(d-r)*(e?S:d>r?C:P);const f=e?0:.5+.5*Math.sin(i.time/N*2*Math.PI);n.pulse(Math.min(1,r),f)}),l.ready()})})();
