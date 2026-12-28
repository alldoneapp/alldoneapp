import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/// The microphone button. It records without the app from iOS 26 on, and becomes the send button meanwhile.
struct VoiceMessageTrigger<Label: View>: View {
    let assistantName: String
    let isRecording: Bool
    @ViewBuilder let label: Label

    var body: some View {
        Group {
            if #available(iOS 26.0, *) {
                Button(intent: VoiceMessageIntent(.toggle)) { label }
            } else {
                Button(intent: RecordVoiceMessageIntent()) { label }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel)
    }

    private var accessibilityLabel: Text {
        if isRecording { return Text("Send the voice message") }
        return assistantName.isEmpty ? Text("Send a voice message") : Text("Send \(assistantName) a voice message")
    }
}

/// For the Control Center, the Lock Screen and the Action button.
@available(iOS 26.0, *)
struct VoiceMessageControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.alldone.ios.widget.voice-control") {
            ControlWidgetButton(action: VoiceMessageIntent(.toggle)) {
                Label("Voice message", systemImage: "mic.fill")
            }
        }
        .displayName("Voice message")
        .description("Records a voice message to your assistant. Press again to send it.")
    }
}

/// Shows the running recording in the Dynamic Island and on the Lock Screen.
@available(iOS 26.0, *)
struct VoiceMessageActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VoiceMessageAttributes.self) { context in
            HStack(spacing: 12) {
                StateSymbol(state: context.state).font(.title2)
                StateText(state: context.state, assistantName: context.attributes.assistantName)
                    .frame(maxWidth: .infinity, alignment: .leading)
                StateButtons(state: context.state)
            }
            .padding(16)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading, priority: 1) {
                    HStack(spacing: 10) {
                        StateSymbol(state: context.state).font(.title2)
                        StateText(state: context.state, assistantName: context.attributes.assistantName)
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) { StateButtons(state: context.state) }
            } compactLeading: {
                StateSymbol(state: context.state)
            } compactTrailing: {
                if case let .recording(since) = context.state {
                    Timer(since: since).font(.caption2).minimumScaleFactor(0.7).frame(maxWidth: 40)
                }
            } minimal: {
                StateSymbol(state: context.state)
            }
            .widgetURL(WidgetLaunch.chat.url)
        }
    }
}

@available(iOS 26.0, *)
private struct Timer: View {
    let since: Date

    var body: some View {
        Text(timerInterval: since...since.addingTimeInterval(5 * 60), countsDown: false)
            .monospacedDigit()
            .multilineTextAlignment(.trailing)
    }
}

@available(iOS 26.0, *)
private struct StateSymbol: View {
    let state: VoiceMessageAttributes.ContentState

    var body: some View {
        switch state {
        case .recording: Image(systemName: "mic.fill").foregroundStyle(.red)
        case .sending: Image(systemName: "paperplane").foregroundStyle(.secondary)
        case .sent: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
        case .failed: Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.yellow)
        }
    }
}

@available(iOS 26.0, *)
private struct StateText: View {
    let state: VoiceMessageAttributes.ContentState
    let assistantName: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            switch state {
            case let .recording(since):
                (assistantName.isEmpty ? Text("Voice message") : Text("Voice message to \(assistantName)"))
                    .font(.subheadline.weight(.semibold))
                Timer(since: since).font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            case .sending:
                Text("Sending…").font(.subheadline.weight(.semibold))
            case let .sent(text):
                Text("Sent").font(.subheadline.weight(.semibold))
                Text(text).font(.caption).foregroundStyle(.secondary).lineLimit(2).privacySensitive()
            case let .failed(failure):
                Text(title(of: failure)).font(.subheadline.weight(.semibold)).lineLimit(2)
                if failure.canResend {
                    Text("Your recording is kept.").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .lineLimit(1)
        .multilineTextAlignment(.leading)
    }

    private func title(of failure: VoiceMessageAttributes.Failure) -> LocalizedStringKey {
        switch failure {
        case .noSpeech: return "Nothing was heard."
        case .noGold: return "You have no Gold left for voice messages."
        case .interrupted: return "The recording was interrupted."
        case .notSent: return "The voice message was not sent."
        }
    }
}

@available(iOS 26.0, *)
private struct StateButtons: View {
    let state: VoiceMessageAttributes.ContentState

    var body: some View {
        HStack(spacing: 8) {
            switch state {
            case .recording:
                button(.cancel, "xmark", "Cancel", color: .secondary)
                button(.toggle, "arrow.up", "Send", color: .chatOwn)
            case let .failed(failure) where failure.canResend:
                button(.cancel, "trash", "Discard", color: .secondary)
                button(.resend, "arrow.clockwise", "Send again", color: .chatOwn)
            default:
                EmptyView()
            }
        }
    }

    private func button(
        _ command: VoiceMessageCommand, _ symbol: String, _ label: LocalizedStringKey, color: Color
    ) -> some View {
        Button(intent: VoiceMessageIntent(command)) {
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
