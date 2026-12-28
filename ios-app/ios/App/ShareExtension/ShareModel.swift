import SwiftUI
import WidgetKit

private enum ShareStorage {
    static let appGroup = "group.app.alldone.ios"
    static let token = "iosShare.token"
    static let endpointUrl = "iosShare.endpointUrl"
}

@MainActor
final class ShareModel: ObservableObject {
    enum Phase { case loading, editing, sending, done }

    // Keep in step with functions/IosShareExtension/iosShareExtension.js.
    private static let maxNameLength = 500
    private static let maxNoteLength = 10_000

    @Published var title = ""
    @Published var note = ""
    @Published var link: String?
    @Published var files: [SharedFile] = []
    @Published private(set) var phase = Phase.loading
    @Published private(set) var problem: LocalizedStringKey?

    /// Closes the share sheet once the task exists.
    var onDone: () -> Void = {}

    private let requestId = UUID().uuidString
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("share-\(UUID().uuidString)")
    private let credential = ShareModel.loadCredential()

    var isSignedIn: Bool { credential != nil }

    var canSend: Bool {
        isSignedIn && phase == .editing && (!trimmed(title).isEmpty || link != nil || !files.isEmpty)
    }

    func load(_ items: [NSExtensionItem]) async {
        Self.removeAbandonedFolders()
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let content = await SharedContent.load(from: items, into: folder)
        title = content.title
        note = content.note
        link = content.link
        files = content.files
        if content.skippedFiles > 0 { problem = "\(content.skippedFiles) files left out (limit: 10 files, 10 MB each, 20 MB in total)" }
        phase = .editing
    }

    func remove(_ file: SharedFile) {
        files.removeAll { $0.id == file.id }
        try? FileManager.default.removeItem(at: file.url)
    }

    func cleanUp() {
        try? FileManager.default.removeItem(at: folder)
    }

    /// Swiping the sheet away ends the extension without a call to `cleanUp`.
    private static func removeAbandonedFolders() {
        let manager = FileManager.default
        let folders = try? manager.contentsOfDirectory(
            at: manager.temporaryDirectory,
            includingPropertiesForKeys: [.creationDateKey]
        )
        for folder in folders ?? [] where folder.lastPathComponent.hasPrefix("share-") {
            let created = try? folder.resourceValues(forKeys: [.creationDateKey]).creationDate
            // A younger one may belong to a share in another app that is still running.
            if (created ?? .distantPast) < Date(timeIntervalSinceNow: -3600) { try? manager.removeItem(at: folder) }
        }
    }

    func send() async {
        guard canSend, let credential else { return }
        phase = .sending
        problem = nil

        let task = composeTask()
        let bodyUrl = folder.appendingPathComponent("body.json")
        do {
            try Self.writeBody([
                "token": credential.token,
                "taskName": task.name,
                "description": task.note,
                "requestId": requestId
            ], files: files, to: bodyUrl)

            var request = URLRequest(url: credential.endpoint)
            request.httpMethod = "POST"
            request.timeoutInterval = 110
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let (data, response) = try await URLSession.shared.upload(for: request, fromFile: bodyUrl)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            guard status == 200, answer?["success"] as? Bool == true else { return fail(Self.problem(for: status)) }
        } catch {
            return fail("No connection. Your input is kept, please try again.")
        }

        phase = .done
        WidgetCenter.shared.reloadAllTimelines()
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        try? await Task.sleep(nanoseconds: 800_000_000)
        onDone()
    }

    private func fail(_ message: LocalizedStringKey) {
        problem = message
        phase = .editing
    }

    private static func problem(for status: Int) -> LocalizedStringKey {
        switch status {
        case 401: return "Open Alldone once while signed in, then share again."
        case 409: return "This task is already being added."
        case 413: return "The files are too large. Remove one and try again."
        case 429: return "Too many tries. Please wait a minute."
        default: return "The task could not be added. Please try again."
        }
    }

    /// The link belongs into the name, where the task list shows it as a link.
    private func composeTask() -> (name: String, note: String) {
        var name = trimmed(title).split(whereSeparator: \.isNewline).joined(separator: " ")
        var note = trimmed(note)
        if name.isEmpty {
            name = link ?? fileTitle
            if name.utf16.count > Self.maxNameLength, let link {
                note = [link, note].filter { !$0.isEmpty }.joined(separator: "\n\n")
            }
        } else if let link {
            if "\(name) \(link)".utf16.count <= Self.maxNameLength {
                name = "\(name) \(link)"
            } else {
                note = [link, note].filter { !$0.isEmpty }.joined(separator: "\n\n")
            }
        }
        if name.utf16.count > Self.maxNameLength, link == nil {
            note = [name, note].filter { !$0.isEmpty }.joined(separator: "\n\n")
        }
        return (shortened(name, to: Self.maxNameLength), shortened(note, to: Self.maxNoteLength))
    }

    /// Photos are called IMG_0042, which says nothing in a task list.
    private var fileTitle: String {
        if files.allSatisfy({ $0.mimeType.hasPrefix("image/") }) {
            return .localizedStringWithFormat(NSLocalizedString("%lld photos", comment: ""), files.count)
        }
        return files.first.map { ($0.name as NSString).deletingPathExtension } ?? ""
    }

    private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func shortened(_ value: String, to limit: Int) -> String {
        guard value.utf16.count > limit else { return value }
        var result = value
        while result.utf16.count >= limit { result.removeLast() }
        return result + "…"
    }

    /// Writes the JSON piece by piece: with 20 MB of files in memory iOS would end the extension.
    private static func writeBody(_ fields: [String: String], files: [SharedFile], to url: URL) throws {
        FileManager.default.createFile(atPath: url.path, contents: nil)
        let output = try FileHandle(forWritingTo: url)
        defer { try? output.close() }

        try output.write(contentsOf: JSONSerialization.data(withJSONObject: fields).dropLast())
        try output.write(contentsOf: Data(",\"attachments\":[".utf8))
        for (index, file) in files.enumerated() {
            let head = try JSONSerialization.data(withJSONObject: ["fileName": file.name, "mimeType": file.mimeType])
            try output.write(contentsOf: Data((index > 0 ? "," : "").utf8) + head.dropLast() + Data(",\"dataBase64\":\"".utf8))
            let input = try FileHandle(forReadingFrom: file.url)
            defer { try? input.close() }
            // A multiple of three, so that no piece ends in padding.
            while let piece = try input.read(upToCount: 3 * 128 * 1024), !piece.isEmpty {
                try autoreleasepool { try output.write(contentsOf: piece.base64EncodedData()) }
            }
            try output.write(contentsOf: Data("\"}".utf8))
        }
        try output.write(contentsOf: Data("]}".utf8))
    }

    private static func loadCredential() -> (token: String, endpoint: URL)? {
        guard let defaults = UserDefaults(suiteName: ShareStorage.appGroup),
              let token = defaults.string(forKey: ShareStorage.token), !token.isEmpty,
              let value = defaults.string(forKey: ShareStorage.endpointUrl), isTrustedShareEndpoint(value),
              let endpoint = URL(string: value) else { return nil }
        return (token, endpoint)
    }

    // security audit 2026-11 (NV-33): never send the token and the shared content anywhere but the
    // Alldone `iosShareTask` function, whatever the App Group holds. A separate target, so this is a
    // copy of IosShareEndpointPolicy in the app's IosShareExtensionPlugin.swift; keep them in step.
    nonisolated static func isTrustedShareEndpoint(_ value: String) -> Bool {
        guard let components = URLComponents(string: value),
              let host = components.host?.lowercased(),
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil else { return false }
        let trustedHosts: Set<String> = [
            "europe-west1-alldonealeph.cloudfunctions.net",
            "europe-west1-alldonestaging.cloudfunctions.net"
        ]
        if components.scheme == "https", components.port == nil, trustedHosts.contains(host),
           components.path == "/iosShareTask" {
            return true
        }
        #if DEBUG
        if components.scheme == "http", host == "localhost" || host == "127.0.0.1", components.port == 5001,
           components.path.hasSuffix("/europe-west1/iosShareTask") {
            return true
        }
        #endif
        return false
    }
}
