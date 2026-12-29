import Foundation
import WatchConnectivity

/// The watch's end of the link to the phone app (App/WatchLink.swift), and the token it hands over.
@MainActor
final class PhoneLink: NSObject {
    private enum Key {
        static let token = "watch.token"
        static let endpointUrl = "watch.endpointUrl"
        static let refusedToken = "watch.refusedToken"
    }

    /// Another account, another token, or signed out.
    var onChange: (() -> Void)?

    private let defaults = UserDefaults.standard
    private let session = WCSession.default

    func activate() {
        session.delegate = self
        session.activate()
    }

    var credential: WatchHandover.Credential? {
        guard let token = defaults.string(forKey: Key.token), !token.isEmpty,
              let endpointUrl = defaults.string(forKey: Key.endpointUrl),
              WidgetEndpointPolicy.isTrusted(endpointUrl) else { return nil }
        return .init(token: token, endpointUrl: endpointUrl)
    }

    /// The server no longer accepts this token. The phone is told, so that it fetches a new one.
    func refuse(_ refused: WatchHandover.Credential) {
        guard refused == credential else { return }
        defaults.set(refused.token, forKey: Key.refusedToken)
        store(nil)
        requestCredential()
    }

    /// Asks the phone app, which iOS starts in the background for this. Without the phone nearby nothing
    /// happens; the watch asks again when it is.
    func requestCredential() {
        guard credential == nil, session.activationState == .activated, session.isReachable else { return }
        let message = WatchHandover.request(refusedToken: defaults.string(forKey: Key.refusedToken))
        session.sendMessage(message) { [weak self] answer in
            let handover = WatchHandover(message: answer)
            Task { @MainActor in self?.receive(handover) }
        } errorHandler: { error in
            NSLog("Watch: the phone did not answer, %@", error.localizedDescription)
        }
    }

    private func receive(_ handover: WatchHandover?) {
        // The phone may still send the token that the server has just refused.
        guard let handover, handover.credential != credential,
              handover.credential == nil || handover.credential?.token != defaults.string(forKey: Key.refusedToken)
        else { return }
        store(handover.credential)
    }

    private func store(_ credential: WatchHandover.Credential?) {
        defaults.set(credential?.token, forKey: Key.token)
        defaults.set(credential?.endpointUrl, forKey: Key.endpointUrl)
        if credential != nil { defaults.removeObject(forKey: Key.refusedToken) }
        onChange?()
    }
}

// Called on a background queue.
extension PhoneLink: WCSessionDelegate {
    nonisolated func session(
        _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
    ) {
        let handover = WatchHandover(message: session.receivedApplicationContext)
        Task { @MainActor in
            // A token from an earlier answer may be newer than the last context.
            guard credential == nil else { return }
            receive(handover)
            requestCredential()
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        let handover = WatchHandover(message: context)
        Task { @MainActor in receive(handover) }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        Task { @MainActor in requestCredential() }
    }
}
