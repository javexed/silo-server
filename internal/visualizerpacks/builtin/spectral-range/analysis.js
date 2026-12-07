// What the picture makes of the music. The same file in every hand-written
// pack that has it (TestBuiltinSharedFilesAlike). Everything is derived per frame from
// the unsmoothed spectra the television sends: two 4096-point ones (left,
// right), and a 1024-point one with the waveform for transients.
//
// What the picture reads (all 0..1 unless said otherwise):
//   raw/fast/slow/sustain[band]  per-band level, mono (band 0 = 30 Hz ... last = 16 kHz, log spaced)
//   rawL/rawR/fastL/fastR[band]  the same per channel
//   punch/punchL/punchR[band]    level with what has just risen brought out and what merely stays loud held back:
//                                dense, loud music keeps its relief instead of pinning everything at the top
//   flux[band]                   positive change this frame (onset strength per band)
//   pan[band]                    -1 left ... +1 right
//   groups: sub,bass,lowmid,mid,high,air   level per broad range (fast envelope)
//   kick/snare/hat               pulses: jump to the hit's strength, then decay
//   kickCount/snareCount/hatCount/dropCount   counters, to trigger discrete events
//   loud, loudLong               loudness now and over ~5 s, auto-gained
//   tension                      0..1, rises while the low end is missing in a playing track (a build or break)
//   drop                         pulse when the low end comes back after a break, or loudness leaps
//   centroid                     brightness of the spectrum 0..1
//   chroma[12]                   pitch-class strengths (C..B), for harmony-driven colour
//   wave[1024]                   mono waveform -1..1

(function () {
"use strict";
const FFT = 4096;
const TFFT = 1024;

class Analysis {
  constructor(sampleRate, { bands = 64 } = {}) {
    this.NB = bands;
    this.sampleRate = sampleRate;
    const n = FFT / 2, NB = bands;
    this.dbL = new Float32Array(n); this.dbR = new Float32Array(n); this.dbT = new Float32Array(TFFT / 2);
    this.wave = new Float32Array(TFFT);
    // what the frequencies are when nothing was sent for them: silence
    this.dbL.fill(-140); this.dbR.fill(-140); this.dbT.fill(-140);
    const f32 = () => new Float32Array(NB);
    this.raw = f32(); this.fast = f32(); this.slow = f32(); this.sustain = f32(); this.flux = f32(); this.pan = f32();
    this.rawL = f32(); this.rawR = f32(); this.fastL = f32(); this.fastR = f32(); this.punch = f32(); this.punchL = f32(); this.punchR = f32();
    this.chroma = new Float32Array(12);
    // band edges in (fractional) bins, and the tilt that lifts the top end to where it can be seen
    const binHz = sampleRate / FFT;
    this.edges = new Float32Array(NB + 1); this.hz = f32(); this.tilt = f32();
    for (let i = 0; i <= NB; i++) this.edges[i] = (30 * Math.pow(16000 / 30, i / NB)) / binHz;
    for (let i = 0; i < NB; i++) {
      this.hz[i] = Math.sqrt(this.edges[i] * this.edges[i + 1]) * binHz;
      this.tilt[i] = Math.max(-4, Math.min(18, 3.2 * Math.log2(this.hz[i] / 250)));
    }
    const range = (lo, hi) => [this.hz.findIndex((h) => h >= lo), Math.max(1, this.hz.findIndex((h) => h >= hi))];
    this.ranges = { sub: range(0, 60), bass: range(60, 250), lowmid: range(250, 800), mid: range(800, 2500), high: range(2500, 6000), air: [this.hz.findIndex((h) => h >= 6000), NB] };
    this.sub = this.bass = this.lowmid = this.mid = this.high = this.air = 0;
    this.ref = -40; // auto gain: the loudest band lately, dB
    this.kick = this.snare = this.hat = 0; this.kickCount = this.snareCount = this.hatCount = this.dropCount = 0;
    this.loud = this.loudLong = 0; this.rmsPeak = 0.05; this.tension = this.drop = 0; this.centroid = 0.4;
    this.bassRef = 0.2; this.bassGone = 0; this.sinceDrop = 99; this.dropAge = 99;
    // onset detectors on the short window: [from Hz, to Hz]
    const tb = sampleRate / TFFT;
    this.det = [
      { name: "kick", lo: Math.max(1, Math.round(35 / tb)), hi: Math.round(160 / tb), ratio: 2.2, gap: 0.11, tau: 0.22 },
      { name: "snare", lo: Math.round(1500 / tb), hi: Math.round(6000 / tb), ratio: 2.0, gap: 0.09, tau: 0.16 },
      { name: "hat", lo: Math.round(7000 / tb), hi: Math.round(15000 / tb), ratio: 1.7, gap: 0.05, tau: 0.07 },
    ].map((d) => ({ ...d, prev: 0, mean: 0, peak: 0, last: -1 }));
    this.active = 0; // seconds of sound heard
    this.t = 0; this.playing = false;
  }

  _bands(db, out) {
    const e = this.edges, NB = this.NB, floor = this.ref - 52;
    for (let i = 0; i < NB; i++) {
      const a = e[i], b = e[i + 1];
      let v;
      if (b - a < 1.5) {
        const c = (a + b) / 2, k = Math.floor(c), fr = c - k;
        v = Math.max(-140, db[k]) * (1 - fr) + Math.max(-140, db[k + 1]) * fr;
      } else {
        v = -140;
        for (let k = Math.round(a); k < Math.round(b); k++) if (db[k] > v) v = db[k];
      }
      v += this.tilt[i];
      const lv = Math.min(1, Math.max(0, (v - floor) / 52));
      out[i] = lv * lv;
    }
  }

  /** Takes a frame of music from the television: `left`, `right` (4096-point spectra, dB), `db` (1024-point, dB) and `waveform`. */
  update(dt, music) {
    dt = Math.min(0.1, Math.max(0.001, dt));
    this.t += dt;
    const { dbL, dbR, dbT, NB } = this;
    if (music.left && music.left.length === dbL.length) dbL.set(music.left);
    if (music.right && music.right.length === dbR.length) dbR.set(music.right);
    if (music.db.length === dbT.length) dbT.set(music.db);
    if (music.waveform.length === this.wave.length) this.wave.set(music.waveform);
    // loudness
    let sq = 0;
    for (let i = 0; i < TFFT; i++) sq += this.wave[i] * this.wave[i];
    const rms = Math.sqrt(sq / TFFT);
    this.playing = rms > 1e-4;
    if (this.playing) this.active += dt;
    this.rmsPeak = Math.max(0.02, rms, this.rmsPeak * Math.exp(-dt / 25));
    const ln = Math.min(1, rms / this.rmsPeak);
    this.loud += (ln - this.loud) * (1 - Math.exp(-dt / (ln > this.loud ? 0.05 : 0.35)));
    this.loudLong += (ln - this.loudLong) * (1 - Math.exp(-dt / 5));
    // auto gain reference from the loudest tilted bin region
    let top = -140;
    for (let i = 0; i < NB; i++) {
      const k = Math.round((this.edges[i] + this.edges[i + 1]) / 2);
      const v = Math.max(dbL[k], dbR[k]) + this.tilt[i];
      if (v > top) top = v;
    }
    this.ref = Math.max(-70, top, this.ref - dt * 1.2);
    // bands
    const prev = this._prev ?? (this._prev = new Float32Array(NB));
    prev.set(this.raw);
    this._bands(dbL, this.rawL); this._bands(dbR, this.rawR);
    const aRel = Math.exp(-dt / 0.13), sA = 1 - Math.exp(-dt / 0.15), sR = 1 - Math.exp(-dt / 0.8), susA = 1 - Math.exp(-dt / 0.4);
    let cs = 0, cw = 0;
    for (let i = 0; i < NB; i++) {
      const l = this.rawL[i], r = this.rawR[i], m = Math.sqrt((l * l + r * r) / 2);
      this.raw[i] = m;
      this.flux[i] = Math.max(0, m - prev[i]);
      this.fast[i] = Math.max(m, this.fast[i] * aRel);
      this.fastL[i] = Math.max(l, this.fastL[i] * aRel);
      this.fastR[i] = Math.max(r, this.fastR[i] * aRel);
      this.slow[i] += (m - this.slow[i]) * (m > this.slow[i] ? sA : sR);
      this.sustain[i] = m < this.sustain[i] ? Math.max(m, this.sustain[i] - dt * 3) : this.sustain[i] + (m - this.sustain[i]) * susA;
      const sl = this.slow[i], pk = (v) => Math.min(1, 0.5 * v + 1.7 * Math.max(0, v - sl));
      this.punch[i] = pk(this.fast[i]); this.punchL[i] = pk(this.fastL[i]); this.punchR[i] = pk(this.fastR[i]);
      const p = l + r > 0.02 ? (r - l) / (l + r) : 0;
      this.pan[i] += (p - this.pan[i]) * (1 - Math.exp(-dt / 0.25));
      cs += m * i; cw += m;
    }
    if (cw > 0.01) this.centroid += (cs / cw / NB - this.centroid) * (1 - Math.exp(-dt / 0.3));
    for (const [name, [a, b]] of Object.entries(this.ranges)) {
      let s = 0;
      for (let i = a; i < b; i++) s += this.fast[i];
      this[name] = s / Math.max(1, b - a);
    }
    // onsets
    for (const d of this.det) {
      let p = 0;
      for (let k = d.lo; k <= d.hi; k++) p += Math.pow(10, Math.max(-140, dbT[k]) / 10);
      const flux = Math.max(0, p - d.prev);
      d.prev = p;
      d.peak = Math.max(flux, d.peak * Math.exp(-dt / 12));
      const hit = flux > d.mean * d.ratio && flux > 0.07 * d.peak && flux > 1e-7 * (d.hi - d.lo + 1) && this.t - d.last > d.gap && rms > 0.004 && this.active > 0.6;
      d.mean += (flux - d.mean) * (1 - Math.exp(-dt / 0.9));
      this[d.name] *= Math.exp(-dt / d.tau);
      if (hit) {
        d.last = this.t;
        const strength = Math.min(1, 0.45 + 0.55 * Math.min(1, flux / (d.mean * d.ratio * 4 + 1e-12)));
        this[d.name] = Math.max(this[d.name], strength);
        this[d.name + "Count"]++;
      }
    }
    // build-ups and drops: the low end missing from a track that goes on playing, then coming back
    const [b0, b1] = [this.ranges.sub[0], this.ranges.bass[1]];
    let bassSlow = 0, bassFast = 0;
    for (let i = b0; i < b1; i++) { bassSlow += this.slow[i]; bassFast += this.fast[i]; }
    bassSlow /= b1 - b0; bassFast /= b1 - b0;
    this.bassRef = Math.max(0.08, bassSlow, this.bassRef * Math.exp(-dt / 40));
    this.sinceDrop += dt; this.dropAge += dt;
    this.drop *= Math.exp(-dt / 1.1);
    const fire = (s) => { this.drop = Math.max(this.drop, s); this.dropCount++; this.sinceDrop = 0; this.dropAge = 0; this.bassGone = 0; };
    if (this.loud > 0.06 && bassSlow < 0.45 * this.bassRef) this.bassGone += dt;
    else if (bassSlow > 0.7 * this.bassRef) {
      if (this.bassGone > 1.5 && this.sinceDrop > 3) fire(Math.min(1, 0.6 + this.bassGone / 12));
      this.bassGone = Math.max(0, this.bassGone - dt * 4);
    }
    if (this.loud > 0.3 && this.loud > 2.2 * this.loudLong + 0.05 && this.loudLong > 0.04 && this.sinceDrop > 5 && this.active > 6) fire(0.75);
    const want = Math.min(1, Math.max(0, (this.bassGone - 0.8) / 7));
    this.tension += (want - this.tension) * (1 - Math.exp(-dt / (want > this.tension ? 0.6 : 0.25)));
    // chroma, 130 Hz .. 4 kHz
    const binHz = this.sampleRate / FFT, ch = this._ch ?? (this._ch = new Float32Array(12));
    ch.fill(0);
    for (let k = Math.ceil(130 / binHz); k < 4000 / binHz; k++) {
      const d = Math.max(dbL[k], dbR[k]);
      if (d < this.ref - 45 || d < Math.max(dbL[k - 1], dbR[k - 1]) || d < Math.max(dbL[k + 1], dbR[k + 1])) continue; // local peaks only
      const pc = ((Math.round(12 * Math.log2((k * binHz) / 440)) % 12) + 12 + 9) % 12; // A=9
      ch[pc] += Math.pow(10, (d - this.ref) / 20);
    }
    let mx = 1e-6;
    for (let i = 0; i < 12; i++) if (ch[i] > mx) mx = ch[i];
    const cA = 1 - Math.exp(-dt / 0.18);
    for (let i = 0; i < 12; i++) this.chroma[i] += (ch[i] / mx * Math.min(1, this.loud * 4) - this.chroma[i]) * cA;
  }

  /** The hue (0..1) the harmony points to: the pitch classes as a colour wheel, weighted by strength. */
  chromaHue() {
    let x = 0, y = 0;
    for (let i = 0; i < 12; i++) { const a = (i * 7 % 12) / 12 * Math.PI * 2; x += Math.cos(a) * this.chroma[i]; y += Math.sin(a) * this.chroma[i]; }
    return { hue: (Math.atan2(y, x) / (Math.PI * 2) + 1) % 1, strength: Math.min(1, Math.hypot(x, y) / 3) };
  }
}

window.MusicAnalysis = Analysis;
})();
