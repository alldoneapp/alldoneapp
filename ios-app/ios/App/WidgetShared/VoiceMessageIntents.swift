import ActivityKit
import AppIntents
import Foundation

// Compiled into the app and into the widget extension.

/// Opens the assistant and records there. For iOS 17 to 18, and whenever the app itself is needed.
@available(iOS 17.0, *)
struct RecordVoiceMessageIntent: AppIntent {
    static let title: LocalizedStringResource = "Send a voice message"
    static let openAppWhenRun = true
    static let isDiscoverable = false

    // Because the intent opens the app, iOS runs this in the app's process, where the inbox lives.
    func perform() async throws -> some IntentResult {
        WidgetLaunchInbox.shared.deliver(.voice)
        return .result()
    }
}

/// Opens the app's popup for a new task. An intent, as the small widget has no links.
@available(iOS 17.0, *)
struct AddTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Add task"
    static let openAppWhenRun = true
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        WidgetLaunchInbox.shared.deliver(.addTask)
        return .result()
    }
}

/// Opens the assistant's chat in the app, from the red number with only what is unread.
@available(iOS 17.0, *)
struct OpenChatIntent: AppIntent {
    static let title: LocalizedStringResource = "Write a message"
    static let openAppWhenRun = true
    static let isDiscoverable = false

    @Parameter(title: "Unread only") var unreadOnly: Bool

    init() { unreadOnly = false }
    init(unreadOnly: Bool) { self.unreadOnly = unreadOnly }

    func perform() async throws -> some IntentResult {
        WidgetLaunchInbox.shared.deliver(unreadOnly ? .unread : .chat)
        return .result()
    }
}

enum VoiceMessageCommand: String {
    /// Starts a recording, or ends and sends the running one.
    case toggle
    case cancel
    /// Sends a recording again that did not go through.
    case resend
}

/// Records without opening the app. A `LiveActivityIntent` runs in the app's process, which iOS starts in
/// the background for it, and an `AudioRecordingIntent` may begin a recording there, as long as a Live
/// Activity shows it.
@available(iOS 26.0, *)
struct VoiceMessageIntent: AudioRecordingIntent, LiveActivityIntent {
    static let title: LocalizedStringResource = "Send a voice message"
    static let isDiscoverable = false
    static let supportedModes: IntentModes = [.background, .foreground(.dynamic)]

    /// Set by the app (VoiceMessageRecorder). False when only the app on screen can do it, because it has
    /// to ask for the microphone, say.
    @MainActor static var handler: ((VoiceMessageCommand) async -> Bool)?

    @Parameter(title: "Command") var command: String

    init() { command = VoiceMessageCommand.toggle.rawValue }
    init(_ command: VoiceMessageCommand) { self.command = command.rawValue }

    @MainActor func perform() async throws -> some IntentResult {
        guard let command = VoiceMessageCommand(rawValue: command) else { return .result() }
        if await Self.handler?(command) != true {
            try await continueInForeground(alwaysConfirm: false)
            WidgetLaunchInbox.shared.deliver(.voice)
        }
        return .result()
    }
}

@available(iOS 26.0, *)
struct VoiceMessageAttributes: ActivityAttributes {
    enum Failure: String, Codable {
        case noSpeech, noGold, interrupted, notSent
        /// Whether the recording was kept.
        var canResend: Bool { self != .noSpeech }
    }

    enum ContentState: Codable, Hashable {
        case recording(since: Date)
        case sending
        case sent(text: String)
        case failed(Failure)
    }

    let assistantName: String
}
