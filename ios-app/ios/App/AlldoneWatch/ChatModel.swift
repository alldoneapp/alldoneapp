import Foundation
import Observation

/// Today's chat with the assistant of the default project, the one of assistant mode in the app.
@MainActor
@Observable
final class ChatModel {
    private(set) var assistant: WidgetAssistant?
    private(set) var messages: [WidgetMessage]?
    private(set) var isUnavailable = false

    @ObservationIgnored private let phone: PhoneLink
    @ObservationIgnored private var generation = 0

    private struct Answer: Decodable {
        let assistant: WidgetAssistant?
        let messages: [WidgetMessage]?
    }

    init(phone: PhoneLink) { self.phone = phone }

    var isAwaitingAnswer: Bool {
        guard let last = messages?.last else { return false }
        return (last.pending || !last.fromAssistant) && Date().timeIntervalSince(last.date) < 20 * 60
    }

    /// Runs while the chat is open: often while an answer is on its way, else now and then.
    func follow() async {
        var rounds = 0
        while !Task.isCancelled {
            if isAwaitingAnswer || isUnavailable || rounds % 8 == 0 { await refresh() }
            rounds += 1
            try? await Task.sleep(for: .seconds(4))
        }
    }

    func refresh() async {
        generation += 1
        let current = generation
        guard let credential = phone.credential, let endpoint = URL(string: credential.endpointUrl) else { return clear() }
        let answer = await WidgetEndpoint.post(.tasks, ["chatOnly": true], token: credential.token, endpoint: endpoint)
        guard current == generation, credential == phone.credential, !Task.isCancelled else { return }
        if answer?.status == 401 { return phone.refuse(credential) }
        guard let answer, answer.status == 200,
              let chat = try? JSONDecoder().decode(Answer.self, from: answer.data) else {
            isUnavailable = true
            return
        }
        isUnavailable = false
        assistant = chat.assistant
        messages = chat.messages ?? []
    }

    /// Another account, or signed out.
    func clear() {
        generation += 1
        assistant = nil
        messages = nil
        isUnavailable = false
    }
}
