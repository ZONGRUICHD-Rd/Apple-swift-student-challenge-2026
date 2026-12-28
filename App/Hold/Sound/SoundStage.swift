import AVFAudio

/// Puts the chime somewhere around the listener's head.
@MainActor final class SoundStage {
    @MainActor private final class Voice {
        let player = AVAudioPlayerNode()
        let buffer: AVAudioPCMBuffer
        private(set) var volume: Float = 0

        init(_ samples: [Float]) {
            guard let format = AVAudioFormat(standardFormatWithSampleRate: Chime.sampleRate, channels: 1),
                  let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
                  let channel = buffer.floatChannelData?[0] else { fatalError("48 kHz mono is always available") }
            for (i, sample) in samples.enumerated() { channel[i] = sample }
            buffer.frameLength = buffer.frameCapacity
            self.buffer = buffer
        }

        func fade(to target: Double, _ dt: Double, time: Double = 0.04) {
            volume += (Float(target) - volume) * Float(ease(dt, time))
            player.volume = volume
        }

        /// One metre away; how far it feels comes from level and room, not from geometry.
        func place(_ azimuth: Double) {
            let a = azimuth * .pi / 180
            player.position = AVAudio3DPoint(x: Float(sin(a)), y: 0, z: Float(-cos(a)))
        }
    }

    let engine = AVAudioEngine()
    private let space = AVAudioEnvironmentNode()
    private let limiter = AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(
        componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_PeakLimiter,
        componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
    private let body, clear, pulse, leftShards, rightShards: Voice
    private let caught, released: Voice
    private var watcher: Task<Void, Never>?

    init(_ chime: Chime) {
        body = Voice(chime.body); clear = Voice(chime.clear); pulse = Voice(chime.pulse)
        leftShards = Voice(chime.shards); rightShards = Voice(chime.shards)
        caught = Voice(chime.caught); released = Voice(chime.released)

        let stereo = AVAudioFormat(standardFormatWithSampleRate: Chime.sampleRate, channels: 2)
        engine.attach(space); engine.attach(limiter)
        for voice in loops + [caught, released] {
            engine.attach(voice.player)
            engine.connect(voice.player, to: space, format: voice.buffer.format)
            voice.player.renderingAlgorithm = .HRTFHQ
            voice.player.reverbBlend = 0.1
            voice.place(0)
        }
        engine.connect(space, to: limiter, format: stereo)
        engine.connect(limiter, to: engine.mainMixerNode, format: stereo)
        space.outputType = .headphones
        space.reverbParameters.enable = true
        space.reverbParameters.loadFactoryReverbPreset(.mediumRoom)
        AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_PreGain, kAudioUnitScope_Global, 0, 6, 0)
    }

    // MARK: Running

    func start() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback)
        try session.setActive(true)
        try play()
        // Taking an AirPod out or plugging something in stops the engine: pick up where it was.
        watcher = Task { [weak self] in
            let name = Notification.Name.AVAudioEngineConfigurationChange
            for await _ in NotificationCenter.default.notifications(named: name).map({ _ in () }) { try? self?.play() }
        }
    }

    func play() throws {
        if !engine.isRunning { try engine.start() }
        for voice in loops {
            voice.player.stop()
            voice.player.volume = voice.volume
            voice.player.scheduleBuffer(voice.buffer, at: nil, options: .loops)
            voice.player.play()
        }
    }

    func pause() {
        watcher?.cancel(); watcher = nil
        engine.pause()
    }

    // MARK: Sounding

    /// Called every frame with where the sound is and what state it is in. No encounter means silence.
    func update(_ encounter: Encounter?, _ dt: Double) {
        guard let encounter, encounter.phase != .held, encounter.phase != .released else {
            // The quiet while it is held is the point of the whole app.
            for voice in loops { voice.fade(to: 0, dt, time: 0.08) }
            return
        }
        let azimuth = encounter.azimuth, scatter = encounter.scatter, distance = encounter.distance
        let near = encounter.phase == .withinReach
        let level = pow(10, -14 * pow(distance, 0.8) / 20)
        let ahead = exp(-pow(azimuth / 13, 2)) * (1 - 0.75 * scatter)
        let room = near ? 0.12 : 1.0                                // everything steps back for the pulse

        body.fade(to: level * room * (1 - 0.55 * scatter), dt)
        clear.fade(to: level * room * 0.8 * ahead, dt)
        pulse.fade(to: near ? 1 - 0.5 * scatter : 0, dt)
        leftShards.fade(to: level * 0.6 * scatter, dt)
        rightShards.fade(to: level * 0.6 * scatter, dt)

        // A head shades what is behind it. Real, and it helps to tell front from back.
        let behind = Float(-7 * (0.5 - 0.5 * cos(azimuth * .pi / 180)))
        for voice in [body, clear, pulse] {
            voice.place(azimuth)
            voice.player.obstruction = behind
            voice.player.reverbBlend = Float(mix(0.04, 0.35, distance))
        }
        leftShards.place(azimuth - 55 * scatter)
        rightShards.place(azimuth + 55 * scatter)
    }

    func playCaught() { once(caught) }
    func playReleased() { once(released) }

    // MARK: Parts

    private var loops: [Voice] { [body, clear, pulse, leftShards, rightShards] }

    private func once(_ voice: Voice) {
        guard engine.isRunning else { return }
        voice.player.stop()
        voice.player.volume = 1
        voice.player.scheduleBuffer(voice.buffer)
        voice.player.play()
    }
}
