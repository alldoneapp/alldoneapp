import SwiftUI

/// The Apple Watch app (PT-5870): today's tasks, and ticking them. It gets its token from the phone app
/// (PhoneLink) and then loads from the server itself.
@main
struct AlldoneWatchApp: App {
    @State private var model = TodayModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup { TodayView(model: model) }
            .onChange(of: scenePhase, initial: true) { _, phase in
                guard phase == .active else { return }
                Task { await model.refresh() }
            }
    }
}
