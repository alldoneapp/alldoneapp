import ActivityKit
import AVFoundation
import UIKit
import WidgetKit

/// Records a meeting while the app stays in the background (AT-3399).
///
/// It only records. Transcription, Gold and the note are the web app's recorder's part (AT-3398): it takes the
/// blocks over when the app is open, see utils/iosMeetingRecorder.js.
@available(iOS 26.0, *)
@MainActor
final class MeetingRecorder {
    static let shared = MeetingRecorder()
    static let didChange = Notification.Name("AlldoneMeetingRecording")

    private typealias State = MeetingRecordingAttributes.ContentState

    /// A forgotten recording must not go on all night.
    static let maximumDuration: TimeInterval = 4 * 60 * 60
    /// 16 kHz PCM needs about 116 MB an hour.
    private static let requiredBytes: Int64 = 500 * 1024 * 1024
    /// A phone call gives the microphone back a moment after it has ended.
    private static let resumeDelays: [Double] = [0, 1.5, 3, 6]
    /// Right after a cold start the microphone may not be ready yet.
    private static let startDelays: [Double] = [0, 0.5, 1]
    /// iOS needs a few seconds to start the app for the widget's button. Who presses again meanwhile wants the
    /// recording to start, not to end.
    private static let repeatedPress: TimeInterval = 2

    /// Set by the plugin: whether the web app holds the microphone (a dictation, a recording in a note).
    var isWebMicrophoneActive: () -> Bool = { false }

    private(set) var recording: MeetingRecording?
    private(set) var isInterrupted = false
    private var writer: MeetingBlockWriter?
    private var engine = AVAudioEngine()
    private var observers: [NSObjectProtocol] = []
    private var limit: Task<Void, Never>?
    private var isStarting = false
    private var runningSince = Date.distantPast
    private var wantsPermission = false

    var isActive: Bool { recording != nil || isStarting }
    var duration: TimeInterval { writer?.duration ?? 0 }

    func activate() {
        MeetingRecordingIntent.handler = { [weak self] isOn in
            if isOn { _ = await self?.startOrResume() } else { await self?.stop() }
        }
        ToggleMeetingRecordingIntent.handler = { [weak self] isInFront in
            await self?.toggle(isInFront: isInFront) ?? true
        }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) {
                [weak self] notification in
                let value = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                Task { @MainActor in
                    if value == AVAudioSession.InterruptionType.began.rawValue {
                        await self?.interrupt()
                    } else {
                        await self?.resume()
                    }
                }
            },
            // Headphones came or went: the engine has stopped and its input has another format.
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) {
                [weak self] _ in
                Task { @MainActor in await self?.restartAfterRouteChange() }
            },
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) {
                [weak self] _ in
                Task { @MainActor in
                    self?.askForMicrophone()
                    await self?.resume()
                }
            },
            center.addObserver(forName: UIApplication.willTerminateNotification, object: nil, queue: .main) {
                [weak self] _ in
                MainActor.assumeIsolated { self?.finishBeforeTermination() }
            }
        ]
        cleanUpAfterCrash()
    }

    /// iOS ended the process in the middle of a recording: what is on disk is the recording.
    private func cleanUpAfterCrash() {
        guard recording == nil else { return }
        let open = MeetingStore.all().filter { $0.endedAt == nil }
        for var recording in open {
            recording.endedAt = Date()
            try? MeetingStore.save(recording)
        }
        setFlag(nil)
        if !open.isEmpty { Task { await endActivities(.finished) } }
    }

    // MARK: - Recording

    /// The widget's button.
    /// - Returns: false when it only works with the app on screen.
    private func toggle(isInFront: Bool) async -> Bool {
        if isInFront {
            await waitUntilActive()
            return await startOrResume()
        }
        guard recording != nil else { return await startOrResume() }
        if Date().timeIntervalSince(runningSince) > Self.repeatedPress { await stop() }
        return true
    }

    private func waitUntilActive() async {
        for _ in 0..<50 where UIApplication.shared.applicationState != .active {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    private func startOrResume() async -> Bool {
        guard recording != nil else { return await start() }
        await resume()
        return true
    }

    /// - Returns: false when iOS refused the start, which it may allow to the app on screen.
    private func start() async -> Bool {
        guard !isStarting else { return true }
        isStarting = true
        defer { isStarting = false }
        await endActivities(nil)

        let started = Date()
        let userId = WidgetStorage.defaults?.string(forKey: WidgetStorage.userId) ?? ""
        let recording = MeetingRecording(id: UUID().uuidString.lowercased(), userId: userId, startedAt: started)
        if let failure = reasonNotToStart(userId: userId) {
            if showActivity(since: started) { await fail(failure) }
            return true
        }
        do {
            try MeetingStore.save(recording)
        } catch {
            NSLog("Meeting: could not store: %@", error.localizedDescription)
            if showActivity(since: started) { await fail(.notStarted) }
            return true
        }
        writer = MeetingBlockWriter(id: recording.id) { [weak self] in
            Task { @MainActor in await self?.stop(.failed(.storage)) }
        }

        // The microphone comes first (PT-5879): an app that iOS starts for a press seems to count as on screen
        // only until the Live Activity begins (not documented by Apple). The activity follows without a pause, as
        // iOS ends a recording that began in the background without one.
        let canShowActivity = ActivityAuthorizationInfo().areActivitiesEnabled
        var isRunning = canShowActivity && tryEngine()
        guard showActivity(since: started) else {
            discard(recording)
            return !canShowActivity
        }
        isRunning = isRunning && engine.isRunning
        for delay in Self.startDelays where !isRunning {
            if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
            isRunning = tryEngine()
        }
        guard isRunning else {
            discard(recording)
            await fail(.notStarted)
            return false
        }
        self.recording = recording
        isInterrupted = false
        runningSince = Date()
        setFlag(started)
        watchLimit()
        changed()
        return true
    }

    private func reasonNotToStart(userId: String) -> MeetingRecordingAttributes.Failure? {
        guard !userId.isEmpty, WidgetAPI.token != nil else { return .signedOut }
        guard AVAudioApplication.shared.recordPermission == .granted else {
            wantsPermission = AVAudioApplication.shared.recordPermission == .undetermined
            return .microphone
        }
        guard !CallAudioSessionPlugin.isCallActive, !VoiceMessageRecorder.shared.isRecording, !isWebMicrophoneActive()
        else { return .busy }
        return hasRoom ? nil : .storage
    }

    private func showActivity(since started: Date) -> Bool {
        do {
            _ = try Activity.request(
                attributes: MeetingRecordingAttributes(),
                content: ActivityContent(
                    state: State.recording(since: started),
                    staleDate: started.addingTimeInterval(Self.maximumDuration + 60)
                )
            )
            return true
        } catch {
            NSLog("Meeting: no Live Activity: %@", error.localizedDescription)
            return false
        }
    }

    private func tryEngine() -> Bool {
        do {
            try startEngine()
            return true
        } catch {
            // The code tells who refused: 561145187 and 560557684 are iOS keeping the background out.
            let error = error as NSError
            NSLog("Meeting: could not record: %@ %d", error.domain, error.code)
            // A session left active makes the next try fail as well.
            stopEngine()
            return false
        }
    }

    private func discard(_ recording: MeetingRecording) {
        stopEngine()
        writer?.finish()
        writer = nil
        MeetingStore.remove(recording.id)
    }

    private var hasRoom: Bool {
        let folder = MeetingStore.folder.deletingLastPathComponent()
        let values = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return (values?.volumeAvailableCapacityForImportantUsage ?? .max) > Self.requiredBytes
    }

    private func startEngine() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP, .mixWithOthers])
        try session.setActive(true)
        // A new one: after a change of the route the old engine keeps the old format.
        engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0, let writer else { throw CocoaError(.featureUnsupported) }
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in writer.append(buffer) }
        engine.prepare()
        try engine.start()
    }

    private func stopEngine() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func stop() async { await stop(.finished) }

    private func stop(_ state: State) async {
        guard finish() else { return }
        await endActivities(state)
        changed()
    }

    private func finish() -> Bool {
        guard var recording else { return false }
        limit?.cancel()
        stopEngine()
        writer?.finish()
        writer = nil
        self.recording = nil
        isInterrupted = false
        recording.endedAt = Date()
        // Without a block there is nothing to turn into text.
        if MeetingStore.blocks(of: recording.id).isEmpty {
            MeetingStore.remove(recording.id)
        } else {
            try? MeetingStore.save(recording)
        }
        setFlag(nil)
        return true
    }

    /// Swiped away in the app switcher.
    private func finishBeforeTermination() {
        guard finish() else { return }
        let done = DispatchSemaphore(value: 0)
        Task.detached {
            for activity in Activity<MeetingRecordingAttributes>.activities {
                await activity.end(ActivityContent(state: .finished, staleDate: nil), dismissalPolicy: .default)
            }
            done.signal()
        }
        _ = done.wait(timeout: .now() + 2)
    }

    private func watchLimit() {
        limit?.cancel()
        limit = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                guard let self, !Task.isCancelled else { return }
                if self.duration >= Self.maximumDuration { return await self.stop() }
            }
        }
    }

    // MARK: - Interruptions

    /// A phone call, for example. The recording waits for its end.
    private func interrupt() async {
        guard recording != nil, !isInterrupted else { return }
        isInterrupted = true
        stopEngine()
        await update(.interrupted)
        changed()
    }

    /// By itself when iOS says that the interruption is over, else with the button or when the app is opened:
    /// during a long call iOS suspends the app and does not wake it for this.
    func resume() async {
        guard recording != nil, isInterrupted else { return }
        for delay in Self.resumeDelays {
            if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
            guard recording != nil, isInterrupted else { return }
            do {
                try startEngine()
                isInterrupted = false
                await update(.recording(since: Date().addingTimeInterval(-duration)))
                changed()
                return
            } catch {
                NSLog("Meeting: could not resume: %@", error.localizedDescription)
                engine.stop()
            }
        }
    }

    private func restartAfterRouteChange() async {
        guard recording != nil, !isInterrupted, !engine.isRunning else { return }
        do {
            try startEngine()
        } catch {
            await interrupt()
            await resume()
        }
    }

    private func askForMicrophone() {
        guard wantsPermission else { return }
        wantsPermission = false
        AVAudioApplication.requestRecordPermission { _ in }
    }

    // MARK: - What the person sees

    private func fail(_ failure: MeetingRecordingAttributes.Failure) async {
        await endActivities(.failed(failure))
        // The switch goes back to off.
        setFlag(nil)
    }

    private func update(_ state: State) async {
        for activity in Activity<MeetingRecordingAttributes>.activities {
            await activity.update(ActivityContent(state: state, staleDate: nil))
        }
    }

    /// `.finished` stays on the Lock Screen: the text is only made in the app.
    private func endActivities(_ state: State?) async {
        for activity in Activity<MeetingRecordingAttributes>.activities {
            await activity.end(
                state.map { ActivityContent(state: $0, staleDate: nil) },
                dismissalPolicy: state == nil ? .immediate : .default
            )
        }
    }

    /// The app has taken over every recording.
    func dismissFinished() async {
        if !isActive { await endActivities(nil) }
    }

    private func setFlag(_ date: Date?) {
        WidgetStorage.defaults?.set(date, forKey: WidgetStorage.meetingStartedAt)
        ControlCenter.shared.reloadControls(ofKind: WidgetStorage.meetingControlKind)
        WidgetCenter.shared.reloadAllTimelines()
    }

    private func changed() { NotificationCenter.default.post(name: Self.didChange, object: nil) }
}
