/* Simulated players. Each is make(rng, mode, ctl) -> act(o) -> {x,y} (finger on glass) or null (no finger).
   o = { t, dt, w, h } for deaf bots, plus o.ear (a percept from ear.js) for EAR bots, plus o.world for the oracle.
   The simulator only fills the field a bot has declared in `sense`, so an EAR bot cannot see world() even by mistake. */
{
const G = globalThis.HoldTest = globalThis.HoldTest || {};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), wrap = a => ((a + 180) % 360 + 360) % 360 - 180, RAD = Math.PI / 180;
G.rng = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const U = (r, a, b) => a + (b - a) * r();

/* ---------- motor skills: what fingers can do, shared by every bot. No knowledge of the sound. ---------- */
class Finger {
  constructor(r, w, h, origin) { Object.assign(this, { r, w, h, o: origin || { x: w / 2, y: h / 2 }, S: Math.min(w, h), p: null, gap: 0 }); }
  up() { this.p = null; return null; }
  hold() { if (!this.p) this.p = { x: this.w / 2 + U(this.r, -60, 60), y: this.h * .6 }; return this.jitter(); }
  jitter() { if (this.r() < .3) { this.p.x += (this.r() - .5) * .7; this.p.y += (this.r() - .5) * .7; } return { ...this.p }; }
  /* drag sideways at v screen-widths/s; re-grips with a 100 ms lift when it runs out of glass */
  drag(v, dt) {
    if (this.gap > 0) { this.gap -= dt; return this.up(); }
    if (!this.p) this.p = { x: v > 0 ? this.w * .15 : this.w * .85, y: this.h * .6 };
    this.p.x += v * this.S * dt;
    if (this.p.x < this.w * .08 || this.p.x > this.w * .92) { this.gap = .1; return this.up(); }
    return { ...this.p };
  }
  /* reach to a polar point around the player's place on the screen; quick but human: eases in, at most 1.6 widths/s */
  reach(deg, rad, dt, vmax = 1.6) {
    const gx = this.o.x + Math.sin(deg * RAD) * rad * this.S, gy = this.o.y - Math.cos(deg * RAD) * rad * this.S;
    if (!this.p) { this.p = { x: gx, y: gy }; return { ...this.p }; }
    const dx = gx - this.p.x, dy = gy - this.p.y, d = Math.hypot(dx, dy);
    if (d < 1.5) return this.jitter();
    const s = Math.min(d, Math.max(20, Math.min(vmax * this.S, d * 9)) * dt);
    this.p.x += dx / d * s; this.p.y += dy / d * s; return { ...this.p };
  }
}
/* The catch gesture of each mode, blind: press-hold-lift for turn (and v1), pull-hold-lift for point. */
function gesture(mode, f, hand, rad) {
  let t = 0;
  return dt => {
    t += dt;
    if (mode !== 'point') return t < .12 ? f.up() : t < 1.5 ? f.hold() : (f.up(), 'end');
    return t < 2 ? f.reach(hand, rad * .25, dt, 1.1) : t < 2.4 ? f.up() : 'end';
  };
}

/* Puts a finger somewhere and leaves it. fix = { x, y, every } pins the spot; every = seconds between blind tries of the catch gesture. */
const deafRest = fix => (r, mode, ctl, o0) => {       // unpinned: half never do anything else, half also try to catch
  const f = new Finger(r, o0.w, o0.h, ctl.origin), O = f.o, t0 = U(r, .2, 1.5);
  const spot = fix ? { x: fix.x * o0.w, y: fix.y * o0.h } : { x: U(r, .05, .95) * o0.w, y: U(r, .05, .95) * o0.h }, every = fix ? fix.every : r() < .5 ? U(r, 3, 12) : 0;
  const deg = Math.atan2(spot.x - O.x, O.y - spot.y) / RAD, rad = Math.hypot(spot.x - O.x, spot.y - O.y) / f.S; let g = null, next = t0 + every;
  return o => {
    if (o.t < t0) return null;
    if (g) { const q = g(o.dt); if (q !== 'end') return q; g = null; next = o.t + every; return f.up(); }
    if (every && o.t > next) { g = gesture(mode, f, deg, rad); return f.p; }
    if (!f.p) f.p = { ...spot }; return f.jitter();
  };
};
const deafDrift = (r, mode, ctl, o0) => {             // finger wanders slowly, with pauses, and tries to catch now and then
  const f = new Finger(r, o0.w, o0.h, ctl.origin); let a = U(r, -180, 180), va = 0, move = true, sw = 1, g = null, next = U(r, 5, 10); const top = U(r, .05, .5);
  return o => {
    if (g) { const q = g(o.dt); if (q !== 'end') return q; g = null; next = o.t + U(r, 4, 10); return f.up(); }
    if (o.t > next) g = gesture(mode, f, a, .35);
    if (o.t > sw) { move = !move; sw = o.t + (move ? U(r, .3, 2) : U(r, 1, 7)); va = U(r, -1, 1) * top; }
    if (mode === 'point') { if (move) a += va * 160 * o.dt; if (mode === 'point' && ctl.maxAz <= 95) a = clamp(a, -100, 100); return f.reach(a, .35, o.dt); }
    return move ? f.drag(va || .1, o.dt) : f.p ? f.jitter() : f.hold();
  };
};
const frantic = (r, mode, ctl, o0) => {               // big fast scrubbing in every direction, never stops, stabs at the glass
  const v = U(r, 1.8, 4), n = U(r, .8, 2); let ph = 0, lift = 0;
  return o => {
    ph += o.dt * v / .7; if (r() < o.dt * .7) lift = .08;
    if (lift > 0) { lift -= o.dt; return null; }
    return { x: o.w / 2 + Math.sin(ph * 2.2) * .42 * o.w, y: Math.min(o.h / 2, ctl.origin.y - .1 * o.w) + Math.cos(ph * n) * .42 * o.w };
  };
};
/* The strongest player without ears: knows every rule and timing, visits directions one by one, tries the
   catch at every `grab`-th stop. run.js searches step/dwell/grab for the setting that beats each mode most often. */
const scanner = tune => (r, mode, ctl, o0) => {
  const f = new Finger(r, o0.w, o0.h, ctl.origin), P = { step: 60, dwell: mode === 'point' ? 3 : 8, grab: 1, ...(tune || {})}, span = mode === 'point' && ctl.maxAz <= 95 ? ctl.maxAz : 180;
  let dir = r() < .5 ? -1 : 1, a = U(r, -span, span), left = 0, wait = P.dwell, g = null, n = Math.floor(r() * P.grab);
  const next = () => { a += dir * P.step; if (span < 180 && Math.abs(a) > span) { a = dir * span; dir = -dir; } left = P.step / ctl.degPerWidth; wait = P.dwell; return mode === 'point' ? f.p : f.up(); };
  return o => {
    if (g) { const q = g(o.dt); if (q !== 'end') return q; g = null; next(); return f.up(); }
    if (mode === 'turn' && left > 0) { const s = Math.min(left, .5 * o.dt); const q = f.drag(dir * .5, o.dt); if (q) left -= s; return q; }
    if ((wait -= o.dt) <= 0) { if (++n % P.grab) return next(); g = gesture(mode, f, a, .35); }
    return mode === 'point' ? f.reach(a, .35, o.dt) : mode === 'turn' ? f.up() : f.hold();
  };
};
/* Knows the answer, but late (200 ms + lag), blurred (8 degrees) and sometimes front/back flipped until it moves. Shows what the rules allow, not what ears can do. */
const oracle = (r, mode, ctl, o0, cond) => {
  const f = new Finger(r, o0.w, o0.h, ctl.origin), log = [], bias = gauss(r) * 8; let g = null, wander = 0, flip = r() < cond.flip, last = 0, seen = null;
  return o => {
    log.push(o.world); const w = log[Math.max(0, log.length - 1 - Math.round((.2 + cond.lag) / o.dt))]; wander += (gauss(r) * 3 - wander) * o.dt * 3;
    if (seen !== null && Math.abs(wrap(w.az - seen)) > 30) { flip = mode === 'point' && r() < cond.flip; seen = w.az; last = o.t; } if (seen === null) { seen = w.az; last = o.t; }
    if (flip && mode === 'point' && o.t - last > 2 + cond.lag) flip = false;                   // it did not come: must be the mirrored place
    const front = mode === 'point' && ctl.maxAz && ctl.maxAz <= 95, az = wrap((flip && !front ? 180 - w.az : w.az) + bias + wander);
    if (g) { const q = g(o.dt); if (q !== 'end') return q; g = null; return f.up(); }
    if (w.phase === 'held') return f.up();
    if (o.t < .5) return null;
    if (w.phase === 'near') { g = gesture(mode, f, az, .35); return f.p; }
    if (mode === 'point') return f.reach(az, .35, o.dt);
    if (mode === 'turn') return Math.abs(az) > 12 ? f.drag(clamp(az * 3, -130, 130) / ctl.degPerWidth, o.dt) : f.up();
    return f.hold();
  };
};

/* ---------- EAR-ONLY ----------
 * Everything it knows about the sound comes from o.ear. On top of the acoustics it has human limits:
 *   200 ms reaction, a fixed 4 degree bias per person, 5 degree wandering error, 1 dB loudness error,
 *   +-25 % wrong idea of how far a drag turns the head.
 * cond.lag  extra seconds before the ear hears anything (AirPods), on top of reaction time
 * cond.flip chance that a judgement made while nothing moves mixes up front and back
 * It is told the game's hint, and in point mode whether sounds can be behind at all (maxAz). Nothing else. */
const ILD = [[0, 0], [2.3, 5], [5.6, 15], [8.9, 30], [15.4, 60], [17.2, 90]];       // generic HRTF, white noise, NOT the game's engine
const lateral = e => {
  const m = Math.abs(e.ild); let i = 1; while (i < ILD.length - 1 && ILD[i][0] < m) i++;
  const [a, x] = ILD[i - 1], [b, y] = ILD[i], L = Math.sign(e.ild) * Math.min(90, x + (y - x) * (m - a) / (b - a)), T = clamp(e.itd / 8.4, -90, 90);
  return Math.sign(T) === Math.sign(L) && Math.abs(T - L) < 45 ? .7 * L + .3 * T : L;                     // tonal ITD is often a wrong cycle
};
class Hearing {
  constructor(r, lag) { Object.assign(this, { r, delay: .2 + lag, bias: gauss(r) * 4, wander: 0, lb: 0, buf: [], lat: 0, lvl: null, warm: 0, bright: 0, hist: [], quiet: 0, t: 0 }); }
  hear(e, t, dt) {
    this.t = t; this.dt = dt; this.buf.push(e); if (this.buf.length <= Math.round(this.delay / dt)) return;
    e = this.buf.shift(); const k = tau => 1 - Math.exp(-dt / tau);
    this.wander += -this.wander * k(.5) + gauss(this.r) * 5 * Math.sqrt(2 * dt / .5); this.lb += -this.lb * k(.6) + gauss(this.r) * Math.sqrt(2 * dt / .6);
    if (this.lvl === null) { if (e.level < -30) return; this.lvl = e.level; this.warm = this.warmSlow = e.warm; this.lat = lateral(e); this.from = t; }
    this.quiet = e.level < this.lvl - 14 ? this.quiet + dt : 0;
    if (!this.quiet) { this.lat += (clamp(lateral(e) + this.bias + this.wander, -90, 90) - this.lat) * k(.12); this.lvl += (e.level - this.lvl) * k(.5); this.warm += (e.warm - this.warm) * k(.3); this.warmSlow += (e.warm - this.warmSlow) * k(.8); this.bright += (e.bright - this.bright) * k(.3); }
    this.hist.push(this.lvl + this.lb); if (this.hist.length > 4 / dt) this.hist.shift();
  }
  get ready() { return this.lvl !== null && this.t > this.from + .6; }
  get loud() { return this.hist[this.hist.length - 1]; }
  /* dB per second over the last s seconds, least squares */
  slope(s) { const h = this.hist, n = Math.min(h.length, Math.round(s / this.dt)); if (n < 10) return 0; let a = 0, b = 0; const m = (n - 1) / 2; for (let i = 0; i < n; i++) { a += (i - m) * h[h.length - n + i]; b += (i - m) ** 2; } return a / b / this.dt; }
}
const FRONT = 2100;                                  // Hz; this engine is duller than this behind the ears (page.js earCheck)
/* Turn: go toward the louder ear until both are equal, let go, wait; when it has come closer and stopped coming, press. */
const earTurn = (r, mode, ctl, o0, cond) => {
  const f = new Finger(r, o0.w, o0.h, ctl.origin), H = new Hearing(r, cond.lag), gain = ctl.degPerWidth * U(r, .8, 1.25), D = H.delay;
  let st = 'listen', since = 0, base = null, need = 3.8, off = 0, spin = 0;
  const go = (s, t) => { st = s; since = t; };
  return o => {
    H.hear(o.ear, o.t, o.dt); if (!H.ready) return null;
    const A = Math.abs(H.lat), age = o.t - since;
    if (st === 'press') { if (age < .1) return f.up(); if (age < 1.6 + D) return f.hold(); need = Math.min(need + .7, 6); go('listen', o.t); return f.up(); }
    if (H.quiet > .25) return f.up();
    if (st === 'listen') {
      if (age < .4 + D) return f.up();
      const behind = (H.bright < FRONT) !== (r() < cond.flip);                       // one static judgement, sometimes flipped
      if (A > 12) go('turn', o.t); else if (behind) { spin = 180 / 110; go('about', o.t); } else go('wait', o.t);
      return f.up();
    }
    if (st === 'about') { if ((spin -= o.dt) <= 0) go('turn', o.t); return f.drag(110 / gain, o.dt); }       // "it is behind me": turn round
    if (st === 'turn') {                                                             // slows down near the middle because it hears late
      if (A < 8 && age > D) { off = off + o.dt; if (off > .12) { off = 0; go('wait', o.t); } return f.p ? f.jitter() : f.up(); } off = 0;
      return f.drag(Math.sign(H.lat) * clamp(A * .55 / D, 18, 130) / gain, o.dt);
    }
    off = A > 26 && age > .3 + D ? off + o.dt : 0; if (off > .3) { off = 0; go('turn', o.t); return f.up(); }
    if (age < .7 + D) return f.up(); if (base === null) base = H.loud;
    if (age > 1.5 + D && H.loud - base > need && H.slope(1.2) < .45) go('press', o.t); else if (age > 14) go('press', o.t);
    return f.up();
  };
};
/* Point: reach to where it seems to be; if it does not come, try a little nearer the middle, then the mirrored place. */
const earPoint = (r, mode, ctl, o0, cond) => {
  const f = new Finger(r, o0.w, o0.h, ctl.origin), H = new Hearing(r, cond.lag), R = .35, D = H.delay, frontOnly = ctl.maxAz && ctl.maxAz <= 95;
  let st = 'listen', since = 0, hand = 0, tryNo = 0, behind = false, base = null, ref = 0, need = 3.8, off = 0;
  const go = (s, t) => { st = s; since = t; };
  const aim = (t, fresh) => {
    if (fresh) { tryNo = 0; behind = !frontOnly && (H.bright < FRONT) !== (r() < cond.flip); } else tryNo++;
    const L = H.lat * (frontOnly ? [1, .6, 1.2] : [1, .6, 1])[tryNo % 3], b = frontOnly ? false : behind !== (tryNo % 3 === 2);
    hand = b ? wrap(180 - L) : frontOnly ? clamp(L, -ctl.maxAz, ctl.maxAz) : L; off = 0; go('try', t);
  };
  return o => {
    H.hear(o.ear, o.t, o.dt); if (!H.ready) return null; const age = o.t - since;
    if (st === 'pull') { if (age < 1.5 + D) return f.reach(hand, R * .2, o.dt, 1.1); if (H.quiet > .25) return f.up(); need = Math.min(need + .7, 6); go('listen', o.t); }
    if (H.quiet > .25) return f.up();
    if (st === 'listen') { if (age > .4 + D) aim(o.t, true); return f.p ? f.reach(hand, .05, o.dt) : null; }
    if (age < .6 + D) { ref = H.loud; return f.reach(hand, R, o.dt); }                // give the hand time to arrive and the sound to answer
    if (base === null) base = H.loud;
    const mine = Math.asin(Math.sin(hand * RAD)) / RAD;
    off = Math.abs(H.lat - mine) > 32 && age > 1.2 + D ? off + o.dt : 0;
    if (off > .35) { aim(o.t, true); return f.reach(hand, R, o.dt); }                 // it is somewhere else now
    if (age > 1.5 + D && H.loud - base > need && H.slope(1.2) < .45) { go('pull', o.t); return f.p; }
    if (age > 2.4 + D && H.loud - ref < 1 && H.slope(1.5) < .3 && H.loud - base < need) aim(o.t, false);
    return f.reach(hand, R, o.dt);
  };
};
/* MONO: both ears get the same signal, so it cannot hear left or right at all. It plays "warmer / colder": visits
   directions in order and stays where the warm low pulse (two low notes, 590 and 885 Hz) swells. It is a systematic scanner who can hear.
   If it wins about as well and as fast as EAR, the game does not need spatial hearing. */
G.MONO = { turn: { step: 50, dwell: 1, thr: 4 }, point: { step: 70, dwell: 1.2, thr: 4 } };      // best of a search over 40 settings
const mono = (r, mode, ctl, o0, cond) => {
  const f = new Finger(r, o0.w, o0.h, ctl.origin), H = new Hearing(r, cond.lag), gain = ctl.degPerWidth * U(r, .8, 1.25), D = H.delay, span = mode === 'point' && ctl.maxAz <= 95 ? ctl.maxAz : 180;
  let dir = r() < .5 ? -1 : 1, st = 'move', since = 0, hand = U(r, -span, span), left = 0, cold = null, base = null, need = 3.8, bad = 0;
  const go = (s, t) => { st = s; since = t; bad = 0; }, { step: STEP, dwell, thr } = G.MONO[mode] || G.MONO.turn;
  let nd = 1, was = 0, nudges = 0, turnBy = 0;
  const nudge = (deg, t) => { hand += deg; if (span < 180) hand = clamp(hand, -span, span); left = Math.abs(deg) / gain; turnBy = Math.sign(deg); go('nudge', t); };
  const step = t => { hand += dir * STEP; if (span < 180) { if (Math.abs(hand) > span) { hand = dir * span; dir = -dir; } } else hand = wrap(hand); left = STEP / gain; turnBy = dir; go('move', t); };
  const rest = o => mode === 'turn' ? f.up() : f.reach(hand, .35, o.dt);
  return o => {
    H.hear(o.ear, o.t, o.dt); if (!H.ready) return null; const age = o.t - since; if (cold === null) cold = H.warm;
    if (st === 'catch') { if (mode === 'turn') { if (age < .1) return f.up(); if (age < 1.6 + D) return f.hold(); } else if (age < 1.5 + D) return f.reach(hand, .07, o.dt, 1.1); if (H.quiet > .25) return f.up(); need = Math.min(need + .7, 6); go('test', o.t); return f.up(); }
    if (H.quiet > .25) return f.up();
    if (st === 'move' || st === 'nudge') { if (mode === 'turn' && left > 0) { const s = Math.min(left, .4 * o.dt), q = f.drag(turnBy * .4, o.dt); if (q) left -= s; return q; } go(st === 'move' ? 'test' : 'stay', o.t); }
    if (st === 'test') { if (age > dwell + D) { if (H.warm - cold > thr) { if (base === null) base = H.loud; nudges = 0; go('stay', o.t); } else { cold += (H.warm - cold) * .5; step(o.t); } } return rest(o); }
    if (age > 1.8 + D && H.warmSlow - cold < 7 && nudges < 4) {                       // lukewarm: feel for the hotter side
      if (nudges && H.warmSlow < was) { nd = -nd; nudges++; was = H.warmSlow; nudge(nd * 34, o.t); } else { nudges++; was = H.warmSlow; nudge(nd * 17, o.t); } return rest(o);
    }
    bad = H.warm - cold < thr * .5 ? bad + o.dt : 0; if (bad > .4) { cold = H.warm; step(o.t); return rest(o); }
    cold += .3 * o.dt;                                                               // it gets louder as it comes, so the yardstick rises too
    if (age > 1.2 && H.loud - base > need && H.slope(1.2) < .45) { go('catch', o.t); return f.p; }
    return rest(o);
  };
};
/* A made-up perfect "warm / colder" ear: loudness and warmth without left/right and without acoustic noise. Only used to
   search for the strongest MONO strategy cheaply in Node and as its upper bound; verdicts use rendered audio. */
G.warmEar = w => { const quiet = w.phase === 'held' || w.phase === 'done'; return { level: quiet ? -60 : 40 - 11 * w.dist ** .8 + 1.5 * w.focus, warm: 17 + 11 * w.focus, bright: 3000, ild: 0, itd: 0 }; };
G.bots = {
  'deaf-rest': { sense: null, make: deafRest() }, 'deaf-drift': { sense: null, make: deafDrift }, frantic: { sense: null, make: frantic },
  scanner: { sense: null, make: scanner() }, oracle: { sense: 'world', make: oracle },
  EAR: { sense: 'ear', make: (r, m, c, o, k) => (m === 'turn' ? earTurn : earPoint)(r, m, c, o, k) }, MONO: { sense: 'ear', make: mono },
};
G.scanner = scanner; G.deafRest = deafRest; G.lateral = lateral; G.Finger = Finger; G.wrap = wrap;

/* ---------- one simulated round, shared by Node (no audio) and the browser (audio) ---------- */
G.SCREEN = { w: 402, h: 874 };
G.check = (w, bad) => {
  if (!w || !['seek', 'near', 'held', 'done'].includes(w.phase)) return bad.push('phase ' + (w && w.phase));
  for (const [k, a, b] of [['az', -180, 180], ['dist', 0, 1], ['scatter', 0, 1], ['focus', 0, 1]]) if (!(w[k] >= a - 1e-9 && w[k] <= b + 1e-9)) bad.push(k + '=' + w[k]);
};
/* Turns finger positions into contract input frames. */
G.pointerFrames = () => {
  let id = 0, last = null;
  return (p, S = G.SCREEN) => {
    if (!p) { last = null; return G.lastFrame = { ...S, pointers: [] }; }
    if (!last) id++; const q = { id, x: p.x, y: p.y, dx: last ? p.x - last.x : 0, dy: last ? p.y - last.y : 0 }; last = p;
    return G.lastFrame = { ...S, pointers: [q] };
  };
};
G.CONDS = { ideal: { lag: 0, flip: 0 }, human: { lag: .2, flip: .25 } };      // without / with AirPods delay and front-back mix-ups
G.ctl = Mode => ({ ...Mode.defaults, origin: Mode.origin ? Mode.origin(G.SCREEN.w, G.SCREEN.h, Mode.defaults) : { x: G.SCREEN.w / 2, y: G.SCREEN.h / 2 } });      // what a player is told: the controls, never the sound
G.round = (Mode, modeName, bot, seed, cond = G.CONDS.human) => {
  const rm = G.rng(seed * 7919 + 1), m = Mode.create({ ...Mode.defaults }, rm), rb = G.rng(seed * 104729 + 5);
  const act = bot.make(rb, modeName, G.ctl(Mode), { t: 0, ...G.SCREEN }, cond), frame = G.pointerFrames(), bad = [], ev = []; let t = 0;
  return { m, bad, ev, get t() { return t; },
    tick(dt, ear) {
      t += dt; const o = { t, dt, ...G.SCREEN }; if (bot.sense === 'world') o.world = { ...m.world() }; if (bot.sense === 'ear') o.ear = ear || G.warmEar(m.world());
      m.step(dt, frame(act(o))); const w = m.world(); G.check(w, bad); const e = m.events(); for (const x of e) ev.push([x, t]); return [w, e];
    },
    result() { const s = m.stats(), c = ev.find(e => e[0] === 'caught'), d = ev.find(e => e[0] === 'released'); return { caught: !!c, done: !!d, t: c ? ev.filter(e => e[0] === 'caught').pop()[1] : null, bad: bad.slice(0, 3), err: s.meanError, chases: s.chases, ev: ev.map(e => e[0][0] + e[1].toFixed(1)).join(' ') }; } };
};

/* ---------- v1 as a control: its real step() cut out of ../index.html, wrapped in the v2 interface ---------- */
G.v1 = html => {
  const src = html.match(/const newState=[\s\S]*?\n\/\* -+ 聲音/)[0].replace(/\/\*[^*]*$/, ''), def = html.match(/const DEF=(\{[^}]*\})/)[1];
  const { newState, step, DEF } = new Function(`const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)),lerp=(a,b,t)=>a+(b-a)*t;const DEF=${def};${src};return{newState,step,DEF}`)();
  return { defaults: { ...DEF, degPerWidth: 240 }, create(cfg) {
    const s = newState(); let q = [];
    return { step(dt, i) { const p = i.pointers[0], was = s.phase; step(s, dt, { down: !!p, speed: p ? Math.hypot(p.dx, p.dy) / Math.min(i.w, i.h) / dt : 0, x: p ? p.x / i.w * 2 - 1 : 0 }, cfg); if (was !== s.phase) q.push(s.phase === 'hold' ? 'caught' : 'released'); },
      world: () => ({ phase: { seek: 'seek', hold: 'held', done: 'done' }[s.phase], az: s.az, dist: Math.max(0, Math.min(1, s.d)), scatter: Math.max(0, Math.min(1, s.ag)), focus: 0 }),
      events: () => q.splice(0), stats: () => ({ t: s.t, firstStop: s.firstStop, chases: s.chases, caughtAt: s.caught, heldFor: s.held, meanError: null }) };
  } };
};
}
