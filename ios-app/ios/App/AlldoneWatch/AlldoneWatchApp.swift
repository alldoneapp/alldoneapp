import SwiftUI

/// The Apple Watch app (PT-5870): today's tasks, and ticking them. It gets its token from the phone app
/// (PhoneLink) and then loads from the server itself. It also records meetings (MeetingRecorder).
@main
struct AlldoneWatchApp: App {
    @State private var model: TodayModel
    @State private var recorder: MeetingRecorder
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let phone = PhoneLink()
        // Before the model, which activates the link.
        _recorder = State(initialValue: MeetingRecorder(phone: phone))
        _model = State(initialValue: TodayModel(phone: phone))
    }

    var body: some Scene {
        WindowGroup { TodayView(model: model, recorder: recorder) }
            .onChange(of: scenePhase, initial: true) { _, phase in
                guard phase == .active else { return }
                recorder.resume()
                recorder.sendWaiting()
                Task { await model.refresh() }
            }
    }
}
