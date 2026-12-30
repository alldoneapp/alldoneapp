import CoreGraphics
import Foundation

/// One part of a column, from top to bottom.
struct TaskListBlock: Identifiable {
    enum Content {
        /// The medium widget names the section of tasks without a group header beside the project.
        case project(WidgetProject, section: String?)
        case section(String)
        /// The header's own row in the medium widget, which has no room for frames.
        case groupHeader(TaskGroup.Header)
        case tasks(TaskGroup)
    }

    let id: String
    var content: Content
}

/// The tasks of one goal, or the ones without a goal.
struct TaskGroup {
    enum Header {
        case goal(String)
        case generalTasks
    }

    let projectId: String
    let projectColor: String?
    /// A group with a header gets a frame, as in the app's task list.
    let header: Header?
    var tasks: [WidgetTask]
}

/// Chooses how much of the list fits. The sizes differ between iPhones, iPads and the two screens of the
/// iPhone Duo, so the rows are measured, never counted in advance.
///
/// The part shown is the one of the task pill in assistant mode (`slicePreview` in
/// functions/shared/todayTasks/todayTasksPreview.js): it starts at the focus task, or earlier when too few
/// tasks follow it.
struct TaskListLayout {
    struct Metrics {
        var task: CGFloat
        var projectHeader: CGFloat
        var sectionHeader: CGFloat
        var goalHeader: CGFloat
        /// Of the line that counts the hidden tasks. nil: the list has none.
        var footer: CGFloat?
        /// Shared by every row, half above and half below it, so that the taps leave no gaps.
        var rowSpacing: CGFloat
        /// What the row spacing may grow to when the list leaves room.
        var maxRowSpacing: CGFloat
        /// Above every project but the first one of a column.
        var projectGap: CGFloat
        /// Above everything else that follows something in a column.
        var gap: CGFloat
        /// Inside a framed group, above and below its content.
        var framePadding: CGFloat
    }

    let columns: [[TaskListBlock]]
    /// Open tasks that are not shown.
    let hidden: Int
    /// With the row spacing that fills the height.
    let metrics: Metrics

    private struct Entry {
        let project: WidgetProject
        let section: WidgetSection
        let goal: WidgetGoal
        let task: WidgetTask
        let projectKey: String
        let sectionKey: String
        let goalKey: String
    }

    init(snapshot: TasksSnapshot, height: CGFloat, columnCount: Int, isCompact: Bool, metrics: Metrics) {
        var entries: [Entry] = []
        for (projectIndex, project) in snapshot.projects.enumerated() {
            for (sectionIndex, section) in project.sections.enumerated() {
                for (goalIndex, goal) in section.goals.enumerated() {
                    let projectKey = "p\(projectIndex)"
                    let sectionKey = "\(projectKey)-s\(sectionIndex)"
                    for task in goal.tasks {
                        entries.append(Entry(
                            project: project, section: section, goal: goal, task: task,
                            projectKey: projectKey, sectionKey: sectionKey, goalKey: "\(sectionKey)-g\(goalIndex)"
                        ))
                    }
                }
            }
        }

        let focus = entries.firstIndex { $0.task.isFocus } ?? 0
        for amount in stride(from: entries.count, to: 0, by: -1) {
            let start = min(focus, entries.count - amount)
            let hidden = max(0, snapshot.openToday - amount)
            let available = height - (hidden > 0 ? metrics.footer ?? 0 : 0)
            let packed = Self.pack(
                Array(entries[start..<(start + amount)]),
                height: available, columnCount: columnCount, isCompact: isCompact, metrics: metrics
            )
            // With very large text one task may not fit either; a cut row is better than none.
            if let columns = packed ?? (amount == 1 ? [Self.blocks(for: entries[start], after: nil, isCompact: isCompact)] : nil) {
                self.columns = columns
                self.hidden = hidden
                self.metrics = Self.spread(columns, height: available, metrics: metrics)
                return
            }
        }
        columns = []
        hidden = snapshot.openToday
        self.metrics = metrics
    }

    /// Room for less than one more task goes between the rows.
    private static func spread(_ columns: [[TaskListBlock]], height: CGFloat, metrics: Metrics) -> Metrics {
        var spread = metrics
        spread.rowSpacing = metrics.maxRowSpacing
        for blocks in columns {
            let rows = CGFloat(blocks.reduce(0) { $0 + rowCount(of: $1) })
            // The first row has no half above it.
            let fitting = metrics.rowSpacing + (height - self.height(of: blocks, metrics: metrics)) / (rows - 0.5)
            spread.rowSpacing = min(spread.rowSpacing, max(metrics.rowSpacing, fitting))
        }
        return spread
    }

    /// nil when the entries need more than the columns have.
    private static func pack(
        _ entries: [Entry], height: CGFloat, columnCount: Int, isCompact: Bool, metrics: Metrics
    ) -> [[TaskListBlock]]? {
        var columns: [[TaskListBlock]] = [[]]
        var previous: Entry?
        for entry in entries {
            let last = columns.count - 1
            let extended = adding(entry, after: previous, to: columns[last], isCompact: isCompact)
            if self.height(of: extended, metrics: metrics) <= height {
                columns[last] = extended
            } else {
                // The headers stay with their first task, and a new column says again where it is.
                let blocks = blocks(for: entry, after: nil, isCompact: isCompact)
                guard columns.count < columnCount, !columns[last].isEmpty,
                      self.height(of: blocks, metrics: metrics) <= height else { return nil }
                columns.append(blocks)
            }
            previous = entry
        }
        return columns
    }

    static func gap(above block: TaskListBlock, isFirst: Bool, metrics: Metrics) -> CGFloat {
        if isFirst { return 0 }
        switch block.content {
        case .project: return metrics.projectGap
        default: return metrics.gap
        }
    }

    private static func rowCount(of block: TaskListBlock) -> Int {
        guard case let .tasks(group) = block.content else { return 1 }
        return group.tasks.count + (group.header == nil ? 0 : 1)
    }

    /// Without the half spacing above the first row, which the view leaves out too.
    private static func height(of blocks: [TaskListBlock], metrics: Metrics) -> CGFloat {
        blocks.enumerated().reduce(-metrics.rowSpacing / 2) { total, item in
            let content: CGFloat
            switch item.element.content {
            case .project:
                content = metrics.projectHeader
            case .section:
                content = metrics.sectionHeader
            case .groupHeader:
                content = metrics.goalHeader
            case let .tasks(group):
                content = CGFloat(group.tasks.count) * metrics.task
                    + (group.header == nil ? 0 : metrics.goalHeader + 2 * metrics.framePadding)
            }
            return total + content + CGFloat(rowCount(of: item.element)) * metrics.rowSpacing
                + gap(above: item.element, isFirst: item.offset == 0, metrics: metrics)
        }
    }

    private static func adding(
        _ entry: Entry, after previous: Entry?, to blocks: [TaskListBlock], isCompact: Bool
    ) -> [TaskListBlock] {
        var blocks = blocks
        if previous?.goalKey == entry.goalKey, let last = blocks.last, case var .tasks(group) = last.content {
            group.tasks.append(entry.task)
            blocks[blocks.count - 1].content = .tasks(group)
            return blocks
        }
        return blocks + self.blocks(for: entry, after: previous, isCompact: isCompact)
    }

    /// What a task that starts a new group needs above it, and the group itself.
    private static func blocks(for entry: Entry, after previous: Entry?, isCompact: Bool) -> [TaskListBlock] {
        var blocks: [TaskListBlock] = []
        // As in the app: the main section has no title, and general tasks only have one beside goals.
        let hasSectionTitle = entry.section.type != "main"
        let header = header(of: entry)
        if isCompact {
            if !sharesProjectRow(entry, with: previous) {
                let section = header == nil && hasSectionTitle ? entry.section.type : nil
                blocks.append(.init(id: "project-\(entry.goalKey)", content: .project(entry.project, section: section)))
            }
            if let header {
                blocks.append(.init(id: "header-\(entry.goalKey)", content: .groupHeader(header)))
            }
        } else {
            if previous?.projectKey != entry.projectKey {
                blocks.append(.init(id: "project-\(entry.projectKey)", content: .project(entry.project, section: nil)))
            }
            if hasSectionTitle, previous?.sectionKey != entry.sectionKey {
                blocks.append(.init(id: "section-\(entry.sectionKey)", content: .section(entry.section.type)))
            }
        }
        let group = TaskGroup(
            projectId: entry.project.id, projectColor: entry.project.color,
            header: isCompact ? nil : header, tasks: [entry.task]
        )
        blocks.append(.init(id: "tasks-\(entry.goalKey)", content: .tasks(group)))
        return blocks
    }

    private static func header(of entry: Entry) -> TaskGroup.Header? {
        entry.goal.name.map { .goal($0) } ?? (entry.section.hasGoals ? .generalTasks : nil)
    }

    /// In the medium widget: the goals and general tasks of a project stand under one project row, as in the app.
    /// Tasks without a header get their own, or they would look like part of the group above them.
    private static func sharesProjectRow(_ entry: Entry, with previous: Entry?) -> Bool {
        guard let previous, previous.projectKey == entry.projectKey, header(of: entry) != nil else { return false }
        return header(of: previous) != nil || previous.section.type == "main"
    }
}
