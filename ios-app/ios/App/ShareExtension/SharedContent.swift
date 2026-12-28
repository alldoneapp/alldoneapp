import ImageIO
import UIKit
import UniformTypeIdentifiers

/// A file waiting to be uploaded, as a copy of our own: the share sheet removes its copy at once.
struct SharedFile: Identifiable {
    let id = UUID()
    let url: URL
    let name: String
    let mimeType: String
    let size: Int
    let thumbnail: UIImage?
}

/// What another app handed over, read into the parts of a task.
struct SharedContent {
    // Keep in step with MAX_ATTACHMENTS* in functions/IosShareExtension/iosShareExtension.js and
    // MAX_ASSISTANT_ATTACHMENT_BYTES in functions/MenubarApp/menubarApp.js.
    private static let maxFiles = 10
    private static let maxFileBytes = 10_000_000
    private static let maxTotalBytes = 20_000_000
    private static let maxImagePixels = 2048
    private static let maxNoteLength = 9_000

    var title = ""
    var note = ""
    var link: String?
    var files: [SharedFile] = []
    /// Files that were too large, too many or unreadable.
    var skippedFiles = 0

    static func load(from items: [NSExtensionItem], into folder: URL) async -> SharedContent {
        var content = SharedContent()
        var text: String?

        for provider in items.flatMap({ $0.attachments ?? [] }) {
            if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                await content.add(provider, isImage: true, folder: folder)
            } else if isFile(provider) {
                await content.add(provider, isImage: false, folder: folder)
            } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                let item = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
                if content.link == nil, let url = item as? URL { content.link = url.absoluteString }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                let item = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier)
                text = text ?? (item as? String) ?? (item as? NSAttributedString)?.string
                    ?? (item as? Data).flatMap { String(data: $0, encoding: .utf8) }
            }
        }

        // Safari hands the page title over as the item's text.
        let words = (text ?? items.compactMap { $0.attributedContentText?.string ?? $0.attributedTitle?.string }.first ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        content.use(words, folder: folder)
        // The name of a document says what it is about, unlike the IMG_0042 of a photo.
        if content.title.isEmpty, let file = content.files.first(where: { !$0.mimeType.hasPrefix("image/") }) {
            content.title = (file.name as NSString).deletingPathExtension
        }
        return content
    }

    private mutating func use(_ words: String, folder: URL) {
        if link == nil, let url = URL(string: words), ["http", "https"].contains(url.scheme?.lowercased()), url.host != nil {
            link = words
            return
        }
        guard !words.isEmpty, words != link else { return }

        let firstLine = words.split(whereSeparator: \.isNewline).first.map(String.init) ?? words
        if firstLine == words, words.count <= 200 {
            title = words
            return
        }
        title = Self.shortTitle(firstLine)
        if words.utf16.count <= Self.maxNoteLength {
            note = words
        } else {
            add(Data(words.utf8), name: "\(title.prefix(40)).txt", type: .plainText, folder: folder)
        }
    }

    /// Cut at a word, the whole text is in the note.
    static func shortTitle(_ line: String) -> String {
        guard line.count > 80 else { return line }
        let start = line.prefix(80)
        return (start.lastIndex(of: " ").map { start[..<$0] } ?? start) + "…"
    }

    private static func isFile(_ provider: NSItemProvider) -> Bool {
        // A file URL is a URL as well, and a shared .txt is plain text as well.
        if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) { return true }
        return provider.hasItemConformingToTypeIdentifier(UTType.data.identifier)
            && !provider.hasItemConformingToTypeIdentifier(UTType.url.identifier)
            && !provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier)
    }

    private mutating func add(_ provider: NSItemProvider, isImage: Bool, folder: URL) async {
        guard files.count < Self.maxFiles else {
            skippedFiles += 1
            return
        }
        let wanted: UTType = isImage ? .image : .data
        let type = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.first {
            $0.conforms(to: wanted) && !$0.conforms(to: .url)
        }
        let copy = folder.appendingPathComponent(UUID().uuidString)
        var original: String?

        if let type {
            original = await Self.copyFile(of: provider, type: type, to: copy)
        }
        if original == nil {
            let identifier = isImage ? UTType.image.identifier : UTType.fileURL.identifier
            switch try? await provider.loadItem(forTypeIdentifier: identifier) {
            case let url as URL:
                let isOpen = url.startAccessingSecurityScopedResource()
                defer { if isOpen { url.stopAccessingSecurityScopedResource() } }
                if (try? FileManager.default.copyItem(at: url, to: copy)) != nil { original = url.lastPathComponent }
            case let image as UIImage:
                if (try? image.jpegData(compressionQuality: 0.9)?.write(to: copy)) != nil { original = "" }
            case let data as Data:
                if (try? data.write(to: copy)) != nil { original = "" }
            default:
                break
            }
        }
        guard let original else {
            skippedFiles += 1
            return
        }

        let name = (provider.suggestedName ?? original) as NSString
        let fileExtension = [(original as NSString).pathExtension, name.pathExtension, type?.preferredFilenameExtension ?? ""]
            .first { !$0.isEmpty } ?? ""
        let base = name.pathExtension.isEmpty ? name as String : name.deletingPathExtension

        // Photos arrive as HEIC with 12 megapixels and more. An animated GIF would lose its motion.
        if isImage, type != .gif, let image = Self.downscaled(copy, to: Self.maxImagePixels),
           let data = image.jpegData(compressionQuality: 0.85) {
            try? FileManager.default.removeItem(at: copy)
            add(data, name: "\(base.isEmpty ? "photo" : base).jpg", type: .jpeg, folder: folder)
            return
        }
        let mimeType = UTType(filenameExtension: fileExtension)?.preferredMIMEType ?? type?.preferredMIMEType
        append(
            copy,
            name: (base.isEmpty ? "file" : base) + (fileExtension.isEmpty ? "" : ".\(fileExtension)"),
            mimeType: mimeType ?? "application/octet-stream"
        )
    }

    private mutating func add(_ data: Data, name: String, type: UTType, folder: URL) {
        let url = folder.appendingPathComponent(UUID().uuidString)
        guard (try? data.write(to: url)) != nil else {
            skippedFiles += 1
            return
        }
        append(url, name: name, mimeType: type.preferredMIMEType ?? "application/octet-stream")
    }

    private mutating func append(_ url: URL, name: String, mimeType: String) {
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
        guard size > 0, size <= Self.maxFileBytes, files.reduce(size, { $0 + $1.size }) <= Self.maxTotalBytes else {
            try? FileManager.default.removeItem(at: url)
            skippedFiles += 1
            return
        }
        let thumbnail = mimeType.hasPrefix("image/") ? Self.downscaled(url, to: 240) : nil
        files.append(SharedFile(url: url, name: name, mimeType: mimeType, size: size, thumbnail: thumbnail))
    }

    /// The name of the copied file, or nil when the app offers no file. The source is gone after the callback.
    private static func copyFile(of provider: NSItemProvider, type: UTType, to copy: URL) async -> String? {
        await withCheckedContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url, (try? FileManager.default.copyItem(at: url, to: copy)) != nil else {
                    return continuation.resume(returning: nil)
                }
                continuation.resume(returning: url.lastPathComponent)
            }
        }
    }

    /// Decodes at the target size: a full photo in memory would come close to the extension's limit.
    private static func downscaled(_ url: URL, to pixels: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: pixels
              ] as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}
