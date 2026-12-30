import SwiftUI

// Compiled into the widget extension and the watch app.

/// A piece of a text, drawn by the watch like the app draws its tags.
struct WidgetTextPart: Codable, Hashable {
    let text: String
    /// mention, link, hashtag or file; nil for the words between them.
    let kind: String?
}

struct WidgetTask: Codable, Identifiable {
    let id: String
    let name: String
    /// The name with its mentions and links marked. nil: it has none.
    var nameParts: [WidgetTextPart]?
    /// Milliseconds since 1970; nil for tasks that are no meeting and for all-day events.
    let startsAt: Double?
    let isFocus: Bool
    /// Ticking it needs no further answer. The others are completed in the app.
    let canComplete: Bool?

    var startDate: Date? { startsAt.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

struct WidgetGoal: Codable {
    /// nil: the tasks without a goal.
    let name: String?
    let tasks: [WidgetTask]
}

struct WidgetSection: Codable {
    /// main, mention, suggested, workflow or calendar.
    let type: String
    let hasGoals: Bool
    let goals: [WidgetGoal]
}

struct WidgetProject: Codable {
    let id: String
    let name: String
    let color: String?
    let sections: [WidgetSection]
}

struct WidgetAssistant: Codable {
    let name: String
    let photoUrl: String?
}

struct WidgetMessage: Codable, Identifiable {
    let id: String
    let fromAssistant: Bool
    let text: String
    /// The text with its mentions and links marked. nil: it has none.
    var parts: [WidgetTextPart]?
    let createdAt: Double
    /// The assistant is still working on it, so there is no text yet.
    let pending: Bool

    var date: Date { Date(timeIntervalSince1970: createdAt / 1000) }
}

/// One of today's next meetings that can be joined.
struct WidgetMeeting: Codable, Identifiable {
    let id: String
    let title: String
    let startsAt: Double
    let endsAt: Double
    let joinUrl: String

    var start: Date { Date(timeIntervalSince1970: startsAt / 1000) }
    var end: Date { Date(timeIntervalSince1970: endsAt / 1000) }
}

struct WidgetProjectOption: Codable {
    let id: String
    let name: String
}

/// The answer of `iosWidgetTasks` (functions/IosWidget/iosWidget.js): the list of the task pill in
/// assistant mode, already grouped and in its order.
struct TasksSnapshot: Codable {
    let openToday: Int
    let projects: [WidgetProject]
    let assistant: WidgetAssistant?
    /// The latest messages of the chat with the assistant, oldest first.
    let messages: [WidgetMessage]?
    /// Unread messages in all followed chats, the red badge of the app. nil: not known.
    let unreadMessages: Int?
    let meetings: [WidgetMeeting]?
    /// Every project the widget can be limited to.
    let projectOptions: [WidgetProjectOption]?
    let dayEndsAt: Double
    let generatedAt: Double

    var unreadCount: Int { unreadMessages ?? 0 }
    var generatedDate: Date { Date(timeIntervalSince1970: generatedAt / 1000) }
    /// An answer is on its way. Not for long: one that never came must not use up the refreshes.
    var isAwaitingAnswer: Bool {
        guard let last = messages?.last else { return false }
        return (last.pending || !last.fromAssistant) && Date().timeIntervalSince(last.date) < 20 * 60
    }
    var dayEnd: Date { Date(timeIntervalSince1970: dayEndsAt / 1000) }

    func nextMeeting(at date: Date) -> WidgetMeeting? { meetings?.first { $0.end > date } }
}

// MARK: - Unread messages

/// Takes the place of the assistant's picture while there are unread messages. Written like in the app's
/// AmountTag.js; the caller draws the red circle, as a widget cannot always fill it.
struct UnreadCount: View {
    let count: Int
    let size: CGFloat

    var body: some View {
        Text(verbatim: count < 100 ? "\(count)" : "+99")
            .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
            .minimumScaleFactor(0.5)
            .lineLimit(1)
            .foregroundStyle(.white)
            .padding(.horizontal, size * 0.1)
            .frame(width: size, height: size)
    }
}

// MARK: - Colors

extension Color {
    /// Themes/Colors.js UtilityRed200, the red of the app's unread badges.
    static let unreadRed = Color(red: 0xE0 / 255, green: 0, blue: 0)
    /// Themes/Colors.js Primary100.
    static let alldoneBlue = Color(red: 0, green: 127 / 255, blue: 1)

    init?(hex: String?) {
        guard let hex, hex.hasPrefix("#"), hex.count == 7, let value = Int(hex.dropFirst(), radix: 16) else { return nil }
        self.init(
            red: Double(value >> 16 & 0xFF) / 255,
            green: Double(value >> 8 & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }
}
