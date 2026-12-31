import Capacitor
import Foundation
import WidgetKit

/// Connects the web app with the Home Screen widget (AlldoneWidget). The web side is utils/iosWidget.js.
///
/// - The signed-in web app stores a token here that opens only the widget's two functions; the widget reads
///   it from the App Group. Logout clears it together with the last loaded tasks.
/// - A tap on the widget is kept in WidgetLaunchInbox. The `launch` event says that there is one,
///   `consumeLaunch` returns it once.
@objc(IosWidgetPlugin)
final class IosWidgetPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "IosWidgetPlugin"
    let jsName = "IosWidget"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCredential", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCredential", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearCredential", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumeLaunch", returnType: CAPPluginReturnPromise)
    ]

    private var launchObserver: NSObjectProtocol?

    override func load() {
        launchObserver = NotificationCenter.default.addObserver(
            forName: WidgetLaunchInbox.didReceive, object: nil, queue: .main
        ) { [weak self] _ in
            self?.notifyListeners("launch", data: [:])
        }
    }

    deinit {
        if let launchObserver { NotificationCenter.default.removeObserver(launchObserver) }
    }

    @objc func getCredential(_ call: CAPPluginCall) {
        guard let defaults = WidgetStorage.defaults else {
            call.reject("The Alldone App Group is unavailable")
            return
        }
        var installationId = defaults.string(forKey: WidgetStorage.installationId) ?? ""
        if installationId.isEmpty {
            installationId = UUID().uuidString
            defaults.set(installationId, forKey: WidgetStorage.installationId)
        }
        call.resolve([
            "installationId": installationId,
            "userId": defaults.string(forKey: WidgetStorage.userId) ?? "",
            "token": defaults.string(forKey: WidgetStorage.token) ?? "",
            "endpointUrl": defaults.string(forKey: WidgetStorage.endpointUrl) ?? ""
        ])
    }

    @objc func setCredential(_ call: CAPPluginCall) {
        guard let defaults = WidgetStorage.defaults,
              let userId = call.getString("userId"), !userId.isEmpty,
              let token = call.getString("token"), !token.isEmpty,
              let endpointUrl = call.getString("endpointUrl"), !endpointUrl.isEmpty else {
            call.reject("The iOS widget credential is incomplete")
            return
        }
        guard WidgetEndpointPolicy.isTrusted(endpointUrl) else {
            call.reject("The iOS widget endpoint is not an Alldone endpoint")
            return
        }
        // Never show the previous account's tasks under the new one.
        WidgetStorage.clearContent()
        defaults.set(userId, forKey: WidgetStorage.userId)
        defaults.set(token, forKey: WidgetStorage.token)
        defaults.set(endpointUrl, forKey: WidgetStorage.endpointUrl)
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func clearCredential(_ call: CAPPluginCall) {
        WidgetStorage.clearCredential()
        if #available(iOS 26.0, *) {
            Task {
                await VoiceMessageRecorder.shared.discardAll()
                // Its audio stays on the phone for this account, as in the web app's own recorder.
                await MeetingRecorder.shared.stop()
            }
        }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func consumeLaunch(_ call: CAPPluginCall) {
        guard let (launch, age) = WidgetLaunchInbox.shared.consume() else {
            call.resolve([:])
            return
        }
        var result: [String: Any] = ["ageMs": Int(age * 1000)]
        switch launch {
        case .voice:
            result["target"] = "voice"
        case .chat:
            result["target"] = "chat"
        case .unread:
            // Not a target of its own: a web version that does not know the filter still opens the chat.
            result["target"] = "chat"
            result["unreadOnly"] = true
        case .today:
            result["target"] = "today"
        case .addTask:
            result["target"] = "addTask"
        case let .task(projectId, taskId):
            result["target"] = "task"
            result["projectId"] = projectId
            result["taskId"] = taskId
        case .join:
            // SceneDelegate opens these itself.
            break
        }
        call.resolve(result)
    }
}
