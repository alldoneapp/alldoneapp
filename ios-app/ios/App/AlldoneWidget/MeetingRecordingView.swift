import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/// For Control Center, the Lock Screen, the Action button and, as an iPhone control, the Apple Watch.
@available(iOS 26.0, *)
struct MeetingRecordingControl: ControlWidget {
    struct Provider: ControlValueProvider {
        var previewValue: Bool { false }
        func currentValue() async throws -> Bool { WidgetStorage.isMeetingRecorded }
    }

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: WidgetStorage.meetingControlKind, provider: Provider()) { isRecording in
            ControlWidgetToggle("Record meeting", isOn: isRecording, action: MeetingRecordingIntent()) { isOn in
                Label(isOn ? "Recording…" : "Start", systemImage: isOn ? "stop.circle.fill" : "record.circle")
            }
            .tint(.red)
        }
        .displayName("Record meeting")
        .description("Records a meeting on this iPhone. Alldone puts the text into the note of the appointment.")
    }
}

/// The widget's button. It starts at once and ends the recording when pressed again.
@available(iOS 26.0, *)
struct MeetingRecordingButton: View {
    let isRecording: Bool
    let size: CGFloat

    var body: some View {
        Toggle(isOn: isRecording, intent: ToggleMeetingRecordingIntent()) { Text("Record meeting") }
            .toggleStyle(Style(size: size))
    }

    private struct Style: ToggleStyle {
        let size: CGFloat

        func makeBody(configuration: Configuration) -> some View {
            let isOn = configuration.isOn
            Image(systemName: isOn ? "stop.fill" : "record.circle")
                .font(.system(size: size * (isOn ? 0.4 : 0.55), weight: .semibold))
                .foregroundStyle(isOn ? Color.white : Color.red)
                .frame(width: size, height: size)
                .background(isOn ? Color.red : Color.red.opacity(0.14), in: Circle())
                .contentShape(Circle())
        }
    }
}

/// Shows the running recording in the Dynamic Island and on the Lock Screen.
@available(iOS 26.0, *)
struct MeetingRecordingActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: MeetingRecordingAttributes.self) { context in
            HStack(spacing: 12) {
                Symbol(state: context.state).font(.title2)
                Description(state: context.state).frame(maxWidth: .infinity, alignment: .leading)
                Buttons(state: context.state)
            }
            .padding(16)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading, priority: 1) {
                    HStack(spacing: 10) {
                        Symbol(state: context.state).font(.title2)
                        Description(state: context.state)
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) { Buttons(state: context.state) }
            } compactLeading: {
                Symbol(state: context.state)
            } compactTrailing: {
                if case let .recording(since) = context.state {
                    Clock(since: since).font(.caption2).minimumScaleFactor(0.6)
                        .multilineTextAlignment(.trailing).frame(maxWidth: 48)
                }
            } minimal: {
                Symbol(state: context.state)
            }
        }
    }

    private struct Clock: View {
        let since: Date

        var body: some View {
            Text(timerInterval: since...since.addingTimeInterval(4 * 60 * 60), countsDown: false)
                .monospacedDigit()
        }
    }

    private struct Symbol: View {
        let state: MeetingRecordingAttributes.ContentState

        var body: some View {
            switch state {
            case .recording: Image(systemName: "record.circle").foregroundStyle(.red)
            case .interrupted: Image(systemName: "pause.circle.fill").foregroundStyle(.yellow)
            case .finished: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
            case .failed: Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.yellow)
            }
        }
    }

    private struct Description: View {
        let state: MeetingRecordingAttributes.ContentState

        var body: some View {
            VStack(alignment: .leading, spacing: 2) {
                switch state {
                case let .recording(since):
                    title("Recording…")
                    Clock(since: since).font(.caption).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                case .interrupted:
                    title("Recording interrupted")
                    detail("What was said so far is kept.")
                case .finished:
                    title("Meeting recorded")
                    detail("Open Alldone to get the text.")
                case let .failed(failure):
                    title("The meeting is not being recorded.")
                    detail(reason(for: failure))
                }
            }
            .multilineTextAlignment(.leading)
        }

        private func title(_ text: LocalizedStringKey) -> some View {
            Text(text).font(.subheadline.weight(.semibold)).lineLimit(2)
        }

        private func detail(_ text: LocalizedStringKey) -> some View {
            Text(text).font(.caption).foregroundStyle(.secondary).lineLimit(2)
        }

        private func reason(for failure: MeetingRecordingAttributes.Failure) -> LocalizedStringKey {
            switch failure {
            case .signedOut: return "Open Alldone and sign in first."
            case .microphone: return "Open Alldone and allow the microphone."
            case .busy: return "Alldone is already using the microphone."
            case .storage: return "There is not enough free space on this iPhone."
            case .notStarted: return "The microphone is not available. Try again."
            }
        }
    }

    private struct Buttons: View {
        let state: MeetingRecordingAttributes.ContentState

        var body: some View {
            HStack(spacing: 8) {
                if state == .interrupted { button(true, "record.circle", "Continue recording", color: .red) }
                if isRunning { button(false, "stop.fill", "Stop the meeting recording", color: .secondary) }
            }
        }

        private var isRunning: Bool {
            switch state {
            case .recording, .interrupted: return true
            case .finished, .failed: return false
            }
        }

        private func button(_ value: Bool, _ symbol: String, _ label: LocalizedStringKey, color: Color) -> some View {
            Button(intent: MeetingRecordingIntent(value)) {
                Image(systemName: symbol)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.white)
                    .frame(width: 38, height: 38)
                    .background(color, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(label))
        }
    }
}
