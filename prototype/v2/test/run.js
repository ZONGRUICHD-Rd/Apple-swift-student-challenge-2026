/* node test/run.js [rounds]   Independent referee for Hold v2. See ear.js (ear), bots.js (players), page.js (closed audio loop).
   Limits below were fixed before the first full run. Exit code: 0 all pass, 1 something fails, 2 the harness itself is broken. */
const fs = require('fs'), path = require('path'), { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const D = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(D, f), 'utf8');
const LIMIT = { deafWin: .05, sweepWin: .25, earWin: .9, franticWin: .05, latencyMs: 100, calmMs: 300, monoShare: .5, horizon: 60 };
for (const f of ['mode-turn.js', 'mode-point.js', 'test/bots.js']) (0, eval)(read(f));
const H = globalThis.HoldTest, V1 = H.v1(read('../index.html')), MODE = { v1: V1, turn: globalThis.HoldModes.turn, point: globalThis.HoldModes.point };

/* ---------- logic rounds, no audio: bots that hear nothing do not need any ---------- */
const mk = b => b.scan ? { make: H.scanner(b.scan) } : b.rest ? { make: H.deafRest(b.rest) } : H.bots[b.name];
function batch({ mode, bot, n, from = 1, T = LIMIT.horizon, dt = 1 / 60, cond = 'human' }) {
  const ts = [], bad = new Set(); let win = 0, late = 0;
  for (let s = from; s < from + n; s++) {
    const r = H.round(MODE[mode], mode, mk(bot), s, H.CONDS[cond]);
    while (r.t < T && r.m.world().phase !== 'done') r.tick(dt);
    const q = r.result(); q.bad.forEach(x => bad.add(x)); if (q.caught) { win++; const t = q.t; ts.push(t); if (t <= 60) late++; }
  }
  ts.sort((a, b) => a - b); return { mode, bot, win: win / n, in60: late / n, med: ts.length ? ts[ts.length >> 1] : null, bad: [...bad] };
}
if (!isMainThread) { parentPort.on('message', ([i, j]) => parentPort.postMessage([i, batch(j)])); return; }
const pool = (jobs, k = 4) => new Promise((ok, no) => {
  const out = []; let i = 0, left = jobs.length;
  for (let w = 0; w < k; w++) { const W = new Worker(__filename), give = () => i < jobs.length ? W.postMessage([i, jobs[i++]]) : W.terminate(); W.on('message', ([j, r]) => { out[j] = r; give(); if (!--left) ok(out); }); W.on('error', no); give(); }
});

/* ---------- edge cases ---------- */
function edges() {
  const rows = [], add = (name, mode, ok, note) => rows.push({ check: name, mode, ok: ok ? 'pass' : 'FAIL', note }), S = H.SCREEN;
  for (const mode of ['turn', 'point']) {
    const M = MODE[mode], ctl = H.ctl(M), O = ctl.origin;
    /* a perfect player brings the mode to a phase; returns the live mode and where the finger is */
    const bring = (phase, seed, dt = 1 / 60) => {
      const m = M.create({ ...M.defaults }, H.rng(seed)), f = H.bots.oracle.make(H.rng(seed), mode, ctl, { t: 0, ...S }, H.CONDS.ideal), fr = H.pointerFrames(); let t = 0, p = null;
      const step = q => { p = q; m.step(dt, fr(q)); return m.world(); };
      while (t < 60 && m.world().phase !== phase) { t += dt; step(f({ t, dt, ...S, world: { ...m.world() } })); }
      return { m, p, step, dt, run(sec, q, chk) { for (let i = 0; i < sec / dt; i++) { const w = step(typeof q === 'function' ? q(i * dt) : q), b = []; H.check(w, b); if (b.length) return b[0]; if (chk && chk(w)) return 'stop'; } return null; } };
    };
    { // same finger path at three frame rates
      const seed = 11, rec = [], f = H.bots.oracle.make(H.rng(seed), mode, ctl, { t: 0, ...S }, H.CONDS.ideal), m0 = M.create({ ...M.defaults }, H.rng(seed)), fr0 = H.pointerFrames();
      for (let i = 0; i < 40 * 120; i++) { const p = f({ t: i / 120, dt: 1 / 120, ...S, world: { ...m0.world() } }); rec.push(p); m0.step(1 / 120, fr0(p)); }
      const seen = [30, 60, 120].map(fps => { const m = M.create({ ...M.defaults }, H.rng(seed)), fr = H.pointerFrames(); let at = null; for (let i = 0; i < 40 * fps; i++) { m.step(1 / fps, fr(rec[i * 120 / fps])); if (at === null && m.world().phase === 'near') at = i / fps; } return at; });
      const w = [30, 60, 120].map(fps => batch({ mode, bot: { name: 'oracle' }, n: 60, dt: 1 / fps, cond: 'ideal' })), spread = Math.max(...seen) - Math.min(...seen);
      add('30/60/120 fps, same path', mode, seen.every(x => x !== null) && spread < .5, 'in reach at ' + seen.map(x => x === null ? '-' : x.toFixed(2)).join(' / ') + ' s');
      add('30/60/120 fps, oracle play', mode, Math.max(...w.map(x => x.win)) - Math.min(...w.map(x => x.win)) < .1, w.map(x => (100 * x.win).toFixed(0) + '% ' + (x.med || 0).toFixed(1) + 's').join(' / '));
    }
    for (const phase of ['seek', 'near', 'held']) for (const what of ['cancel / lift', 'second finger', 'swap fingers', '10 s no input']) {
      const notes = []; let ok = true;
      for (const seed of [3, 4, 5]) {
        const g = bring(phase, seed); if (g.m.world().phase !== phase) { ok = false; notes.push('never reached'); continue; }
        if (phase === 'seek') g.run(.4, { x: O.x + 90, y: O.y - 90 });
        const p = g.p || { x: O.x, y: O.y - 120 }; g.m.events(); let b = null; const raw = pts => { g.m.step(g.dt, { ...S, pointers: pts }); const e = []; H.check(g.m.world(), e); b = b || e[0]; };
        const A = { id: 900, x: p.x, y: p.y, dx: 0, dy: 0 }, B = { id: 901, x: 60, y: 90, dx: 0, dy: 0 };
        if (what === 'cancel / lift') b = g.run(.7, null);
        else if (what === '10 s no input') b = g.run(10, null);
        else if (phase !== 'held') for (let i = 0; i < 60; i++) raw(what === 'swap fingers' && i > 30 ? [B] : i > 15 ? [A, B] : [A]);
        else { const own = { ...(H.lastFrame.pointers[0] || A), dx: 0, dy: 0 }; for (let i = 0; i < 60; i++) raw([own, ...(i > 15 ? [B] : [])].slice(what === 'swap fingers' && i > 40 ? 1 : 0)); }
        const w = g.m.world(), ev = g.m.events(); notes.push(w.phase + (ev.length ? '(' + ev.join(',') + ')' : ''));
        if (b) { ok = false; notes.push(b); }
        if (phase === 'held' && what === 'second finger' && w.phase !== 'held') ok = false;          // an extra finger must not drop it
        if (phase === 'held' && what !== 'second finger' && what !== 'swap fingers' && w.phase === 'held') ok = false;      // no finger, yet still held
        if (phase === 'seek' && ev.includes('caught') || what === '10 s no input' && phase !== 'held' && ev.includes('caught')) ok = false;
        if (what === '10 s no input' && phase === 'near' && w.phase === 'near') ok = false;
        if (phase === 'held' && ev.includes('released') && what === '10 s no input') { const h = g.m.stats().heldFor; notes.push(`held ${h.toFixed(2)} s`); if (h < .3) ok = false; }      // contract: a quiet hold comes before the release
      }
      add(what + ' in ' + phase, mode, ok, notes.join(' '));
    }
    { // dt spikes: 0, tiny, capped 50 ms with a big jump, and an uncapped 5 s
      const bad = []; for (let seed = 1; seed <= 40; seed++) { const m = M.create({ ...M.defaults }, H.rng(seed)), r = H.rng(seed + 77), fr = H.pointerFrames(); for (let i = 0; i < 900; i++) { const dt = r() < .1 ? [0, 1e-6, .05, 5][r() * 4 | 0] : 1 / 60; m.step(dt, fr(r() < .2 ? null : { x: r() * S.w, y: r() * S.h })); H.check(m.world(), bad); } }
      add('dt 0 / 1e-6 / 0.05 / 5 s + wild input', mode, !bad.length, bad[0] || 'all values in range');
      const m = M.create({ ...M.defaults }, H.rng(9)), b2 = []; for (let i = 0; i < 300; i++) { m.step(1 / 60, i % 50 ? { ...S, pointers: [{ id: 1, x: O.x, y: O.y, dx: 0, dy: 0 }] } : { w: 0, h: 0, pointers: [] }); H.check(m.world(), b2); }
      add('finger exactly on origin, 0 x 0 screen', mode, !b2.length, b2[0] || 'all values in range');
    }
  }
  return rows;
}

/* ---------- main ---------- */
const pct = x => (100 * x).toFixed(0) + '%', sec = x => x === null || x === undefined ? '-' : x.toFixed(1);
(async () => {
  const t0 = Date.now(), N = +process.argv[2] || 12, modes = ['v1', 'turn', 'point'], verdict = [], say = (ok, name, note) => verdict.push([ok === null ? 'info' : ok ? 'PASS' : 'FAIL', name, note]);
  const table = [], put = (bot, mode, r) => table.push({ bot, mode, win: pct(r.win), median: sec(r.med), ...(r.note ? { note: r.note } : {}) });

  // 1. players without ears
  const simple = []; for (const name of ['deaf-rest', 'deaf-drift', 'frantic', 'scanner', 'oracle']) for (const mode of modes) simple.push({ mode, bot: { name }, n: 200, cond: 'human' });
  for (const mode of modes) simple.push({ mode, bot: { name: 'oracle' }, n: 100, cond: 'ideal' });
  const grid = []; for (const mode of ['turn', 'point']) for (const step of [45, 60, 75, 90, 120]) for (const dwell of [1.5, 2, 2.5, 3, 4, 5, 7]) for (const g of [1, 2, 3, 4]) grid.push({ mode, bot: { scan: { step, dwell, grab: g } }, n: 40, dt: 1 / 30 });
  const spots = []; for (const mode of ['turn', 'point']) for (let i = 0; i < 9; i++) for (let j = 0; j < 11; j++) for (const every of mode === 'turn' && (i || j) ? [] : [0, 3, 5, 8]) spots.push({ mode, bot: { rest: { x: .06 + .11 * i, y: .05 + .09 * j, every } }, n: mode === 'turn' ? 200 : 12, dt: 1 / 30 });
  for (const mode of ['turn', 'point']) simple.push({ mode, bot: { name: 'MONO' }, n: 200, cond: 'human' });
  const first = await pool([...simple, ...grid, ...spots]), A = first.slice(0, simple.length), G2 = first.slice(simple.length, simple.length + grid.length), S2 = first.slice(simple.length + grid.length);
  const top = (l, mode, k) => l.filter(x => x.mode === mode).sort((a, b) => b.win - a.win || (a.med || 99) - (b.med || 99)).slice(0, k), again = [];
  for (const mode of ['turn', 'point']) { for (const x of top(G2, mode, 3)) again.push({ mode, bot: x.bot, n: 300, from: 5000, T: 180 }); for (const x of top(S2, mode, 3)) again.push({ mode, bot: x.bot, n: 300, from: 5000 }); }
  const R = await pool(again), get = (name, mode) => A[simple.findIndex(x => x.bot.name === name && x.mode === mode)];           // fresh seeds, so the search cannot flatter itself
  A.forEach((r, i) => put(simple[i].bot.name === 'MONO' ? 'MONO, perfect warm/cold sense' : simple[i].bot.name + (simple[i].cond === 'ideal' ? ' (no lag/flips)' : ''), r.mode, simple[i].bot.name === 'MONO' ? { ...r, note: 'upper bound, no audio' } : r));
  const worst = {}, sweep = {};
  for (const mode of ['turn', 'point']) {
    const a = R.filter(x => x.mode === mode && x.bot.rest).sort((p, q) => q.win - p.win)[0], b = R.filter(x => x.mode === mode && x.bot.scan).sort((p, q) => q.in60 - p.in60)[0]; worst[mode] = a; sweep[mode] = b;
    put('deaf-rest, worst spot', mode, { ...a, note: `x ${a.bot.rest.x.toFixed(2)} y ${a.bot.rest.y.toFixed(2)}, catch try every ${a.bot.rest.every} s` });
    put('deaf rule-aware sweep', mode, { win: b.in60, med: b.med, note: `step ${b.bot.scan.step}, wait ${b.bot.scan.dwell} s, grab every ${b.bot.scan.grab}; within 180 s: ${pct(b.win)} (median is of 180 s)` });
  }
  const t1 = Date.now();

  // 2. players with ears, on the real rendered output
  const { chromium } = require('playwright'), br = await chromium.launch(); let E, L, C, timing;
  try {
    const K = 4, pages = await Promise.all(Array.from({ length: K }, async () => {              // separate contexts = separate processes
      const page = await (await br.newContext()).newPage(); page.on('pageerror', e => { throw e; }); await page.evaluate(h => { globalThis.V1HTML = h; }, read('../index.html'));
      for (const f of ['audio.js', 'mode-turn.js', 'mode-point.js', 'test/ear.js', 'test/bots.js', 'test/page.js']) await page.addScriptTag({ path: path.join(D, f) }); return page; }));
    const jobs = []; for (const [cond, n] of [['human', N], ['ideal', Math.ceil(N / 3)], ['mono', Math.ceil(N * .7)], ['swap', Math.ceil(N / 4)]]) for (const m of ['turn', 'point']) for (let s = 1; s <= n; s++) jobs.push([m, s, LIMIT.horizon, cond]);
    const parts = await Promise.all(pages.map((page, k) => page.evaluate(([k, K]) => HoldTest.latency(k, K), [k, K]))); E = [];
    C = await pages[0].evaluate(() => HoldTest.pool([-150, -90, -60, -30, -10, 0, 10, 30, 60, 90, 150].map(a => () => HoldTest.earCheck(a)), 1)); const t2 = Date.now();
    let i = 0; await Promise.all(pages.map(async page => { while (i < jobs.length) { const j = i++; E[j] = await page.evaluate(a => HoldTest.earTrial(...a), jobs[j]); } }));
    timing = `${((t2 - t1) / 1000).toFixed(0)} s latency, ${((Date.now() - t2) / 1000).toFixed(0)} s listening`;
    const worst = l => !l.length || l.some(x => x === null) ? null : Math.max(...l), med = l => { const s = l.map(x => x === null ? 1e9 : x).sort((a, b) => a - b)[l.length >> 1]; return s === 1e9 || s === undefined ? null : s; };
    L = parts[0].map((j, i) => { const r = parts.flatMap(p => p[i].r); return { ...j, n: r.length, median: med(r.map(x => x[0])), worst: worst(r.map(x => x[0])), worst3: worst(r.map(x => x[1])), dB: Math.max(...r.map(x => x[2])) }; });
  } finally { await br.close(); }
  const ear = {}, bad = new Set(first.concat(R).flatMap(x => x.bad.map(b => x.mode + ' ' + b)));
  for (const cond of ['ideal', 'human', 'mono', 'swap']) for (const mode of ['turn', 'point']) {
    const l = E.filter(x => x.cond === cond && x.mode === mode), w = l.filter(x => x.done).map(x => x.t).sort((a, b) => a - b); l.forEach(x => x.bad.forEach(b => bad.add(mode + ' ' + b)));
    ear[cond + mode] = { win: w.length / l.length, med: w.length ? w[w.length >> 1] : null, note: `${l.length} rounds, real audio` };
    put({ ideal: 'EAR (no lag/flips)', human: 'EAR (+200 ms, 25% flips)', mono: 'MONO, hears warm/cold only', swap: 'EAR, earbuds swapped' }[cond], mode, ear[cond + mode]);
  }
  const ed = edges();

  // 3. verdict
  const v1 = Math.max(get('deaf-rest', 'v1').win, 0), okV1 = v1 > .9;
  say(okV1, 'CONTROL: v1 must fail rule 1', `deaf-rest wins ${pct(v1)} of v1`);
  for (const m of ['turn', 'point']) {
    const d = Math.max(get('deaf-rest', m).win, get('deaf-drift', m).win, worst[m].win), e = ear['human' + m], o = ear['mono' + m], u = get('MONO', m);
    say(d <= LIMIT.deafWin, `1  ${m}: deaf resting / drifting`, `${pct(d)} at worst (limit ${pct(LIMIT.deafWin)})`);
    say(sweep[m].in60 <= LIMIT.sweepWin, `1b ${m}: deaf rule-aware sweep (stricter than contract)`, `${pct(sweep[m].in60)} in 60 s, ${pct(sweep[m].win)} in 180 s (limit ${pct(LIMIT.sweepWin)} in 60 s)`);
    say(e.win >= LIMIT.earWin, `2  ${m}: ear-only wins`, `${pct(e.win)}, median ${sec(e.med)} s (limit ${pct(LIMIT.earWin)})`);
    say(o.win <= e.win * LIMIT.monoShare, `2b ${m}: left/right is needed (intent)`, `without it ${pct(o.win)}, median ${sec(o.med)} s (up to ${pct(u.win)}, ${sec(u.med)} s), with it ${pct(e.win)}, ${sec(e.med)} s`);
    const c = L.filter(x => x.mode === m && x.calm), f = get('frantic', m).win, cw = Math.max(...c.map(x => x.worst3 ?? 9999));
    say(f <= LIMIT.franticWin && cw <= LIMIT.calmMs, `3  ${m}: frantic loses, slowing is heard`, `wins ${pct(f)}; 3 dB change after ${cw === 9999 ? 'never' : cw.toFixed(0) + ' ms'} at worst (limit ${LIMIT.calmMs})`);
    const slow = L.filter(x => x.mode === m && !x.calm && !x.nul), late = slow.filter(x => x.worst === null || x.worst > LIMIT.latencyMs);
    say(!late.length, `4  ${m}: every action heard within 100 ms`, late.length ? 'late: ' + late.map(x => x.action + ' ' + (x.worst === null ? 'never' : x.worst.toFixed(0) + ' ms')).join(', ') : 'all');
  }
  const nul = L.filter(x => x.nul); say(nul.every(x => x.dB < .01), 'CONTROL: identical input gives identical sound', nul.map(x => x.mode + ' max ' + x.dB.toFixed(2) + ' dB').join(', '));
  const eb = ed.filter(x => x.ok === 'FAIL'); say(!eb.length, 'edge cases', `${ed.length - eb.length}/${ed.length} pass`); say(!bad.size, 'world() values always valid', [...bad].slice(0, 4).join('; ') || 'yes');

  console.log('\nPLAYERS  win = caught (EAR and MONO: caught AND released) within 60 s'); console.table(table);
  console.log('EAR MODEL CHECK  true angle -> bot estimate, engine at dist 0.5'); console.log(C.map(x => `${x.az} -> ${x.est.toFixed(0)}`).join('   '));
  console.log('\nLATENCY  finger action -> output differs by 1.5 dB (3 dB for calming), ms, engine only'); console.table(L.map(x => ({ mode: x.mode, action: x.action, rounds: x.n, median: x.median === null ? 'never' : Math.round(x.median), worst: x.worst === null ? 'never' : Math.round(x.worst), 'worst 3 dB': x.worst3 === null ? 'never' : Math.round(x.worst3), 'max dB': +x.dB.toFixed(1) })));
  console.log('\nEDGE CASES (failures and summary)'); console.table(process.argv.includes('-v') ? ed : eb);
  console.log('\nVERDICT'); for (const v of verdict) console.log(v[0].padEnd(5), v[1].padEnd(58), v[2]);
  console.log(`\n${((t1 - t0) / 1000).toFixed(0)} s logic, ${timing}`);
  process.exit(!okV1 ? 2 : verdict.some(v => v[0] === 'FAIL') ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
