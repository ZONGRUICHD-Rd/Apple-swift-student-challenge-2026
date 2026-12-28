import Foundation

/// The glass chime, synthesised at launch so the app carries no audio files.
///
/// Ears find direction from detail across the whole spectrum, so every layer mixes ringing partials with
/// short noisy ticks. A pure tone would be prettier and impossible to locate.
struct Chime: Sendable {
    static let sampleRate = 48_000.0

    var body: [Float]       // the endless sound of the chime itself
    var clear: [Float]      // bright ring, only heard when it is straight ahead
    var shards: [Float]     // what it breaks into when chased
    var pulse: [Float]      // slow beat that says it is within reach
    var caught: [Float]     // the last touch before the silence
    var released: [Float]   // it goes on its way

    static func render(seed: UInt64 = 7) -> Chime {
        var dice = Dice(state: seed)
        let root = 1180.0, scale = [1, 1.122, 1.335, 1.498, 1.782, 2]
        func note(_ dice: inout Dice) -> Double { root * scale[Int(dice.unit() * 6)] }

        var body = Buffer(seconds: 7.3)
        body.scatter(280, &dice) { b, t, dice in
            b.chip(at: t, length: 0.004 + 0.012 * dice.unit(), level: 0.5 + 0.5 * dice.unit(), &dice)
        }
        body.scatter(120, &dice) { b, t, dice in
            b.glass(at: t, note(&dice), level: 0.35 + 0.35 * dice.unit(), ring: 0.16, tick: 1.2, &dice)
        }
        body.scatter(17, &dice) { b, t, dice in
            b.glass(at: t, note(&dice), level: 1.2 + 0.8 * dice.unit(), ring: 0.9, tick: 1.2, &dice)
        }

        var clear = Buffer(seconds: 2)
        for i in 0..<10 { clear.glass(at: Double(i) / 5, root * 3, level: i % 5 == 0 ? 1 : 0.7, ring: 0.5, tick: 1.5, &dice) }

        var shards = Buffer(seconds: 3.1)
        shards.scatter(90, &dice) { b, t, dice in
            b.glass(at: t, root * (1.6 + 1.6 * dice.unit()), level: 0.4 + 0.6 * dice.unit(), ring: 0.1, tick: 1.6, &dice)
        }

        var pulse = Buffer(seconds: 2.2)
        for i in 0..<4 {
            pulse.glass(at: Double(i) * 0.55, root * 0.75, level: 1, ring: 0.8, tick: 0.6, &dice)
            pulse.glass(at: Double(i) * 0.55, root * 2, level: 0.5, ring: 0.16, tick: 1.4, &dice)
        }

        var caught = Buffer(seconds: 3)
        caught.glass(at: 0, root * 0.75, level: 1, ring: 2.4, tick: 0.3, &dice)

        var released = Buffer(seconds: 3)
        for (t, k, level) in [(0, 1.498, 1.0), (0.17, 2, 0.7), (0.42, 3, 0.3), (0.8, 4, 0.12)] {
            released.glass(at: t, root * k, level: level, ring: 1.2, tick: 0.8, &dice)
        }

        return Chime(body: body.normalised(rms: 0.1), clear: clear.normalised(rms: 0.07),
                     shards: shards.normalised(rms: 0.1), pulse: pulse.normalised(rms: 0.11),
                     caught: caught.normalised(rms: 0.05), released: released.normalised(rms: 0.05))
    }
}

/// A loop being filled. Anything that rings past the end wraps to the start, so it repeats without a seam.
private struct Buffer {
    var samples: [Double]

    init(seconds: Double) { samples = .init(repeating: 0, count: Int(seconds * Chime.sampleRate)) }

    /// Spreads `count` grains over the loop, jittered but never leaving a long gap.
    mutating func scatter(_ count: Int, _ dice: inout Dice, _ grain: (inout Buffer, Double, inout Dice) -> Void) {
        let length = Double(samples.count) / Chime.sampleRate
        for i in 0..<count { grain(&self, (Double(i) + 0.8 * dice.unit()) / Double(count) * length, &dice) }
    }

    /// One struck piece of glass: partials that are not in tune with each other, plus the tick of the hit.
    mutating func glass(at time: Double, _ pitch: Double, level: Double, ring: Double, tick: Double, _ dice: inout Dice) {
        let rate = Chime.sampleRate, start = Int(time * rate)
        for (ratio, amount, length) in [(0.5, 0.4, 0.25), (1, 0.7, 1), (2.76, 0.6, 0.6), (5.4, 0.55, 0.35), (8.9, 0.45, 0.2)] {
            let w = 2 * Double.pi * pitch * ratio * (1 + (dice.unit() - 0.5) * 0.006) / rate
            guard w < 2.6 else { continue }                      // stay clear of the highest frequency there is
            let seconds = ring * length, count = min(samples.count, Int(seconds * 1.6 * rate))
            let decay = exp(-6.9 / (seconds * rate)), turn = 2 * cos(w)
            var before = -sin(w), now = 0.0, loudness = level * amount
            samples.withUnsafeMutableBufferPointer { out in
                var at = start % out.count
                for i in 0..<count {
                    out[at] += now * loudness * min(1, Double(i) / 40, Double(count - i) / 64)
                    let next = turn * now - before
                    before = now; now = next; loudness *= decay
                    at += 1; if at == out.count { at = 0 }
                }
            }
        }
        chip(at: time, length: 0.0022, level: level * tick, &dice)
    }

    /// A chip of noise: very short, from low thud to the top of hearing.
    mutating func chip(at time: Double, length: Double, level: Double, _ dice: inout Dice) {
        let start = Int(time * Chime.sampleRate), n = length * Chime.sampleRate
        var low = 0.0
        for i in 0..<Int(n * 6) {
            let x = dice.unit() * 2 - 1
            low += (x - low) * 0.12
            samples[(start + i) % samples.count] += (x * 0.5 + low * 1.3) * level * exp(-Double(i) / n) * min(1, Double(i) / 16)
        }
    }

    func normalised(rms target: Double) -> [Float] {
        let rms = (samples.reduce(0) { $0 + $1 * $1 } / Double(samples.count)).squareRoot()
        return samples.map { Float($0 * target / rms) }
    }
}
