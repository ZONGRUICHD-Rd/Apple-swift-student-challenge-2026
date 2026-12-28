import Foundation

/// Wraps any angle in degrees into -180..<180.
func wrapDegrees(_ angle: Double) -> Double {
    let a = (angle + 180).truncatingRemainder(dividingBy: 360)
    return (a < 0 ? a + 360 : a) - 180
}

func clamp(_ x: Double, _ low: Double = 0, _ high: Double = 1) -> Double { min(high, max(low, x)) }

func mix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }

/// Share of the way to go this frame for a low pass with time constant `tau`. Independent of frame rate.
func ease(_ dt: Double, _ tau: Double) -> Double { 1 - exp(-dt / tau) }
