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
                // Not beside the other alert below: of two on one view only one shows.
                .modifier(CallAlert(chat: chat, isInFront: !isChatShown))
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
            assistant: assistant, unreadCount: unreadCount, recorder: recorder, outbox: outbox, chat: chat,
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

/// Why the assistant could not be called. On both screens that can call, because an alert of the lower one does
/// not show over the open chat.
struct CallAlert: ViewModifier {
    @Bindable var chat: ChatModel
    let isInFront: Bool

    func body(content: Content) -> some View {
        content.alert(item: isInFront ? $chat.callRefusal : .constant(nil)) { refusal in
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

    private var focus: (project: WidgetProject, item: TaskItem)? {
        projects.lazy.compactMap { project in
            project.items.first(where: \.task.isFocus).map { (project, $0) }
        }.first
    }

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
            if let focus {
                Section("Focus") {
                    TaskRow(item: focus.item, project: focus.project, model: model)
                        .listRowBackground(RoundedRectangle(cornerRadius: 14).fill(Color.alldoneBlue.opacity(0.35)))
                }
            }
            ForEach(projects, id: \.id) { project in
                let items = project.items.filter { !$0.task.isFocus }
                if !items.isEmpty {
                    Section {
                        ForEach(items) { TaskRow(item: $0, project: project, model: model) }
                    } header: {
                        HStack(spacing: 5) {
                            Circle().fill(Color(hex: project.color) ?? .secondary).frame(width: 8, height: 8)
                            Text(verbatim: project.name).lineLimit(1)
                        }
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

private struct TaskRow: View {
    let item: TaskItem
    let project: WidgetProject
    let model: TodayModel

    var body: some View {
        HStack(spacing: 8) {
            Button {
                Task { await model.complete(item.task, in: project) }
            } label: {
                // Dashed: completed on the iPhone.
                Image(systemName: item.task.canComplete == true ? "circle" : "circle.dashed")
                    .font(.title3)
                    .foregroundStyle(Color(hex: project.color) ?? .secondary)
                    // The whole left end of the row, not just the thin ring.
                    .frame(minWidth: 32, minHeight: 36)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Complete \(item.task.name)"))
            VStack(alignment: .leading, spacing: 2) {
                Text(tagged: item.task.nameParts, or: item.task.name).font(.body).lineLimit(4)
                if let start = item.task.startDate {
                    Text(start, style: .time).font(.footnote).foregroundStyle(.secondary)
                } else if let label = item.label {
                    label.font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 4)
    }
}

/// A task with what the app shows as headings above it: its goal, or the kind of its section.
private struct TaskItem: Identifiable {
    let task: WidgetTask
    let label: Text?
    var id: String { task.id }
}

private extension WidgetProject {
    var items: [TaskItem] {
        sections.flatMap { section in
            section.goals.flatMap { goal in
                goal.tasks.map { TaskItem(task: $0, label: goal.name.map { Text(verbatim: $0) } ?? section.label) }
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
