import AppIntents
import Foundation
import WidgetKit

// Compiled into the app and into the widget extension.

enum WidgetStorage {
    static let appGroup = "group.app.alldone.ios"
    static let installationId = "iosWidget.installationId"
    static let userId = "iosWidget.userId"
    static let token = "iosWidget.token"
    static let endpointUrl = "iosWidget.endpointUrl"
    /// The last answer of the endpoint, shown while the phone is offline. One per project filter.
    static let snapshot = "iosWidget.snapshot"
    /// The assistant's picture, scaled down, and the URL it is from.
    static let avatar = "iosWidget.avatar"
    static let avatarUrl = "iosWidget.avatarUrl"

    /// When the running voice message began.
    static let recordingStartedAt = "iosWidget.recordingStartedAt"
    /// When the running recording of a meeting began (MeetingRecorder).
    static let meetingStartedAt = "iosWidget.meetingStartedAt"
    static let meetingControlKind = "app.alldone.ios.widget.meeting-control"
    static var isMeetingRecorded: Bool { defaults?.object(forKey: meetingStartedAt) != nil }

    static func snapshotKey(projectIds: [String]) -> String {
        ([snapshot] + projectIds.sorted()).joined(separator: ".")
    }

    /// Removes everything that belongs to the signed-in account's content.
    static func clearContent() {
        guard let defaults else { return }
        defaults.dictionaryRepresentation().keys
            .filter { $0.hasPrefix(snapshot) || $0 == avatar || $0 == avatarUrl }
            .forEach(defaults.removeObject(forKey:))
    }

    static func clearCredential() {
        [userId, token, endpointUrl].forEach { defaults?.removeObject(forKey: $0) }
        clearContent()
    }

    static var defaults: UserDefaults? { UserDefaults(suiteName: appGroup) }
}

/// The widget's calls, with the token the app stored for it.
enum WidgetAPI {
    /// nil when the app is signed out.
    static var token: String? {
        guard let defaults = WidgetStorage.defaults,
              let token = defaults.string(forKey: WidgetStorage.token), !token.isEmpty,
              let endpoint = defaults.string(forKey: WidgetStorage.endpointUrl),
              WidgetEndpointPolicy.isTrusted(endpoint) else { return nil }
        return token
    }

    /// Adds the token. nil when nothing was answered.
    static func post(
        _ function: WidgetEndpoint.Function, _ body: [String: Any], timeout: TimeInterval = 20
    ) async -> (status: Int, data: Data)? {
        guard let token, let value = WidgetStorage.defaults?.string(forKey: WidgetStorage.endpointUrl),
              let endpoint = URL(string: value) else { return nil }
        return await WidgetEndpoint.post(function, body, token: token, endpoint: endpoint, timeout: timeout)
    }
}

/// What a tap on the widget opens in the app.
///
/// The scheme is deliberately NOT registered in Info.plist: iOS hands a widget's URL straight to the
/// widget's own app, while a registered scheme could be opened by any web page or app, and
/// `voice` opens the microphone.
enum WidgetLaunch: Equatable {
    case voice
    /// The assistant's chat with the keyboard up.
    case chat
    /// The same chat with only what is unread, for the red number.
    case unread
    case today
    /// The app's popup for a new task.
    case addTask
    case task(projectId: String, taskId: String)
    /// A meeting's own link. A widget can only open its app, which passes it on.
    case join(URL)

    static let scheme = "alldone-widget"

    var url: URL {
        var components = URLComponents()
        components.scheme = Self.scheme
        switch self {
        case .voice:
            components.host = "voice"
        case .chat:
            components.host = "chat"
        case .unread:
            components.host = "unread"
        case .today:
            components.host = "today"
        case .addTask:
            components.host = "add-task"
        case let .task(projectId, taskId):
            components.host = "task"
            components.queryItems = [
                URLQueryItem(name: "projectId", value: projectId),
                URLQueryItem(name: "taskId", value: taskId)
            ]
        case let .join(url):
            components.host = "join"
            components.queryItems = [URLQueryItem(name: "url", value: url.absoluteString)]
        }
        return components.url!
    }

    init?(url: URL) {
        guard url.scheme == Self.scheme,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let value = { (name: String) in components.queryItems?.first { $0.name == name }?.value ?? "" }
        switch components.host {
        case "voice":
            self = .voice
        case "chat":
            self = .chat
        case "unread":
            self = .unread
        case "today":
            self = .today
        case "add-task":
            self = .addTask
        case "task":
            guard !value("projectId").isEmpty, !value("taskId").isEmpty else { return nil }
            self = .task(projectId: value("projectId"), taskId: value("taskId"))
        case "join":
            // Calendar invitations are written by other people.
            guard let link = URL(string: value("url")), link.scheme?.lowercased() == "https" else { return nil }
            self = .join(link)
        default:
            return nil
        }
    }
}

/// Holds the latest widget tap until the web app is ready to follow it (after a cold start it first
/// has to load and restore the session).
final class WidgetLaunchInbox {
    static let shared = WidgetLaunchInbox()
    static let didReceive = Notification.Name("AlldoneWidgetLaunch")

    private let lock = NSLock()
    private var pending: (launch: WidgetLaunch, date: Date)?

    func deliver(_ launch: WidgetLaunch) {
        lock.lock()
        pending = (launch, Date())
        lock.unlock()
        NotificationCenter.default.post(name: Self.didReceive, object: nil)
    }

    func consume() -> (launch: WidgetLaunch, age: TimeInterval)? {
        lock.lock()
        defer { lock.unlock() }
        guard let current = pending else { return nil }
        pending = nil
        return (current.launch, Date().timeIntervalSince(current.date))
    }
}
