import AppIntents
import SwiftUI
import WidgetKit

/// The chat with the default assistant on its own, for people who want it beside or instead of the tasks.
struct ChatWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.alldone.ios.widget.chat", provider: ChatProvider()) { entry in
            ChatWidgetView(entry: entry)
        }
        .configurationDisplayName("Assistant")
        .description("The latest message from your assistant, and a quick way to answer by text or voice.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .refreshedByPush()
    }
}

private struct ChatWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TasksEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { Color(.systemBackground) }
            .widgetURL(launch.url)
    }

    /// The small widget is one target. In the others the parts have their own.
    private var launch: WidgetLaunch {
        if family == .systemSmall, case let .tasks(snapshot, _) = entry.state, snapshot.unreadCount > 0 { return .unread }
        return .chat
    }

    @ViewBuilder private var content: some View {
        switch entry.state {
        case let .tasks(snapshot, _):
            let messageCount = family == .systemSmall ? 1 : family == .systemMedium ? 2 : 3
            VStack(alignment: .leading, spacing: 8) {
                ChatMessages(
                    snapshot: snapshot, avatar: entry.avatar,
                    messageCount: messageCount,
                    lineLimit: family == .systemLarge ? 8 : family == .systemMedium ? 3 : 4
                )
                .frame(maxHeight: .infinity, alignment: .top)
                Composer(snapshot: snapshot, isRecording: entry.isRecording, messageCount: messageCount)
            }
        case .signedOut:
            MessageView(symbol: "person.crop.circle.badge.questionmark", text: "Open Alldone and sign in to see your chat.")
        case .unavailable:
            MessageView(symbol: "wifi.slash", text: "Your chat could not be loaded.")
        }
    }
}

/// The lower part of the large task widget: what the assistant said last, and the way to answer.
struct ChatPanel: View {
    let snapshot: TasksSnapshot
    let avatar: UIImage?
    let messageCount: Int
    let lineLimit: Int
    let isRecording: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ChatMessages(snapshot: snapshot, avatar: avatar, messageCount: messageCount, lineLimit: lineLimit)
            Composer(snapshot: snapshot, isRecording: isRecording, messageCount: messageCount)
        }
    }
}

private extension TasksSnapshot {
    func latestMessages(_ count: Int) -> [WidgetMessage] { (messages ?? []).suffix(count) }
}

/// The bubbles of assistant mode: the assistant's on the left, the person's own on the right.
private struct ChatMessages: View {
    let snapshot: TasksSnapshot
    let avatar: UIImage?
    let messageCount: Int
    let lineLimit: Int

    private var name: String { snapshot.assistant?.name ?? "" }
    private var messages: [WidgetMessage] { snapshot.latestMessages(messageCount) }
    /// The number of unread messages replaces one picture, not every one.
    private var latestAnswerId: String? { messages.last(where: \.fromAssistant)?.id }
    private var showsUnread: Bool { snapshot.unreadCount > 0 && (messages.isEmpty || latestAnswerId != nil) }

    var body: some View {
        // With the red number in it, a tap leads to what is unread.
        Link(destination: (showsUnread ? WidgetLaunch.unread : .chat).url) {
            VStack(spacing: 6) {
                if messages.isEmpty {
                    answer(Text("No messages yet. Say hello!"), date: nil, lineLimit: lineLimit, isLatest: true)
                }
                ForEach(messages) { message in
                    // The latest message gets the space; what came before it is only a reminder.
                    let lines = message.id == messages.last?.id ? lineLimit : 1
                    if message.fromAssistant {
                        answer(
                            message.pending ? Text("Working on it…").italic() : Text(message.text),
                            date: message.date, lineLimit: lines, isLatest: message.id == latestAnswerId
                        )
                    } else {
                        own(message, lineLimit: lines)
                    }
                }
            }
            .contentShape(Rectangle())
        }
        .privacySensitive()
    }

    private func answer(_ text: Text, date: Date?, lineLimit: Int, isLatest: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                if isLatest, snapshot.unreadCount > 0 {
                    UnreadBadge(count: snapshot.unreadCount, size: 20)
                        .accessibilityLabel(Text("\(snapshot.unreadCount) unread messages"))
                } else {
                    AssistantPicture(name: name, avatar: avatar)
                        .frame(width: 20, height: 20)
                        .clipShape(Circle())
                }
                Text(name.isEmpty ? String(localized: "Assistant") : name)
                    .font(.caption.weight(.semibold))
                if let date {
                    Text(date, format: Calendar.current.isDateInToday(date)
                        ? .dateTime.hour().minute() : .dateTime.day().month(.abbreviated))
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .lineLimit(1)
            text.font(.footnote).lineLimit(lineLimit).multilineTextAlignment(.leading)
        }
        .foregroundStyle(.primary)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .modifier(Bubble(fill: .chatAnswer, border: .chatAnswerBorder, pointsLeft: true))
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func own(_ message: WidgetMessage, lineLimit: Int) -> some View {
        Text(message.text)
            .font(.footnote)
            .lineLimit(lineLimit)
            .multilineTextAlignment(.leading)
            .foregroundStyle(.white)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .modifier(Bubble(fill: .chatOwn, border: .clear, pointsLeft: false))
            .padding(.leading, 28)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .accessibilityLabel(Text("You: \(message.text)"))
    }
}

private struct Bubble: ViewModifier {
    let fill: Color
    let border: Color
    let pointsLeft: Bool

    func body(content: Content) -> some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: pointsLeft ? 4 : 14, bottomLeadingRadius: 14,
            bottomTrailingRadius: 14, topTrailingRadius: pointsLeft ? 14 : 4, style: .continuous
        )
        content
            .modifier(SolidFill(color: fill, shape: shape))
            .overlay { shape.strokeBorder(border, lineWidth: 1) }
    }
}

/// A filled surface with something on it. On a tinted or clear Home Screen iOS draws every opaque pixel in
/// one color, so text on a solid fill would vanish: there the fill is only a veil.
struct SolidFill<Fill: Shape>: ViewModifier {
    @Environment(\.widgetRenderingMode) private var renderingMode
    let color: Color
    let shape: Fill

    func body(content: Content) -> some View {
        content.background(renderingMode == .fullColor ? color : .white.opacity(0.18), in: shape)
    }
}

/// Looks like the app's composer: the field opens the chat with the keyboard, the microphone records.
private struct Composer: View {
    let snapshot: TasksSnapshot
    let isRecording: Bool
    /// As many messages as are shown above.
    let messageCount: Int

    private var name: String { snapshot.assistant?.name ?? "" }
    /// Only the person's own messages are above, so there is no picture that the number could replace.
    private var showsUnread: Bool {
        let messages = snapshot.latestMessages(messageCount)
        return snapshot.unreadCount > 0 && !messages.isEmpty && !messages.contains(where: \.fromAssistant)
    }

    var body: some View {
        HStack(spacing: 8) {
            if showsUnread {
                Link(destination: WidgetLaunch.unread.url) { UnreadBadge(count: snapshot.unreadCount, size: 34) }
                    .accessibilityLabel(Text("\(snapshot.unreadCount) unread messages"))
            }
            Link(destination: WidgetLaunch.chat.url) {
                Text(isRecording ? "Recording…" : "Message…")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .padding(.horizontal, 10)
                    .frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                    .modifier(SolidFill(color: .chatComposer, shape: Capsule()))
                    .contentShape(Capsule())
            }
            .accessibilityLabel(name.isEmpty ? Text("Write a message") : Text("Write to \(name)"))
            VoiceMessageTrigger(assistantName: name, isRecording: isRecording) {
                Image(systemName: isRecording ? "arrow.up" : "mic.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white)
                    .frame(width: 34, height: 34)
                    .modifier(SolidFill(color: isRecording ? .red : .chatOwn, shape: Circle()))
            }
        }
    }
}

struct UnreadBadge: View {
    let count: Int
    let size: CGFloat

    var body: some View {
        UnreadCount(count: count, size: size).modifier(SolidFill(color: .unreadRed, shape: Circle()))
    }
}

struct AssistantPicture: View {
    let name: String
    let avatar: UIImage?

    var body: some View {
        if let avatar {
            Image(uiImage: avatar)
                .resizable()
                .widgetAccentedRenderingModeIfAvailable()
                .scaledToFill()
        } else {
            ZStack {
                Circle().fill(.secondary.opacity(0.3))
                Text(name.prefix(1)).font(.caption2.weight(.bold))
            }
        }
    }
}

/// The chat's colors in light and dark mode. Keep in step with
/// components/ChatsView/ChatDV/EditorView/chatColors.js and, for the composer, GraySidebar (light) and
/// Grey100 (dark, as GraySidebar would vanish on the widget's black) in Themes/colorMode.js.
extension Color {
    static let chatAnswer = Color(light: 0xF2F7FF, dark: 0x1A2536)
    static let chatAnswerBorder = Color(light: 0xD3E3FB, dark: 0x2B405F)
    static let chatOwn = Color(light: 0x0C66FF, dark: 0x0A55D6)
    static let chatComposer = Color(light: 0xF5F5F5, dark: 0x1A202B)

    private init(light: Int, dark: Int) {
        self.init(uiColor: UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(
                red: CGFloat(value >> 16 & 0xFF) / 255, green: CGFloat(value >> 8 & 0xFF) / 255,
                blue: CGFloat(value & 0xFF) / 255, alpha: 1
            )
        })
    }
}
