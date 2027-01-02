import ActivityKit
import AppIntents
import Foundation

// Compiled into the app and into the widget extension.

/// Starts and ends the recording of a meeting without opening the app: from Control Center, the Lock Screen,
/// the Action button, the widget and, as iPhone controls show up there, the Apple Watch.
///
/// Like `VoiceMessageIntent` it runs in the app's process, which iOS starts in the background for it. It never
/// asks for the foreground: a watch does not offer controls that open the iPhone app.
@available(iOS 26.0, *)
struct MeetingRecordingIntent: SetValueIntent, AudioRecordingIntent, LiveActivityIntent {
    static let title: LocalizedStringResource = "Record meeting"
    static let isDiscoverable = false
    static let supportedModes: IntentModes = .background

    /// Set by the app (MeetingRecorder).
    @MainActor static var handler: ((Bool) async -> Void)?

    @Parameter(title: "Recording") var value: Bool

    init() {}
    init(_ value: Bool) { self.value = value }

    @MainActor func perform() async throws -> some IntentResult {
        await Self.handler?(value)
        return .result()
    }
}

/// For the widget's switch. iOS turns it at once but may draw the widget's new timeline much later, so the state
/// the widget was drawn with says nothing about what a press means.
///
/// Unlike `MeetingRecordingIntent` it may open the app: iOS can refuse the microphone to an app that was not open
/// for a while, and only gives it to the app on screen then (PT-5879). A watch does not show this widget.
@available(iOS 26.0, *)
struct ToggleMeetingRecordingIntent: AudioRecordingIntent, LiveActivityIntent {
    static let title: LocalizedStringResource = "Record meeting"
    static let isDiscoverable = false
    static let supportedModes: IntentModes = [.background, .foreground(.dynamic)]

    /// Set by the app (MeetingRecorder). Gets whether the app was brought to the front for this press, and
    /// returns false when it has to be.
    @MainActor static var handler: ((Bool) async -> Bool)?

    @MainActor func perform() async throws -> some IntentResult {
        if await Self.handler?(false) != true {
            try await continueInForeground(alwaysConfirm: false)
            _ = await Self.handler?(true)
        }
        return .result()
    }
}

@available(iOS 26.0, *)
struct MeetingRecordingAttributes: ActivityAttributes {
    enum Failure: String, Codable {
        case signedOut, microphone, busy, storage, notStarted
    }

    enum ContentState: Codable, Hashable {
        /// `since` moves on after an interruption, so that the clock shows what was recorded.
        case recording(since: Date)
        case interrupted
        /// The audio waits on this phone. The app turns it into text when it is opened.
        case finished
        case failed(Failure)
    }
}
