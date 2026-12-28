import Testing
@testable import Hold

/// Players that act on what they could know, used to check the rules rather than the code.
struct EncounterTests {
    /// Someone who hears the direction within `error` degrees, turns there, waits, and closes a hand when it arrives.
    static func listen(seed: UInt64, temper: Temper = Temper(), error: Double = 15, fps: Double = 60, limit: Double = 90)
        -> (time: Double?, events: [Encounter.Event]) {
        var sound = Encounter(temper: temper, seed: seed), dice = Dice(state: seed &+ 99), log: [Encounter.Event] = []
        var toTurn = 0.0, listenFor = 0.8, t = 0.0, hold = 0.0
        let dt = 1 / fps
        while t < limit {
            t += dt
            var input = Encounter.Input()
            if sound.phase == .held { hold += dt; input.holding = hold < 1.5 }
            if sound.phase == .withinReach { input.grabbed = true; input.holding = true }
            if toTurn != 0 {
                let part = min(abs(toTurn), 70 * dt) * (toTurn < 0 ? -1 : 1)
                input.turn = part; input.agitation = 70.0 / 320; toTurn -= part
                if abs(toTurn) < 1e-9 { toTurn = 0; listenFor = 1.2 }
            } else if listenFor > 0 {
                listenFor -= dt
            } else if !sound.isComing, sound.phase == .searching {
                toTurn = wrapDegrees(sound.azimuth + dice.pick(-error...error)); listenFor = 0
            }
            log += sound.step(dt, input)
            if sound.phase == .released { return (t, log) }
        }
        return (nil, log)
    }

    @Test func listeningWins() {
        for slips in 0...2 {
            var temper = Temper(); temper.slips = slips
            let times = (1...100).compactMap { Self.listen(seed: $0, temper: temper).time }.sorted()
            #expect(times.count == 100, "slips \(slips)")
            print("slips \(slips): median \(times[times.count / 2]) s, slowest \(times.last ?? 0) s")
        }
    }

    @Test func waitingWithoutListeningNeverWins() {
        for seed in UInt64(1)...200 {
            var sound = Encounter(seed: seed)
            for i in 0..<(120 * 30) {
                _ = sound.step(1 / 30, .init(grabbed: i % 60 == 0, holding: i % 60 < 30))
                #expect(sound.phase == .searching)
                if sound.phase != .searching { return }
            }
        }
    }

    @Test func chasingDrivesItAway() {
        for seed in UInt64(1)...50 {
            var sound = Encounter(seed: seed)
            for i in 0..<600 {
                let way = (i / 15) % 2 == 0 ? 1.0 : -1.0
                _ = sound.step(1 / 60, .init(turn: way * 5, agitation: 0.95, grabbed: i % 40 == 0))
            }
            #expect(sound.phase == .searching && sound.distance > 0.95 && sound.scatter > 0.5)
            for _ in 0..<30 { _ = sound.step(1 / 60, .init()) }
            #expect(sound.scatter == 0, "half a second of stillness clears it")
        }
    }

    @Test func aTapIsACatchAndTheQuietLasts() {
        var sound = Self.brought(seed: 4)
        #expect(sound.step(1 / 60, .init(grabbed: true, holding: true)) == [.caught])
        var quiet = 0.0
        while sound.phase == .held { quiet += 1 / 60; _ = sound.step(1 / 60, .init()) }
        #expect(abs(quiet - Temper().shortestHold) < 0.05)
    }

    @Test func holdingLastsAsLongAsTheHand() {
        var sound = Self.brought(seed: 5)
        _ = sound.step(1 / 60, .init(grabbed: true, holding: true))
        for _ in 0..<(60 * 20) { _ = sound.step(1 / 60, .init(turn: 0.5, agitation: 0.1, holding: true)) }
        #expect(sound.phase == .held && abs(sound.azimuth) < 1)
        #expect(sound.step(1 / 60, .init()) == [.released])
    }

    @Test func ignoringItLetsItGoButNotForGood() {
        var sound = Self.brought(seed: 6), events: [Encounter.Event] = []
        for _ in 0..<(60 * 12) { events += sound.step(1 / 60, .init()) }
        #expect(events.contains(.escaped) && sound.phase == .searching)
        #expect(sound.distance < 0.6, "it stays around")
    }

    @Test func frameRateDoesNotMatter() throws {
        let times = try [30.0, 60, 120].map { try #require(Self.listen(seed: 11, error: 0.001, fps: $0).time) }
        #expect((times.max() ?? 0) - (times.min() ?? 0) < 0.6)
    }

    @Test func anglesWrap() {
        #expect(wrapDegrees(190) == -170 && wrapDegrees(-190) == 170 && wrapDegrees(720) == 0)
    }

    /// Plays until the sound is within reach.
    static func brought(seed: UInt64) -> Encounter {
        var sound = Encounter(seed: seed)
        for _ in 0..<(60 * 60) where sound.phase == .searching {
            let step = sound.isComing ? 0 : clamp(sound.azimuth, -1, 1)
            _ = sound.step(1 / 60, .init(turn: abs(sound.azimuth) < 5 ? 0 : step, agitation: abs(sound.azimuth) < 5 ? 0 : 0.2))
        }
        return sound
    }
}
