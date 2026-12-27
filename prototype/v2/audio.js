/* HoldAudio: one glass wind chime whose direction is always audible. See CONTRACT.md. */
{
const G = typeof window !== 'undefined' ? window : globalThis;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, k) => a + (b - a) * k;
const db = x => Math.pow(10, x / 20), RAD = Math.PI / 180;
const wrap = a => ((a + 180) % 360 + 360) % 360 - 180;
const num = (x, d) => Number.isFinite(x) ? x : d;
const prng = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 };

const TUNE = {
  master: 1.25,        // overall level
  distDb: 15,         // direct level lost at dist 1, dB
  wetNear: .05, wetFar: .48, // reverb send at dist 0 / 1 (send keeps left/right)
  earDb: 2.5,           // extra full-band level lost at the far ear, dB
  earHiDb: 2.5,         // extra treble lost at the far ear, dB
  backDb: 5,          // treble lost directly behind, dB; mild, 5-10 kHz must survive
  dust: .9,           // continuous broadband glass dust, the main direction carrier
  spark: .7,          // tinkle layer, halved behind
  aheadDeg: 13,       // width of the "dead ahead" lobe, degrees
  ahead: .75,         // clear ringing layer inside the lobe
  halo: 0,           // steady tone that follows focus. Off: it told players they were right without any direction
  spread: 55,         // shards leave the true direction by this at scatter 1, degrees
  gapCalm: .40, gapWild: .10, // mean seconds between loud strikes, scatter 0 / 1
  smooth: .01,        // direction smoothing, seconds; browsers add a ~45 ms HRTF crossfade
};

/* ---------- synthesis into plain arrays ---------- */
// One struck piece of glass: inharmonic partials + low knock + broadband tick. Wraps, so loops are seamless.
function grain(b, sr, at, f, amp, dec, rnd, tick = 1) {
  const N = b.length, i0 = Math.floor(at * sr);
  for (const [r, a, d] of [[.5, .4, .25], [1, .7, 1], [2.76, .6, .6], [5.4, .55, .35], [8.9, .45, .2]]) {
    const w = 2 * Math.PI * f * r * (1 + (rnd() - .5) * .006) / sr; if (w > 2.7) continue;
    const n = Math.min(N, dec * d * 1.6 * sr | 0), k = Math.exp(-6.9 / (dec * d * sr)), c = 2 * Math.cos(w), at0 = .0008 * sr;
    let y1 = 0, y2 = -Math.sin(w), e = amp * a;
    for (let i = 0; i < n; i++) { b[(i0 + i) % N] += y1 * e * Math.min(1, i / at0, (n - i) / 64); const y = c * y1 - y2; y2 = y1; y1 = y; e *= k }
  }
  const n = .012 * sr | 0; let lp = 0;
  for (let i = 0; i < n; i++) { const x = rnd() * 2 - 1; lp += (x - lp) * .5; b[(i0 + i) % N] += (x * .6 + lp) * amp * tick * Math.exp(-i / (.0022 * sr)) * Math.min(1, i / 12) }
}
const level = (b, rms) => { let s = 0; for (const x of b) s += x * x; const k = rms / Math.sqrt(s / b.length); for (let i = 0; i < b.length; i++) b[i] *= k; return b };
// Extra far-ear loss per 15 degrees off the midline; flattens the HRTF dip near 90 so left/right keeps growing.
const EAR = [0, .3, .5, .56, .66, 1.08, 1.5, 1.5];
const F0 = 1180, SCALE = [1, 1.122, 1.335, 1.498, 1.782, 2];
function cloud(sr, rnd, sec, rate, pick) { // dense bed of small grains, evenly jittered so no gap is long
  const b = new Float32Array(sec * sr | 0), n = Math.round(sec * rate);
  for (let i = 0; i < n; i++) pick(b, (i + rnd() * .8) / n * sec, i);
  return b;
}
let memo = {};
function synth(sr, seed) {
  const key = sr + ':' + seed; if (memo.key === key) return memo;
  const r = prng(seed), pick = a => a[r() * a.length | 0], g = (b, t, f, a, d, k) => grain(b, sr, t, f, a, d, r, k);
  const body = [3.1, 3.7, 4.3].map((s, i) => level(cloud(sr, r, s, i ? 34 : 24, (b, t) => g(b, t, F0 * pick(SCALE) * (i ? .8 + r() * .5 : 1), .4 + .6 * r(), i ? .10 : .22, 1.2)), .1));
  const spark = level(cloud(sr, r, 2.9, 22, (b, t) => g(b, t, 4200 * (1 + r() * .9), .4 + .6 * r(), .09, .5)), .1);
  const dust = level(cloud(sr, r, 3.3, 45, (b, t) => {           // noise chips, 100 Hz to 16 kHz
    const N = b.length, i0 = t * sr | 0, a = .4 + .6 * r(), k = (.004 + .012 * r()) * sr; let lp = 0;
    for (let i = 0; i < k * 6; i++) { const x = r() * 2 - 1; lp += (x - lp) * .12; b[(i0 + i) % N] += (x * .5 + lp * 1.3) * a * Math.exp(-i / k) * Math.min(1, i / 24) }
  }), .1);
  const ahead = level(cloud(sr, r, 2, 5, (b, t, i) => g(b, i / 5, 3 * F0, i % 5 ? .7 : 1, .5, 1.5)), .1);
  const halo = level(cloud(sr, r, 2, 3, (b, t, i) => { g(b, i / 3, F0 / 2, 1, 1.1, .4); g(b, i / 3, F0 * .75, .6, .9, 0) }), .1);
  const one = (f, dec, tick) => { const b = new Float32Array(Math.max(.1, dec * 1.6) * sr | 0); grain(b, sr, 0, f, 1, dec, r, tick); let p = 0; for (const x of b) p = Math.max(p, Math.abs(x)); return b.map(x => x / p) };
  const strikes = SCALE.map(k => one(F0 * k, .9, 1.2)), shard = one(F0 * 2, .16, 1.4), close = one(F0 * .75, 3.2, .5);
  const ir = [0, 1].map(() => { const n = 1.3 * sr | 0, b = new Float32Array(n); for (let i = 0; i < n; i++) b[i] = (r() * 2 - 1) * Math.pow(1 - i / n, 4) * Math.min(1, i / (.004 * sr)); return b });
  return memo = { key, body, dust, spark, ahead, halo, strikes, shard, close, ir };
}

/* ---------- engine ---------- */
function build(ctx, destination, opt = {}) {
  const T = { ...TUNE, ...opt.tune }, sr = ctx.sampleRate, S = synth(sr, opt.seed || 1), rng = opt.rng || prng((opt.seed || 1) + 99);
  const buf = (...ch) => { const b = ctx.createBuffer(ch.length, ch[0].length, sr); ch.forEach((c, i) => b.getChannelData(i).set(c)); return b };
  const n = (type, o = {}) => { const x = ctx['create' + type](); for (const k in o) x[k] && typeof x[k] === 'object' && 'value' in x[k] ? x[k].value = o[k] : x[k] = o[k]; return x };
  const gain = v => n('Gain', { gain: v }), panner = () => n('Panner', { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0 });
  const B = { body: S.body.map(b => buf(b)), dust: buf(S.dust), spark: buf(S.spark), ahead: buf(S.ahead), halo: buf(S.halo), strikes: S.strikes.map(b => buf(b)), shard: buf(S.shard), close: buf(S.close) };

  const last = new Map();
  // Skips unchanged values: long automation lists are slow in some browsers.
  const set = (p, v, t, tau = .025) => { const o = last.get(p); if (o !== undefined && Math.abs(o - v) < 1e-3 * Math.max(.05, Math.abs(v))) return; last.set(p, v); p.setTargetAtTime(v, t, tau) };
  const place = (p, az, t, now) => {
    const x = Math.sin(az * RAD), z = -Math.cos(az * RAD);
    if (!p.positionX) return p.setPosition(x, 0, z);
    if (now) { p.positionX.value = x; p.positionY.value = 0; p.positionZ.value = z } else { set(p.positionX, x, t, .008); set(p.positionZ, z, t, .008) }
  };

  // emitters (true source + two shard clouds) -> ears -> dry + left/right-preserving reverb -> gate -> out
  const em = [0, 1, 2].map(i => { const g = gain(i ? 0 : 1), p = panner(); place(p, 0, 0, 1); g.connect(p); return { g, p } });
  const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  const sum = gain(1), pres = n('BiquadFilter', { type: 'peaking', frequency: 5000, Q: .8, gain: 0 });
  em.forEach(e => e.p.connect(sum)); sum.channelCount = 2; sum.channelCountMode = 'explicit'; sum.connect(pres); pres.connect(split);
  const ears = [0, 1].map(i => { const hi = n('BiquadFilter', { type: 'highshelf', frequency: 2600, gain: 0 }), g = gain(1); split.connect(hi, i); hi.connect(g); g.connect(merge, 0, i); return { hi, g } });
  const dry = gain(.5), wet = gain(.1), rv = ctx.createConvolver(), gate = gain(1), out = gain(0), safe = ctx.createWaveShaper();
  rv.buffer = buf(...S.ir);
  merge.connect(dry); dry.connect(gate); merge.connect(wet); wet.connect(rv); rv.connect(gate); gate.connect(out);
  const near = gain(1); near.connect(out);                       // events: dry, ungated
  const tail = gain(.25); tail.connect(rv); 
  // Linear to .7, then bends towards .97: cannot clip.
  const N = 4097, curve = new Float32Array(N); for (let i = 0; i < N; i++) { const x = (i / (N - 1) * 2 - 1) * 4, a = Math.abs(x); curve[i] = Math.sign(x) * (a < .7 ? a : .7 + .27 * Math.tanh((a - .7) / .27)) }
  const lim = n('DynamicsCompressor', { threshold: -12, knee: 8, ratio: 8, attack: .002, release: .12 });
  const pre = gain(.25); safe.curve = curve; out.connect(lim); lim.connect(pre); pre.connect(safe); safe.connect(destination);

  const layers = [[B.body[0], 0, .8], [B.body[1], 1, 1], [B.body[2], 2, 1], [B.spark, 0, 0], [B.ahead, 0, 0], [B.halo, 0, 0], [B.dust, 0, T.dust]].map(([b, e, v]) => { const g = gain(v); g.connect(em[e].g); return { b, g, v } });
  const [, , , spark, ahead, halo] = layers;
  let srcs = [], az = null, prev = 0, lastSet = -1, next = 0, quiet = false, seen = false, reach = false, on = false, W = { dist: .7, scatter: 0, focus: 0 };

  const shot = (b, dest, t, v, rate = 1) => {
    const s = ctx.createBufferSource(), g = gain(v); s.buffer = b; s.playbackRate.value = rate; s.connect(g); g.connect(dest); s.start(t);
    s.onended = () => { s.disconnect(); g.disconnect() };
  };
  const hall = (b, dir, t, v, rate) => { const p = panner(); place(p, dir, t, 1); shot(b, p, t, v, rate); p.connect(near); p.connect(tail); if (!ctx.startRendering) setTimeout(() => p.disconnect(), 4000) };

  function aim(t) {
    const s = W.scatter, o = T.spread * s, wob = 22 * s * Math.sin(t * 4.7);
    place(em[0].p, az, t); place(em[1].p, az + o + wob, t); place(em[2].p, az - o + wob, t);
  }
  function mix(t) {
    const { dist: d, scatter: s, focus: f } = W, a = az * RAD, c = Math.cos(a), sn = Math.sin(a);
    const back = .5 - .5 * Math.sin(c * Math.PI / 2), lobe = Math.exp(-((az / T.aheadDeg) ** 2)) * (1 - .75 * s);
    const q = Math.asin(Math.min(1, Math.abs(sn))) / RAD / 15, side = Math.sign(sn) * lerp(EAR[q | 0], EAR[(q | 0) + 1], q % 1), k = 1 - .6 * s;
    set(em[0].g.gain, 1 - .55 * s, t); set(em[1].g.gain, .6 * s, t); set(em[2].g.gain, .6 * s, t);
    ears.forEach((e, i) => {
      const x = (i ? 1 : -1) * side, away = Math.max(0, -x), to = Math.max(0, x);
      set(e.g.gain, db(to * k - T.earDb * away * k + 3 * back), t);
      set(e.hi.gain, -T.earHiDb * away * k - T.backDb * back * (1 - .3 * s), t);
    });
    set(pres.gain, 5 * lobe, t);
    set(spark.g.gain, (reach ? .1 : 1) * T.spark * (1 - .5 * back) * (1 - .5 * s), t);
    set(ahead.g.gain, (reach ? .15 : 1) * T.ahead * lobe, t);
    set(halo.g.gain, (reach ? .15 : 1) * T.halo * f, t, .08);
    set(dry.gain, db(-T.distDb * Math.pow(d, .8) - 1.5 * s), t);
    set(wet.gain, lerp(T.wetNear, T.wetFar, d) + .1 * s, t);
    for (const l of layers) if (l !== spark && l !== ahead && l !== halo) set(l.g.gain, l.v * (reach ? .1 : 1), t, .06); // make room for the pulse
    set(gate.gain, quiet ? 0 : 1, t, quiet ? .07 : .12);
  }

  return {
    ctx, tune: T, output: safe,
    start(t0 = ctx.currentTime) {
      if (!on) for (const p of last.keys()) p.cancelScheduledValues(0); // keep automation lists one round long
      last.clear(); quiet = seen = reach = false; az = null; lastSet = -1; prev = t0; next = t0 + .15; on = true;
      out.gain.cancelScheduledValues(t0); out.gain.setTargetAtTime(T.master, t0, .08);
      if (!srcs.length) srcs = layers.map(l => { const s = ctx.createBufferSource(); s.buffer = l.b; s.loop = true; s.connect(l.g); s.start(t0); s.onended = () => s.disconnect(); return s });
    },
    update(w, t = ctx.currentTime) {
      if (!on || !w) return;
      const dt = Math.max(0, t - prev), target = wrap(num(w.az, 0)); prev = t;
      W = { dist: clamp(num(w.dist, .7)), scatter: clamp(num(w.scatter, 0)), focus: clamp(num(w.focus, 0)) };
      az = az === null ? target : wrap(az + wrap(target - az) * (1 - Math.exp(-dt / T.smooth)));
      const held = w.phase === 'held' || w.phase === 'done';
      if (held) quiet = seen = true; else if (seen) quiet = seen = false;
      if ((w.phase === 'near') !== reach) { reach = !reach; next = t; lastSet = -1 }
      aim(t);
      if (lastSet < 0 || t - lastSet >= .03) { mix(t); lastSet = t }
      if (quiet) { next = t + .2; return }
      if (next < t - .3) next = t;                                // after a stall or suspend
      while (next <= t) {
        // Within reach: scattered tinkling becomes one steady, close pulse.
        if (reach) { shot(B.close, em[0].g, Math.max(t, next), .5); shot(B.shard, em[0].g, Math.max(t, next), .8); next += .55; continue }
        const s = W.scatter, e = rng() < s * .8 ? 1 + (rng() * 2 | 0) : 0, i = rng() * B.strikes.length | 0;
        shot(s > .5 && rng() < s ? B.shard : B.strikes[i], em[e].g, Math.max(t, next), .34 + .3 * rng(), 1 + (rng() - .5) * .5 * s);
        next += lerp(T.gapCalm, T.gapWild, s) * (.65 + .7 * rng());
      }
    },
    event(name, t = ctx.currentTime) {
      const d = az || 0;
      if (name === 'caught') { quiet = true; set(gate.gain, 0, t, .07); shot(B.close, near, t + .12, .45) }
      else if (name === 'released') { hall(B.strikes[3], 0, t, .3); hall(B.strikes[5], 0, t + .16, .18); hall(B.strikes[5], 0, t + .4, .07, 1.5) }
      else if (name === 'escaped') { quiet = false; for (let i = 0; i < 7; i++) hall(B.shard, d + (i % 2 ? 1 : -1) * i * 22, t + i * .045, .5 * Math.pow(.82, i), 1.5 - i * .12) }
      else if (name === 'locked') { hall(B.shard, d, t, .4, 1); hall(B.strikes[5], d, t + .08, .35) }
    },
    stop(t = ctx.currentTime) {
      if (!on) return; on = false;
      out.gain.cancelScheduledValues(t); out.gain.setTargetAtTime(0, t, .12);
      srcs.forEach(s => s.stop(t + 1)); srcs = [];
    },
  };
}

let live = null;
async function unlock(opt) {
  try { if (G.navigator && navigator.audioSession) navigator.audioSession.type = 'playback' } catch { }
  if (!live || live.ctx.state === 'closed') {
    const ctx = new (G.AudioContext || G.webkitAudioContext)({ latencyHint: 'interactive' });
    const wake = () => { if (ctx.state !== 'running' && ctx.state !== 'closed' && !document.hidden) ctx.resume().catch(() => { }) };
    document.addEventListener('visibilitychange', () => document.hidden ? ctx.suspend().catch(() => { }) : wake());
    for (const e of ['pointerdown', 'touchend']) document.addEventListener(e, wake, { passive: true });
    live = { ctx, engine: null };
  }
  const go = live.ctx.resume();                                   // must run inside the tap
  live.engine = live.engine || build(live.ctx, live.ctx.destination, opt);
  await Promise.race([go, new Promise(r => setTimeout(r, 1500))]); // iOS can leave resume() pending
  return live;
}

G.HoldAudio = { build, unlock, tune: TUNE };
}
