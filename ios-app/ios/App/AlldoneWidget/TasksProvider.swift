import AppIntents
import ImageIO
import UIKit
import WidgetKit

struct WidgetTask: Codable, Identifiable {
    let id: String
    let name: String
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
    let meetings: [WidgetMeeting]?
    /// Every project the widget can be limited to.
    let projectOptions: [WidgetProjectOption]?
    let dayEndsAt: Double
    let generatedAt: Double

    var generatedDate: Date { Date(timeIntervalSince1970: generatedAt / 1000) }
    /// An answer is on its way. Not for long: one that never came must not use up the refreshes.
    var isAwaitingAnswer: Bool {
        guard let last = messages?.last else { return false }
        return (last.pending || !last.fromAssistant) && Date().timeIntervalSince(last.date) < 20 * 60
    }
    var dayEnd: Date { Date(timeIntervalSince1970: dayEndsAt / 1000) }

    func nextMeeting(at date: Date) -> WidgetMeeting? { meetings?.first { $0.end > date } }
}

struct TasksEntry: TimelineEntry {
    enum State {
        /// `isStale`: the last refresh failed, so the view says when the data is from.
        case tasks(TasksSnapshot, isStale: Bool)
        case signedOut
        case unavailable
    }

    let date: Date
    let state: State
    var avatar: UIImage?
    /// A voice message is being recorded without the app.
    var isRecording = false
}

/// For the task widget, which can be limited to some projects.
struct TasksProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TasksEntry { WidgetLoader.sample }

    func snapshot(for configuration: SelectProjectsIntent, in context: Context) async -> TasksEntry {
        context.isPreview ? WidgetLoader.preview() : await WidgetLoader.load(projectIds: configuration.projectIds)
    }

    func timeline(for configuration: SelectProjectsIntent, in context: Context) async -> Timeline<TasksEntry> {
        WidgetLoader.timeline(for: await WidgetLoader.load(projectIds: configuration.projectIds))
    }
}

/// For the chat widget.
struct ChatProvider: TimelineProvider {
    func placeholder(in context: Context) -> TasksEntry { WidgetLoader.sample }

    func getSnapshot(in context: Context, completion: @escaping (TasksEntry) -> Void) {
        if context.isPreview { return completion(WidgetLoader.preview()) }
        Task { completion(await WidgetLoader.load(projectIds: [])) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TasksEntry>) -> Void) {
        Task { completion(WidgetLoader.timeline(for: await WidgetLoader.load(projectIds: []))) }
    }
}

enum WidgetLoader {
    /// WidgetKit grants a widget roughly 40 to 70 refreshes a day.
    private static let refreshInterval: TimeInterval = 30 * 60
    private static let retryInterval: TimeInterval = 15 * 60
    private static let answerInterval: TimeInterval = 2 * 60
    /// The recorder stops after five minutes; a flag older than that was left behind.
    private static let maximumRecording: TimeInterval = 6 * 60
    /// The medium widget makes room for a meeting this long before it starts.
    static let meetingNotice: TimeInterval = 60 * 60

    static var sample: TasksEntry { TasksEntry(date: Date(), state: .tasks(.sample, isStale: false)) }

    /// The widget gallery: show what the widget looks like, not an empty or signed-out one.
    static func preview() -> TasksEntry {
        let snapshot = storedSnapshot(projectIds: []) ?? .sample
        return TasksEntry(date: Date(), state: .tasks(snapshot, isStale: false), avatar: storedAvatar(for: snapshot))
    }

    static func timeline(for entry: TasksEntry) -> Timeline<TasksEntry> {
        let now = entry.date
        var dates = [now]
        let refresh: Date
        switch entry.state {
        case let .tasks(snapshot, isStale):
            if entry.isRecording {
                refresh = now + maximumRecording
            } else if isStale {
                refresh = now + retryInterval
            } else {
                // Tomorrow's tasks are due as soon as the day ends.
                let newDay = snapshot.dayEnd.addingTimeInterval(60)
                let next = now + (snapshot.isAwaitingAnswer ? answerInterval : refreshInterval)
                refresh = newDay > now ? min(next, newDay) : next
            }
            // Meetings come and go between two refreshes, also when iOS postpones one.
            dates += (snapshot.meetings ?? [])
                .flatMap { [$0.start.addingTimeInterval(-meetingNotice), $0.end] }
                .filter { $0 > now }
        case .signedOut:
            // Signing in reloads the widget (IosWidgetPlugin.setCredential).
            refresh = now + 6 * 60 * 60
        case .unavailable:
            refresh = now + retryInterval
        }
        let entries = dates.sorted().map {
            TasksEntry(date: $0, state: entry.state, avatar: entry.avatar, isRecording: entry.isRecording && $0 < refresh)
        }
        return Timeline(entries: entries, policy: .after(refresh))
    }

    private static func storedSnapshot(projectIds: [String]) -> TasksSnapshot? {
        guard let data = WidgetStorage.defaults?.data(forKey: WidgetStorage.snapshotKey(projectIds: projectIds))
        else { return nil }
        return try? JSONDecoder().decode(TasksSnapshot.self, from: data)
    }

    static func load(projectIds: [String]) async -> TasksEntry {
        guard let defaults = WidgetStorage.defaults, let token = WidgetAPI.token else {
            return TasksEntry(date: Date(), state: .signedOut)
        }
        // Only the microphone button changes, and that at once.
        if let started = defaults.object(forKey: WidgetStorage.recordingStartedAt) as? Date,
           Date().timeIntervalSince(started) < maximumRecording,
           let snapshot = storedSnapshot(projectIds: projectIds) {
            return TasksEntry(
                date: Date(), state: .tasks(snapshot, isStale: false), avatar: storedAvatar(for: snapshot), isRecording: true
            )
        }

        var body: [String: Any] = ["projectIds": projectIds]
        if #available(iOS 26.0, *), let push = await WidgetCenter.shared.currentPushInfo {
            body["pushToken"] = push.token.map { String(format: "%02x", $0) }.joined()
            #if DEBUG
            body["pushSandbox"] = true
            #endif
        }
        let answer = await WidgetAPI.post(.tasks, body)

        // The account may have been signed out or switched meanwhile: then this answer is not for it.
        guard WidgetAPI.token == token else { return TasksEntry(date: Date(), state: .signedOut) }
        if answer?.status == 401 {
            // The token is no longer valid. Without one, the signed-in app fetches a new one when it opens.
            WidgetStorage.clearCredential()
            return TasksEntry(date: Date(), state: .signedOut)
        }
        if let answer, answer.status == 200,
           let snapshot = try? JSONDecoder().decode(TasksSnapshot.self, from: answer.data) {
            defaults.set(answer.data, forKey: WidgetStorage.snapshotKey(projectIds: projectIds))
            let avatar = await loadAvatar(for: snapshot, token: token)
            return TasksEntry(date: Date(), state: .tasks(snapshot, isStale: false), avatar: avatar)
        }
        if let snapshot = storedSnapshot(projectIds: projectIds) {
            return TasksEntry(date: Date(), state: .tasks(snapshot, isStale: true), avatar: storedAvatar(for: snapshot))
        }
        return TasksEntry(date: Date(), state: .unavailable)
    }

    // MARK: - The assistant's picture

    private static func storedAvatar(for snapshot: TasksSnapshot) -> UIImage? {
        guard let url = snapshot.assistant?.photoUrl, let defaults = WidgetStorage.defaults,
              defaults.string(forKey: WidgetStorage.avatarUrl) == url,
              let data = defaults.data(forKey: WidgetStorage.avatar) else { return nil }
        return UIImage(data: data)
    }

    /// Loads the picture once per URL. Without one the widget shows the first letter of the name.
    private static func loadAvatar(for snapshot: TasksSnapshot, token: String) async -> UIImage? {
        if let stored = storedAvatar(for: snapshot) { return stored }
        guard let value = snapshot.assistant?.photoUrl, let url = URL(string: value), url.scheme == "https",
              let (data, response) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 10)),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let image = thumbnail(of: data) else { return nil }
        if let defaults = WidgetStorage.defaults, defaults.string(forKey: WidgetStorage.token) == token,
           let png = image.pngData() {
            defaults.set(png, forKey: WidgetStorage.avatar)
            defaults.set(value, forKey: WidgetStorage.avatarUrl)
        }
        return image
    }

    /// A widget may use about 30 MB, so a photo is never decoded in full size.
    private static func thumbnail(of data: Data) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: 120
              ] as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}

extension TasksSnapshot {
    /// The widget gallery before the first load.
    static let sample: TasksSnapshot = {
        let names = [
            String(localized: "Prepare the presentation"),
            String(localized: "Answer the open emails"),
            String(localized: "Plan the week"),
            String(localized: "Book the train tickets"),
            String(localized: "Go for a run")
        ]
        let tasks = names.enumerated().map { index, name in
            WidgetTask(id: "sample-\(index)", name: name, startsAt: nil, isFocus: index == 0, canComplete: true)
        }
        let project = { (name: String, color: String, goals: [WidgetGoal]) in
            WidgetProject(
                id: name, name: name, color: color,
                sections: [WidgetSection(type: "main", hasGoals: goals.contains { $0.name != nil }, goals: goals)]
            )
        }
        let now = Date()
        return TasksSnapshot(
            openToday: tasks.count,
            projects: [
                project(String(localized: "Work"), "#0C66FF", [
                    WidgetGoal(name: String(localized: "Launch"), tasks: Array(tasks[0...1])),
                    WidgetGoal(name: nil, tasks: [tasks[2]])
                ]),
                project(String(localized: "Private"), "#00A884", [WidgetGoal(name: nil, tasks: Array(tasks[3...4]))])
            ],
            assistant: WidgetAssistant(name: "Anna", photoUrl: nil),
            messages: [WidgetMessage(
                id: "sample", fromAssistant: true, text: String(localized: "Your day is planned. Shall I prepare the meeting at 2 pm?"),
                createdAt: Date().timeIntervalSince1970 * 1000, pending: false
            )],
            meetings: [], projectOptions: [],
            dayEndsAt: now.addingTimeInterval(60 * 60).timeIntervalSince1970 * 1000,
            generatedAt: now.timeIntervalSince1970 * 1000
        )
    }()
}
