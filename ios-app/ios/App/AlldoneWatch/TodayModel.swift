import Foundation
import Observation
import WatchKit

@MainActor
@Observable
final class TodayModel {
    enum State {
        case loading
        /// `isStale`: the last load failed, so the view says when the tasks are from.
        case tasks(TasksSnapshot, isStale: Bool)
        case signedOut
        case unavailable
    }

    enum Notice: Identifiable {
        case notCompleted
        /// Completing it asks something, or moves it on in a workflow.
        case completeOnPhone

        var id: Self { self }
    }

    var notice: Notice?

    /// The tasks without the ones being completed: a ticked task is gone at once.
    var state: State {
        guard case let .tasks(snapshot, isStale) = loaded else { return loaded }
        return .tasks(completing.reduce(snapshot) { $0.removing($1) }, isStale: isStale)
    }

    private var loaded: State = .loading
    private var completing: Set<TaskKey> = []
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private let phone: PhoneLink

    private static let snapshotKey = "watch.snapshot"

    /// `onAccountChange`: another account, another token, or signed out.
    init(phone: PhoneLink, onAccountChange: @escaping () -> Void) {
        self.phone = phone
        if let data = UserDefaults.standard.data(forKey: Self.snapshotKey), phone.credential != nil,
           let snapshot = try? JSONDecoder().decode(TasksSnapshot.self, from: data) {
            loaded = .tasks(snapshot, isStale: false)
        }
        phone.onChange = { [weak self] in
            guard let self else { return }
            // Never show the previous account's tasks under the new one.
            save(nil)
            loaded = .loading
            onAccountChange()
            Task { await self.refresh() }
        }
        phone.activate()
    }

    func refresh() async {
        // An answer that is older than a tick or a new account is not shown.
        generation += 1
        let current = generation
        guard let credential = phone.credential else {
            loaded = .signedOut
            phone.requestCredential()
            return
        }
        // The meetings are not shown here, and the chat has a view of its own (ChatModel).
        let answer = await post(.tasks, ["tasksOnly": true], credential)
        guard current == generation, credential == phone.credential else { return }
        if answer?.status == 401 { return phone.refuse(credential) }
        if let answer, answer.status == 200,
           let snapshot = try? JSONDecoder().decode(TasksSnapshot.self, from: answer.data) {
            save(snapshot)
            loaded = .tasks(snapshot, isStale: false)
        } else if case let .tasks(snapshot, _) = loaded {
            loaded = .tasks(snapshot, isStale: true)
        } else {
            loaded = .unavailable
        }
    }

    func complete(_ task: WidgetTask, in project: WidgetProject) async {
        guard task.canComplete == true else {
            notice = .completeOnPhone
            return
        }
        let key = TaskKey(projectId: project.id, taskId: task.id)
        guard let credential = phone.credential, completing.insert(key).inserted else { return }
        let body = ["action": "completeTask", "projectId": project.id, "taskId": task.id]
        let answer = await post(.actions, body, credential)
        // Signed out or another account meanwhile.
        guard credential == phone.credential else {
            completing.remove(key)
            return
        }
        switch answer?.status {
        case 200:
            WKInterfaceDevice.current().play(.success)
            if case let .tasks(snapshot, isStale) = loaded {
                let remaining = snapshot.removing(key)
                save(remaining)
                loaded = .tasks(remaining, isStale: isStale)
            }
        case 401:
            completing.remove(key)
            return phone.refuse(credential)
        case 404:
            // Deleted or completed elsewhere; the reload shows it.
            break
        case 409:
            fail(.completeOnPhone)
        default:
            fail(.notCompleted)
        }
        completing.remove(key)
        await refresh()
    }

    private func fail(_ notice: Notice) {
        WKInterfaceDevice.current().play(.failure)
        self.notice = notice
    }

    private func post(
        _ function: WidgetEndpoint.Function, _ body: [String: Any], _ credential: WatchHandover.Credential
    ) async -> (status: Int, data: Data)? {
        guard let endpoint = URL(string: credential.endpointUrl) else { return nil }
        return await WidgetEndpoint.post(function, body, token: credential.token, endpoint: endpoint)
    }

    /// For a start without a connection.
    private func save(_ snapshot: TasksSnapshot?) {
        UserDefaults.standard.set(snapshot.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.snapshotKey)
    }
}

struct TaskKey: Hashable {
    let projectId: String
    let taskId: String
}

private extension TasksSnapshot {
    func removing(_ key: TaskKey) -> TasksSnapshot {
        let isListed = projects.contains { project in
            project.id == key.projectId && project.allTasks.contains { $0.id == key.taskId }
        }
        guard isListed else { return self }
        let remaining = projects.map { project -> WidgetProject in
            guard project.id == key.projectId else { return project }
            let sections = project.sections.map { section in
                WidgetSection(type: section.type, hasGoals: section.hasGoals, goals: section.goals.map { goal in
                    WidgetGoal(name: goal.name, tasks: goal.tasks.filter { $0.id != key.taskId })
                })
            }
            return WidgetProject(id: project.id, name: project.name, color: project.color, sections: sections)
        }
        return TasksSnapshot(
            openToday: max(0, openToday - 1), projects: remaining, assistant: assistant, messages: messages,
            unreadMessages: unreadMessages, meetings: meetings, projectOptions: projectOptions, dayEndsAt: dayEndsAt, generatedAt: generatedAt
        )
    }
}

extension WidgetProject {
    var allTasks: [WidgetTask] { sections.flatMap(\.goals).flatMap(\.tasks) }
}
