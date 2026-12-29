import Foundation
import Observation
import WatchKit

/// What was written on the watch and is on its way to the server: new tasks, and messages to the assistant.
/// It is kept until the server has it, so that nothing is lost when the wrist goes down or the network is gone.
@MainActor
@Observable
final class Outbox {
    struct Item: Codable, Identifiable {
        enum Kind: String, Codable { case task, message }

        /// Also the request's id: the server adds or sends a repeated one only once.
        let id: String
        let userId: String
        let kind: Kind
        let text: String
        /// The server said no to it. It stays here until the person sends it again or deletes it.
        var isRefused: Bool?
    }

    private(set) var items: [Item] = [] {
        didSet { UserDefaults.standard.set(try? JSONEncoder().encode(items), forKey: Self.key) }
    }

    /// The server has it.
    @ObservationIgnored var onSent: ((Item) async -> Void)?
    @ObservationIgnored private let phone: PhoneLink
    @ObservationIgnored private var isSending = false

    private static let key = "watch.outbox"
    private static let retryDelays: [Duration] = [.seconds(3), .seconds(10), .seconds(30)]

    init(phone: PhoneLink) {
        self.phone = phone
        if let data = UserDefaults.standard.data(forKey: Self.key),
           let items = try? JSONDecoder().decode([Item].self, from: data) {
            self.items = items
        }
    }

    /// Never those of another account that was signed in before.
    func waiting(_ kind: Item.Kind) -> [Item] {
        guard let userId = phone.credential?.userId else { return [] }
        return items.filter { $0.kind == kind && $0.userId == userId }
    }

    func add(_ kind: Item.Kind, _ text: String) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let userId = phone.credential?.userId else { return }
        items.append(Item(id: UUID().uuidString.lowercased(), userId: userId, kind: kind, text: text))
        Task { await send() }
    }

    func retry(_ item: Item) {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        items[index].isRefused = nil
        Task { await send() }
    }

    func delete(_ item: Item) {
        items.removeAll { $0.id == item.id }
    }

    /// In the order of writing. Later again when the app is opened, the phone is back or something is added.
    func send() async {
        guard !isSending else { return }
        isSending = true
        defer { isSending = false }
        var failures = 0
        while let credential = phone.credential,
              let item = items.first(where: { $0.userId == credential.userId && $0.isRefused != true }) {
            let answer = await post(item, credential)
            switch answer?.status {
            case 200:
                failures = 0
                await onSent?(item)
                items.removeAll { $0.id == item.id }
                WKInterfaceDevice.current().play(.success)
            case 401:
                return phone.refuse(credential)
            case let status? where Self.isFinal(status, answer?.data):
                if let index = items.firstIndex(where: { $0.id == item.id }) { items[index].isRefused = true }
                WKInterfaceDevice.current().play(.failure)
            default:
                guard failures < Self.retryDelays.count else { return }
                try? await Task.sleep(for: Self.retryDelays[failures])
                failures += 1
            }
        }
    }

    private func post(_ item: Item, _ credential: WatchHandover.Credential) async -> (status: Int, data: Data)? {
        guard let endpoint = URL(string: credential.endpointUrl) else { return nil }
        let body = switch item.kind {
        case .task: ["action": "addTask", "requestId": item.id, "name": item.text]
        case .message: ["action": "textMessage", "requestId": item.id, "text": item.text]
        }
        return await WidgetEndpoint.post(.actions, body, token: credential.token, endpoint: endpoint, timeout: 60)
    }

    /// Everything the server says no to, except "too many requests" and "I am still working on that one".
    private static func isFinal(_ status: Int, _ data: Data?) -> Bool {
        struct Refusal: Decodable { let code: String? }
        let code = data.flatMap { try? JSONDecoder().decode(Refusal.self, from: $0) }?.code
        return (400..<500).contains(status) && status != 429 && code != "pending"
    }
}
