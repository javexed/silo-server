/* Fluid: built from web/src/visualizerPacks/fluid by web/scripts/build-visualizer-packs.mjs. Do not edit; run make visualizer-packs. */
(function(){"use strict";const J=[[255,255,255],[198,208,224]];function Ue(t){let o=J;return t.on("track",i=>{i.colors.length>=2?o=i.colors:i.colors.length===1?o=[i.colors[0],J[0]]:o=J}),()=>o}function Ae(){return window.SiloVis}function Fe(){return window.__siloTvGraphics??{}}function Le(t){return t.state.size?.dpr||window.devicePixelRatio||1}const Me=2160,be=1440;function ne(t,o){const i=Math.min(be,Math.max(720,o));return t<=0?{sim:256,dye:i,pressureIterations:20}:t===1?{sim:192,dye:Math.round(i*.7),pressureIterations:16}:{sim:128,dye:Math.round(i*.5),pressureIterations:12}}function Be(t,o){const i=Math.max(180,Math.min(Me,Math.round(o))),e=o>0?t/o:16/9;return{width:Math.round(i*e),height:i}}const Ie=.5,Pe=1,we=.8,Ce=7,Ne=.72,Oe=2.6,Ve=.32,Ge=`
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
}`,ze=`
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
uniform sampler2D uTexture;
void main () {
  gl_FragColor = texture2D(uTexture, vUv);
}`,He=`
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
uniform sampler2D uTexture;
uniform float value;
void main () {
  gl_FragColor = value * texture2D(uTexture, vUv);
}`,Xe=`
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
}`,We=`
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
}`,Ye=`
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
}`,ke=`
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
}`,Ke=`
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
}`,je=`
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
}`,Qe=`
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
}`,$e=`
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
  float light = ${Ne.toFixed(3)} * (1.0 - exp(-top * ${Oe.toFixed(3)})) * diffuse * (0.45 + 0.55 * colour) * (1.0 + ${Ve.toFixed(3)} * glow);
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor = vec4(hue * light + (grain - 0.5) / 255.0, 1.0);
}`;function qe(t,o){const i=t.getContext("webgl2",{alpha:!1,depth:!1,stencil:!1,antialias:!1,preserveDrawingBuffer:!1,powerPreference:"high-performance"});if(!i)return null;const e=i;if(!e.getExtension("EXT_color_buffer_float")&&!e.getExtension("EXT_color_buffer_half_float"))return null;const f=(r,a)=>{const n=e.createTexture();e.bindTexture(e.TEXTURE_2D,n),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.NEAREST),e.texImage2D(e.TEXTURE_2D,0,r,4,4,0,a,e.HALF_FLOAT,null);const v=e.createFramebuffer();e.bindFramebuffer(e.FRAMEBUFFER,v),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,n,0);const p=e.checkFramebufferStatus(e.FRAMEBUFFER)===e.FRAMEBUFFER_COMPLETE;return e.deleteFramebuffer(v),e.deleteTexture(n),p},m=r=>r.find(({internalFormat:a,format:n})=>f(a,n))??null,E={internalFormat:e.RGBA16F,format:e.RGBA},x={internalFormat:e.RG16F,format:e.RG},M={internalFormat:e.R16F,format:e.RED},d={rgba:m([E]),rg:m([x,E]),r:m([M,x,E])};if(!d.rgba||!d.rg||!d.r)return null;const{rgba:u,rg:s,r:T}=d,F=(r,a)=>{const n=e.createShader(r);return n?(e.shaderSource(n,a),e.compileShader(n),e.getShaderParameter(n,e.COMPILE_STATUS)?n:null):null},R=F(e.VERTEX_SHADER,Ge),c=r=>{const a=F(e.FRAGMENT_SHADER,r),n=e.createProgram();if(!R||!a||!n||(e.attachShader(n,R),e.attachShader(n,a),e.bindAttribLocation(n,0,"aPosition"),e.linkProgram(n),!e.getProgramParameter(n,e.LINK_STATUS)))return null;const v={},p=e.getProgramParameter(n,e.ACTIVE_UNIFORMS);for(let w=0;w<p;w++){const X=e.getActiveUniform(n,w)?.name;X&&(v[X]=e.getUniformLocation(n,X))}return{program:n,uniforms:v}},y={copy:c(ze),clear:c(He),splat:c(Xe),advection:c(We),divergence:c(Ye),curl:c(ke),vorticity:c(Ke),pressure:c(je),gradientSubtract:c(Qe),display:c($e)};if(Object.values(y).some(r=>r===null))return null;const z=y.copy,te=y.clear,I=y.splat,b=y.advection,re=y.divergence,ie=y.curl,N=y.vorticity,Y=y.pressure,k=y.gradientSubtract,K=y.display;e.bindBuffer(e.ARRAY_BUFFER,e.createBuffer()),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,-1,1,1,1,1,-1]),e.STATIC_DRAW),e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,e.createBuffer()),e.bufferData(e.ELEMENT_ARRAY_BUFFER,new Uint16Array([0,1,2,0,2,3]),e.STATIC_DRAW),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.enableVertexAttribArray(0),e.disable(e.BLEND),e.clearColor(0,0,0,1);const S=r=>{r?(e.viewport(0,0,r.width,r.height),e.bindFramebuffer(e.FRAMEBUFFER,r.fbo)):(e.viewport(0,0,e.drawingBufferWidth,e.drawingBufferHeight),e.bindFramebuffer(e.FRAMEBUFFER,null)),e.drawElements(e.TRIANGLES,6,e.UNSIGNED_SHORT,0)},h=(r,a)=>(e.activeTexture(e.TEXTURE0+a),e.bindTexture(e.TEXTURE_2D,r.texture),a),O=(r,a,n,v)=>{e.activeTexture(e.TEXTURE0);const p=e.createTexture();e.bindTexture(e.TEXTURE_2D,p),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,v),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,v),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),e.texImage2D(e.TEXTURE_2D,0,n.internalFormat,r,a,0,n.format,e.HALF_FLOAT,null);const w=e.createFramebuffer();return e.bindFramebuffer(e.FRAMEBUFFER,w),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,p,0),e.viewport(0,0,r,a),e.clear(e.COLOR_BUFFER_BIT),{texture:p,fbo:w,width:r,height:a}},oe=r=>{e.deleteFramebuffer(r.fbo),e.deleteTexture(r.texture)},H=(r,a,n,v)=>({read:O(r,a,n,v),write:O(r,a,n,v)}),P=r=>{[r.read,r.write]=[r.write,r.read]},De=(r,a,n,v)=>{if(r.read.width===a&&r.read.height===n)return r;const p=H(a,n,v,e.LINEAR);return e.useProgram(z.program),e.uniform1i(z.uniforms.uTexture,h(r.read,0)),S(p.read),oe(r.read),oe(r.write),p},j=r=>{const a=e.drawingBufferWidth/Math.max(1,e.drawingBufferHeight);return a>=1?[Math.round(r*a),Math.round(r)]:[Math.round(r),Math.round(r/a)]};let Se=o.pressureIterations,[U,_]=j(o.sim),[Q,$]=j(o.dye),B=H(Q,$,u,e.LINEAR),g=H(U,_,s,e.LINEAR),V=O(U,_,T,e.NEAREST),q=O(U,_,T,e.NEAREST),L=H(U,_,T,e.NEAREST);return{splat(r,a,n,v,p,w){const X=e.drawingBufferWidth/Math.max(1,e.drawingBufferHeight);e.useProgram(I.program),e.uniform1i(I.uniforms.uTarget,h(g.read,0)),e.uniform1f(I.uniforms.aspectRatio,X),e.uniform2f(I.uniforms.point,r,a),e.uniform3f(I.uniforms.color,n*_,v*_,0),e.uniform1f(I.uniforms.radius,w),S(g.write),P(g),e.uniform1i(I.uniforms.uTarget,h(B.read,0)),e.uniform3f(I.uniforms.color,p[0],p[1],p[2]),S(B.write),P(B)},step(r){const a=1/U,n=1/_;e.useProgram(ie.program),e.uniform2f(ie.uniforms.texelSize,a,n),e.uniform1i(ie.uniforms.uVelocity,h(g.read,0)),S(q),e.useProgram(N.program),e.uniform2f(N.uniforms.texelSize,a,n),e.uniform1i(N.uniforms.uVelocity,h(g.read,0)),e.uniform1i(N.uniforms.uCurl,h(q,1)),e.uniform1f(N.uniforms.curl,Ce),e.uniform1f(N.uniforms.dt,r),S(g.write),P(g),e.useProgram(re.program),e.uniform2f(re.uniforms.texelSize,a,n),e.uniform1i(re.uniforms.uVelocity,h(g.read,0)),S(V),e.useProgram(te.program),e.uniform1i(te.uniforms.uTexture,h(L.read,0)),e.uniform1f(te.uniforms.value,we),S(L.write),P(L),e.useProgram(Y.program),e.uniform2f(Y.uniforms.texelSize,a,n),e.uniform1i(Y.uniforms.uDivergence,h(V,0));for(let p=0;p<Se;p++)e.uniform1i(Y.uniforms.uPressure,h(L.read,1)),S(L.write),P(L);e.useProgram(k.program),e.uniform2f(k.uniforms.texelSize,a,n),e.uniform1i(k.uniforms.uPressure,h(L.read,0)),e.uniform1i(k.uniforms.uVelocity,h(g.read,1)),S(g.write),P(g),e.useProgram(b.program),e.uniform2f(b.uniforms.texelSize,a,n);const v=h(g.read,0);e.uniform1i(b.uniforms.uVelocity,v),e.uniform1i(b.uniforms.uSource,v),e.uniform1f(b.uniforms.dt,r),e.uniform1f(b.uniforms.dissipation,Pe),S(g.write),P(g),e.uniform1i(b.uniforms.uVelocity,h(g.read,0)),e.uniform1i(b.uniforms.uSource,h(B.read,1)),e.uniform1f(b.uniforms.dissipation,Ie),S(B.write),P(B)},render(r=0){e.useProgram(K.program),e.uniform1f(K.uniforms.glow,r),e.uniform2f(K.uniforms.texelSize,1/e.drawingBufferWidth,1/e.drawingBufferHeight),e.uniform1i(K.uniforms.uTexture,h(B.read,0)),S(null)},finish(){e.bindFramebuffer(e.FRAMEBUFFER,null),e.readPixels(0,0,1,1,e.RGBA,e.UNSIGNED_BYTE,new Uint8Array(4))},setQuality(r){if(Se=r.pressureIterations,[U,_]=j(r.sim),[Q,$]=j(r.dye),B=De(B,Q,$,u),g=De(g,U,_,s),V.width!==U||V.height!==_){for(const a of[V,q,L.read,L.write])oe(a);V=O(U,_,T,e.NEAREST),q=O(U,_,T,e.NEAREST),L=H(U,_,T,e.NEAREST)}},sizes:()=>({sim:[U,_],dye:[Q,$]}),dispose(){e.getExtension("WEBGL_lose_context")?.loseContext()}}}const Je=.18,Ze=[[38,66,150],[22,112,124],[92,52,146]];function ae(t){const o=i=>{const e=Math.max(...i);return e>0?(e-Math.min(...i))/e:0};return t.length===0||t.every(i=>o(i)<Je)?[...Ze]:t.map(i=>{const e=(i[0]+i[1]+i[2])/3,f=i.map(x=>Math.max(0,e+(x-e)*1.6)),m=Math.max(...f);if(m===0)return[0,0,0];const E=85+85*Math.min(1,o(i)*1.4);return[f[0]/m*E,f[1]/m*E,f[2]/m*E]})}const et=3,tt=.04,rt=.8,it=3,ot=.7,nt=.005,at=1.2,st=.7,ut=.3,ct=1,lt=.02,se=.6,ft=1.5,ue=2,mt=.5,vt=.01,ce=.07,le=.1,dt=.3,fe=.65,me=t=>{const o=Math.max(...t);return o>0?(o-Math.min(...t))/o:0};function ve(t){const o=ae(t).filter(i=>me(i)>=dt).map(i=>{const e=me(i);if(e>=fe)return i;const f=Math.max(...i),m=fe/e;return[f-(f-i[0])*m,f-(f-i[1])*m,f-(f-i[2])*m]});return o.length>0?o:ae([])}function Z(t,o){return[t[0]/255*o,t[1]/255*o,t[2]/255*o]}function de(t,o){const i=o*(.14+t*.034);return{x:.5+.38*Math.sin(i*1.3+t*2.4)*Math.cos(i*.6+t),y:.5+.34*Math.cos(i+t*1.7)}}function gt(t=Math.random){let o=t()*600,i=0;const e=[];return({dt:f,beat:m,bands:E,colors:x})=>{const M=Math.min(le,Math.max(0,f)),d=[];for(let u=0;u<et;u++){const s=Math.min(1,E[u]),T=e[u]??s;if(e[u]=T+(s-T)*(1-Math.exp(-M/st)),s<tt)continue;const F=Math.min(1,Math.max(0,s-T)/ut),R=de(u,o),c=de(u,o+.05),y=Math.hypot(c.x-R.x,c.y-R.y)||1,z=ot*s*M;d.push({...R,dx:(c.x-R.x)/y*z,dy:(c.y-R.y)/y*z,color:Z(x[u%x.length],(rt*s+it*F)*M),radius:nt*(1+at*F)})}if(m){const u=t()*2*Math.PI,s=se+(ft-se)*Math.min(1,E[0]),T=.2+.6*t(),F=.25+.5*t();d.push({x:T,y:F,dx:Math.cos(u)*s,dy:Math.sin(u)*s,color:Z(x[i%x.length],ct),radius:lt});for(let R=0;R<ue;R++){const c=u+2*Math.PI*(R+1)/(ue+1);d.push({x:T+Math.cos(c)*ce,y:F+Math.sin(c)*ce,dx:Math.cos(c)*s,dy:Math.sin(c)*s,color:Z(x[(i+1)%x.length],mt),radius:vt})}i+=1}return o+=M,d}}function pt(){let t=0;return(o,i,e)=>(t*=Math.exp(-9*Math.min(le,Math.max(0,o))),i&&(t=Math.max(t,.6+.4*Math.min(1,Math.max(0,e)))),t)}const ht=1/20,xt=.9,ge=t=>t.map(o=>o.map(i=>Math.round(i)).join(",")).join(" "),A=Ae(),Tt=Ue(A),Et=Fe().timed===!0,Rt=gt(),yt=pt(),W=[];let C=ve([]),pe=null,l=null,D=null,G=A.state.quality,he=!1,xe=0,_t=0;const Te=()=>{const t=Le(A);return Be(window.innerWidth*t,window.innerHeight*t)},Ee=()=>{if(!l||!D)return;const{sim:t,dye:o}=D.sizes();l.dataset.quality=String(G),l.dataset.sim=t.join("x"),l.dataset.dye=o.join("x")},Re=t=>{if(t.preventDefault(),he){A.fail("the fluid's picture was lost twice");return}he=!0,ee()},Dt=()=>{l?.removeEventListener("webglcontextlost",Re),D?.dispose(),l?.remove(),l=null,D=null},ee=()=>{Dt();const t=document.createElement("canvas");Object.assign(t,Te());const o=qe(t,ne(G,t.height));return o?(l=t,D=o,t.dataset.visualizerStyle="fluid",t.dataset.inks=ge(C),t.addEventListener("webglcontextlost",Re),document.body.append(t),Ee(),!0):(A.fail("no fluid on this card"),!1)},ye=t=>{t!==G&&(G=t,l&&D?.setQuality(ne(G,l.height)),Ee())},_e=()=>{const t=Te();l&&(t.width!==l.width||t.height!==l.height)&&ee()};A.on("init",t=>{ye(t.quality),_e()}),A.on("quality",ye),A.on("size",_e),A.onFrame(t=>{if(!D||!l)return!1;const o=performance.now(),i=Math.min(ht,t.dt),e=t.playing,f=t.beat,m=e?t.bass:0,E=Tt();pe!==E&&(pe=E,C=ve(E),l.dataset.inks=ge(C));const x=Math.min(1,xt*i);for(let d=0;d<C.length;d++){const u=C[d],s=W[d]??u;W[d]=[s[0]+(u[0]-s[0])*x,s[1]+(u[1]-s[1])*x,s[2]+(u[2]-s[2])*x]}W.length=C.length;const M=Rt({dt:i,beat:f,bands:[m,e?t.mid:0,e?t.high:0],colors:W});for(const{x:d,y:u,dx:s,dy:T,color:F,radius:R}of M)D.splat(d,u,s,T,F,R);D.step(i),D.render(yt(i,f,m)),l.dataset.level=m.toFixed(3),xe+=M.length,l.dataset.splats=String(xe),f&&(l.dataset.beats=String(++_t)),Et&&(D.finish(),l.dataset.cost=(performance.now()-o).toFixed(2))},{finish:()=>D?.finish()}),ee()&&A.ready()})();
