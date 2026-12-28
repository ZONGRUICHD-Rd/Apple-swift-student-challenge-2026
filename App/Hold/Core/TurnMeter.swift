/// Turns raw movement, from a head or a finger, into what an `Encounter` needs.
struct TurnMeter: Sendable {
    /// Degrees per second that count as frantic. A thumb and a neck have different limits.
    let fullSpeed: Double
    /// Spreads out readings that arrive less often than frames do.
    var smoothing = 0.0
    private var waiting = 0.0

    init(fullSpeed: Double, smoothing: Double = 0) {
        self.fullSpeed = fullSpeed
        self.smoothing = smoothing
    }

    mutating func add(_ degrees: Double) { waiting += degrees }
    mutating func reset() { waiting = 0 }

    mutating func take(_ dt: Double) -> (turn: Double, agitation: Double) {
        let turn = smoothing > 0 ? waiting * ease(dt, smoothing) : waiting
        waiting -= turn
        return (turn, abs(turn) / dt / fullSpeed)
    }
}
