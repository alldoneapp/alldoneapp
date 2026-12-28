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

/// The widget POSTs its token to the stored endpoint (and to `iosWidgetActions` beside it), so only the
/// Alldone `iosWidgetTasks` function may be stored (same rule as IosShareEndpointPolicy). Keep in step with utils/iosWidget.js.
enum WidgetEndpointPolicy {
    private static let trustedHosts: Set<String> = [
        "europe-west1-alldonealeph.cloudfunctions.net",
        "europe-west1-alldonestaging.cloudfunctions.net"
    ]

    static func isTrusted(_ value: String) -> Bool {
        guard let components = URLComponents(string: value),
              let host = components.host?.lowercased(),
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil else { return false }
        if components.scheme == "https", components.port == nil, trustedHosts.contains(host),
           components.path == "/iosWidgetTasks" {
            return true
        }
        #if DEBUG
        // The local Functions emulator, in debug builds only.
        if components.scheme == "http", host == "localhost" || host == "127.0.0.1", components.port == 5001,
           components.path.hasSuffix("/europe-west1/iosWidgetTasks") {
            return true
        }
        #endif
        return false
    }
}

/// The two functions behind the widget (functions/IosWidget).
enum WidgetAPI {
    enum Function: String {
        case tasks = "iosWidgetTasks"
        case actions = "iosWidgetActions"
    }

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
        _ function: Function, _ body: [String: Any], timeout: TimeInterval = 20
    ) async -> (status: Int, data: Data)? {
        guard let token, let value = WidgetStorage.defaults?.string(forKey: WidgetStorage.endpointUrl),
              let endpoint = URL(string: value) else { return nil }
        var request = URLRequest(
            url: endpoint.deletingLastPathComponent().appendingPathComponent(function.rawValue),
            timeoutInterval: timeout
        )
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body.merging(["token": token]) { $1 })
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let status = (response as? HTTPURLResponse)?.statusCode else { return nil }
        return (status, data)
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
