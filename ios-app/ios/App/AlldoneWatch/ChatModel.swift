import Foundation
import Observation
import WatchKit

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

    // MARK: - Calling

    enum CallRefusal: Identifiable {
        case noPhoneNumber, notEnoughGold, needsPremium, unavailable
        var id: Self { self }

        init(code: String?) {
            self = switch code {
            case "no_phone": .noPhoneNumber
            case "gold_required": .notEnoughGold
            case "premium_required": .needsPremium
            default: .unavailable
            }
        }
    }

    private(set) var isStartingCall = false
    var callRefusal: CallRefusal?

    private struct CallAnswer: Decodable {
        let phoneNumber: String?
        let code: String?
    }

    /// An ordinary phone call. The code goes with it as tones, because the assistant only opens the account to a
    /// caller it can recognize (functions/WhatsApp/phoneCallCode.js).
    func call() async {
        guard !isStartingCall, let credential = phone.credential,
              let endpoint = URL(string: credential.endpointUrl) else { return }
        isStartingCall = true
        defer { isStartingCall = false }
        let answer = await WidgetEndpoint.post(
            .actions, ["action": "startCall"], token: credential.token, endpoint: endpoint
        )
        guard credential == phone.credential else { return }
        if answer?.status == 401 { return phone.refuse(credential) }
        let call = answer.flatMap { try? JSONDecoder().decode(CallAnswer.self, from: $0.data) }
        // Each comma is a pause of two seconds after the other side has answered.
        guard answer?.status == 200, let number = call?.phoneNumber, let code = call?.code,
              let url = URL(string: "tel:\(number),\(code)") else {
            callRefusal = CallRefusal(code: call?.code)
            return
        }
        WKApplication.shared().openSystemURL(url)
    }

    /// Another account, or signed out.
    func clear() {
        generation += 1
        assistant = nil
        messages = nil
        isUnavailable = false
    }
}
