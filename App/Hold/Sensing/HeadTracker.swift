import CoreMotion

/// How far the listener's head has turned, read from the AirPods.
@MainActor final class HeadTracker {
    private let manager = CMHeadphoneMotionManager()
    private var meter = TurnMeter(fullSpeed: 360, smoothing: 0.03)
    private var lastReading: (yaw: Double, time: Double)?
    private var silence = Double.infinity

    /// True while readings keep arriving: headphones that can sense movement are connected and worn.
    var isActive: Bool { silence < 1 }

    func start() {
        guard manager.isDeviceMotionAvailable, !manager.isDeviceMotionActive else { return }
        manager.startDeviceMotionUpdates()
    }

    func stop() {
        manager.stopDeviceMotionUpdates()
        lastReading = nil; silence = .infinity; meter.reset()
    }

    func read(_ dt: Double) -> (turn: Double, agitation: Double) {
        silence += dt
        if let motion = manager.deviceMotion, motion.timestamp != lastReading?.time {
            let yaw = motion.attitude.yaw * 180 / .pi               // grows to the left, seen from above
            // After a pause the old yaw means nothing, so only join up readings that belong together.
            if let last = lastReading, motion.timestamp - last.time < 0.5 { meter.add(-wrapDegrees(yaw - last.yaw)) }
            lastReading = (yaw, motion.timestamp)
            silence = 0
        }
        return meter.take(dt)
    }
}
