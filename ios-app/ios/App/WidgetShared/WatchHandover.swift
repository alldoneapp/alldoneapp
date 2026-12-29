import Foundation

// Compiled into the app and into the watch app.

/// What the phone tells the watch: the token for its two functions, or that nobody is signed in.
///
/// It travels as the application context, which waits until the watch app runs, and as the answer when the
/// watch asks for it (`request`).
struct WatchHandover: Equatable {
    struct Credential: Equatable {
        /// Whose token it is, and whose the meetings are that the watch records.
        let userId: String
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
        guard let userId = message["userId"] as? String, !userId.isEmpty else { return nil }
        credential = Credential(userId: userId, token: token, endpointUrl: endpointUrl)
    }

    var message: [String: Any] {
        [
            "userId": credential?.userId ?? "",
            "token": credential?.token ?? "",
            "endpointUrl": credential?.endpointUrl ?? ""
        ]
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

/// A meeting that the watch recorded. It travels as the metadata of the audio file.
struct WatchRecording: Codable {
    let id: String
    let userId: String
    let startedAt: Date
    var endedAt: Date?
    /// When the watch's system reported it as delivered. Only the phone app's receipt proves that it is there.
    var sentAt: Date?

    init(id: String, userId: String, startedAt: Date) {
        self.id = id
        self.userId = userId
        self.startedAt = startedAt
    }

    init?(metadata: [String: Any]) {
        // The id becomes a file name.
        guard let id = metadata["id"] as? String, UUID(uuidString: id) != nil,
              let userId = metadata["userId"] as? String, !userId.isEmpty,
              let startedAt = metadata["startedAt"] as? Date, let endedAt = metadata["endedAt"] as? Date
        else { return nil }
        self.init(id: id, userId: userId, startedAt: startedAt)
        self.endedAt = endedAt
    }

    var metadata: [String: Any] {
        ["id": id, "userId": userId, "startedAt": startedAt, "endedAt": endedAt ?? startedAt]
    }

    /// The phone app has stored the recording: the watch may delete its copy.
    static func receipt(for id: String) -> [String: Any] { ["receivedRecording": id] }
    static func receivedId(in message: [String: Any]) -> String? { message["receivedRecording"] as? String }
}
