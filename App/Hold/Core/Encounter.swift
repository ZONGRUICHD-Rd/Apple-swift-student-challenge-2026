import Foundation

/// How one sound behaves. Angles are in degrees, times in seconds, distance runs from 0 (in the hand) to 1.
struct Temper: Equatable, Sendable {
    // Listening: the sound only comes while the listener faces it and is still.
    var farCone = 38.0          // error allowed on each side while it is far away
    var nearCone = 30.0         // ... and when it is close
    var coneSlack = 8.0         // extra error forgiven once it is already coming
    var settleTime = 0.3        // stillness needed before it trusts the listener
    var moveGrace = 0.25        // movement forgiven once it is coming (AirPods let you hear your own stop late)
    var approachTime = 7.0      // from the far end into the hand, when faced exactly

    // Chasing: agitation is 1 when the listener is moving as fast as the source of input allows.
    var stillBelow = 0.04
    var movingAbove = 0.08
    var franticAbove = 0.6
    var franticBelow = 0.35
    var fleeSpeed = 0.35        // distance per second at full agitation
    var fleeTurn = 70.0         // degrees per second it runs ahead of the chase
    var fleeLimit = 60.0        // most it turns in one chase, so an ear can still follow it

    // The way in.
    var startDistance = 0.8
    var startAngle = 70.0...140.0
    var slips = 1               // times it slips aside on the way and has to be found again
    var slipAngle = 50.0...110.0
    var slipSpeed = 90.0        // a glide, never a jump
    var callAfter = 4.0         // waiting while facing away: it starts to sway to be noticed
    var callSway = 14.0

    // Holding.
    var reachDistance = 0.12    // close enough to be caught
    var reachPatience = 10.0    // how long it stays there
    var retreatDistance = 0.35
    var shortestHold = 0.8      // a tap is a catch too; the quiet lasts at least this long
}

/// One sound, from the moment it can be heard until it is let go.
/// Knows nothing about AirPods, touch or audio: it is fed a turn and an agitation, and says where the sound is.
struct Encounter: Sendable {
    enum Phase: Equatable, Sendable { case searching, withinReach, held, released }
    enum Event: Equatable, Sendable { case noticed, slipped, arrived, escaped, caught, released }

    struct Input: Sendable {
        var turn = 0.0          // degrees the listener turned to the right since the last step
        var agitation = 0.0     // 0 motionless ... 1 frantic, not smoothed
        var grabbed = false     // a hand closed during this step
        var holding = false     // ... and is still closed
    }

    let temper: Temper
    private(set) var phase = Phase.searching
    private(set) var azimuth: Double            // where it is relative to the nose; positive is right
    private(set) var distance: Double
    private(set) var agitation = 0.0
    private(set) var isComing = false
    private(set) var isFrantic = false
    private(set) var heldFor = 0.0
    private(set) var elapsed = 0.0

    private var random: Dice
    private var calm = 0.0, isStill = false, stillFor = 0.0, movingFor = 0.0
    private var spin = 0.0, fleeSide = 1.0, fled = 0.0
    private var glide = 0.0, retreat: Double?
    private var slipsLeft: Int, waiting = 0.0, sway = 0.0, inReachFor = 0.0

    init(temper: Temper = Temper(), seed: UInt64 = .random(in: 1 ... .max)) {
        var dice = Dice(state: seed)
        self.temper = temper
        azimuth = dice.side() * dice.pick(temper.startAngle)
        distance = temper.startDistance
        slipsLeft = temper.slips
        random = dice
    }

    /// 0 sharp ... 1 dissolved.
    var scatter: Double {
        switch phase {
        case .searching: clamp((agitation - 0.4) / 0.5)
        case .withinReach: 0.35 * clamp((inReachFor / temper.reachPatience - 0.6) / 0.4)
        case .held, .released: 0
        }
    }

    mutating func step(_ dt: Double, _ input: Input) -> [Event] {
        guard dt > 0 else { return [] }
        elapsed += dt
        if phase != .held { azimuth = wrapDegrees(azimuth - input.turn) }   // the sound stays put in the world

        agitation += (min(1.2, input.agitation) - agitation) * ease(dt, 0.25)
        calm += (min(1.2, input.agitation) - calm) * ease(dt, 0.12)
        spin += (input.turn / dt - spin) * ease(dt, 0.25)
        isStill = calm < (isStill ? temper.movingAbove : temper.stillBelow)
        stillFor = isStill ? stillFor + dt : 0
        movingFor = isStill ? 0 : movingFor + dt

        switch phase {
        case .searching: return search(dt)
        case .withinReach: return wait(dt, input)
        case .held: return hold(dt, input)
        case .released:
            distance = min(1, distance + 0.25 * dt)
            return []
        }
    }

    // MARK: Phases

    private mutating func search(_ dt: Double) -> [Event] {
        let wasFrantic = isFrantic, wasComing = isComing
        isFrantic = agitation > (isFrantic ? temper.franticBelow : temper.franticAbove)
        if isFrantic {
            if !wasFrantic { fleeSide = abs(spin) > 40 ? (spin < 0 ? -1 : 1) : random.side(); fled = 0 }
            flee(dt)
            return []
        }
        drift(dt)

        let settled = wasComing ? movingFor <= temper.moveGrace : isStill && stillFor >= temper.settleTime
        let error = abs(azimuth), busy = glide != 0 || retreat != nil
        isComing = settled && !busy && error <= cone + (wasComing ? temper.coneSlack : 0)
        guard isComing else {
            if settled, !busy { call(dt) } else { waiting = 0; sway = 0 }
            return []
        }

        waiting = 0; sway = 0
        let events: [Event] = wasComing ? [] : [.noticed]
        distance -= dt / temper.approachTime * mix(1, 0.35, clamp((error - 12) / (temper.farCone - 12)))
        if distance <= temper.reachDistance {
            distance = temper.reachDistance; phase = .withinReach; inReachFor = 0; isComing = false
            return events + [.arrived]
        }
        if slipsLeft > 0, distance <= nextSlip {
            slipsLeft -= 1; isComing = false
            glide = outward * random.pick(temper.slipAngle)
            return events + [.slipped]
        }
        return events
    }

    private mutating func wait(_ dt: Double, _ input: Input) -> [Event] {
        inReachFor += dt
        if input.grabbed {
            phase = .held; heldFor = 0
            return [.caught]
        }
        if agitation > temper.franticAbove || abs(azimuth) > 70 || inReachFor > temper.reachPatience {
            phase = .searching; retreat = temper.retreatDistance; glide = outward * random.pick(40...70)
            return [.escaped]
        }
        return []
    }

    private mutating func hold(_ dt: Double, _ input: Input) -> [Event] {
        heldFor += dt
        azimuth -= azimuth * ease(dt, 0.3)
        distance -= distance * ease(dt, 0.2)
        if input.holding || heldFor < temper.shortestHold { return [] }
        phase = .released
        return [.released]
    }

    // MARK: Movements of the sound

    private var cone: Double { mix(temper.nearCone, temper.farCone, clamp(distance / temper.startDistance)) }
    private var nextSlip: Double {
        mix(temper.reachDistance, temper.startDistance, Double(slipsLeft) / Double(temper.slips + 1))
    }
    /// Away from the nose, so nothing it does on its own ever puts it in front of someone who is not listening.
    private var outward: Double { azimuth == 0 ? 1 : (azimuth < 0 ? -1 : 1) }

    private mutating func flee(_ dt: Double) {
        let force = min(1, agitation), turn = min(temper.fleeTurn * force * dt, temper.fleeLimit - fled)
        fled += turn
        azimuth = wrapDegrees(azimuth + fleeSide * turn)
        distance = min(1, distance + temper.fleeSpeed * force * dt)
        isComing = false; glide = 0; retreat = nil; waiting = 0; sway = 0
    }

    private mutating func drift(_ dt: Double) {
        if glide != 0 {
            let part = min(abs(glide), temper.slipSpeed * dt) * (glide < 0 ? -1 : 1)
            azimuth = wrapDegrees(azimuth + part); glide = abs(glide - part) < 1e-9 ? 0 : glide - part
        }
        if let target = retreat {
            distance = min(target, distance + 0.6 * dt)
            if distance >= target { retreat = nil }
        }
    }

    private mutating func call(_ dt: Double) {
        waiting += dt
        let next = waiting > temper.callAfter
            ? temper.callSway * (0.5 - 0.5 * cos((waiting - temper.callAfter) * 5)) : 0
        azimuth = wrapDegrees(azimuth + outward * (next - sway)); sway = next
    }
}

/// Small repeatable random source (SplitMix64), so a test can replay an encounter exactly.
struct Dice: Sendable {
    var state: UInt64

    mutating func unit() -> Double {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return Double((z ^ (z >> 31)) >> 11) / Double(1 << 53)
    }
    mutating func side() -> Double { unit() < 0.5 ? -1 : 1 }
    mutating func pick(_ range: ClosedRange<Double>) -> Double { mix(range.lowerBound, range.upperBound, unit()) }
}
