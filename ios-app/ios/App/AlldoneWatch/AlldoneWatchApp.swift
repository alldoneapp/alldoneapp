import SwiftUI

/// The Apple Watch app (PT-5870): today's tasks, and ticking and adding them. It gets its token from the phone app
/// (PhoneLink) and then loads from the server itself. It also records meetings (MeetingRecorder) and has the chat
/// with the assistant (ChatModel).
@main
struct AlldoneWatchApp: App {
    @State private var model: TodayModel
    @State private var recorder: MeetingRecorder
    @State private var outbox: Outbox
    @State private var chat: ChatModel
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let phone = PhoneLink()
        // Before the model, which activates the link.
        let recorder = MeetingRecorder(phone: phone)
        let outbox = Outbox(phone: phone)
        let chat = ChatModel(phone: phone)
        phone.onActivation = {
            recorder.sendWaiting()
            Task { await outbox.send() }
        }
        let model = TodayModel(phone: phone) {
            chat.clear()
            Task { await outbox.send() }
        }
        outbox.onSent = { item in
            switch item.kind {
            case .task: await model.refresh()
            case .message: await chat.refresh()
            }
        }
        _recorder = State(initialValue: recorder)
        _outbox = State(initialValue: outbox)
        _chat = State(initialValue: chat)
        _model = State(initialValue: model)
    }

    var body: some Scene {
        WindowGroup { TodayView(model: model, recorder: recorder, outbox: outbox, chat: chat) }
            .onChange(of: scenePhase, initial: true) { _, phase in
                guard phase == .active else { return }
                recorder.resume()
                recorder.sendWaiting()
                Task { await outbox.send() }
                Task { await model.refresh() }
            }
    }
}
