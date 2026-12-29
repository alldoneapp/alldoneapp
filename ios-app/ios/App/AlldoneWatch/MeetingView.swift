import SwiftUI

/// Starts a recording with one press. While one runs, it only shows it: no accidental end.
struct MeetingButton: View {
    let recorder: MeetingRecorder
    @Binding var isShown: Bool

    var body: some View {
        Button {
            isShown = true
            Task { await recorder.start() }
        } label: {
            Image(systemName: recorder.isActive ? "waveform" : "record.circle")
                .font(.system(size: QuickActions.size * (recorder.isActive ? 0.45 : 0.55), weight: .semibold))
                .symbolEffect(.pulse, isActive: recorder.isActive)
                .foregroundStyle(recorder.isActive ? Color.white : .red)
                .modifier(QuickActions.Round())
                .background(recorder.isActive ? Color.red : .red.opacity(0.24), in: Circle())
        }
        .accessibilityLabel(recorder.isActive ? Text("Recording…") : Text("Record meeting"))
    }
}

struct MeetingView: View {
    let recorder: MeetingRecorder
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 10) {
            switch recorder.state {
            case .idle:
                ProgressView()
            case let .recording(since):
                Label("Recording…", systemImage: "record.circle").font(.footnote).foregroundStyle(.red)
                Text(timerInterval: since...since.addingTimeInterval(MeetingRecorder.maximumDuration), countsDown: false)
                    .font(.system(.largeTitle, design: .rounded).monospacedDigit())
                    .multilineTextAlignment(.center)
                stopButton
            case .interrupted:
                Label("Recording interrupted", systemImage: "pause.circle.fill")
                    .font(.footnote).foregroundStyle(.yellow)
                Button("Continue recording") { recorder.resume() }
                stopButton
            case .finished:
                message("checkmark.circle.fill", .green, "Meeting recorded. The text is made when you open Alldone on your iPhone.")
            case .microphoneDenied:
                message("mic.slash.fill", .yellow, "Allow the microphone for Alldone in the settings of your watch.")
            case .failed:
                message("exclamationmark.triangle.fill", .yellow, "The meeting is not being recorded.")
            }
        }
        .padding(.horizontal)
        .onDisappear { recorder.dismiss() }
    }

    private var stopButton: some View {
        Button { recorder.stop() } label: { Label("Stop", systemImage: "stop.fill") }
            .buttonStyle(.borderedProminent)
            .tint(.red)
    }

    private func message(_ symbol: String, _ color: Color, _ text: LocalizedStringKey) -> some View {
        ScrollView {
            VStack(spacing: 10) {
                Image(systemName: symbol).font(.title2).foregroundStyle(color)
                Text(text).font(.footnote).multilineTextAlignment(.center)
                Button("Done") { dismiss() }
            }
        }
    }
}
