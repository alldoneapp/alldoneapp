import Foundation
import WatchConnectivity

/// The phone's end of the link to the Apple Watch app (PT-5870; the other end is AlldoneWatch/PhoneLink.swift).
///
/// The watch has no sign-in of its own: it gets a token that the signed-in web app fetched for it
/// (utils/iosWatchCredential.js, IosWatchPlugin). App Groups do not reach the watch, so the token is sent.
/// With it the watch talks to the server itself, also without the phone.
final class WatchLink: NSObject, WCSessionDelegate {
    static let shared = WatchLink()
    /// The watch app was installed or removed, or its token is gone: the web app looks again.
    static let didChange = Notification.Name("AlldoneWatchLinkChange")

    private enum Key {
        static let installationId = "iosWatch.installationId"
        static let userId = "iosWatch.userId"
        static let token = "iosWatch.token"
        static let endpointUrl = "iosWatch.endpointUrl"
    }

    private let defaults = UserDefaults.standard

    /// nil on an iPad, which has no watch.
    private var session: WCSession? { WCSession.isSupported() ? .default : nil }

    func activate() {
        session?.delegate = self
        session?.activate()
    }

    /// False until the session is active; `didChange` follows then.
    var isWatchAppInstalled: Bool {
        guard let session, session.activationState == .activated else { return false }
        return session.isPaired && session.isWatchAppInstalled
    }

    var installationId: String {
        if let stored = defaults.string(forKey: Key.installationId), !stored.isEmpty { return stored }
        let created = UUID().uuidString
        defaults.set(created, forKey: Key.installationId)
        return created
    }

    var userId: String? { defaults.string(forKey: Key.userId) }

    var credential: WatchHandover.Credential? {
        guard let userId, let token = defaults.string(forKey: Key.token), !token.isEmpty,
              let endpointUrl = defaults.string(forKey: Key.endpointUrl) else { return nil }
        return .init(userId: userId, token: token, endpointUrl: endpointUrl)
    }

    func store(_ credential: WatchHandover.Credential) {
        defaults.set(credential.userId, forKey: Key.userId)
        defaults.set(credential.token, forKey: Key.token)
        defaults.set(credential.endpointUrl, forKey: Key.endpointUrl)
        send()
    }

    func clear() {
        [Key.userId, Key.token, Key.endpointUrl].forEach(defaults.removeObject(forKey:))
        send()
    }

    private func send() {
        guard isWatchAppInstalled else { return }
        do {
            try session?.updateApplicationContext(WatchHandover(credential: credential).message)
        } catch {
            // The watch asks for it when it needs it.
            NSLog("Watch: token not sent, %@", error.localizedDescription)
        }
    }

    // MARK: - WCSessionDelegate, called on a background queue

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        guard state == .activated else { return }
        send()
        NotificationCenter.default.post(name: Self.didChange, object: nil)
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        send()
        NotificationCenter.default.post(name: Self.didChange, object: nil)
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    /// The person switched to another watch.
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }

    /// A meeting that the watch recorded.
    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        guard #available(iOS 26.0, *), let id = WatchMeetings.receive(file.fileURL, metadata: file.metadata)
        else { return }
        session.transferUserInfo(WatchRecording.receipt(for: id))
    }

    func session(
        _ session: WCSession, didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        guard WatchHandover.isRequest(message) else { return replyHandler([:]) }
        if let refused = WatchHandover.refusedToken(in: message), refused == credential?.token {
            clear()
            // The signed-in web app fetches a new one, now or when it is opened next.
            NotificationCenter.default.post(name: Self.didChange, object: nil)
        }
        replyHandler(WatchHandover(credential: credential).message)
    }
}
