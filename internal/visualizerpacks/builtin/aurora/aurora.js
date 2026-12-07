/* Aurora: built from web/src/visualizerPacks/aurora by web/scripts/build-visualizer-packs.mjs. Do not edit; run make visualizer-packs. */
(function(){"use strict";const p=[[255,255,255],[198,208,224]];function B(o){let t=p;return o.on("track",e=>{e.colors.length>=2?t=e.colors:e.colors.length===1?t=[e.colors[0],p[0]]:t=p}),()=>t}function E(o,t,e){return 1-Math.pow(1-o,t*1e3/e)}function D(){return window.SiloVis}const d=5,V={width:256,height:144},H={width:160,height:90};function O(o,t,e){for(let r=0;r<d;r++){const a=o*(.035+r*.011),n=e[r]??(e[r]={x:0,y:0,radius:0});n.x=.5+.4*Math.sin(a*1.3+r*2.4)*Math.cos(a*.7+r),n.y=.5+.36*Math.cos(a+r*1.7),n.radius=(.44+.07*Math.sin(a*2.1+r*.9))*(1+.2*t)*(1-r*.04)}return e}const W=.18,Y=[[38,66,150],[22,112,124],[92,52,146]];function z(o){const t=e=>{const r=Math.max(...e);return r>0?(r-Math.min(...e))/r:0};return o.length===0||o.every(e=>t(e)<W)?[...Y]:o.map(e=>{const r=(e[0]+e[1]+e[2])/3,a=e.map(l=>Math.max(0,r+(l-r)*1.6)),n=Math.max(...a);if(n===0)return[0,0,0];const s=85+85*Math.min(1,t(e)*1.4);return[a[0]/n*s,a[1]/n*s,a[2]/n*s]})}const U=.7,$=.5,C=.1,X=`
attribute vec2 a_corner;
varying vec2 v_at;
void main() {
  v_at = a_corner * 0.5 + 0.5;
  gl_Position = vec4(a_corner, 0.0, 1.0);
}`,Z=`
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_at;
uniform float u_aspect;
uniform float u_gain;
uniform vec3 u_blobs[${d}];
uniform vec3 u_colors[${d}];
void main() {
  vec2 at = vec2(v_at.x * u_aspect, v_at.y);
  vec3 mixed = vec3(0.0);
  float weight = 0.0;
  for (int blob = 0; blob < ${d}; blob++) {
    vec2 from = at - vec2(u_blobs[blob].x * u_aspect, u_blobs[blob].y);
    float radius = u_blobs[blob].z;
    float bell = exp(-dot(from, from) / (radius * radius));
    mixed += u_colors[blob] * bell;
    weight += bell;
  }
  vec3 color = (mixed / max(weight, 0.0001)) * (${C} + ${1-C} * (1.0 - exp(-weight * u_gain)));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor = vec4(color + (grain - 0.5) / 255.0, 1.0);
}`;function j(o){const t=o.getContext("webgl",{alpha:!1,antialias:!1,depth:!1});if(!t)return null;const e=(b,f)=>{const i=t.createShader(b);return i?(t.shaderSource(i,f),t.compileShader(i),t.getShaderParameter(i,t.COMPILE_STATUS)?i:null):null},r=e(t.VERTEX_SHADER,X),a=e(t.FRAGMENT_SHADER,Z),n=t.createProgram();if(!r||!a||!n||(t.attachShader(n,r),t.attachShader(n,a),t.linkProgram(n),!t.getProgramParameter(n,t.LINK_STATUS)))return null;t.useProgram(n),t.bindBuffer(t.ARRAY_BUFFER,t.createBuffer()),t.bufferData(t.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),t.STATIC_DRAW);const s=t.getAttribLocation(n,"a_corner");t.enableVertexAttribArray(s),t.vertexAttribPointer(s,2,t.FLOAT,!1,0,0),t.uniform1f(t.getUniformLocation(n,"u_aspect"),o.width/o.height);const l=t.getUniformLocation(n,"u_gain"),u=t.getUniformLocation(n,"u_blobs"),g=t.getUniformLocation(n,"u_colors"),v=[],R=new Float32Array(d*3),S=new Float32Array(d*3);return(b,f,i)=>{O(b,f,v);for(let h=0;h<d;h++){const{x:m,y:ot,radius:nt}=v[h];R.set([m,ot,nt],h*3);const T=i[h%i.length];S.set([T[0]/255,T[1]/255,T[2]/255],h*3)}t.uniform3fv(u,R),t.uniform3fv(g,S),t.uniform1f(l,U+$*f),t.drawArrays(t.TRIANGLE_STRIP,0,4)}}function K(o){const t=o.getContext("2d");if(!t)return null;const e=[];return(r,a,n)=>{const{width:s,height:l}=o;O(r,a,e),t.fillStyle="#000",t.fillRect(0,0,s,l);const u=Math.min(1,U+$*a)*.8;for(let g=0;g<d;g++){const{x:v,y:R,radius:S}=e[g],[b,f,i]=n[g%n.length],h=S*l*2,m=t.createRadialGradient(v*s,R*l,0,v*s,R*l,h);m.addColorStop(0,`rgb(${b} ${f} ${i} / ${u.toFixed(3)})`),m.addColorStop(.45,`rgb(${b} ${f} ${i} / ${(u*.45).toFixed(3)})`),m.addColorStop(1,`rgb(${b} ${f} ${i} / 0)`),t.fillStyle=m,t.fillRect(0,0,s,l)}}}const k=.12,q=.035,J=.04,Q=.035,L=50,tt=2.5,_=D(),et=B(_);let x=[],I=null;const G=o=>{o.held===!0?document.body.dataset.held="":delete document.body.dataset.held};_.on("init",o=>G(o.settings)),_.on("settings",G);let c,y=null;const w=[];let P=Math.random()*600,A=0,M=0;const N=()=>F(!1),F=o=>{if(c&&(c.removeEventListener("webglcontextlost",N),c.remove()),c=document.createElement("canvas"),Object.assign(c,o?V:H),y=o?j(c):K(c),!y&&o){F(!1);return}c.dataset.visualizerStyle="aurora",c.dataset.renderer=o?"webgl":"2d",c.addEventListener("webglcontextlost",N),document.body.append(c)};F(!0),_.onFrame(o=>{const t=o.dt;P+=Math.min(.2,t);const e=o.bass;M+=(e-M)*E(J,t,L);const r=Math.min(1,e*.5+Math.max(0,e-M)*tt);A+=(r-A)*E(r>A?k:q,t,L);const a=et();I!==a&&(I=a,x=z(a));const n=E(Q,t,L);for(let s=0;s<d;s++){const l=x[s%x.length],u=w[s]??l;w[s]=[u[0]+(l[0]-u[0])*n,u[1]+(l[1]-u[1])*n,u[2]+(l[2]-u[2])*n]}y?.(P,A,w),c.dataset.level=A.toFixed(3)}),_.ready()})();
