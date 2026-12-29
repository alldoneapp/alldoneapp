import ActivityKit
import AVFoundation
import UIKit
import WidgetKit

/// Records the widget's voice messages while the app stays in the background, and sends them.
///
/// Dictation, Gold and the message itself are the server's part (functions/IosWidget/widgetActions.js). A
/// recording stays on the phone until the server has taken it; its file name is the request id, so sending it
/// again can never post it twice.
@available(iOS 26.0, *)
@MainActor
final class VoiceMessageRecorder: NSObject {
    static let shared = VoiceMessageRecorder()

    private typealias State = VoiceMessageAttributes.ContentState

    static let maximumDuration: TimeInterval = 5 * 60
    /// Nobody expects an older recording to be sent any more.
    private static let maximumAge: TimeInterval = 24 * 60 * 60
    /// A shorter tap is a mistake.
    private static let minimumDuration: TimeInterval = 0.7

    private var recorder: AVAudioRecorder?
    var isRecording: Bool { recorder != nil }
    private var isSending = false
    private var interruptionObserver: NSObjectProtocol?

    private let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("VoiceMessages", isDirectory: true)

    private var activity: Activity<VoiceMessageAttributes>? { Activity.activities.last }

    func activate() {
        VoiceMessageIntent.handler = { [weak self] command in await self?.handle(command) ?? false }
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { [weak self] notification in
            guard let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  type == AVAudioSession.InterruptionType.began.rawValue else { return }
            Task { @MainActor in await self?.interrupt() }
        }
        if recorder == nil {
            // Left over from a process that iOS ended.
            WidgetStorage.defaults?.removeObject(forKey: WidgetStorage.recordingStartedAt)
        }
    }

    /// - Returns: false when the app has to come to the front.
    private func handle(_ command: VoiceMessageCommand) async -> Bool {
        switch command {
        case .toggle:
            if recorder != nil {
                await stopAndSend()
                return true
            }
            // The microphone belongs to the meeting. Opening the app would not change that.
            if MeetingRecorder.shared.isActive { return true }
            return await start()
        case .cancel:
            if let url = stop()?.url { remove(url) }
            if !isSending { recordings.forEach { remove($0) } }
            await endActivity(nil)
            return true
        case .resend:
            await sendRecordings()
            return true
        }
    }

    // MARK: - Recording

    private func start() async -> Bool {
        guard WidgetAPI.token != nil, AVAudioApplication.shared.recordPermission == .granted,
              ActivityAuthorizationInfo().areActivitiesEnabled,
              // On screen, the assistant's own microphone button is the better place.
              UIApplication.shared.applicationState == .background,
              !CallAudioSessionPlugin.isCallActive else { return false }

        let session = AVAudioSession.sharedInstance()
        do {
            await endActivity(nil)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let started = Date()
            _ = try Activity.request(
                attributes: VoiceMessageAttributes(assistantName: assistantName),
                content: ActivityContent(
                    state: State.recording(since: started),
                    staleDate: started.addingTimeInterval(Self.maximumDuration + 30)
                )
            )
            try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP])
            try session.setActive(true)
            let recorder = try AVAudioRecorder(
                url: folder.appendingPathComponent("\(UUID().uuidString).m4a"),
                settings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVSampleRateKey: 24_000,
                    AVNumberOfChannelsKey: 1,
                    AVEncoderBitRateKey: 32_000
                ]
            )
            recorder.delegate = self
            guard recorder.record(forDuration: Self.maximumDuration) else { throw CocoaError(.fileWriteUnknown) }
            self.recorder = recorder
            setRecordingFlag(started)
            return true
        } catch {
            NSLog("Voice message: could not record: %@", error.localizedDescription)
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            await endActivity(nil)
            return false
        }
    }

    private func stop() -> (url: URL, duration: TimeInterval)? {
        guard let recorder else { return nil }
        self.recorder = nil
        let duration = recorder.currentTime
        recorder.delegate = nil
        recorder.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        setRecordingFlag(nil)
        return (recorder.url, duration)
    }

    private func stopAndSend() async {
        guard let (url, duration) = stop() else { return }
        if duration < Self.minimumDuration {
            remove(url)
            await endActivity(nil)
            return
        }
        await sendRecordings()
    }

    /// A phone call, for example. What was said so far is kept, and the person decides.
    private func interrupt() async {
        guard stop() != nil else { return }
        await update(.failed(.interrupted))
    }

    // MARK: - Sending

    /// Recordings that the server has not taken, oldest first.
    private var recordings: [URL] {
        let files = (try? FileManager.default.contentsOfDirectory(
            at: folder, includingPropertiesForKeys: [.creationDateKey]
        )) ?? []
        let created = { (url: URL) in (try? url.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? .distantPast }
        return files.filter { $0 != recorder?.url }.sorted { created($0) < created($1) }
    }

    /// Called when the app opens: a message that failed on the way is not lost.
    func sendUnsent() async {
        for url in recordings {
            let created = (try? url.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? .distantPast
            if Date().timeIntervalSince(created) > Self.maximumAge { remove(url) }
        }
        if recorder == nil, !recordings.isEmpty { await sendRecordings() }
    }

    private func sendRecordings() async {
        guard !isSending else { return }
        isSending = true
        let task = UIApplication.shared.beginBackgroundTask(withName: "Voice message")
        defer {
            isSending = false
            UIApplication.shared.endBackgroundTask(task)
        }
        await update(.sending)
        var outcome: State?
        for url in recordings {
            outcome = await send(url)
            // The next one would fail for the same reason.
            if case .failed(let failure) = outcome, failure.canResend { break }
        }
        WidgetCenter.shared.reloadAllTimelines()
        switch outcome {
        case .failed(let failure)? where failure.canResend: await update(.failed(failure))
        default: await endActivity(outcome)
        }
    }

    private func send(_ url: URL) async -> State {
        guard let audio = try? Data(contentsOf: url) else { return .failed(.notSent) }
        let duration = (try? AVAudioPlayer(contentsOf: url))?.duration ?? 0
        let answer = await WidgetAPI.post(.actions, [
            "action": "voiceMessage",
            "requestId": url.deletingPathExtension().lastPathComponent,
            "audio": audio.base64EncodedString(),
            "durationSeconds": duration
        ], timeout: 90)
        let body = answer.flatMap { try? JSONSerialization.jsonObject(with: $0.data) as? [String: Any] }
        switch answer?.status {
        case 200:
            remove(url)
            return .sent(text: body?["text"] as? String ?? "")
        case 422:
            remove(url)
            return .failed(.noSpeech)
        case 402:
            return .failed(.noGold)
        default:
            NSLog("Voice message: not sent, status %d", answer?.status ?? 0)
            return .failed(.notSent)
        }
    }

    /// Signing out: what was said under the old account is not sent under the next.
    func discardAll() async {
        _ = stop()
        recordings.forEach { remove($0) }
        await endActivity(nil)
    }

    private func remove(_ url: URL) { try? FileManager.default.removeItem(at: url) }

    // MARK: - What the person sees

    private var assistantName: String {
        guard let data = WidgetStorage.defaults?.data(forKey: WidgetStorage.snapshot),
              let snapshot = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let assistant = snapshot["assistant"] as? [String: Any] else { return "" }
        return assistant["name"] as? String ?? ""
    }

    private func update(_ state: State) async {
        await activity?.update(ActivityContent(state: state, staleDate: nil))
    }

    private func endActivity(_ state: State?) async {
        for activity in Activity<VoiceMessageAttributes>.activities {
            await activity.end(
                state.map { ActivityContent(state: $0, staleDate: nil) },
                dismissalPolicy: state == nil ? .immediate : .after(Date().addingTimeInterval(8))
            )
        }
    }

    /// The widget's microphone turns into a send button.
    private func setRecordingFlag(_ date: Date?) {
        WidgetStorage.defaults?.set(date, forKey: WidgetStorage.recordingStartedAt)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

@available(iOS 26.0, *)
extension VoiceMessageRecorder: AVAudioRecorderDelegate {
    /// Only when the maximum duration is reached: `stop()` takes the delegate away first.
    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in
            guard self.recorder === recorder else { return }
            // `currentTime` is 0 by now.
            _ = self.stop()
            await self.sendRecordings()
        }
    }
}
