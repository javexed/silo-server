#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uSpec, uCover;
uniform vec2 uRes; uniform vec3 uCam, uC[5];
uniform float uTime, uKick, uSnare, uSnareAge, uBass, uMid, uHigh, uLoud, uTension, uDrop, uHue, uChroma[12];
const float RF = 1.75, HM = 1.5, CELL = 0.36;
// the dish: liquid stands LV deep right up to a rounded steel lip from RF to RD, LIP high
const float RD = RF + 0.32, LV = 0.07, LIP = 0.2;
float lip(float r){ float x = (r - 0.5 * (RF + RD)) / (0.5 * (RD - RF)); return LIP * sqrt(max(0.0, 1.0 - x * x)); }
// the cover panel behind the dish: its size and the height of its lower edge
const float PZ = 2.6, PS = 2.0, PB = 0.0;
vec2 panelUV(vec3 q){ return vec2(q.x / PS + 0.5, (q.y - PB) / PS); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec4 hexc(vec2 p){
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
  return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy * s) : vec4(h.zw, (hC.zw + 0.5) * s);
}
float baseH(float r){
  float w = mix(0.95, 0.5, uTension);
  return (0.05 + 0.26 * uBass + 0.10 * uKick + 0.55 * uTension) * exp(-r * r / (w * w));
}
float fluid(vec2 p){
  float r = length(p);
  float h = baseH(r);
  h += 0.018 * uSnare * sin(r * 24.0 - uSnareAge * 28.0) * exp(-r * 0.9);
  h += 0.004 * sin(r * 8.0 - uTime * 1.2) + 0.003 * sin(p.x * 5.0 + uTime * 0.7);
  float wr = 1.0 + 0.55 * r; // the lattice gets finer outward
  float ca = cos(uTime * 0.02), sa = sin(uTime * 0.02);
  vec4 hx = hexc(mat2(ca, -sa, sa, ca) * p * wr / CELL);
  float rc = length(hx.zw) * CELL;
  float rcw = (-1.0 + sqrt(1.0 + 2.2 * rc)) / 1.1;
  float u = clamp(rcw / (RF - 0.15), 0.0, 1.0);
  float lv = mix(texture(uSpec, vec2(u, 0.25)).r, texture(uSpec, vec2(u, 0.75)).r, smoothstep(-0.3, 0.3, p.x));
  float d = length(hx.xy);
  float sp = pow(max(0.0, 1.0 - d / 0.57), 2.3 - 0.8 * lv);
  float amp = lv * (0.8 + 0.4 * hash21(hx.zw)) * exp(-rcw * rcw / 2.9) * (1.0 + 0.35 * uKick + 0.7 * uDrop) * (1.0 - 0.9 * uTension) * (0.35 + 0.65 * smoothstep(0.0, 0.45, uLoud));
  h += sp * amp * 0.85 / (0.5 + 0.5 * wr);
  // a pool LV deep fills the dish to the lip, climbing it a little at the edge (the meniscus)
  return LV + h * smoothstep(RF, RF - 0.4, r) + 0.025 * exp(-max(RF + 0.04 - r, 0.0) / 0.06);
}
float liquid(vec2 p){ return length(p) < RF + 0.06 ? fluid(p) : 0.0; }
float surf(vec2 p){ return max(liquid(p), lip(length(p))); }
float march(vec3 ro, vec3 rd, int steps, out bool hit){
  hit = false;
  // the fluid lives inside a cylinder: march only the stretch of the ray that is in it
  float a = dot(rd.xz, rd.xz), b = dot(ro.xz, rd.xz), c = dot(ro.xz, ro.xz) - RD * RD;
  float t = 0.0, tEnd = 1e5;
  if (a < 1e-8) { if (c > 0.0) return 1e5; }
  else {
    float disc = b * b - a * c;
    if (disc <= 0.0) return 1e5;
    float sq = sqrt(disc);
    tEnd = (-b + sq) / a;
    if (tEnd <= 0.0) return 1e5;
    t = max((-b - sq) / a, 0.0);
  }
  if (ro.y + rd.y * t > HM) { if (rd.y >= 0.0) return 1e5; t = (ro.y - HM) / -rd.y; }
  float pt = t, ph = 1.0, h = 1.0;
  for (int i = 0; i < steps; i++) {
    vec3 p = ro + rd * t;
    h = p.y - surf(p.xz);
    if (h < 0.0008) { hit = true; break; }
    if (t > tEnd || (p.y > HM && rd.y > 0.0)) break;
    pt = t; ph = h;
    t += max(h * 0.2, 0.004);
  }
  if (hit) t = mix(pt, t, clamp(ph / max(ph - h, 1e-5), 0.0, 1.0));
  return t;
}
vec3 hue(float h){ vec3 c = 0.5 + 0.5 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67))); return c * c; }
vec3 env(vec3 ro, vec3 rd, float lod){
  vec3 col = vec3(0.003, 0.004, 0.007) + mix(uC[0], uC[1], rd.x * 0.5 + 0.5) * (0.02 + 0.05 * uLoud) * smoothstep(-0.1, 0.5, rd.y);
  if (rd.y > 0.01) { // softbox overhead: loudness
    vec2 q = (ro + rd * ((4.0 - ro.y) / rd.y)).xz;
    col += vec3(1.0, 0.96, 0.9) * smoothstep(2.6, 2.2, abs(q.x)) * smoothstep(1.5, 1.2, abs(q.y - 0.2)) * (1.6 + 5.0 * uLoud + 10.0 * uDrop);
  }
  if (rd.z > 0.01) { // the cover, a lit panel behind
    vec3 q = ro + rd * ((PZ - ro.z) / rd.z);
    vec2 c = panelUV(q);
    if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0) col += textureLod(uCover, c, lod).rgb * (0.7 + 1.3 * uLoud + 2.0 * uDrop);
  }
  if (abs(rd.x) > 0.01) { // strips at the sides: bass on the left, mids on the right
    float sx = sign(rd.x);
    vec3 q = ro + rd * ((sx * 4.5 - ro.x) / rd.x);
    float m = (smoothstep(0.55, 0.1, abs(q.y - 1.6)) + 0.6 * smoothstep(0.25, 0.02, abs(q.y - 0.5))) * smoothstep(3.6, 1.5, abs(q.z - 0.5));
    col += (sx < 0.0 ? uC[0] * (0.5 + 9.0 * uBass) : uC[1] * (0.5 + 9.0 * uMid)) * m;
  }
  for (int i = 0; i < 12; i++) { // the twelve pitch classes
    float a = float(i) / 12.0 * 6.2831853 + 0.26;
    vec3 d = normalize(vec3(cos(a), 0.85, sin(a)));
    float c = uChroma[i];
    col += hue(float(i) * 7.0 / 12.0) * pow(max(dot(rd, d), 0.0), 320.0) * (0.3 + c * c * 70.0);
  }
  return col;
}
vec3 normalAt(vec2 p){
  const float e = 0.004;
  return normalize(vec3(surf(p - vec2(e, 0)) - surf(p + vec2(e, 0)), 2.0 * e, surf(p - vec2(0, e)) - surf(p + vec2(0, e))));
}
vec3 film(vec3 n, vec3 v){ return mix(vec3(1.0), 0.6 + 0.9 * (0.5 + 0.5 * cos(6.2831853 * (dot(n, v) * 1.3 + uHue + vec3(0.0, 0.33, 0.67)))), 0.3); }
// what a surface point shows: fluid mirrors its surroundings, the dish is dark glazed stone
vec3 shade(vec3 p, vec3 rd, bool second){
  vec3 n = normalAt(p.xz);
  float pr = length(p.xz);
  bool isFluid = liquid(p.xz) >= lip(pr) && pr < RF + 0.06;
  vec3 r = reflect(rd, n);
  float cosv = max(dot(-rd, n), 0.0);
  float fr = (isFluid ? 0.28 : 0.035) + (isFluid ? 0.72 : 0.6) * pow(1.0 - cosv, 5.0);
  vec3 rc;
  if (second) rc = env(p, r, 2.0);
  else {
    bool h2;
    float t2 = march(p + n * 0.004, r, 64, h2);
    if (h2) {
      vec3 p2 = p + n * 0.004 + r * t2, n2 = normalAt(p2.xz), r2 = reflect(r, n2);
      rc = env(p2, r2, 2.5) * (0.28 + 0.72 * pow(1.0 - max(dot(-r, n2), 0.0), 5.0)) * film(n2, -r);
    } else rc = env(p, r, isFluid ? 1.0 : 3.5);
  }
  vec3 col = rc * fr * (isFluid ? film(n, -rd) : vec3(1.0));
  if (isFluid) {
    float ao = smoothstep(-0.03, 0.22, p.y - baseH(length(p.xz)));
    col *= 0.35 + 0.65 * ao;
    col += uC[0] * 0.012 * uKick;
  } else {
    float rr = length(p.xz);
    if (rr < RD) { // the rim: a rounded steel lip that catches the softbox and the cover's colour
      float k = clamp((rr - RF) / (RD - RF), 0.0, 1.0);
      vec3 rn = n;
      vec3 rr2 = reflect(rd, rn);
      col = env(p, rr2, 1.5) * (0.35 + 0.65 * pow(1.0 - max(dot(-rd, rn), 0.0), 3.0));
      col += mix(uC[0], vec3(1.0), 0.5) * (0.05 + 0.25 * uLoud + 0.6 * uDrop) * smoothstep(0.5, 0.0, abs(k - 0.5));
    } else { // the floor around it: matte and dark, with the dish's shadow at its foot
      col = vec3(0.004, 0.0045, 0.006) * (0.4 + 0.6 * smoothstep(RD, RD + 0.5, rr)) * smoothstep(4.5, 2.6, rr);
    }
  }
  return col;
}
void main(){
  vec2 q = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
  vec3 ro = uCam, f = normalize(vec3(0.0, 0.2, 0.4) - ro), rt = normalize(cross(vec3(0, 1, 0), f)), up = cross(f, rt);
  vec3 rd = normalize(f * 2.2 + rt * q.x * 2.0 + up * q.y * 2.0);
  bool hit;
  float t = march(ro, rd, 200, hit);
  vec3 col;
  // the cover stands upright on the floor behind the dish: seen directly where it is nearer than the floor
  float tf = rd.y < 0.0 ? ro.y / -rd.y : 1e9, tp = rd.z > 0.01 ? (PZ - ro.z) / rd.z : 1e9;
  vec2 c = panelUV(ro + rd * tp);
  bool onPanel = tp < tf && c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0;
  if (hit) col = shade(ro + rd * t, rd, false);
  else if (onPanel) {
    vec2 e = smoothstep(vec2(0.0), vec2(0.004), c) * smoothstep(vec2(1.0), vec2(0.996), c);
    // seen directly the cover is sharp and evenly lit, so it reads; the music only lifts it a little
    col = vec3(0.002, 0.003, 0.005) + textureLod(uCover, c, 0.0).rgb * e.x * e.y * (0.85 + 0.25 * uLoud + 0.6 * uDrop);
  }
  else if (rd.y < 0.0) { vec3 p = ro + rd * tf; p.y = 0.0; col = shade(p, rd, false); }
  else col = vec3(0.002, 0.003, 0.005); // the room itself stays dark
  o = vec4(max(col, 0.0), 1.0);
}
