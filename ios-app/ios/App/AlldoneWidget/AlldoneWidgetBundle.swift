import AppIntents
import SwiftUI
import WidgetKit

@main
struct AlldoneWidgetBundle: WidgetBundle {
    var body: some Widget {
        TasksWidget()
        ChatWidget()
        VoiceMessageWidget()
        if #available(iOS 26.0, *) {
            VoiceMessageControl()
            VoiceMessageActivity()
            MeetingRecordingControl()
            MeetingRecordingActivity()
        }
    }
}

struct TasksWidget: Widget {
    private var families: [WidgetFamily] {
        var families: [WidgetFamily] = [
            .systemSmall, .systemMedium, .systemLarge, .systemExtraLarge,
            .accessoryInline, .accessoryCircular, .accessoryRectangular
        ]
        if #available(iOS 27.0, *) { families.append(.systemExtraLargePortrait) }
        return families
    }

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: "app.alldone.ios.widget.tasks", intent: SelectProjectsIntent.self, provider: TasksProvider()
        ) { entry in
            TasksWidgetView(entry: entry)
        }
        .configurationDisplayName("Open tasks")
        .description("What is open today, and the chat with your assistant.")
        .supportedFamilies(families)
        .refreshedByPush()
    }
}

extension WidgetConfiguration {
    /// The server asks for a refresh when the assistant has answered (functions/IosWidget/widgetPush.js).
    func refreshedByPush() -> some WidgetConfiguration {
        if #available(iOS 26.0, *) { return pushHandler(RefreshPushHandler.self) }
        return self
    }
}

/// The next load takes the new token to the server.
@available(iOS 26.0, *)
struct RefreshPushHandler: WidgetPushHandler {
    func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
        WidgetCenter.shared.reloadAllTimelines()
    }
}

/// A Lock Screen button that records a voice message to the assistant.
struct VoiceMessageWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.alldone.ios.widget.voice-message", provider: VoiceMessageProvider()) { _ in
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: "mic.fill").font(.title2.weight(.semibold))
            }
            .accessibilityLabel(Text("Voice message"))
            .containerBackground(.clear, for: .widget)
            .widgetURL(WidgetLaunch.voice.url)
        }
        .configurationDisplayName("Voice message")
        .description("Records a voice message to your assistant.")
        .supportedFamilies([.accessoryCircular])
    }
}

struct VoiceMessageProvider: TimelineProvider {
    struct Entry: TimelineEntry { let date: Date }

    func placeholder(in context: Context) -> Entry { Entry(date: Date()) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(Entry(date: Date())) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        completion(Timeline(entries: [Entry(date: Date())], policy: .never))
    }
}
