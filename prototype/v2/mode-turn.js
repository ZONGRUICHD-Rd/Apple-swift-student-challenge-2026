/* Mode "turn": the sound is locked in the world, dragging sideways turns the player's head.
 *
 *   hear it to one side -> turn to it -> let go / rest -> it comes by itself -> press and hold -> lift
 *
 * Two layers:
 *   createCore  pure rules. Eats head rotation (degrees) and agitation (0 = still, 1 = frantic). Knows nothing
 *               about fingers on glass, so the AirPods version can feed it real yaw and gyro speed instead.
 *   create      touch adapter. Turns pointers into { turn, agitation, press, tap, holding } for the core.
 *
 * Why resting anywhere cannot win: distance shrinks only while still AND facing the sound. It never starts in
 * front, and while the player waits facing the wrong way it only ever moves toward the side, never to the front.
 */
{
const root = typeof window !== 'undefined' ? window : globalThis;
root.HoldModes = root.HoldModes || {};

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = a => { a = (a + 180) % 360; return (a < 0 ? a + 360 : a) - 180; };      // -> -180..180
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);                                   // frame-rate independent low pass

const defaults = {
  // --- turning
  degPerWidth: 160,     // head degrees per drag of one screen short side; a 0.65 thumb stroke = 104, so any start is 1-2 strokes
                        // away and a full circle is 3-4. Higher gains disorient without a picture (see RESEARCH.md)
  dragSign: 1,          // 1: drag right = head turns right. -1: drag right = the world is pulled right
  fullSpeed: 320,       // deg/s that counts as agitation 1 (two screen widths per second)
  // --- calm or frantic (all in agitation units, 1 = fullSpeed)
  agitationTau: 0.25,   // s, smoothing; one quick correction passes, sustained scrubbing does not
  smearFrom: 0.42,      // the sound starts to smear here (~135 deg/s): a warning before the penalty
  franticOn: 0.6,       // above this it flees (~190 deg/s sustained)
  franticOff: 0.35,     // back below this it stops fleeing (~110 deg/s)
  stillTau: 0.12,       // s, its own faster smoothing, so stopping is noticed at once
  stillOn: 0.03,        // below this the player is still (~10 deg/s, tolerates thumb jitter and head sway)
  stillOff: 0.055,      // above this the player is turning again (~18 deg/s)
  stillDelay: 0.25,     // s of stillness before the sound trusts it
  moveGrace: 0.2,       // s of movement forgiven once it is coming; covers the late AirPods echo of one's own stop
  // --- where it is
  startMin: 70,         // smallest start angle away from the nose, degrees (at least 60 by design)
  startMax: 145,        // largest; dead behind is avoided because it sounds centred, like the front
  startDist: 0.75,      // 0 in the hand, 1 farthest
  // --- facing and approach
  coneFar: 38,          // degrees either side of the nose that count as facing it when far away: ~17 of overshoot
                        // from AirPods latency + ~15 of hearing error + a little
  coneNear: 30,         // same when it is close; ears are ~15 degrees off at best, so do not go below ~25
  coneGrace: 6,         // extra degrees before an approach already under way is broken
  coneSharp: 12,        // within this error the approach runs at full speed
  edgeRate: 0.25,        // approach speed at the edge of the cone, relative to full speed
  approachTime: 7,      // s to come from distance 1 to 0 when faced exactly
  sidesteps: 1,         // times it stops on the way and slides aside, so it must be faced again (this is what luck cannot do)
  sidestepMin: 50,      // smallest of those slides, degrees; must stay outside coneFar + coneGrace
  sidestepMax: 90,      // largest
  // --- fair hint: still, but facing the wrong way
  hintAfter: 3.5,       // s of that before it starts to move
  hintSpeed: 10,        // deg/s it slides toward the player's side (90 degrees), where left/right is plainest
  forgetFrom: 40,       // degrees off that begin to count as facing away; full weight at twice this. Near misses are free
  forgetBack: 20,       // turning toward it pays that time back, one second per this many degrees
  forgetAfter: 6,       // s of facing plainly away before it drifts back out; a purposeful turn takes 1-3 s
  forgetRate: 0.08,      // distance per second of that drift, never beyond startDist
  // --- being chased
  fleeRate: 0.4,        // distance per second at agitation 1
  fleeTurn: 80,         // deg/s it runs ahead at agitation 1
  fleeMax: 60,          // most degrees it moves in one chase, so it can still be followed
  // --- catching
  nearDist: 0.12,       // distance at which it hovers within reach
  nearWindow: 6,        // s it hovers before it leaves; it gets restless in the last 40 %
  nearCone: 45,         // turning farther away than this while it hovers loses it
  earlyDist: 0.65,      // grabbing at it while it approaches, closer than this but not yet in reach, startles it
  forgive: 0.06,        // grabbing this much distance too early (about half a second) still catches it
  emptyCost: 0.2,       // grabbing at nothing (not facing it, closer than earlyDist) drives it this far back: no blind grabbing
  slopPx: 10,           // a press that travels less than this is a grab, more is a turn
  freshTime: 0.5,       // s; a motionless press this recent still catches it when it arrives
  tapMax: 2,            // s; a motionless press lifted within this was a grab, longer was just a resting thumb
  minHold: 0.7,         // s; lifting sooner is a slip, and it comes straight back
  yankPx: 16,           // sliding more than this before minHold is up yanks it loose: closing the hand is not a swipe
  // --- getting away
  escapeDist: 0.27,     // where it retreats to after being ignored or startled
  slipDist: 0.2,        // where it retreats to after a slip
  escapeMin: 40,        // smallest sidestep in degrees when it escapes
  escapeMax: 70,        // largest
  dartSpeed: 90,        // deg/s of that sidestep: a glide the ear can follow, not a teleport
  retreatRate: 0.6,     // distance per second while retreating
};

/* ---------- rules ---------- */
function createCore(c, rng) {
  const side = () => (rng() < 0.5 ? -1 : 1);
  let phase = 'seek', t = 0;
  let az = side() * lerp(c.startMin, c.startMax, rng()), dist = c.startDist;
  let ag = 0, fine = 0, frantic = false, still = false, stillFor = 0, spin = 0;
  let fleeSign = 1, fled = 0;                 // this chase
  let locked = false, idle = 0, focus = 0;    // facing it / waiting while facing away
  let nearFor = 0, tremor = 0, retreatTo = null, dart = 0, heldFor = null;
  let movedFor = 0, steps = 0, away = 0;      // sidesteps already made / time spent plainly facing away
  let turned = false, firstStop = null, chases = 0, caughtAt = null, errSum = 0, errT = 0;
  let queue = [];

  const cone = () => lerp(c.coneNear, c.coneFar, clamp((dist - c.nearDist) / (c.startDist - c.nearDist)));
  const rate = () => lerp(1, c.edgeRate, clamp((Math.abs(az) - c.coneSharp) / Math.max(1, c.coneFar - c.coneSharp)));

  const stepAt = k => lerp(c.startDist, c.nearDist, (k + 1) / (c.sidesteps + 1));
  // outward from the nose, so it never crosses the front on its way
  const aside = (min, max) => (Math.abs(az) < 3 ? side() : Math.sign(az)) * lerp(min, max, rng());

  function leave(to, sidestep) {
    queue.push('escaped');
    phase = 'seek'; locked = false; idle = away = 0; nearFor = 0; retreatTo = Math.max(dist, to);
    dart = sidestep ? aside(c.escapeMin, c.escapeMax) : 0;
  }

  function grab() { phase = 'held'; locked = false; caughtAt = t; heldFor = 0; queue.push('caught'); }

  /* turn       degrees the head turned right since the last call
   * agitation  unsmoothed speed / fullSpeed, may exceed 1
   * press      a hand came down this frame        fresh    it did so a moment ago and has not slid since
   * tap        it was lifted again without ever sliding, so it was a grab and not a turn
   * holding    the hand that grabbed is still down, and has not been yanked away */
  function step(dt, { turn = 0, agitation = 0, press = false, fresh = false, tap = false, holding = false }) {
    const before = Math.abs(az);
    if (phase !== 'held') az = wrap(az - turn);            // locked in the world: 1:1, no inertia
    away = Math.max(0, away - Math.max(0, before - Math.abs(az)) / c.forgetBack);
    if (!(dt > 0)) return;
    t += dt;

    // calm or frantic. The clamp lets the sound recover quickly however wild the chase was.
    ag = Math.min(1.2, ag + (agitation - ag) * ease(dt, c.agitationTau));
    spin += (turn / dt - spin) * ease(dt, c.agitationTau);
    const wasFrantic = frantic;
    frantic = ag > (frantic ? c.franticOff : c.franticOn);
    fine = Math.min(1.2, fine + (agitation - fine) * ease(dt, c.stillTau));
    still = fine < (still ? c.stillOff : c.stillOn);
    stillFor = still ? stillFor + dt : 0;
    movedFor = still ? 0 : movedFor + dt;
    if (fine > c.stillOff) turned = true;
    tremor *= Math.exp(-dt / 0.2);
    if (press) tremor = 0.12 + 0.3 * (1 - dist);           // every touch is heard at once, more so when close

    if (phase === 'done') { dist = Math.min(1, dist + 0.3 * dt); focus = 0; return; }
    if (phase === 'held') {
      heldFor += dt; az *= Math.exp(-dt / 0.3); dist *= Math.exp(-dt / 0.15); focus = 1;
      if (holding) return;
      if (heldFor < c.minHold) { heldFor = caughtAt = null; dist = c.nearDist; leave(c.slipDist, false); }
      else { phase = 'done'; queue.push('released'); }
      return;
    }

    if (frantic && !wasFrantic) {
      chases++; fled = 0;
      fleeSign = Math.abs(spin) > 60 ? Math.sign(spin) : side();   // run ahead of the chaser
    }
    const trusted = locked ? movedFor <= c.moveGrace : still && stillFor >= c.stillDelay;
    if (still && stillFor >= c.stillDelay && turned && firstStop === null) firstStop = t - stillFor;

    if (phase === 'near') {
      nearFor += dt; focus = 1;
      if (fresh && Math.abs(az) <= c.nearCone) grab();
      else if (frantic || Math.abs(az) > c.nearCone || nearFor > c.nearWindow) leave(c.escapeDist, true);
      return;
    }

    // ---- seek
    if (trusted && turned) { errSum += Math.abs(az) * dt; errT += dt; }
    if (dart) {
      const d = Math.sign(dart) * Math.min(Math.abs(dart), c.dartSpeed * dt);
      az = wrap(az + d); dart -= d;
    }
    if (frantic) {
      const k = Math.min(1, ag), d = Math.min(c.fleeTurn * k * dt, c.fleeMax - fled);
      fled += d; az = wrap(az + fleeSign * d);
      dist = Math.min(1, dist + c.fleeRate * k * dt);
      retreatTo = null; dart = 0;
    } else if (retreatTo !== null) {
      dist += c.retreatRate * dt;
      if (dist >= retreatTo) { dist = retreatTo; retreatTo = null; }
    }

    const err = Math.abs(az), busy = dart !== 0 || retreatTo !== null;
    const facing = trusted && !busy && err <= cone() + (locked ? c.coneGrace : 0);
    if (facing && !locked) queue.push('locked');
    locked = facing;
    focus += ((facing ? rate() : 0) - focus) * ease(dt, 0.12);
    if (facing) {
      idle = away = 0;
      dist -= rate() / c.approachTime * dt;
      if (fresh && dist <= c.nearDist + c.forgive) grab();             // a hair early is not a mistake
      else if (tap && dist < c.earlyDist) leave(c.escapeDist, true);      // grabbed at it too early
      else if (dist <= c.nearDist) { dist = c.nearDist; phase = 'near'; nearFor = 0; }
      else if (steps < c.sidesteps && dist <= stepAt(steps)) { steps++; locked = false; dart = aside(c.sidestepMin, c.sidestepMax); }
    } else if (trusted && !busy) {
      idle += dt;
      if (idle > c.hintAfter) {                                       // toward the side, so never toward the front
        const goal = az < 0 ? -90 : 90;
        az += Math.sign(goal - az) * Math.min(Math.abs(goal - az), c.hintSpeed * dt);
      }
    } else if (!still) idle = 0;
    if (tap && !facing && !locked && !busy && phase === 'seek' && dist < c.earlyDist) {
      queue.push('escaped'); retreatTo = Math.min(c.startDist, dist + c.emptyCost);
    }
    if (!facing) {
      if (!busy) away += clamp(err / c.forgetFrom - 1) * dt;
      if (away > c.forgetAfter && dist < c.startDist) dist = Math.min(c.startDist, dist + c.forgetRate * dt);
      while (steps && dist > stepAt(steps - 1) + 0.1) steps--;        // driven back out: that part must be earned again
    }
  }

  return {
    step,
    world() {
      const smear = clamp((ag - c.smearFrom) / (1 - c.smearFrom));
      const restless = phase === 'near' ? 0.35 * clamp((nearFor / c.nearWindow - 0.6) / 0.4) : 0;
      const inHand = phase === 'held' ? 0.4 : 1;                      // it only trembles once held
      return { phase, az, dist, scatter: clamp(Math.max(smear * inHand, restless) + tremor * inHand), focus };
    },
    events() { const q = queue; queue = []; return q; },
    stats: () => ({ t, firstStop, chases, caughtAt, heldFor, meanError: errT ? errSum / errT : null }),
  };
}

/* ---------- touch ----------
 * dragSign 1 (drag right = head right): with a black screen there is no picture to "grab and pull", so the useful
 * instinct is to reach toward what you hear. Sound on the right -> move right -> it comes to the front. It is also
 * exactly what the head will do with AirPods, so nothing has to be unlearned.
 * A finger that slides turns the head; a finger that lands and stays is the hand. With AirPods only the hand is left. */
function create(cfg, rng = Math.random) {
  const c = { ...defaults, ...cfg }, core = createCore(c, rng);
  const down = new Map();                     // id -> { path, t }
  let grabId = null, turnCarry = 0, pathCarry = 0;
  return {
    step(dt, input) {
      const short = Math.max(1, Math.min(input.w, input.h)), ids = new Set();
      let dx = 0, path = 0, press = false, fresh = false, tap = false;
      for (const p of input.pointers) {
        ids.add(p.id);
        let f = down.get(p.id);
        if (!f) { down.set(p.id, f = { path: 0, t: 0 }); press = true; grabId = core.world().phase === 'held' ? grabId : p.id; }
        const m = Math.hypot(p.dx || 0, p.dy || 0);
        f.path += m; f.t += dt;
        if (m > path) { path = m; dx = p.dx || 0; }          // the finger that moves most turns the head
        if (f.path <= c.slopPx && f.t <= c.freshTime) fresh = true;
      }
      for (const [id, f] of down) if (!ids.has(id)) { if (f.path <= c.slopPx && f.t <= c.tapMax) tap = true; down.delete(id); }
      turnCarry += c.dragSign * dx / short * c.degPerWidth; pathCarry += path / short * c.degPerWidth;
      const go = dt > 0, w = core.world(), grab = down.get(grabId);
      const yanked = w.phase === 'held' && !!grab && grab.path > c.yankPx && core.stats().heldFor < c.minHold;
      core.step(dt, { turn: turnCarry, agitation: go ? pathCarry / dt / c.fullSpeed : 0, press, fresh, tap, holding: ids.has(grabId) && !yanked });
      turnCarry = 0; if (go) pathCarry = 0;
    },
    world: core.world, events: core.events, stats: core.stats,
  };
}

root.HoldModes.turn = {
  name: '轉向',
  hint: '滑動轉向聲音，放開手等它靠近，再按住它。',
  defaults, create, createCore,
};
}
