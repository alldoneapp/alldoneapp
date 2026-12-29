import Foundation

// Compiled into the app and into the watch app.

/// What the phone tells the watch: the token for its two functions, or that nobody is signed in.
///
/// It travels as the application context, which waits until the watch app runs, and as the answer when the
/// watch asks for it (`request`).
struct WatchHandover: Equatable {
    struct Credential: Equatable {
        let token: String
        let endpointUrl: String
    }

    /// nil: signed out, or the app has not fetched a token for the watch yet.
    let credential: Credential?

    init(credential: Credential?) { self.credential = credential }

    /// nil when the message is no handover. An endpoint that is not Alldone's is never taken over.
    init?(message: [String: Any]) {
        guard let token = message["token"] as? String, let endpointUrl = message["endpointUrl"] as? String
        else { return nil }
        guard !token.isEmpty else {
            credential = nil
            return
        }
        guard WidgetEndpointPolicy.isTrusted(endpointUrl) else { return nil }
        credential = Credential(token: token, endpointUrl: endpointUrl)
    }

    var message: [String: Any] {
        ["token": credential?.token ?? "", "endpointUrl": credential?.endpointUrl ?? ""]
    }

    /// The watch's question. `refusedToken`: the server no longer accepts this one.
    static func request(refusedToken: String?) -> [String: Any] {
        ["request": "credential", "refusedToken": refusedToken ?? ""]
    }

    static func isRequest(_ message: [String: Any]) -> Bool { message["request"] as? String == "credential" }

    static func refusedToken(in message: [String: Any]) -> String? {
        (message["refusedToken"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }
}
