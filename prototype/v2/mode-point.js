/* Mode "point": you sit at the bottom centre of the screen, looking up it: up = in front, left = left,
   right = right. The finger's direction from you is where your hand reaches. The listener never
   rotates, so world().az is the sound's own direction from a fixed nose. A fixed listener cannot
   tell front from back, so the sound stays within maxAz of straight ahead (see RESEARCH.md).
   What tells the hand it is right:
     focus   = angle match x slowness of the hand (no memory, so it answers at once)
     scatter = hand movement (a little for any move, a lot only for sustained sweeping)
     az      = bends toward a hand that is right
   A wrong reach is simply cold: the sound never flees from it. But guess after guess makes it wary,
   and it then wants a longer stillness before it comes.
   Lengths are in units of the short screen side, so portrait and landscape feel alike;
   angles use real pixels, so 45 degrees on the glass is 45 degrees in the world. */
{
const G = typeof window !== 'undefined' ? window : globalThis;
G.HoldModes = G.HoldModes || {};

const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const ramp = (v, a, b) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;
const toward = (cur, goal, dt, tau) => cur + (goal - cur) * (1 - Math.exp(-dt / tau));

const defaults = {
  // where it hides and how the hunt is divided
  maxAz: 80,           // deg either side of straight ahead where it may be; 180 = all around, player at screen centre
  originUp: 0.30,      // height of the player above the bottom edge (only when maxAz <= 100)
  startMin: 25,        // deg from straight ahead: the first direction is always clearly left or right
  startDist: 0.85,     // distance at the start
  finds: 4,            // times it must be found: it slips to a new direction after each approach but the last
  slipMin: 50,         // deg, smallest slip; it may land anywhere allowed beyond that
  slipSpeed: 100,      // deg/s of a slip: a glide the ear can follow, never a jump
  // reaching
  centre: 0.10,        // radius with no direction at all (hand in your lap: listen for free)
  reach: 0.17,         // radius from which the direction counts fully
  rearFrom: 115,       // deg from ahead where a finger behind you starts to mean "in your lap" too...
  rearFull: 135,       // ...and does so fully (both only when maxAz <= 100)
  fullMatch: 10,       // deg of error still heard as perfect
  noMatch: 42,         // deg of error where focus reaches 0
  tolIn: 28,           // deg of error within which it starts to come
  tolOut: 36,          // deg of error at which it stops coming
  stillOn: 0.15,       // hand speed (short sides/s) below which the hand counts as still
  stillOff: 0.35,      // hand speed above which it is moving again
  settle: 0.35,        // s of stillness before it starts to come
  moveGrace: 0.2,      // s of movement forgiven while it comes (Bluetooth sound arrives 0.13-0.2 s late)
  approach: 10.5,      // s to travel distance 1 -> 0 (each of the four approaches is about 2 s)
  toHand: 1.2,         // s, how fast its direction bends to the hand while coming
  // guessing
  probeTime: 0.15,     // s a slow hand must be somewhere for that place to count as a guess
  probeStep: 25,       // deg between two guesses
  freeGuesses: 0,      // wrong guesses that cost nothing after each slip
  waryStep: 1.5,       // s of extra stillness it wants per further wrong guess
  waryMax: 4.0,        // s, most extra stillness
  // frantic sweeping
  fastFrom: 0.5,       // hand speed where sweeping starts to count
  fastFull: 1.2,       // hand speed where it counts fully
  franticTime: 0.8,    // s of nonstop full-speed sweeping to become frantic (one reach takes about 0.4)
  calmTime: 0.9,       // s of calm to be forgiven completely
  tapCharge: 0.35,     // how much one far, quick re-tap adds to frantic
  flee: 0.45,          // distance/s it recedes when frantic
  fleeShift: 60,       // deg/s it slides away from the hand when frantic
  moveScatter: 0.3,    // scatter that any brisk but harmless move makes
  // catching
  nearDist: 0.20,      // distance at which it is in the hand's reach ('locked')
  pullShare: 0.5,      // pull inward by this share of the hand's radius to catch...
  pullMin: 0.11,       // ...but at least this far
  pullMax: 0.24,       // ...and never farther than this
  pullLift: 0.5,       // lifting the finger after this share of the pull still catches (a flick)
  patience: 5,         // s it waits in reach before slipping off
  restless: 2.5,       // s after which it audibly gets restless
  sideways: 0.28,      // sideways drift that loses it
  earlyAfter: 0.7,     // s it must have been coming for an early pull to count as a grab
  earlyBack: 0.10,     // distance lost by grabbing too early
  escapeShare: 0.8,    // after escaping from reach it is this share of one approach away
  liftGrace: 0.25,     // s a finger may leave the glass by accident
  catchGrace: 1.2,     // s after a catch in which lifting is the end of the pull, not a release
};

// where the player sits on the screen, in CSS px (reaching directions are measured from here)
const around = c => c.maxAz > 100;
const origin = (w, h, c = defaults) => ({ x: w / 2, y: around(c) ? h / 2 : h - c.originUp * Math.min(w, h) });

function create(over, rng = Math.random) {
  const c = { ...defaults, ...over };
  const between = (a, b) => a + (b - a) * rng();
  const all = around(c), limit = a => all ? wrap(a) : clamp(a, -c.maxAz, c.maxAz);
  let phase = 'seek', t = 0, evs = [];
  let az = (rng() < .5 ? -1 : 1) * between(c.startMin, Math.min(c.maxAz, 125));
  let dist = c.startDist, scatter = 0, focus = 0;
  let azGo = 0, distGo = 0;                      // glides still to be played out
  const leg = (c.startDist - c.nearDist) / c.finds, edge = n => c.startDist - n * leg;
  const escapeDist = c.nearDist + c.escapeShare * leg;
  let slips = 0;                                 // slips so far; edge(slips + 1) is where the next one waits
  // hand
  let id = null, px = 0, py = 0, X = 0, Y = 0, vx = 0, vy = 0, slow = 0, up = 9;
  let still = false, stillFor = 0, moveFor = 0, charge = 0, blip = 0, frantic = false;
  // relation to the sound
  let coming = false, comeFor = 0, sinceCome = 9, guesses = 0, tryAt = null, tryFor = 0, restR = 0;
  let near = 0, ax = 0, ay = 0, pull = 0;        // anchor of the pull
  let firstStop = null, chases = 0, caughtAt = null, heldFor = null, errSum = 0, errN = 0;

  const slip = min => {                          // glide to a random allowed place at least min away
    if (all) azGo = (rng() < .5 ? -1 : 1) * between(min, 170);
    else {
      const left = Math.max(0, az - min + c.maxAz), right = Math.max(0, c.maxAz - az - min);
      const u = rng() * (left + right);
      azGo = left + right ? (u < left ? -min - u : min + u - left) : az > 0 ? -min : min;
    }
    coming = false; comeFor = 0; sinceCome = 9; guesses = 0;
  };
  const pullNeed = r => clamp(r * c.pullShare, c.pullMin, c.pullMax);
  const escape = (to, min) => {
    phase = 'seek'; evs.push('escaped'); distGo = to - dist;
    if (min) slip(min);
    pull = 0; stillFor = 0; coming = false; comeFor = 0; sinceCome = 9;
  };
  const caught = () => { phase = 'held'; caughtAt = t; heldFor = 0; evs.push('caught'); };

  function step(dt, input) {
    if (!(dt > 0) || phase === 'done') return;
    t += dt;

    /* ---- the hand ---- */
    const S = Math.min(input.w, input.h) || 1, ps = input.pointers;
    const p = ps.find(q => q.id === id) || ps[0], down = !!p, fresh = down && (p.id !== id);
    if (down) {
      if (fresh) {
        const hop = Math.hypot(p.x - px, p.y - py) / S;
        if (up < .6) charge = clamp(charge + c.tapCharge * clamp(hop / .5));
        vx = vy = 0; still = false; stillFor = 0; blip = .25;
      } else {
        vx = toward(vx, (p.x - px) / S / dt, dt, .04);
        vy = toward(vy, (p.y - py) / S / dt, dt, .04);
      }
      id = p.id; px = p.x; py = p.y; up = 0;
      const o = origin(input.w, input.h, c); X = (px - o.x) / S; Y = (py - o.y) / S;
    } else {
      if (id !== null) blip = .25;
      id = null; up += dt; vx = toward(vx, 0, dt, .04); vy = toward(vy, 0, dt, .04);
    }
    const r = Math.hypot(X, Y), hand = Math.atan2(X, -Y) * 180 / Math.PI;
    const v = Math.hypot(vx, vy);
    const turnV = v * Math.max(1, .35 / Math.max(r, .05));   // tiny circles near the centre are not "slow"
    const reaching = down ? ramp(r, c.centre, c.reach) * (all ? 1 : 1 - ramp(Math.abs(hand), c.rearFrom, c.rearFull)) : 0;
    slow = toward(slow, v, dt, v > slow ? .06 : .18);         // rides over the instant stops when sweeping turns back
    still = down && turnV < (still ? c.stillOff : c.stillOn);
    stillFor = still ? stillFor + dt : 0;
    moveFor = !down || turnV > c.stillOff ? moveFor + dt : 0;
    blip *= Math.exp(-dt / .12);

    if (phase === 'held') {
      heldFor += dt; dist = toward(dist, 0, dt, .15); az = toward(az, 0, dt, .4);
      scatter = toward(scatter, 0, dt, .15); focus = toward(focus, 1, dt, .15);
      if (up >= c.liftGrace && heldFor >= c.catchGrace) { heldFor = Math.max(0, heldFor - up); phase = 'done'; evs.push('released'); }
      return;
    }

    if (phase === 'near') {
      near += dt;
      const r0 = Math.hypot(ax, ay), ux = ax / r0, uy = ay / r0;
      if (down) {
        const along = (ax - X) * ux + (ay - Y) * uy, side = Math.abs((X - ax) * uy - (Y - ay) * ux);
        if (along < 0) { ax -= along * ux; ay -= along * uy; }       // reaching farther out is fine
        pull = clamp(along / pullNeed(r0));
        if (pull >= 1) return caught();
        if (side > c.sideways) return escape(escapeDist, 40);
      } else if (pull >= c.pullLift) return caught();
      else if (up > c.liftGrace) return escape(escapeDist, 0);  // let go: it backs off, same direction
      dist = toward(dist, c.nearDist * (1 - pull), dt, .04);
      az = limit(az + wrap(Math.atan2(ax, -ay) * 180 / Math.PI - az) * (1 - Math.exp(-dt / .3)));
      focus = toward(focus, 1, dt, .1);
      scatter = toward(scatter, Math.max(blip, .45 * ramp(near, c.restless, c.patience) * (1 - pull)), dt, .08);
      if (near > c.patience && pull < .2) escape(escapeDist, 50);
      return;
    }

    /* ---- seek: how agitated is the hand ---- */
    const fast = down ? ramp(slow, c.fastFrom, c.fastFull) : 0;
    charge = clamp(charge + dt * (fast / c.franticTime - (1 - fast) / c.calmTime));
    const wild = fast * ramp(charge, .55, 1);
    if (!frantic && charge > .8) { frantic = true; chases++; } else if (frantic && charge < .3) frantic = false;
    scatter = toward(scatter, Math.max(blip, c.moveScatter * ramp(v, .05, .7), wild, ramp(charge, .6, 1) * .8), dt, .06);

    /* ---- seek: is it reaching the right way ---- */
    const off = wrap(hand - az), err = Math.abs(off);
    const match = 1 - ramp(err, c.fullMatch, c.noMatch);
    focus = match * reaching * (1 - ramp(turnV, c.stillOn, .7));
    if (stillFor >= c.settle && stillFor - dt < c.settle) {
      if (chases && firstStop === null) firstStop = t - stillFor;
      if (reaching > .5) { errSum += err; errN++; }
    }

    const gliding = azGo !== 0;
    if (gliding) {
      const s = Math.sign(azGo) * Math.min(Math.abs(azGo), c.slipSpeed * dt); az += s; azGo -= s;
    }
    if (distGo) { const s = Math.sign(distGo) * Math.min(Math.abs(distGo), .5 * dt); dist += s; distGo -= s; }
    const awayFrom = off > 0 ? -1 : 1;

    const wary = clamp((guesses - c.freeGuesses) * c.waryStep, 0, c.waryMax);
    coming = !gliding && !distGo && (coming ? moveFor < c.moveGrace && err < c.tolOut
      : reaching > .5 && stillFor >= c.settle + wary && err < c.tolIn);
    if (coming) {
      comeFor += dt; sinceCome = 0; tryAt = null;
      if (comeFor > 1) guesses = 0;
      if (moveFor === 0) restR = toward(restR || r, r, dt, .3);
      dist -= dt / c.approach * clamp(.4 + comeFor);                 // eases in, so the start is gentle
      az += off * (1 - Math.exp(-dt / c.toHand));
    } else {
      sinceCome += dt;
      // Only a place the hand CHOSE is a guess. Where it happens to rest when the sound moves away is not,
      // so the finger may stay down while listening. Passing by quickly is not one either.
      if (gliding) { tryAt = hand; tryFor = 9; }
      else if (reaching > .5 && turnV < .7 && err > c.noMatch) {
        if (tryAt === null || Math.abs(wrap(hand - tryAt)) > c.probeStep) { tryAt = hand; tryFor = 0; }
        const before = tryFor; tryFor += dt;
        if (before < c.probeTime && tryFor >= c.probeTime) guesses++;
      }
    }
    // pulled in before it was in reach
    const early = comeFor > c.earlyAfter && sinceCome > 0 && sinceCome < .8 && pullNeed(restR);
    if (early && restR - r >= early * (down ? 1 : c.pullLift)) {
      evs.push('escaped'); distGo = c.earlyBack; slip(30); restR = 0;
    } else if (sinceCome >= .8) { comeFor = 0; restR = 0; }

    dist += c.flee * wild * dt; az += awayFrom * c.fleeShift * wild * dt;
    dist = clamp(dist); az = limit(az);

    /* ---- seek: slips on the way in, then within reach ---- */
    if (slips && dist > edge(slips) + .1) slips--;                   // driven back: that find is lost
    if (coming && slips < c.finds - 1 && dist < edge(slips + 1)) { slips++; slip(c.slipMin); }
    else if (coming && dist <= c.nearDist) { phase = 'near'; near = 0; pull = 0;
      const a = (r > c.centre ? hand : az) * Math.PI / 180, R = Math.max(r, restR);   // a pull already begun counts in full
      ax = Math.sin(a) * R; ay = -Math.cos(a) * R;
      coming = false; comeFor = 0; restR = 0; evs.push('locked'); }
  }

  return {
    step,
    world: () => ({ phase, az, dist, scatter, focus }),
    events: () => evs.splice(0),
    stats: () => ({ t, firstStop, chases, caughtAt, heldFor, meanError: errN ? errSum / errN : null }),
  };
}

G.HoldModes.point = {
  name: '伸手',
  hint: '你在畫面底部中央，上方是前面。手指伸向聲音停住，等它到手邊，再拉回自己。',
  defaults, create, origin,
};
}
