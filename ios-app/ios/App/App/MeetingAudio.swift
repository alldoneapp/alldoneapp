import AVFoundation
import Foundation

/// A recorded meeting on this phone: a folder with `meta.json` and the audio in numbered blocks.
///
/// The blocks are what the web app's own recorder makes (utils/meetingAudio.js: 10 s, 16 kHz, mono, WAV), so
/// its queue takes them as they are (utils/iosMeetingRecorder.js). A block is complete once it has its name.
struct MeetingRecording: Codable {
    let id: String
    /// Whose recording it is. Another account on this phone does not get it.
    let userId: String
    let startedAt: Date
    var endedAt: Date?
    /// The note it goes into, once the web app has chosen one.
    var projectId: String?
    var noteId: String?
    var noteTitle: String?
}

enum MeetingStore {
    static var folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Meetings", isDirectory: true)

    static func folder(of id: String) -> URL { folder.appendingPathComponent(id, isDirectory: true) }
    static func block(_ index: Int, of id: String) -> URL {
        folder(of: id).appendingPathComponent(String(format: "%05d.wav", index))
    }

    static func save(_ recording: MeetingRecording) throws {
        var folder = folder(of: recording.id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        try JSONEncoder().encode(recording).write(to: folder.appendingPathComponent("meta.json"), options: .atomic)
    }

    static func load(_ id: String) -> MeetingRecording? {
        // The id comes from the web app: only a name of our own may become a path.
        guard UUID(uuidString: id) != nil,
              let data = try? Data(contentsOf: folder(of: id).appendingPathComponent("meta.json")) else { return nil }
        return try? JSONDecoder().decode(MeetingRecording.self, from: data)
    }

    /// Oldest first.
    static func all() -> [MeetingRecording] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        return names.compactMap(load).sorted { $0.startedAt < $1.startedAt }
    }

    static func blocks(of id: String) -> [Int] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder(of: id).path)) ?? []
        return names.filter { $0.hasSuffix(".wav") }.compactMap { Int($0.dropLast(4)) }.sorted()
    }

    static func remove(_ id: String) {
        guard UUID(uuidString: id) != nil else { return }
        try? FileManager.default.removeItem(at: folder(of: id))
    }
}

/// Turns what the microphone delivers into blocks on disk. Called on the audio thread, works on its own queue.
final class MeetingBlockWriter: @unchecked Sendable {
    static let sampleRate = 16_000
    static let blockBytes = sampleRate * 2 * 10

    private let id: String
    private let onFailure: @Sendable () -> Void
    private let queue = DispatchQueue(label: "app.alldone.ios.meeting")
    private let output = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: Double(sampleRate), channels: 1, interleaved: true
    )!
    private var converter: AVAudioConverter?
    private var pending = Data()
    private var nextBlock = 0
    private var writtenBytes = 0
    private var hasFailed = false

    init(id: String, onFailure: @escaping @Sendable () -> Void) {
        self.id = id
        self.onFailure = onFailure
    }

    /// What was recorded so far, without interruptions.
    var duration: TimeInterval {
        queue.sync { Double(writtenBytes + pending.count) / Double(Self.sampleRate * 2) }
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        // The engine uses its buffer again.
        guard let copy = buffer.copy() as? AVAudioPCMBuffer else { return }
        queue.async { [self] in
            guard !hasFailed, let samples = convert(copy) else { return }
            pending.append(samples)
            while pending.count >= Self.blockBytes, !hasFailed { writeBlock(Self.blockBytes) }
        }
    }

    /// Writes the rest. Everything appended before is on disk afterwards, unless it returns false.
    @discardableResult func finish() -> Bool {
        queue.sync {
            if !pending.isEmpty, !hasFailed { writeBlock(pending.count) }
            return !hasFailed
        }
    }

    private func convert(_ buffer: AVAudioPCMBuffer) -> Data? {
        // Headphones that come or go change the format.
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: output)
            converter?.downmix = true
        }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * output.sampleRate / buffer.format.sampleRate) + 64
        guard let converter, let result = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: capacity) else { return nil }
        var isUsed = false
        var error: NSError?
        converter.convert(to: result, error: &error) { _, status in
            // `noDataNow` keeps the converter going: the next buffer continues without a gap.
            status.pointee = isUsed ? .noDataNow : .haveData
            defer { isUsed = true }
            return isUsed ? nil : buffer
        }
        guard error == nil, result.frameLength > 0, let samples = result.int16ChannelData else { return nil }
        return Data(bytes: samples[0], count: Int(result.frameLength) * 2)
    }

    private func writeBlock(_ count: Int) {
        do {
            let samples = pending.prefix(count)
            // Readable while the phone is locked, as the recording usually goes on then.
            try (Self.wavHeader(bytes: count) + samples).write(
                to: MeetingStore.block(nextBlock, of: id),
                options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
            )
            pending = Data(pending.dropFirst(count))
            writtenBytes += count
            nextBlock += 1
        } catch {
            NSLog("Meeting: block not written: %@", error.localizedDescription)
            hasFailed = true
            onFailure()
        }
    }

    static func wavHeader(bytes: Int) -> Data {
        var header = Data("RIFF".utf8)
        func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { header.append(contentsOf: $0) } }
        add(UInt32(36 + bytes))
        header.append(Data("WAVEfmt ".utf8))
        add(UInt32(16)); add(UInt16(1)); add(UInt16(1))
        add(UInt32(sampleRate)); add(UInt32(sampleRate * 2)); add(UInt16(2)); add(UInt16(16))
        header.append(Data("data".utf8))
        add(UInt32(bytes))
        return header
    }
}
