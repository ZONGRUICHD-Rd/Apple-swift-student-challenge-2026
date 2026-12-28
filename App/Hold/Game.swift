import Observation
import QuartzCore
import UIKit

/// Runs three encounters in a row and connects the listener, the rules and the sound.
@MainActor @Observable final class Game {
    enum Screen { case title, playing, finished }

    /// What the listener may need to be told. Shown in the first encounter, later only to someone who is stuck.
    enum Hint { case turn, wait, calm, catchIt, hold, letGo }

    private(set) var screen = Screen.title
    private(set) var hint: Hint?
    private(set) var isReady = false
    private(set) var problem: String?
    private(set) var usesHead = false
    private(set) var isHeld = false
    private(set) var catches = 0
    private(set) var releases = 0
    private(set) var quiet = 0.0                // seconds spent holding, over all encounters

    @ObservationIgnored private(set) var encounter: Encounter?
    @ObservationIgnored private var tempers = Game.journey
    @ObservationIgnored private var stage: SoundStage?
    @ObservationIgnored private let head = HeadTracker()
    @ObservationIgnored private var clock: FrameClock?
    @ObservationIgnored private var pause = 0.0
    @ObservationIgnored private var nextHint: (hint: Hint?, age: Double) = (nil, 0)

    @ObservationIgnored private var fingerTurn = TurnMeter(fullSpeed: 320)
    @ObservationIgnored private var finger: CGPoint?
    @ObservationIgnored private var pressed = false

    /// Each sound asks for a little more patience than the one before.
    static let journey: [Temper] = {
        var first = Temper(), second = Temper(), third = Temper()
        first.startAngle = 55...85; first.slips = 0; first.approachTime = 6
        second.startAngle = 70...120
        third.slips = 2
        return [first, second, third]
    }()

    // MARK: Screens

    func prepare() async {
        guard stage == nil else { return }
        let chime = await Task.detached(priority: .userInitiated) { Chime.render() }.value
        stage = SoundStage(chime)
        isReady = true
    }

    func begin() {
        do {
            try stage?.start()
        } catch {
            problem = "Sound could not start. Close other audio apps and try again."
            return
        }
        problem = nil; tempers = Self.journey; catches = 0; releases = 0; quiet = 0
        hint = nil; isHeld = false; finger = nil; pressed = false
        encounter = nil; pause = 1.2
        screen = .playing
        head.start()
        run()
    }

    func end() {
        screen = quiet > 0 ? .finished : .title
        encounter = nil; isHeld = false
        rest()
    }

    /// Phone calls, permission questions and leaving the app all stop time.
    func setActive(_ active: Bool) {
        guard screen == .playing else { return }
        if active { head.start(); try? stage?.start(); run() } else { rest() }
    }

    private func run() {
        UIApplication.shared.isIdleTimerDisabled = true
        clock?.stop()
        clock = FrameClock { [weak self] in self?.step($0) }
    }

    private func rest() {
        UIApplication.shared.isIdleTimerDisabled = false
        clock?.stop(); clock = nil
        head.stop()
        stage?.pause()
    }

    // MARK: Playing

    /// A finger dragged across the short side of the screen turns the listener 160 degrees.
    func touch(at point: CGPoint?, width: CGFloat) {
        defer { finger = point }
        guard let point else { return }
        if let finger { fingerTurn.add((point.x - finger.x) / width * 160) } else { pressed = true }
    }

    func step(_ dt: Double) {
        let headTurn = head.read(dt), dragTurn = fingerTurn.take(dt)
        if usesHead != head.isActive { usesHead = head.isActive }
        let input = Encounter.Input(turn: headTurn.turn + dragTurn.turn, agitation: max(headTurn.agitation, dragTurn.agitation),
                                    grabbed: pressed, holding: finger != nil)
        pressed = false

        for event in encounter?.step(dt, input) ?? [] { react(to: event) }
        if isHeld { quiet += dt }
        if encounter == nil || encounter?.phase == .released { rest(between: dt) }
        guard screen == .playing else { return }
        stage?.update(encounter, dt)
        updateHint(dt)
    }

    private func react(to event: Encounter.Event) {
        switch event {
        case .caught: isHeld = true; catches += 1; stage?.playCaught()
        case .released: isHeld = false; releases += 1; pause = 3; stage?.playReleased()
        case .noticed, .slipped, .arrived, .escaped: break
        }
    }

    private func rest(between dt: Double) {
        pause -= dt
        guard pause <= 0 else { return }
        if tempers.isEmpty { end() } else { encounter = Encounter(temper: tempers.removeFirst()) }
    }

    private func updateHint(_ dt: Double) {
        var wanted: Hint?
        if let encounter, catches == 0 || (releases == 0 && isHeld) || encounter.elapsed > 30 {
            wanted = switch encounter.phase {
            case .searching: encounter.isFrantic ? .calm : encounter.isComing ? .wait : .turn
            case .withinReach: .catchIt
            case .held: encounter.heldFor > 4 ? .letGo : .hold
            case .released: nil
            }
        }
        nextHint = wanted == nextHint.hint ? (wanted, nextHint.age + dt) : (wanted, 0)
        if nextHint.age > 0.3, hint != wanted { hint = wanted }     // no flicker on the edge of a rule
    }
}

/// Calls back once per screen frame.
@MainActor private final class FrameClock: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval?
    private let onFrame: (Double) -> Void

    init(_ onFrame: @escaping (Double) -> Void) {
        self.onFrame = onFrame
        super.init()
        link = CADisplayLink(target: self, selector: #selector(tick))
        link?.add(to: .main, forMode: .common)
    }

    func stop() { link?.invalidate(); link = nil }

    @objc private func tick(_ link: CADisplayLink) {
        defer { last = link.timestamp }
        if let last, link.timestamp > last { onFrame(min(0.1, link.timestamp - last)) }
    }
}
