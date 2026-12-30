import SwiftUI

/// The three round buttons of the small Home Screen widget (AlldoneWidget/TasksWidgetView.swift): write to the
/// assistant, record a meeting, add a task.
struct QuickActions: View {
    let assistant: WidgetAssistant?
    let unreadCount: Int
    let recorder: MeetingRecorder
    let outbox: Outbox
    @Binding var isChatShown: Bool
    @Binding var isMeetingShown: Bool

    static let size: CGFloat = 44

    var body: some View {
        HStack(spacing: 0) {
            // Calling has its button in the chat.
            Button { isChatShown = true } label: {
                if unreadCount > 0 {
                    UnreadCount(count: unreadCount, size: Self.size)
                        .modifier(Round())
                        .background(Color.unreadRed, in: Circle())
                } else {
                    AssistantPicture(assistant: assistant).modifier(Round())
                }
            }
            .accessibilityLabel(assistantName.isEmpty ? Text("Write a message") : Text("Write to \(assistantName)"))
            .accessibilityValue(unreadCount > 0 ? Text("\(unreadCount) unread messages") : Text(verbatim: ""))
            Spacer(minLength: 4)
            MeetingButton(recorder: recorder, isShown: $isMeetingShown)
            Spacer(minLength: 4)
            TextFieldLink(prompt: Text("Add task")) {
                Image(systemName: "plus")
                    .font(.system(size: Self.size * 0.5, weight: .semibold))
                    .modifier(Round())
                    .background(Color.alldoneBlue, in: Circle())
            } onSubmit: {
                outbox.add(.task, $0)
            }
            .accessibilityLabel(Text("Add task"))
        }
        .buttonStyle(.plain)
    }

    private var assistantName: String { assistant?.name ?? "" }

    struct Round: ViewModifier {
        func body(content: Content) -> some View {
            content
                .frame(width: QuickActions.size, height: QuickActions.size)
                .clipShape(Circle())
                .contentShape(Circle())
        }
    }
}

private struct AssistantPicture: View {
    let assistant: WidgetAssistant?

    var body: some View {
        if let name = assistant?.name, !name.isEmpty {
            AsyncImage(url: assistant?.photoUrl.flatMap(URL.init(string:))) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                ZStack {
                    Circle().fill(.secondary.opacity(0.3))
                    Text(verbatim: String(name.prefix(1))).font(.headline)
                }
            }
        } else {
            ZStack {
                Circle().fill(Color.chatOwn)
                Image(systemName: "bubble.left.fill")
            }
        }
    }
}
