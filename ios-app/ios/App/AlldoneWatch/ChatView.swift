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
                        Bubble(text: message.text, isOwn: !message.fromAssistant, isPending: message.pending)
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
        .modifier(CallAlert(chat: model, isInFront: true))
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

private struct Bubble: View {
    let text: String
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
            Text(verbatim: text).font(.body)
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

/// The dark colors of components/ChatsView/ChatDV/EditorView/chatColors.js; a watch app is always dark.
extension Color {
    static let chatAnswer = Color(red: 0x1A / 255, green: 0x25 / 255, blue: 0x36 / 255)
    static let chatAnswerBorder = Color(red: 0x2B / 255, green: 0x40 / 255, blue: 0x5F / 255)
    static let chatOwn = Color(red: 0x0A / 255, green: 0x55 / 255, blue: 0xD6 / 255)
}
