import AppIntents
import WidgetKit

// MARK: - Which projects a widget shows

struct ProjectEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
    static let defaultQuery = ProjectQuery()

    let id: String
    let name: String

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct ProjectQuery: EntityQuery {
    /// From the last load of any widget: placing one loads the list.
    private var options: [ProjectEntity] {
        guard let data = WidgetStorage.defaults?.data(forKey: WidgetStorage.snapshot),
              let snapshot = try? JSONDecoder().decode(TasksSnapshot.self, from: data) else { return [] }
        return (snapshot.projectOptions ?? []).map { ProjectEntity(id: $0.id, name: $0.name) }
    }

    func suggestedEntities() async throws -> [ProjectEntity] {
        if options.isEmpty { _ = await WidgetLoader.load(projectIds: []) }
        return options
    }

    /// iOS drops a chosen project that is missing here. The filter must outlive a sign-out, which empties
    /// the list, so unknown ones stay.
    func entities(for identifiers: [String]) async throws -> [ProjectEntity] {
        let known = Dictionary(options.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return identifiers.map { known[$0] ?? ProjectEntity(id: $0, name: "–") }
    }
}

struct SelectProjectsIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Projects"
    static let description = IntentDescription("Limits the widget to some of your projects.")

    /// None: all of them.
    @Parameter(title: "Projects") var projects: [ProjectEntity]?

    var projectIds: [String] { (projects ?? []).map(\.id) }
}

// MARK: - Ticking a task

struct CompleteTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Complete task"
    static let isDiscoverable = false

    @Parameter(title: "Project") var projectId: String
    @Parameter(title: "Task") var taskId: String

    init() {}
    init(projectId: String, taskId: String) {
        self.projectId = projectId
        self.taskId = taskId
    }

    /// The widget loads again after this, whatever happened: a task that could not be completed is back then.
    func perform() async throws -> some IntentResult {
        let body = ["action": "completeTask", "projectId": projectId, "taskId": taskId]
        let answer = await WidgetAPI.post(.actions, body)
        if answer?.status != 200 { NSLog("Widget: task not completed, status %d", answer?.status ?? 0) }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
