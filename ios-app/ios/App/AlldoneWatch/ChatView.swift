import SwiftUI

/// The chat with the assistant: the latest messages, and writing one with the watch's keyboard or dictation.
struct ChatView: View {
    let model: ChatModel
    let outbox: Outbox

    private var name: String { model.assistant?.name ?? "" }
    private var waiting: [Outbox.Item] { outbox.waiting(.message) }

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                if let messages = model.messages {
                    if messages.isEmpty && waiting.isEmpty {
                        Text("Ask a question or give a task.")
                            .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }
                    ForEach(messages) { message in
                        Bubble(
                            text: message.text, parts: message.parts, isOwn: !message.fromAssistant,
                            isPending: message.pending
                        )
                    }
                } else if !model.isUnavailable && waiting.isEmpty {
                    ProgressView()
                }
                ForEach(waiting) { item in
                    Bubble(text: item.text, isOwn: true, isPending: false).opacity(0.6)
                    if item.isRefused == true {
                        NotSentButton(item: item, outbox: outbox).frame(maxWidth: .infinity, alignment: .trailing)
                    }
                }
                if model.isUnavailable {
                    Text("No connection").font(.footnote).foregroundStyle(.secondary)
                }
                composer.padding(.top, 4)
            }
            .padding(.horizontal, 4)
        }
        .defaultScrollAnchor(.bottom)
        .navigationTitle(name.isEmpty ? Text("Chat") : Text(verbatim: name))
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { Task { await model.call() } } label: {
                    if model.isStartingCall { ProgressView() } else { Image(systemName: "phone.fill") }
                }
                .disabled(model.isStartingCall)
                .accessibilityLabel(Text("Call"))
            }
        }
        .modifier(CallAlert(chat: model))
        .task { await model.follow() }
    }

    private var composer: some View {
        TextFieldLink(prompt: prompt) {
            Label("Message", systemImage: "pencil")
                .font(.body)
                .frame(maxWidth: .infinity)
        } onSubmit: {
            outbox.add(.message, $0)
        }
        .buttonStyle(.borderedProminent)
        .tint(.chatOwn)
    }

    private var prompt: Text { name.isEmpty ? Text("Write a message") : Text("Write to \(name)") }
}

/// Why the assistant could not be called.
private struct CallAlert: ViewModifier {
    @Bindable var chat: ChatModel

    func body(content: Content) -> some View {
        content.alert(item: $chat.callRefusal) { refusal in
            switch refusal {
            case .noPhoneNumber:
                Alert(title: Text("Add your phone number in the Alldone settings to call."))
            case .notEnoughGold: Alert(title: Text("You do not have enough Gold for a call."))
            case .needsPremium: Alert(title: Text("Calls need Alldone Premium."))
            case .unavailable:
                Alert(title: Text("The call could not be started."), message: Text("Check your connection and try again."))
            }
        }
    }
}

private struct Bubble: View {
    let text: String
    var parts: [WidgetTextPart]?
    let isOwn: Bool
    /// The assistant is still working on it.
    let isPending: Bool

    var body: some View {
        content
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(isOwn ? Color.chatOwn : .chatAnswer, in: shape)
            .overlay { if !isOwn { shape.strokeBorder(Color.chatAnswerBorder, lineWidth: 1) } }
            .frame(maxWidth: .infinity, alignment: isOwn ? .trailing : .leading)
            .padding(isOwn ? .leading : .trailing, 14)
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 14, style: .continuous) }

    @ViewBuilder private var content: some View {
        if isPending {
            Image(systemName: "ellipsis")
                .symbolEffect(.variableColor.iterative)
                .accessibilityLabel(Text("Answer on its way"))
        } else {
            // The own bubble is blue itself.
            Text(tagged: parts, or: text, color: isOwn ? .white : .tagText).font(.body)
        }
    }
}

/// Under what the server did not take: send it again, or delete it.
struct NotSentButton: View {
    let item: Outbox.Item
    let outbox: Outbox
    @State private var isAsking = false

    var body: some View {
        Button { isAsking = true } label: {
            Label("Not sent", systemImage: "exclamationmark.circle.fill")
                .font(.footnote)
                .foregroundStyle(.red)
                .padding(.vertical, 4)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .confirmationDialog(title, isPresented: $isAsking, titleVisibility: .visible) {
            Button("Try again") { outbox.retry(item) }
            Button("Delete", role: .destructive) { outbox.delete(item) }
        }
    }

    private var title: Text {
        item.kind == .task ? Text("The task was not added.") : Text("The message was not sent.")
    }
}

extension Text {
    /// Mentions, links, hashtags and files stand out from the words around them, as the app's tags do.
    init(tagged parts: [WidgetTextPart]?, or text: String, color: Color = .tagText) {
        guard let parts else {
            self.init(verbatim: text)
            return
        }
        self.init(parts.reduce(into: AttributedString()) { result, part in
            var piece = AttributedString(part.text)
            if part.kind != nil {
                piece.foregroundColor = color
                piece.inlinePresentationIntent = .stronglyEmphasized
            }
            if part.kind == "link" { piece.underlineStyle = .single }
            result += piece
        })
    }
}

/// The dark colors of components/ChatsView/ChatDV/EditorView/chatColors.js; a watch app is always dark.
extension Color {
    static let chatAnswer = Color(red: 0x1A / 255, green: 0x25 / 255, blue: 0x36 / 255)
    static let chatAnswerBorder = Color(red: 0x2B / 255, green: 0x40 / 255, blue: 0x5F / 255)
    /// Light enough to read on black, on `chatAnswer` and on the focus task's blue.
    static let tagText = Color(red: 0x8F / 255, green: 0xC4 / 255, blue: 0xFF / 255)
    static let chatOwn = Color(red: 0x0A / 255, green: 0x55 / 255, blue: 0xD6 / 255)
}
