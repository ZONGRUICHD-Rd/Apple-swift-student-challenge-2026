# Hold v2 prototype contract

Audio-only touch prototype (web, iPhone Safari, AirPods). Black screen. No visual polish.

## Why v2 exists
v1 (`../index.html`) failed its first playtest: "sense of direction is terrible, spatial audio is not used at all, interaction has huge problems". Root cause: resting a finger anywhere won. Direction never mattered.

## Fixed concept
- One sound (glass wind chime) hides somewhere around the player.
- Chasing frantically makes it recede and scatter. Becoming still lets it come closer.
- NEW: the player must use their ears to find the DIRECTION. Stillness only works when attending to the right direction.
- Then an explicit act of catching, a quiet hold, and a release.

## Acceptance (what makes v2 valid)
1. A deaf player (rests a finger anywhere, random or fixed) must not win.
2. An ear-only player (sees only the rendered L/R audio) must win reliably.
3. A frantic player must not win, and must hear a clear immediate change when they slow down.
4. Every finger action has an audible consequence within ~100 ms.

## Files and globals (plain scripts, no modules, no build, no libraries)
| File | Owner | Global |
|---|---|---|
| audio.js | agent 1 | `HoldAudio` |
| mode-turn.js | agent 2 | `HoldModes.turn` |
| mode-point.js | agent 3 | `HoldModes.point` |
| test/ | agent 4 | none |
| RESEARCH.md | agent 5 | none |
| index.html (shell) | lead | none |

Each script starts with `window.HoldModes = window.HoldModes || {}` where relevant, and wraps itself in a block/IIFE. Pure logic must also run in Node (`globalThis` instead of `window`), no DOM access in modes.

### Mode
```js
HoldModes.turn = {
  name: '...', hint: '...',          // Traditional Chinese, one short line
  defaults: { ... },                 // tunable numbers, each with a comment
  create(cfg, rng = Math.random) {   // cfg = defaults overridden
    return {
      step(dt, input) {},            // seconds, called every frame, dt <= 0.05
      world(): {
        phase: 'seek'|'near'|'held'|'done',
        az: 0,        // sound direction relative to the listener's nose, degrees -180..180, 0 front, + right
        dist: 0.7,    // 0 at the hand, 1 farthest
        scatter: 0,   // 0..1 how agitated / smeared
        focus: 0,     // 0..1 how well the player attends to the right direction while still
      },
      events(): [],                  // drained each frame: 'caught' | 'released' | 'escaped' | 'locked'
      stats(): { t, firstStop, chases, caughtAt, heldFor, meanError }  // null when it never happened
    };
  }
}
// input: { w, h, pointers: [{ id, x, y, dx, dy }] }  CSS px; dx/dy = movement since last frame; empty = no touch
```

### Audio
```js
HoldAudio.build(ctx, destination) -> engine       // works on AudioContext AND OfflineAudioContext
engine.start(t0)
engine.update(world, t)      // call every frame; offline: call for successive t before rendering
engine.event(name, t)        // 'caught' | 'released' | 'escaped' | 'locked'
engine.stop(t)
HoldAudio.unlock() -> Promise<{ctx, engine}>      // call in a tap; sets navigator.audioSession.type='playback' if present
```
`world.az` is the only direction input. Audio must never be told anything the player should discover another way.
