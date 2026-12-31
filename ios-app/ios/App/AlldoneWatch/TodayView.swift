import SwiftUI

struct TodayView: View {
    @Bindable var model: TodayModel
    let recorder: MeetingRecorder
    let outbox: Outbox
    let chat: ChatModel
    @State private var isMeetingShown = false
    @State private var isChatShown = false

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(title)
                .navigationDestination(isPresented: $isChatShown) { ChatView(model: chat, outbox: outbox) }
        }
        // Messages may have come or been read meanwhile.
        .onChange(of: isChatShown) { _, isShown in
            if !isShown { Task { await model.refresh() } }
        }
        .sheet(isPresented: $isMeetingShown) { MeetingView(recorder: recorder) }
        .alert(item: $model.notice) { notice in
            switch notice {
            case .notCompleted:
                Alert(title: Text("The task was not completed."), message: Text("Check your connection and try again."))
            case .completeOnPhone:
                Alert(title: Text("Complete this task in Alldone on your iPhone."))
            }
        }
    }

    /// With the number of open tasks, which so needs no row of its own.
    private var title: Text {
        if case let .tasks(snapshot, _) = model.state, snapshot.openToday > 0 {
            return Text("\(snapshot.openToday) today")
        }
        return Text("Today")
    }

    /// Also without the tasks: a meeting does not wait for the network.
    private var actions: QuickActions {
        var assistant = chat.assistant
        var unreadCount = 0
        if case let .tasks(snapshot, _) = model.state {
            assistant = snapshot.assistant
            unreadCount = snapshot.unreadCount
        }
        return QuickActions(
            assistant: assistant, unreadCount: unreadCount, recorder: recorder, outbox: outbox,
            isChatShown: $isChatShown, isMeetingShown: $isMeetingShown
        )
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            VStack {
                Spacer()
                ProgressView()
                Spacer()
                actions.padding(.horizontal)
            }
        case let .tasks(snapshot, isStale):
            TaskList(
                snapshot: snapshot, isStale: isStale, waitingCount: recorder.waitingCount,
                outbox: outbox, actions: actions, model: model
            )
        case .signedOut:
            MessageView(
                symbol: "iphone", text: "Open Alldone on your iPhone and sign in to see your tasks here.",
                // Without an account there is nobody whose meeting it would be. One that runs can always be ended.
                actions: recorder.isActive ? actions : nil, model: model
            )
        case .unavailable:
            MessageView(
                symbol: "wifi.exclamationmark", text: "Your tasks could not be loaded.", actions: actions, model: model
            )
        }
    }
}

private struct MessageView: View {
    let symbol: String
    let text: LocalizedStringKey
    let actions: QuickActions?
    let model: TodayModel

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                actions
                Image(systemName: symbol).font(.title2).foregroundStyle(Color.alldoneBlue)
                Text(text).font(.footnote).multilineTextAlignment(.center)
                Button("Try again") { Task { await model.refresh() } }
            }
            .padding(.horizontal)
        }
    }
}

private struct TaskList: View {
    let snapshot: TasksSnapshot
    let isStale: Bool
    /// Recorded meetings that have not reached the iPhone.
    let waitingCount: Int
    let outbox: Outbox
    let actions: QuickActions
    let model: TodayModel

    /// Added here, and not yet known to the server.
    private var waitingTasks: [Outbox.Item] { outbox.waiting(.task) }
    private var projects: [WidgetProject] { snapshot.projects.filter { !$0.allTasks.isEmpty } }

    /// The server leaves out the end of a long list.
    private var hiddenCount: Int { max(0, snapshot.openToday - projects.reduce(0) { $0 + $1.allTasks.count }) }

    var body: some View {
        List {
            actions
                .listRowInsets(EdgeInsets(top: 0, leading: 8, bottom: 4, trailing: 8))
                .listRowBackground(Color.clear)
            if projects.isEmpty && hiddenCount == 0 && waitingTasks.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill").font(.largeTitle).foregroundStyle(Color.alldoneBlue)
                    Text("All done for today").multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }
            ForEach(waitingTasks) { task in
                VStack(alignment: .leading, spacing: 4) {
                    Label { Text(verbatim: task.text).lineLimit(4) } icon: { Image(systemName: "arrow.up.circle") }
                        .foregroundStyle(.secondary)
                    if task.isRefused == true { NotSentButton(item: task, outbox: outbox) }
                }
            }
            if waitingCount > 0 {
                Text("\(waitingCount) recordings waiting for your iPhone").modifier(NoteRow())
            }
            ForEach(projects, id: \.id) { project in
                ProjectStrip(project: project)
                ForEach(project.groups) { group in
                    ForEach(group.headings) { GroupHeading(heading: $0, projectColor: project.color) }
                    ForEach(group.tasks) { task in
                        TaskRow(task: task, project: project, model: model)
                            .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                            .listRowBackground(FocusOutline(isShown: task.isFocus))
                    }
                }
            }
            if hiddenCount > 0 {
                Text("\(hiddenCount) more").modifier(NoteRow())
            }
            if isStale {
                Text("As of \(generatedAt)").modifier(NoteRow())
            }
        }
        // Only the notes are lower than a usual row; the tasks set their own height.
        .environment(\.defaultMinListRowHeight, 10)
        .refreshable { await model.refresh() }
        .animation(.default, value: projects.flatMap { project in project.allTasks.map { project.id + $0.id } })
    }

    private var generatedAt: String {
        let date = snapshot.generatedDate
        return date.formatted(date: Calendar.current.isDateInToday(date) ? .omitted : .abbreviated, time: .shortened)
    }
}

/// A line of small print between the tasks.
private struct NoteRow: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.footnote).foregroundStyle(.secondary)
            .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
            .listRowBackground(Color.clear)
    }
}

/// The project's strip, in its colour as in the app. The most distance is above it, less above a goal, the least
/// above a task.
private struct ProjectStrip: View {
    let project: WidgetProject

    private var color: Color { Color(hex: project.color) ?? .secondary }

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(verbatim: project.name).font(.footnote.weight(.semibold)).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(color.opacity(0.3), in: RoundedRectangle(cornerRadius: 9))
        .accessibilityAddTraits(.isHeader)
        .listRowInsets(EdgeInsets(top: 18, leading: 4, bottom: 0, trailing: 4))
        .listRowBackground(Color.clear)
    }
}

/// The quiet heading of the app's flat list (FlatHeading.js), as in the widget.
private struct GroupHeading: View {
    let heading: TaskHeading
    let projectColor: String?
    @ScaledMetric(relativeTo: .footnote) private var ringSize: CGFloat = 13
    @ScaledMetric(relativeTo: .footnote) private var iconWidth: CGFloat = 16

    private var color: Color { .projectText(projectColor, dark: true) }

    var body: some View {
        HStack(spacing: 6) {
            switch heading {
            case let .goal(name, progress):
                GoalRing(progress: progress ?? 0, color: color, size: ringSize).frame(width: iconWidth)
                Text(verbatim: name).foregroundStyle(color)
                if let progress, progress > 0 {
                    Text(Double(progress) / 100, format: .percent).foregroundStyle(.secondary).layoutPriority(1)
                }
            case .generalTasks:
                Image(systemName: "list.bullet").foregroundStyle(color).frame(width: iconWidth)
                Text("General tasks").foregroundStyle(color)
            case let .section(section):
                section.label.foregroundStyle(color)
            }
        }
        .font(.footnote)
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .listRowInsets(EdgeInsets(top: 10, leading: 14, bottom: 0, trailing: 8))
        .listRowBackground(Color.clear)
    }
}

/// The focus task keeps its place in the list and has the outline of the app's task list.
private struct FocusOutline: View {
    let isShown: Bool

    var body: some View {
        if isShown {
            RoundedRectangle(cornerRadius: 14).strokeBorder(Color.alldoneBlue, lineWidth: 2)
        } else {
            Color.clear
        }
    }
}

private struct TaskRow: View {
    let task: WidgetTask
    let project: WidgetProject
    let model: TodayModel

    var body: some View {
        HStack(spacing: 8) {
            Button {
                Task { await model.complete(task, in: project) }
            } label: {
                // Dashed: completed on the iPhone.
                Image(systemName: task.canComplete == true ? "circle" : "circle.dashed")
                    .font(.title3)
                    .foregroundStyle(Color(hex: project.color) ?? .secondary)
                    // The whole left end of the row, not just the thin ring.
                    .frame(minWidth: 32, minHeight: 36)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Complete \(task.name)"))
            VStack(alignment: .leading, spacing: 2) {
                Text(tagged: task.nameParts, or: task.name).font(.body).lineLimit(4)
                    .accessibilityValue(task.isFocus ? Text("Focus") : Text(verbatim: ""))
                if let start = task.startDate {
                    Text(start, style: .time).font(.footnote).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 4)
    }
}

private enum TaskHeading: Identifiable {
    case goal(String, progress: Int?)
    case generalTasks
    case section(WidgetSection)

    var id: String {
        switch self {
        case .goal: "goal"
        case .generalTasks: "general"
        case .section: "section"
        }
    }
}

/// The tasks of one goal, or the ones without a goal, with the headings above them.
private struct TaskHeadingGroup: Identifiable {
    let id: String
    let headings: [TaskHeading]
    let tasks: [WidgetTask]
}

private extension WidgetProject {
    /// As in the app: the main section has no title, and general tasks only have one beside goals.
    var groups: [TaskHeadingGroup] {
        sections.enumerated().flatMap { sectionIndex, section in
            var isFirst = true
            return section.goals.enumerated().compactMap { goalIndex, goal -> TaskHeadingGroup? in
                if goal.tasks.isEmpty { return nil }
                var headings: [TaskHeading] = []
                if isFirst, section.label != nil { headings.append(.section(section)) }
                isFirst = false
                if let name = goal.name {
                    headings.append(.goal(name, progress: goal.progress))
                } else if section.hasGoals {
                    headings.append(.generalTasks)
                }
                return TaskHeadingGroup(id: "\(id)-\(sectionIndex)-\(goalIndex)", headings: headings, tasks: goal.tasks)
            }
        }
    }
}

private extension WidgetSection {
    var label: Text? {
        switch type {
        case "mention": Text("Mentioned")
        case "suggested": Text("Suggested")
        case "workflow": Text("Workflow")
        case "calendar": Text("Calendar")
        default: nil
        }
    }
}
