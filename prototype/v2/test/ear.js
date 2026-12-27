/* Ear model: the only sense the EAR bot has. Input: raw left/right samples. Output: noisy percepts.
   Runs in the browser page and in Node. Never sees world(). */
{
const G = globalThis.HoldTest = globalThis.HoldTest || {};
const N = 2048, BANDS = [[250, 700], [700, 1400], [1400, 2800], [2800, 5600], [5600, 12000]];
const cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2), hann = new Float64Array(N);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = Math.sin(2 * Math.PI * i / N); }
for (let i = 0; i < N; i++) hann[i] = .5 - .5 * Math.cos(2 * Math.PI * i / N);
const rev = new Uint16Array(N); for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < 11; b++) if (i >> b & 1) r |= 1 << (10 - b); rev[i] = r; }
function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let a = re[i]; re[i] = re[j]; re[j] = a; a = im[i]; im[i] = im[j]; im[j] = a; } }
  for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, k = N / s;
    for (let i = 0; i < N; i += s) for (let j = 0; j < h; j++) {
      const c = cosT[j * k], d = -sinT[j * k], p = i + j, q = p + h, xr = re[q] * c - im[q] * d, xi = re[q] * d + im[q] * c;
      re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi; } }
}
const LAGS = []; for (let u = -800; u <= 800; u += 40) LAGS.push(u);
let trig = null;                                  // cos/sin per lag and bin, built once
const re = new Float64Array(N), im = new Float64Array(N);

/* One 43 ms look at both ears. ILD > 0 and ITD > 0 both mean "right". */
G.analyse = (L, R, sr) => {
  for (let i = 0; i < N; i++) { re[i] = L[i] * hann[i]; im[i] = R[i] * hann[i]; }
  fft(re, im);                                  // two real signals in one transform
  const bl = new Array(BANDS.length).fill(1e-12), br = bl.slice(), xr = [], xi = []; const w = [];
  const hz = sr / N; let cen = 0, tot = 1e-12, warm = 1e-12;
  for (let k = 1; k * hz < 12000; k++) {
    const a = re[k], b = im[k], c = re[N - k], d = im[N - k];
    const lr = (a + c) / 2, li = (b - d) / 2, rr = (b + d) / 2, ri = (c - a) / 2, f = k * hz;
    const pl = lr * lr + li * li, pr = rr * rr + ri * ri;
    for (let j = 0; j < BANDS.length; j++) if (f >= BANDS[j][0] && f < BANDS[j][1]) { bl[j] += pl; br[j] += pr; }
    if (f > 560 && f < 620 || f > 855 && f < 915) warm += pl + pr; cen += (pl + pr) * f; tot += pl + pr;
    if (f > 180 && f < 1500) { xr.push(rr * lr + ri * li); xi.push(ri * lr - rr * li); w.push(2 * Math.PI * f); }
  }
  let best = -1e99, itd = 0;                    // cross-correlation peak in +-0.8 ms, low band only
  if (!trig) trig = LAGS.map(u => [Float64Array.from(w, x => Math.cos(x * u * 1e-6)), Float64Array.from(w, x => -Math.sin(x * u * 1e-6))]);
  LAGS.forEach((u, k) => { const [c, d] = trig[k]; let s = 0; for (let i = 0; i < c.length; i++) s += xr[i] * c[i] + xi[i] * d[i]; if (s > best) { best = s; itd = -u; } });
  const db = x => 10 * Math.log10(x), peak = Math.max(...bl, ...br);
  let ild = 0, sw = 0;
  const bands = bl.map((l, j) => { const r = br[j], e = db(r) - db(l), v = Math.max(l, r) > peak * 1e-3 && Math.max(l, r) > 1e-7 ? 1 : 0; return { l: db(l), r: db(r), ild: e, ok: v }; });
  bands.forEach((b, j) => { const g = b.ok * (j ? 1 : .3) * Math.sqrt(Math.max(bl[j], br[j])); ild += b.ild * g; sw += g; });
  return { level: db(tot), warm: db(warm), ild: sw ? ild / sw : 0, itd, bright: cen / tot, bands };
};
G.BANDS = BANDS; G.N = N;
}
