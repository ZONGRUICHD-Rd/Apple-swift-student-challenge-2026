import Testing
@testable import Hold

struct ChimeTests {
    let chime = Chime.render()

    @Test func layersAreCleanAndLeaveHeadroom() {
        for (name, layer) in [("body", chime.body), ("clear", chime.clear), ("shards", chime.shards),
                              ("pulse", chime.pulse), ("caught", chime.caught), ("released", chime.released)] {
            let peak = layer.map(abs).max() ?? 0, broken = layer.contains { !$0.isFinite }
            #expect(!broken, "\(name)")
            #expect(peak > 0.1 && peak < 1.6, "\(name) peaks at \(peak)")
        }
    }

    /// Direction can only be heard while there is something to hear.
    @Test func bodyNeverFallsSilent() {
        let step = 2_400                                          // 50 ms
        for start in stride(from: 0, to: chime.body.count - step, by: step) {
            let loud = chime.body[start..<(start + step)].map(abs).max() ?? 0
            #expect(loud > 0.05, "quiet at \(Double(start) / Chime.sampleRate) s")
        }
    }

    @Test func loopsHaveNoSeam() {
        for layer in [chime.body, chime.clear, chime.shards, chime.pulse] {
            let steps = zip(layer, layer.dropFirst()).map { abs($1 - $0) }
            #expect(abs(layer[0] - layer[layer.count - 1]) <= (steps.max() ?? 0))
        }
    }
}
