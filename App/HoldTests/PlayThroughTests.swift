#if canImport(UIKit)
import AVFAudio
import SwiftUI
import Testing
@testable import Hold

/// The whole app, played by a finger that follows its ears.
@MainActor struct PlayThroughTests {
    @Test func fingerCanFinishTheJourney() async {
        let game = Game()
        await game.prepare()
        #expect(game.isReady)
        game.begin()
        #expect(game.screen == .playing, "\(game.problem ?? "")")
        var x = 200.0, down = false, time = 0.0, heldFor = 0.0, reachFor = 0.0, hints: Set<Game.Hint> = []
        while game.screen == .playing, time < 180 {
            time += 1 / 60
            if let hint = game.hint { hints.insert(hint) }
            let sound = game.encounter
            var wantsDown = false
            switch sound?.phase {
            case .searching where !sound!.isComing && abs(sound!.azimuth) > 6:
                wantsDown = true
                if down { x += sound!.azimuth > 0 ? 3 : -3 }
            case .withinReach:                                      // notice it, then press
                reachFor += 1 / 60
                if reachFor > 0.7 { wantsDown = true; reachFor = 0 }
            case .held: heldFor += 1 / 60; wantsDown = heldFor.truncatingRemainder(dividingBy: 6) < 5.5
            default: break
            }
            game.touch(at: wantsDown ? CGPoint(x: x, y: 300) : nil, width: 400)
            down = wantsDown
            game.step(1 / 60)
        }
        #expect(game.screen == .finished && game.catches == 3 && game.releases == 3)
        #expect(hints.isSuperset(of: [.turn, .wait, .catchIt, .hold]))
        #expect(time < 180, "an experience has to fit in three minutes")
        print("REPORT journey takes \(Int(time)) s, quiet \(Int(game.quiet)) s")
    }

    /// Renders the real audio graph without a speaker and measures both ears.
    @Test func directionReachesTheEars() throws {
        func ears(_ azimuth: Double, near: Bool = false) throws -> (left: Double, right: Double, treble: Double) {
            var sound = Encounter(seed: 1)
            if near { sound = EncounterTests.brought(seed: 1) }
            _ = sound.step(1e-6, .init(turn: wrapDegrees(sound.azimuth - azimuth)))
            let stage = SoundStage(Self.chime), format = try #require(AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 2))
            try stage.engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 800)
            try stage.play()
            let buffer = try #require(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 800))
            var left = 0.0, right = 0.0, treble = 0.0, last: Float = 0, peak: Float = 0
            for i in 0..<120 {
                stage.update(sound, 1 / 60)
                let status = try stage.engine.renderOffline(800, to: buffer)
                #expect(status == .success)
                guard i > 30, let data = buffer.floatChannelData else { continue }
                for n in 0..<800 {
                    let (l, r) = (data[0][n], data[1][n])
                    peak = max(peak, abs(l), abs(r))
                    left += Double(l * l); right += Double(r * r)
                    let mid = l + r; treble += Double((mid - last) * (mid - last)); last = mid
                }
            }
            #expect(peak < 1, "clipping")
            return (10 * log10(left / 71_200), 10 * log10(right / 71_200), 10 * log10(treble / (left + right)))
        }
        let front = try ears(0), right = try ears(90), left = try ears(-90), back = try ears(179), close = try ears(0, near: true)
        for (name, e) in [("front", front), ("right", right), ("left", left), ("back", back), ("reach", close)] {
            print("REPORT \(name): left \(Int(e.left)) dB, right \(Int(e.right)) dB, treble \(Int(e.treble)) dB")
        }
        #expect(right.right - right.left > 5 && left.left - left.right > 5, "sides must be obvious")
        #expect(abs(front.left - front.right) < 2)
        #expect(front.treble - back.treble > 1, "behind must be duller")
        #expect(front.left > -45 && close.left > front.left, "loud enough, and louder within reach")
    }

    @Test func picturesOfEveryScreen() async throws {
        let game = Game()
        await game.prepare()
        try save(TitleView(game: game), "title")
        try save(FinishedView(game: game), "finished")
        for (hint, name) in [(Game.Hint.turn, "turn"), (.calm, "calm"), (.catchIt, "catch")] {
            try save(Text(hint.text(usesHead: true)).font(.title3).foregroundStyle(.secondary), "hint-\(name)")
        }
        try save(Glow(isHeld: true), "held")
    }

    static let chime = Chime.render()

    private func save(_ view: some View, _ name: String) throws {
        let renderer = ImageRenderer(content: view.frame(width: 402, height: 874).background(.black).environment(\.colorScheme, .dark))
        renderer.scale = 1
        let png = try #require(renderer.uiImage?.pngData())
        #expect(png.count > 1_000)
        guard let folder = ProcessInfo.processInfo.environment["PICTURES"] else { return }
        try png.write(to: URL(filePath: folder).appending(path: "\(name).png"))
    }
}
#endif
