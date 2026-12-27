/* Runs inside Chromium. Real closed loop: the actual HoldAudio engine renders in an OfflineAudioContext that is
   suspended every 16 ms; the bot gets only the samples that really came out, moves its finger, and rendering resumes. */
{
const H = globalThis.HoldTest, SR = 48000, Q = 768, DT = Q / SR;           // 6 render quanta = 16 ms per frame
/* drive(t, dt, L, R) is called once per frame and returns [world, events] or null to stop. */
H.render = async (T, seed, drive, { ear = true, keep = false } = {}) => {
  const ctx = new OfflineAudioContext(2, Math.round(T * SR / Q) * Q, SR), tap = ctx.createGain(), rnd = H.rng(seed), real = Math.random;
  tap.connect(ctx.destination); Math.random = rnd; const eng = HoldAudio.build(ctx, tap); eng.start(0); Math.random = real;
  let an = null; const B = [new Float32Array(H.N), new Float32Array(H.N)];
  if (ear) { const sp = ctx.createChannelSplitter(2); tap.connect(sp); an = [0, 1].map(i => { const a = ctx.createAnalyser(); a.fftSize = H.N; sp.connect(a, i); return a; }); }
  const n = ctx.length / Q; let i = 0, stop = false, fail = null, done;
  const tick = () => {
    const t = i * DT;
    try { if (an) an.forEach((a, k) => a.getFloatTimeDomainData(B[k])); Math.random = rnd; const q = drive(t, DT, B[0], B[1]); if (q) { eng.update(q[0], t); for (const e of q[1]) eng.event(e, t); } else stop = true; } catch (e) { fail = e; stop = true; }
    Math.random = real;
  };
  /* A context cannot be cancelled, so a finished round disconnects itself and lets the silence render quickly. */
  await new Promise((ok, no) => {
    const next = () => { if (++i >= n) return; ctx.suspend(i * DT).then(() => { tick(); if (stop) { eng.output && eng.output.disconnect(); if (!keep) ok(); } else next(); ctx.resume(); }); };
    tick(); next(); ctx.startRendering().then(b => ok(keep ? b : 0), no);
  }).then(b => { done = b; });
  if (fail) throw fail; return done;
};
const MODES = () => ({ v1: globalThis.V1HTML && H.v1(V1HTML), turn: HoldModes.turn, point: HoldModes.point });
/* Ear conditions: human / ideal (see CONDS); mono = both ears get (L+R)/2, so no left/right at all; swap = earbuds in the wrong ears. */
H.earTrial = async (mode, seed, T, cond, tune) => {
  if (tune) Object.assign(HoldAudio.tune, tune);                             // experiments only; run.js never sets it
  const mono = cond === 'mono', r = H.round(MODES()[mode], mode, H.bots[mono ? 'MONO' : 'EAR'], seed, cond === 'ideal' ? H.CONDS.ideal : H.CONDS.human), l = new Float32Array(H.N);
  await H.render(T, seed, (t, dt, L, R) => {
    if (mono) { for (let i = 0; i < l.length; i++) l[i] = (L[i] + R[i]) / 2; L = R = l; } else if (cond === 'swap') [L, R] = [R, L];
    const q = r.tick(dt, H.analyse(L, R, SR)); return q[0].phase === 'done' ? null : q;
  });
  return { mode, cond, seed, ...r.result() };
};
/* One render at a time per page: Chromium renders are only repeatable when a page does not run several at once. run.js opens several pages. */
H.pool = async (jobs, k) => { const out = []; let i = 0; await Promise.all(Array.from({ length: k }, async () => { while (i < jobs.length) { const j = i++; out[j] = await jobs[j](); } })); return out; };

/* Ear model check: true angle in, engine out, bot's estimate back. */
H.earCheck = az => { const s = []; return H.render(3, 5, (t, dt, L, R) => { if (t > .5) s.push(H.analyse(L, R, SR)); return [{ phase: 'seek', az, dist: .5, scatter: 0, focus: 0 }, []]; }).then(() => {
  const e = s.map(H.lateral), m = e.reduce((a, b) => a + b, 0) / e.length; return { az, est: m, sd: Math.sqrt(e.reduce((a, b) => a + (b - m) ** 2, 0) / e.length), level: s.reduce((a, b) => a + b.level, 0) / s.length, bright: s.reduce((a, b) => a + b.bright, 0) / s.length }; }); };

/* When do two renders that differ in one finger action become audibly different?
   20 ms windows every 2 ms; difference = at least 1.5 (or 3) dB in one ear and band that is within 25 dB of the loudest band,
   for 3 windows in a row. Time is the END of the first such window, so it is an upper bound. */
const pad = new Float32Array(H.N), pad2 = new Float32Array(H.N), W = 960;
const look = (b, end) => { const o = (H.N - W) / 2; pad.set(b.getChannelData(0).subarray(end - W, end), o); pad2.set(b.getChannelData(1).subarray(end - W, end), o); return H.analyse(pad, pad2, SR); };
H.firstDiff = (a, b, t0, span) => {                        // -> [ms to 1.5 dB, ms to 3 dB, largest dB]
  const need = [1.5, 3], run = [0, 0], first = [null, null]; let max = 0;
  for (let t = t0; t < t0 + span; t += .002) {
    const e = Math.round(t * SR), p = look(a, e), q = look(b, e); let d = 0;
    for (const s of ['l', 'r']) { const top = Math.max(...p.bands.map(x => x[s]), ...q.bands.map(x => x[s])); if (top < -45) continue; p.bands.forEach((x, i) => { const y = q.bands[i][s], hi = Math.max(x[s], y); if (hi > top - 25) d = Math.max(d, Math.abs(Math.max(x[s], top - 25) - Math.max(y, top - 25))); }); }
    max = Math.max(max, d); need.forEach((n, i) => { if (first[i] === null) { run[i] = d >= n ? run[i] + 1 : 0; if (run[i] === 3) first[i] = (t - .004 - t0) * 1000; } });
  }
  return [...first, max];
};
/* path(t) -> finger or null; near = let a perfect player bring the sound within reach first; stops `need` seconds after that. */
H.track = (mode, seed, T, path, near, need) => {
  const M = MODES()[mode], m = M.create({ ...M.defaults }, H.rng(seed * 7919 + 1)), fr = H.pointerFrames(), f = near && H.bots.oracle.make(H.rng(seed), mode, H.ctl(M), { t: 0, ...H.SCREEN }, H.CONDS.ideal); let t0 = near ? null : 0; const log = [];
  let lastP = null;
  return { log, get t0() { return t0; }, run: () => H.render(T, seed, (t, dt) => {
    if (t0 !== null && t > t0 + need) return null;
    let p; if (near && t0 === null) { const w = m.world(); if (w.phase === 'near') t0 = t; else p = lastP = f({ t, dt, ...H.SCREEN, world: { ...w } }); }
    if (t0 !== null) p = path(t - t0, lastP);
    m.step(dt, fr(p)); const w = { ...m.world() }, e = m.events(); log.push([t, w, e]); return [w, e];
  }, { ear: false, keep: true }) };
};
}
{
const H = globalThis.HoldTest, F = 768 / 48000, at = k => k * F;
/* Each action: two rounds with the same seeds that differ only in what the finger does from TA on. */
H.latency = async (part, parts) => {
  const S = H.SCREEN, TA = at(160), out = [], jobs = [];
  for (const mode of ['turn', 'point']) {
    const M = HoldModes[mode], O = H.ctl(M).origin, polar = (d, r) => ({ x: O.x + Math.sin(d * Math.PI / 180) * r * S.w, y: O.y - Math.cos(d * Math.PI / 180) * r * S.w });
    const rest = mode === 'turn' ? () => ({ x: 200, y: 520 }) : () => polar(-60, .35);
    const sweep = (v, t) => mode === 'turn' ? { x: 60 + v * S.w * t, y: 520 } : polar(-60 + v / .35 * 57.3 * t, .35);      // v = screen widths/s
    const wild = t => ({ x: 201 + Math.sin(t * 14) * 150, y: O.y - (mode === 'turn' ? 200 : 110) + Math.cos(t * 9) * 60 });
    const after = (f, g) => t => t < TA - 1e-6 ? f(t) : g(t - TA, t);
    const seek = [
      ['same input twice', rest, rest, { nul: 1 }],
      ['touch down', () => null, after(() => null, rest)],
      ['lift a resting finger', rest, after(rest, () => null)],
      ['start moving slowly (.3/s)', rest, after(rest, d => mode === 'turn' ? { x: 200 + .3 * S.w * d, y: 520 } : sweep(.3, d))],
      ['start moving briskly (.7/s)', rest, after(rest, d => mode === 'turn' ? { x: 200 + .7 * S.w * d, y: 520 } : sweep(.7, d))],
      ['stop moving', t => sweep(.25, t), t => sweep(.25, Math.min(t, TA))],
      ['turn back', t => sweep(.25, t), t => sweep(.25, t < TA ? t : 2 * TA - t)],
      ['frantic -> stop', wild, t => wild(Math.min(t, TA)), { calm: 1 }],
      ['frantic -> slow (15%)', wild, t => wild(t < TA ? t : TA + (t - TA) * .15), { calm: 1 }],
    ];
    for (const [action, a, b, f] of seek) jobs.push({ mode, action, a, b, near: false, T: TA + 1.1, ta: TA, n: 4, ...f });
    // once the sound is within reach
    const w = at(40), pull = (d, p) => { const k = Math.min(1, d / .3) * .8; return { x: p.x + (O.x - p.x) * k, y: p.y + (O.y - p.y) * k }; }, hold = mode === 'turn' ? () => null : (t, p) => p;
    const grab = mode === 'turn' ? (t, p) => t < w ? null : { x: 200, y: 520 } : (t, p) => t < w ? p : pull(t - w, p), end = w + at(125);
    jobs.push({ mode, action: 'catch gesture', a: hold, b: grab, near: true, T: 25, ta: w, n: 3 }, { mode, action: 'let go while holding', a: grab, b: (t, p) => t < end ? grab(t, p) : null, near: true, T: 25, ta: end, n: 3 });
  }
  const tasks = []; for (const j of jobs) { j.r = []; for (let s = 1; s <= j.n; s++) tasks.push(async () => {
    const A = H.track(j.mode, s, j.T, j.a, j.near, j.ta + 1.1), B = H.track(j.mode, s, j.T, j.b, j.near, j.ta + 1.1), [x, y] = [await A.run(), await B.run()];
    if (A.t0 === null || !x || !y) return; const t = A.t0 + j.ta; if (t + 1 > x.duration) return;
    j.r.push(H.firstDiff(x, y, t, .9));
  }); }
  await H.pool(tasks.filter((x, i) => i % parts === part), 1);
  return jobs.map(({ mode, action, nul, calm, r }) => ({ mode, action, nul, calm, r }));
};
}
