import AVFoundation
import UIKit

/// Meetings recorded on the Apple Watch (AlldoneWatch/MeetingRecorder.swift). Each arrives as one AAC file and
/// becomes a recording like the iPhone's own (MeetingStore), which the web app then takes over.
@available(iOS 26.0, *)
enum WatchMeetings {
    private static let inbox = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("WatchMeetings", isDirectory: true)
    private static let queue = DispatchQueue(label: "app.alldone.ios.watch-meetings", qos: .utility)

    private static func audio(of id: String) -> URL { inbox.appendingPathComponent(id + ".aac") }
    private static func meta(of id: String) -> URL { inbox.appendingPathComponent(id + ".json") }

    private static let receivedKey = "iosWatch.receivedMeetings"

    /// Returns the id of the recording if it is safe on this phone. The system deletes `file` afterwards.
    static func receive(_ file: URL, metadata: [String: Any]?) -> String? {
        guard let recording = WatchRecording(metadata: metadata ?? [:]) else { return nil }
        // The watch sends again when a receipt was lost. The recording may long be a note then.
        let received = UserDefaults.standard.stringArray(forKey: receivedKey) ?? []
        guard !received.contains(recording.id) else { return recording.id }
        do {
            try FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
            try JSONEncoder().encode(recording).write(to: meta(of: recording.id), options: .atomic)
            try? FileManager.default.removeItem(at: audio(of: recording.id))
            try FileManager.default.moveItem(at: file, to: audio(of: recording.id))
        } catch {
            NSLog("Meeting: recording of the watch not stored: %@", error.localizedDescription)
            return nil
        }
        UserDefaults.standard.set(Array((received + [recording.id]).suffix(100)), forKey: receivedKey)
        convertAll()
        return recording.id
    }

    /// Also at the start of the app, for what an earlier run did not finish.
    static func convertAll() {
        // iOS wakes the app only for a moment when the file arrives.
        var background = UIBackgroundTaskIdentifier.invalid
        let end = {
            DispatchQueue.main.async {
                UIApplication.shared.endBackgroundTask(background)
                background = .invalid
            }
        }
        DispatchQueue.main.async {
            background = UIApplication.shared.beginBackgroundTask(withName: "Meeting of the watch", expirationHandler: end)
            queue.async {
                let files = (try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil)) ?? []
                for file in files where file.pathExtension == "json" {
                    guard let data = try? Data(contentsOf: file),
                          let recording = try? JSONDecoder().decode(WatchRecording.self, from: data) else { continue }
                    convert(recording)
                }
                end()
            }
        }
    }

    private static func convert(_ recording: WatchRecording) {
        guard let source = try? AVAudioFile(forReading: audio(of: recording.id)),
              let buffer = AVAudioPCMBuffer(pcmFormat: source.processingFormat, frameCapacity: 160_000) else { return }
        do {
            let folder = MeetingStore.folder(of: recording.id)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let writer = MeetingBlockWriter(id: recording.id, onFailure: {})
            // A recording that ended in a crash may have a damaged end: what comes before it counts.
            while (try? source.read(into: buffer)) != nil, buffer.frameLength > 0 {
                writer.append(buffer)
                // Waits for the writer. Four hours of samples do not fit into memory.
                _ = writer.duration
            }
            // Storage full: the file stays here and is tried again at the next start.
            guard writer.finish() else { return MeetingStore.remove(recording.id) }
            // Saved last: only now is it a recording that the web app takes over.
            if !MeetingStore.blocks(of: recording.id).isEmpty {
                try MeetingStore.save(MeetingRecording(
                    id: recording.id, userId: recording.userId, startedAt: recording.startedAt,
                    endedAt: recording.endedAt ?? recording.startedAt
                ))
            }
        } catch {
            NSLog("Meeting: recording of the watch not converted: %@", error.localizedDescription)
            return
        }
        try? FileManager.default.removeItem(at: audio(of: recording.id))
        try? FileManager.default.removeItem(at: meta(of: recording.id))
        DispatchQueue.main.async { NotificationCenter.default.post(name: MeetingRecorder.didChange, object: nil) }
    }
}
