import Capacitor
import Foundation

/// Hands recorded meetings (MeetingRecorder) to the web app, block by block, and lets it show and end a running
/// one. The web side is utils/iosMeetingRecorder.js.
@available(iOS 26.0, *)
@objc(IosMeetingRecorderPlugin)
final class IosMeetingRecorderPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "IosMeetingRecorderPlugin"
    let jsName = "IosMeetingRecorder"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listRecordings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readBlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setNote", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeRecording", returnType: CAPPluginReturnPromise)
    ]

    private var changeObserver: NSObjectProtocol?

    override func load() {
        changeObserver = NotificationCenter.default.addObserver(
            forName: MeetingRecorder.didChange, object: nil, queue: .main
        ) { [weak self] _ in
            self?.notifyListeners("change", data: [:])
        }
        Task { @MainActor [weak self] in
            MeetingRecorder.shared.isWebMicrophoneActive = {
                (self?.bridge?.webView?.microphoneCaptureState ?? .none) != .none
            }
        }
    }

    deinit {
        if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
    }

    @objc func getState(_ call: CAPPluginCall) {
        Task { @MainActor in
            let recorder = MeetingRecorder.shared
            call.resolve([
                "phase": recorder.recording == nil ? "idle" : recorder.isInterrupted ? "paused" : "recording",
                "elapsedMs": Int(recorder.duration * 1000)
            ])
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        Task { @MainActor in
            await MeetingRecorder.shared.stop()
            call.resolve()
        }
    }

    @objc func resume(_ call: CAPPluginCall) {
        Task { @MainActor in
            await MeetingRecorder.shared.resume()
            call.resolve()
        }
    }

    /// The finished ones of this account.
    @objc func listRecordings(_ call: CAPPluginCall) {
        let userId = call.getString("userId") ?? ""
        let recordings = MeetingStore.all().filter { $0.userId == userId && $0.endedAt != nil }
        call.resolve(["recordings": recordings.map { recording -> [String: Any] in
            [
                "id": recording.id,
                "startedAt": Int(recording.startedAt.timeIntervalSince1970 * 1000),
                "endedAt": Int((recording.endedAt ?? recording.startedAt).timeIntervalSince1970 * 1000),
                "blocks": MeetingStore.blocks(of: recording.id),
                "projectId": recording.projectId ?? "",
                "noteId": recording.noteId ?? "",
                "noteTitle": recording.noteTitle ?? ""
            ]
        }])
    }

    @objc func readBlock(_ call: CAPPluginCall) {
        guard let recording = MeetingStore.load(call.getString("id") ?? ""), let index = call.getInt("index"),
              let data = try? Data(contentsOf: MeetingStore.block(index, of: recording.id)) else {
            call.reject("The recorded audio could not be read")
            return
        }
        call.resolve(["data": data.base64EncodedString()])
    }

    @objc func setNote(_ call: CAPPluginCall) {
        guard var recording = MeetingStore.load(call.getString("id") ?? "") else {
            call.reject("The recording is gone")
            return
        }
        recording.projectId = call.getString("projectId")
        recording.noteId = call.getString("noteId")
        recording.noteTitle = call.getString("noteTitle")
        do {
            try MeetingStore.save(recording)
            call.resolve()
        } catch {
            call.reject("The note of the recording could not be stored", nil, error)
        }
    }

    @objc func removeRecording(_ call: CAPPluginCall) {
        guard let recording = MeetingStore.load(call.getString("id") ?? ""), recording.endedAt != nil else {
            call.resolve()
            return
        }
        MeetingStore.remove(recording.id)
        Task { @MainActor in
            await MeetingRecorder.shared.dismissFinished()
            call.resolve()
        }
    }
}
