import SwiftUI

struct ContentView: View {
    let game: Game
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            switch game.screen {
            case .title: TitleView(game: game)
            case .playing: PlayView(game: game)
            case .finished: FinishedView(game: game)
            }
        }
        .animation(.easeInOut(duration: 0.8), value: game.screen)
        .preferredColorScheme(.dark)
        .statusBarHidden(game.screen == .playing)
        .persistentSystemOverlays(game.screen == .playing ? .hidden : .automatic)
        .task { await game.prepare() }
        .onChange(of: scenePhase) { game.setActive(scenePhase == .active) }
        .sensoryFeedback(.impact(flexibility: .soft), trigger: game.catches) { $1 > $0 }
        .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.4), trigger: game.releases) { $1 > $0 }
    }
}

struct TitleView: View {
    let game: Game

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Spacer()
            Text("Hold").font(.system(size: 64, weight: .light, design: .serif))
            Text("A sound is hiding around you.\nChase it and it runs.\nBe still and it comes.")
                .font(.title3).foregroundStyle(.secondary)
            Spacer()
            Label("Wear headphones. With AirPods, turning your head is enough.", systemImage: "headphones")
                .font(.footnote).foregroundStyle(.secondary)
            if let problem = game.problem { Text(problem).font(.footnote).foregroundStyle(.orange) }
            WideButton(title: game.isReady ? "Begin" : "Preparing…") { game.begin() }.disabled(!game.isReady)
        }
        .padding(28).frame(maxWidth: 520)
    }
}

struct PlayView: View {
    let game: Game
    @GestureState private var touch: CGPoint?
    @State private var lastTouch = CGPoint.zero

    var body: some View {
        GeometryReader { screen in
            ZStack {
                Color.black.contentShape(.rect)
                    .gesture(DragGesture(minimumDistance: 0).updating($touch) { value, touch, _ in touch = value.location })
                    .accessibilityLabel("Listening area")
                    .accessibilityDirectTouch()
                Glow(isHeld: game.isHeld).position(lastTouch).allowsHitTesting(false)
                Text(game.hint?.text(usesHead: game.usesHead) ?? "")
                    .font(.title3).multilineTextAlignment(.center).foregroundStyle(.secondary)
                    .id(game.hint).transition(.opacity)
                    .padding(32).frame(maxHeight: .infinity, alignment: .top).padding(.top, 72)
                    .allowsHitTesting(false)
            }
            .animation(.easeInOut(duration: 0.5), value: game.hint)
            .onChange(of: touch) {
                if let touch { lastTouch = touch }
                game.touch(at: touch, width: min(screen.size.width, screen.size.height))
            }
        }
        .ignoresSafeArea()
        .overlay(alignment: .topTrailing) {
            Button("End", systemImage: "xmark") { game.end() }
                .labelStyle(.iconOnly).foregroundStyle(.tertiary).frame(width: 44, height: 44).padding(8)
        }
    }
}

/// The sound inside a hand: the only light in the app.
struct Glow: View {
    let isHeld: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Circle()
            .fill(RadialGradient(colors: [Color(red: 0.85, green: 0.95, blue: 1), Color(red: 0.35, green: 0.6, blue: 0.8).opacity(0.5), .clear],
                                 center: .center, startRadius: 0, endRadius: 150))
            .frame(width: 300, height: 300)
            .scaleEffect(isHeld || reduceMotion ? 1 : 0.2)
            .opacity(isHeld ? 1 : 0)
            .animation(.easeOut(duration: isHeld ? 1.6 : 0.6), value: isHeld)
    }
}

struct FinishedView: View {
    let game: Game

    var body: some View {
        let seconds = max(1, Int(game.quiet.rounded()))
        VStack(alignment: .leading, spacing: 16) {
            Spacer()
            Text("\(seconds) \(seconds == 1 ? "second" : "seconds")\nof quiet")
                .font(.system(size: 44, weight: .light, design: .serif))
            Text("You did not catch it by being fast.").font(.title3).foregroundStyle(.secondary)
            Spacer()
            WideButton(title: "Listen again") { game.begin() }
        }
        .padding(28).frame(maxWidth: 520, alignment: .leading)
    }
}

struct WideButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(.headline).frame(maxWidth: .infinity, minHeight: 54)
                .foregroundStyle(.black).background(.white, in: .capsule)
        }
        .buttonStyle(.plain)
    }
}

extension Game.Hint {
    func text(usesHead: Bool) -> String {
        switch self {
        case .turn: usesHead ? "Turn your head to face the sound." : "Drag sideways to turn toward the sound."
        case .wait: "Good. Now be still and let it come."
        case .calm: "It runs from the chase.\nBe still."
        case .catchIt: "It is right here.\nPress and hold."
        case .hold: "Hold it."
        case .letGo: "Lift your finger to let it go."
        }
    }
}
