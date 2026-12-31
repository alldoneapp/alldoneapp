import AppIntents
import SwiftUI
import WidgetKit

struct TasksWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TasksEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { Color(.systemBackground) }
            .widgetURL(WidgetLaunch.today.url)
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .accessoryInline, .accessoryCircular, .accessoryRectangular:
            AccessoryView(entry: entry, family: family)
        default:
            switch entry.state {
            case let .tasks(snapshot, isStale):
                HomeScreenView(
                    snapshot: snapshot, isStale: isStale, date: entry.date, avatar: entry.avatar,
                    isRecording: entry.isRecording, isMeetingRecorded: entry.isMeetingRecorded, family: family
                )
            case .signedOut:
                MessageView(symbol: "person.crop.circle.badge.questionmark", text: "Open Alldone and sign in to see your tasks.")
            case .unavailable:
                MessageView(symbol: "wifi.slash", text: "Your tasks could not be loaded.")
            }
        }
    }
}

// MARK: - Home Screen

private struct HomeScreenView: View {
    let snapshot: TasksSnapshot
    let isStale: Bool
    let date: Date
    let avatar: UIImage?
    let isRecording: Bool
    let isMeetingRecorded: Bool
    let family: WidgetFamily

    /// The tall widget of the iPhone Duo.
    private var isPortrait: Bool {
        if #available(iOS 27.0, *) { return family == .systemExtraLargePortrait }
        return false
    }

    /// Where there is little room, a meeting shows up only when it is close.
    private var meeting: WidgetMeeting? {
        guard let meeting = snapshot.nextMeeting(at: date) else { return nil }
        let isRoomy = isPortrait || family == .systemExtraLarge
        return isRoomy || meeting.start <= date.addingTimeInterval(WidgetLoader.meetingNotice) ? meeting : nil
    }

    /// The large widget has to save elsewhere when a meeting shows up.
    private var isTight: Bool { family == .systemLarge && meeting != nil }

    var body: some View {
        switch family {
        case .systemSmall:
            CountColumn(snapshot: snapshot, isStale: isStale, avatar: avatar, isMeetingRecorded: isMeetingRecorded)
        case .systemMedium:
            HStack(spacing: 14) {
                CountColumn(snapshot: snapshot, isStale: isStale, avatar: avatar, isMeetingRecorded: isMeetingRecorded)
                    .frame(width: 104)
                VStack(spacing: 6) {
                    if let meeting { MeetingRow(meeting: meeting, isCompact: true) }
                    TaskList(snapshot: snapshot, columnCount: 1, isCompact: true)
                }
            }
        default:
            VStack(spacing: 10) {
                HeaderRow(
                    snapshot: snapshot, isStale: isStale, isTight: isTight, isMeetingRecorded: isMeetingRecorded
                )
                if let meeting { MeetingRow(meeting: meeting, isCompact: false) }
                TaskList(snapshot: snapshot, columnCount: family == .systemExtraLarge ? 2 : 1, isCompact: false)
                    .frame(maxHeight: .infinity)
                ChatPanel(
                    snapshot: snapshot, avatar: avatar,
                    messageCount: isPortrait ? 2 : 1, lineLimit: isPortrait ? 4 : isTight ? 1 : 2, isRecording: isRecording
                )
                // The list takes what the chat leaves.
                .layoutPriority(1)
            }
        }
    }
}

/// The small widget, and the left side of the medium one.
private struct CountColumn: View {
    let snapshot: TasksSnapshot
    let isStale: Bool
    let avatar: UIImage?
    let isMeetingRecorded: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CountText(count: snapshot.openToday, size: 46)
            HStack(alignment: .top, spacing: 5) {
                Logo(size: 15).padding(.top, 2)
                CountCaption(snapshot: snapshot, isStale: isStale)
            }
            Spacer(minLength: 8)
            if #available(iOS 26.0, *) {
                HStack(spacing: 0) {
                    OpenChatButton(snapshot: snapshot, avatar: avatar, size: 32)
                    Spacer(minLength: 4)
                    MeetingRecordingButton(isRecording: isMeetingRecorded, size: 32)
                    Spacer(minLength: 4)
                    AddTaskButton(size: 32)
                }
            } else {
                HStack(spacing: 0) {
                    OpenChatButton(snapshot: snapshot, avatar: avatar, size: 36)
                    Spacer(minLength: 8)
                    AddTaskButton(size: 36)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct HeaderRow: View {
    let snapshot: TasksSnapshot
    let isStale: Bool
    let isTight: Bool
    let isMeetingRecorded: Bool

    var body: some View {
        HStack(spacing: 10) {
            Logo(size: 26)
            CountText(count: snapshot.openToday, size: isTight ? 28 : 38)
            CountCaption(snapshot: snapshot, isStale: isStale)
            Spacer(minLength: 8)
            if #available(iOS 26.0, *) { MeetingRecordingButton(isRecording: isMeetingRecorded, size: 34) }
            AddTaskButton(size: 34)
        }
    }
}

/// The app's round "+" (FloatingAddTaskButton.js).
private struct AddTaskButton: View {
    let size: CGFloat

    var body: some View {
        Button(intent: AddTaskIntent()) {
            Image(systemName: "plus")
                .font(.system(size: size * 0.5, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .modifier(SolidFill(color: .alldoneBlue, shape: Circle()))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text("Add task"))
    }
}

/// The "logo" glyph of the app's icon font (assets/fonts/alldone.ttf) as a vector.
private struct Logo: View {
    let size: CGFloat

    var body: some View {
        Image("AlldoneLogo")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .foregroundStyle(Color.alldoneBlue)
            .widgetAccentable()
            .accessibilityHidden(true)
    }
}

private struct CountText: View {
    let count: Int
    let size: CGFloat

    var body: some View {
        Text(count, format: .number)
            .font(.system(size: size, weight: .bold, design: .rounded))
            .contentTransition(.numericText(value: Double(count)))
            .minimumScaleFactor(0.5)
            .lineLimit(1)
            .widgetAccentable()
            .accessibilityHidden(true)
    }
}

private struct CountCaption: View {
    let snapshot: TasksSnapshot
    let isStale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("open today")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
                .accessibilityLabel(Text("\(snapshot.openToday) open today"))
            if isStale {
                Text("As of \(snapshot.generatedDate.formatted(.dateTime.hour().minute()))")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }
}

/// The assistant's picture, which opens the chat. An intent, as the small widget has no links.
/// Unread messages show as a red number instead, which opens the chat with only those (AT-3451).
private struct OpenChatButton: View {
    let snapshot: TasksSnapshot
    let avatar: UIImage?
    let size: CGFloat

    private var name: String { snapshot.assistant?.name ?? "" }

    var body: some View {
        Button(intent: OpenChatIntent(unreadOnly: snapshot.unreadCount > 0)) {
            Group {
                if snapshot.unreadCount > 0 {
                    UnreadBadge(count: snapshot.unreadCount, size: size)
                } else if name.isEmpty {
                    Image(systemName: "bubble.left.fill")
                        .font(.system(size: size * 0.42, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .modifier(SolidFill(color: .chatOwn, shape: Circle()))
                } else {
                    AssistantPicture(name: name, avatar: avatar)
                }
            }
            .frame(width: size, height: size)
            .clipShape(Circle())
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(
            snapshot.unreadCount > 0 ? Text("\(snapshot.unreadCount) unread messages")
                : name.isEmpty ? Text("Write a message") : Text("Write to \(name)")
        )
    }
}

extension Image {
    /// Keeps the photo a photo on a tinted Home Screen.
    @ViewBuilder func widgetAccentedRenderingModeIfAvailable() -> some View {
        if #available(iOS 18.0, *) {
            widgetAccentedRenderingMode(.fullColor)
        } else {
            self
        }
    }
}

private struct TaskList: View {
    let snapshot: TasksSnapshot
    let columnCount: Int
    let isCompact: Bool

    @ScaledMetric(relativeTo: .subheadline) private var taskHeight: CGFloat = 25
    @ScaledMetric(relativeTo: .footnote) private var projectHeight: CGFloat = 24
    @ScaledMetric(relativeTo: .caption) private var headerHeight: CGFloat = 19
    @ScaledMetric(relativeTo: .caption) private var footerHeight: CGFloat = 18

    /// The medium widget has lower rows, so that a goal's own row costs as few tasks as possible (AT-3409). It does
    /// not count the hidden tasks, as the number beside the list says enough; that height goes between the rows.
    private var metrics: TaskListLayout.Metrics {
        .init(
            task: isCompact ? taskHeight - 2 : taskHeight,
            projectHeader: isCompact ? headerHeight : projectHeight,
            sectionHeader: headerHeight,
            goalHeader: isCompact ? headerHeight - 3 : headerHeight,
            footer: isCompact ? nil : footerHeight,
            spacing: isCompact ? 3 : 0,
            maxSpacing: isCompact ? 9 : 6,
            projectGap: isCompact ? 0 : 14,
            gap: isCompact ? 0 : 6
        )
    }

    var body: some View {
        if snapshot.openToday == 0, snapshot.projects.isEmpty {
            VStack(spacing: 6) {
                Image(systemName: "checkmark.circle")
                    .font(.title)
                    .foregroundStyle(Color.alldoneBlue)
                    .widgetAccentable()
                Text("All done for today")
                    .font(.subheadline.weight(.medium))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            GeometryReader { geometry in
                let layout = TaskListLayout(
                    snapshot: snapshot, height: geometry.size.height, columnCount: columnCount,
                    isCompact: isCompact, metrics: metrics
                )
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .top, spacing: 20) {
                        ForEach(Array(layout.columns.enumerated()), id: \.offset) { _, blocks in
                            column(blocks, metrics: layout.metrics).frame(maxWidth: .infinity, alignment: .top)
                        }
                        // One filled column keeps its half of the width.
                        if layout.columns.count < columnCount { Color.clear.frame(maxWidth: .infinity, maxHeight: 0) }
                    }
                    if layout.hidden > 0, metrics.footer != nil {
                        Text("\(layout.hidden) more")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(height: footerHeight, alignment: .bottomLeading)
                            .padding(.leading, layout.columns.isEmpty ? 0 : TaskRow.titleInset)
                    }
                }
            }
        }
    }

    private func column(_ blocks: [TaskListBlock], metrics: TaskListLayout.Metrics) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(blocks.enumerated()), id: \.element.id) { index, block in
                view(for: block, metrics: metrics)
                    .padding(.top, TaskListLayout.gap(above: block, isFirst: index == 0, metrics: metrics))
            }
        }
    }

    @ViewBuilder private func view(for block: TaskListBlock, metrics: TaskListLayout.Metrics) -> some View {
        switch block.content {
        case let .project(project, section):
            ProjectHeader(project: project, section: section, isCompact: isCompact).frame(height: metrics.projectHeader)
        case let .section(type, color):
            GroupTitle(content: .section(type), projectColor: color, showsPercent: false)
                .frame(height: metrics.sectionHeader)
        case let .groupHeader(header, color):
            GroupTitle(content: .group(header), projectColor: color, showsPercent: !isCompact)
                .frame(height: metrics.goalHeader)
        case let .tasks(group):
            TaskGroupView(group: group, metrics: metrics)
        }
    }
}

private func sectionTitle(_ type: String) -> LocalizedStringKey {
    switch type {
    case "mention": return "Mentioned"
    case "suggested": return "Suggested"
    case "workflow": return "Workflow"
    default: return "Calendar"
    }
}

/// The project's strip, in its colour as in the app.
private struct ProjectHeader: View {
    @Environment(\.colorScheme) private var colorScheme
    let project: WidgetProject
    let section: String?
    let isCompact: Bool

    private var color: Color { Color(hex: project.color) ?? .secondary }

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(color)
                .frame(width: 9, height: 9)
                .frame(width: 16)
                .widgetAccentable()
            Text(project.name)
                .font((isCompact ? Font.caption : .footnote).weight(.bold))
                .foregroundStyle(.primary)
                .layoutPriority(1)
            if let section {
                Text(sectionTitle(section)).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .lineLimit(1)
        .privacySensitive()
        .frame(maxHeight: .infinity)
        .background {
            // Reaches past the dot, so that the dot stays in line with the checkboxes.
            Color.clear
                .modifier(SolidFill(
                    color: color.opacity(colorScheme == .dark ? 0.32 : 0.16),
                    shape: RoundedRectangle(cornerRadius: 7, style: .continuous)
                ))
                .padding(.horizontal, -TaskRow.focusOutset)
        }
    }
}

/// The tasks below one heading.
private struct TaskGroupView: View {
    let group: TaskGroup
    let metrics: TaskListLayout.Metrics

    var body: some View {
        VStack(spacing: 0) {
            // A task id is unique in its project only, and a group belongs to one project.
            ForEach(group.tasks) { task in
                TaskRow(task: task, projectId: group.projectId).frame(height: metrics.task + metrics.spacing)
            }
        }
        // The rows share the spacing between them, so that taps leave no gaps; outside it is not theirs.
        .padding(.vertical, -metrics.spacing / 2)
    }
}

/// The quiet heading of the app's flat list (FlatHeading.js): small, in the project's colour, a goal with its
/// progress as a ring, "General tasks" with an icon in its place, a section with its name only.
private struct GroupTitle: View {
    enum Content {
        case group(TaskGroup.Header)
        case section(String)
    }

    @Environment(\.colorScheme) private var colorScheme
    let content: Content
    let projectColor: String?
    /// The medium widget has no room for the number behind a goal.
    let showsPercent: Bool

    private var color: Color { .projectText(projectColor, dark: colorScheme == .dark) }

    var body: some View {
        HStack(spacing: 6) {
            switch content {
            case let .group(.goal(name, progress)):
                GoalRing(progress: progress ?? 0, color: color, size: 12).frame(width: 16).widgetAccentable()
                Text(name).foregroundStyle(color).privacySensitive()
                if showsPercent, let progress, progress > 0 {
                    Text(Double(progress) / 100, format: .percent).foregroundStyle(.secondary).layoutPriority(1)
                }
            case .group(.generalTasks):
                Image(systemName: "list.bullet").foregroundStyle(color).frame(width: 16)
                Text("General tasks").foregroundStyle(color)
            case let .section(type):
                Text(sectionTitle(type)).foregroundStyle(color)
            }
        }
        .font(.caption)
        .lineLimit(1)
        .accessibilityElement(children: .combine)
    }
}

private struct TaskRow: View {
    static let titleInset: CGFloat = 22
    static let focusOutset: CGFloat = 5

    let task: WidgetTask
    let projectId: String

    var body: some View {
        HStack(spacing: 0) {
            if task.canComplete == true {
                Toggle(isOn: false, intent: CompleteTaskIntent(projectId: projectId, taskId: task.id)) {
                    Text("Complete \(task.name)")
                }
                .toggleStyle(TaskCheckbox())
                .frame(width: Self.titleInset)
            }
            Link(destination: WidgetLaunch.task(projectId: projectId, taskId: task.id).url) {
                HStack(spacing: 6) {
                    // Ticking these asks something, which the app does.
                    if task.canComplete != true {
                        Image(systemName: task.startsAt == nil ? "arrow.up.forward.square" : "calendar")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .frame(width: 16)
                    }
                    if let start = task.startDate {
                        Text(start, format: .dateTime.hour().minute())
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    Text(task.name)
                        .font(.subheadline)
                        .foregroundStyle(.primary)
                    Spacer(minLength: 0)
                }
                .lineLimit(1)
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .accessibilityValue(task.isFocus ? Text("Focus") : Text(verbatim: ""))
        }
        .privacySensitive()
        // Around the whole task, as in the app's task list (`focusOutline` in flatList.js, AT-3449).
        .overlay {
            if task.isFocus {
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .strokeBorder(Color.alldoneBlue, lineWidth: 1.5)
                    .widgetAccentable()
                    .padding(.horizontal, -Self.focusOutset)
                    .allowsHitTesting(false)
            }
        }
    }
}

/// Shows the tick at once, while the server still works.
private struct TaskCheckbox: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
            .font(.footnote)
            .foregroundStyle(configuration.isOn ? Color.alldoneBlue : .secondary)
            .frame(width: 16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .contentShape(Rectangle())
    }
}

/// The next meeting, with the way into it.
private struct MeetingRow: View {
    let meeting: WidgetMeeting
    let isCompact: Bool

    var body: some View {
        HStack(spacing: 6) {
            if !isCompact {
                Image(systemName: "video.fill")
                    .font(.caption)
                    .foregroundStyle(Color.alldoneBlue)
                    .frame(width: 16)
                    .widgetAccentable()
            }
            Text(meeting.start, format: .dateTime.hour().minute())
                .font(.caption.weight(.semibold).monospacedDigit())
            Text(meeting.title)
                .font(.footnote)
                .privacySensitive()
                .frame(maxWidth: .infinity, alignment: .leading)
            if let url = URL(string: meeting.joinUrl) {
                Link(destination: WidgetLaunch.join(url).url) {
                    Group {
                        if isCompact { Image(systemName: "video.fill") } else { Text("Join").fixedSize() }
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 10)
                    .frame(minHeight: 24)
                    .modifier(SolidFill(color: .chatOwn, shape: Capsule()))
                }
                .accessibilityLabel(Text("Join \(meeting.title)"))
            }
        }
        .lineLimit(1)
        .padding(.leading, isCompact ? 10 : 6)
        .padding(.trailing, 4)
        .padding(.vertical, 4)
        .modifier(SolidFill(color: .chatAnswer, shape: RoundedRectangle(cornerRadius: 14, style: .continuous)))
    }
}

struct MessageView: View {
    let symbol: String
    let text: LocalizedStringKey

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.title2)
                .foregroundStyle(Color.alldoneBlue)
                .widgetAccentable()
            Text(text)
                .font(.footnote)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Lock Screen

private struct AccessoryView: View {
    let entry: TasksEntry
    let family: WidgetFamily

    private var snapshot: TasksSnapshot? {
        if case let .tasks(snapshot, _) = entry.state { return snapshot }
        return nil
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            if let snapshot {
                Label("\(snapshot.openToday) open today", systemImage: "checkmark.circle")
            } else {
                Text(verbatim: "Alldone")
            }
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: -1) {
                    Image(systemName: "checkmark").font(.caption2.weight(.bold))
                    Text(snapshot.map { $0.openToday.formatted() } ?? "–")
                        .font(.system(.title2, design: .rounded).weight(.bold))
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                }
                .padding(4)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(snapshot.map { Text("\($0.openToday) open today") } ?? Text(verbatim: "Alldone"))
        default:
            VStack(alignment: .leading, spacing: 1) {
                if let snapshot {
                    Text("\(snapshot.openToday) open today")
                        .font(.headline)
                        .widgetAccentable()
                    ForEach(Array(snapshot.firstTasks.prefix(2).enumerated()), id: \.offset) { _, task in
                        Text(task.name).font(.caption).privacySensitive()
                    }
                } else {
                    Text(verbatim: "Alldone").font(.headline).widgetAccentable()
                    Text("Open the app to load your tasks.").font(.caption)
                }
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private extension TasksSnapshot {
    /// From the focus task on, as in the list.
    var firstTasks: ArraySlice<WidgetTask> {
        let tasks = projects.flatMap(\.sections).flatMap(\.goals).flatMap(\.tasks)
        return tasks[(tasks.firstIndex(where: \.isFocus) ?? 0)...]
    }
}
