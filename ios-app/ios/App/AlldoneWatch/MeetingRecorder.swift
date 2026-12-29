import AVFoundation
import Observation
import WatchKit

/// Records a meeting with the watch's own microphone (AT-3399), also without the phone and with the wrist down.
///
/// The watch cannot make the iPhone record: iOS lets an app begin that in the background only for a press on one
/// of the iPhone's own controls. So the watch records a small AAC file and sends it to the phone app
/// (App/WatchMeetings.swift), from where it goes the way of the iPhone's own recordings.
@MainActor
@Observable
final class MeetingRecorder: NSObject {
    enum State: Equatable {
        case idle
        /// `since` moves on after an interruption, so that the clock shows what was recorded.
        case recording(since: Date)
        case interrupted
        case finished
        case microphoneDenied
        case failed
    }

    private(set) var state: State = .idle
    /// Recordings that have not reached the phone yet.
    private(set) var waitingCount = 0

    var isActive: Bool {
        switch state {
        case .recording, .interrupted: true
        default: false
        }
    }

    /// As on the iPhone: a forgotten recording must not go on all night.
    static let maximumDuration: TimeInterval = 4 * 60 * 60

    private static let receiptTimeout: TimeInterval = 60 * 60

    @ObservationIgnored private let phone: PhoneLink
    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var recording: WatchRecording?
    @ObservationIgnored private var isStarting = false

    init(phone: PhoneLink) {
        self.phone = phone
        super.init()
        cleanUpAfterCrash()
        phone.onActivation = { [weak self] in self?.sendWaiting() }
        phone.onFileSent = { id in
            guard var recording = RecordingStore.load(id) else { return }
            recording.sentAt = Date()
            try? RecordingStore.save(recording)
        }
        phone.onFileReceived = { [weak self] id in
            RecordingStore.remove(id)
            self?.countWaiting()
        }
        NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { [weak self] notification in
            let value = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            Task { @MainActor in
                if value == AVAudioSession.InterruptionType.began.rawValue {
                    self?.interrupt()
                } else {
                    self?.resume()
                }
            }
        }
    }

    /// Whose recording it becomes. nil: nobody is signed in.
    var userId: String? { phone.credential?.userId }

    func start() async {
        guard !isActive, !isStarting, let userId else { return }
        isStarting = true
        defer { isStarting = false }
        guard await AVAudioApplication.requestRecordPermission() else {
            state = .microphoneDenied
            return
        }
        let recording = WatchRecording(id: UUID().uuidString.lowercased(), userId: userId, startedAt: Date())
        do {
            try RecordingStore.save(recording)
            // ADTS has no index at its end, so the file is complete at any moment, also after a crash.
            let recorder = try AVAudioRecorder(url: RecordingStore.audio(of: recording.id), settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 32_000
            ])
            recorder.delegate = self
            self.recorder = recorder
            try record()
        } catch {
            NSLog("Meeting: could not record: %@", error.localizedDescription)
            recorder = nil
            RecordingStore.remove(recording.id)
            state = .failed
            WKInterfaceDevice.current().play(.failure)
            return
        }
        self.recording = recording
        WKInterfaceDevice.current().play(.start)
    }

    private func record() throws {
        guard let recorder else { return }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .default)
        try session.setActive(true)
        guard recorder.record(forDuration: Self.maximumDuration - recorder.currentTime) else {
            throw CocoaError(.featureUnsupported)
        }
        state = .recording(since: Date().addingTimeInterval(-recorder.currentTime))
    }

    func stop() {
        guard isActive else { return }
        finish()
        WKInterfaceDevice.current().play(.stop)
    }

    private func finish() {
        guard var recording else { return }
        self.recording = nil
        recorder?.delegate = nil
        recorder?.stop()
        recorder = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        recording.endedAt = Date()
        try? RecordingStore.save(recording)
        state = .finished
        sendWaiting()
    }

    /// A call, for example. The recording waits for its end.
    private func interrupt() {
        guard case .recording = state else { return }
        recorder?.pause()
        state = .interrupted
    }

    /// By itself when watchOS says that the interruption is over, else with the button or when the app is opened.
    func resume() {
        guard state == .interrupted else { return }
        do {
            try record()
        } catch {
            NSLog("Meeting: could not resume: %@", error.localizedDescription)
        }
    }

    /// The result has been seen.
    func dismiss() {
        if !isActive { state = .idle }
    }

    // MARK: - To the phone

    /// The system goes on sending while the app does not run. What it gave up, or what the phone app has not
    /// confirmed after a while, is sent again here.
    func sendWaiting() {
        for recording in RecordingStore.finished() where !phone.isSending(recording.id) {
            if let sentAt = recording.sentAt, sentAt.timeIntervalSinceNow > -Self.receiptTimeout { continue }
            phone.send(RecordingStore.audio(of: recording.id), recording: recording)
        }
        countWaiting()
    }

    private func countWaiting() { waitingCount = RecordingStore.finished().count }

    /// The app ended in the middle of a recording: what is on disk is the recording.
    private func cleanUpAfterCrash() {
        for var recording in RecordingStore.all() {
            let audio = RecordingStore.audio(of: recording.id)
            let values = try? audio.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            guard let size = values?.fileSize, size > 0 else {
                RecordingStore.remove(recording.id)
                continue
            }
            guard recording.endedAt == nil else { continue }
            recording.endedAt = values?.contentModificationDate ?? Date()
            try? RecordingStore.save(recording)
        }
        countWaiting()
    }
}

extension MeetingRecorder: AVAudioRecorderDelegate {
    /// Only when it ends by itself: at the time limit, or when the storage is full.
    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in stop() }
    }
}

private enum RecordingStore {
    static let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Meetings", isDirectory: true)

    static func audio(of id: String) -> URL { folder.appendingPathComponent(id + ".aac") }
    private static func meta(of id: String) -> URL { folder.appendingPathComponent(id + ".json") }

    static func save(_ recording: WatchRecording) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try JSONEncoder().encode(recording).write(to: meta(of: recording.id), options: .atomic)
    }

    static func load(_ id: String) -> WatchRecording? {
        try? JSONDecoder().decode(WatchRecording.self, from: Data(contentsOf: meta(of: id)))
    }

    static func all() -> [WatchRecording] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }
            .compactMap { load($0.deletingPathExtension().lastPathComponent) }
            .sorted { $0.startedAt < $1.startedAt }
    }

    static func finished() -> [WatchRecording] { all().filter { $0.endedAt != nil } }

    static func remove(_ id: String) {
        try? FileManager.default.removeItem(at: audio(of: id))
        try? FileManager.default.removeItem(at: meta(of: id))
    }
}
