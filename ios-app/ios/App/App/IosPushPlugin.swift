import Capacitor
import UIKit
import UserNotifications

/// Push notifications for the web app (PT-5882). The web side is utils/iosPush.js, the sender
/// functions/PushNotifications/apnsPush.js.
///
/// - `requestPermission` asks when iOS has not asked yet, and says what the person chose.
/// - `register` returns Apple's device token. Offline it answers only once iOS reaches Apple.
/// - A tapped notification is kept in PushTapInbox. The `tap` event says that there is one, `consumeTap`
///   returns it once, so it survives a cold start and the login.
@objc(IosPushPlugin)
final class IosPushPlugin: CAPInstancePlugin, CAPBridgedPlugin, NotificationHandlerProtocol {
    let identifier = "IosPushPlugin"
    let jsName = "IosPush"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unregister", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumeTap", returnType: CAPPluginReturnPromise)
    ]

    private var observers: [NSObjectProtocol] = []
    // Only touched on the main queue.
    private var waitingForToken: [CAPPluginCall] = []

    override func load() {
        // Capacitor is the notification center's delegate and hands remote notifications on to this.
        bridge?.notificationRouter.pushNotificationHandler = self
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: .capacitorDidRegisterForRemoteNotifications, object: nil, queue: .main) {
                [weak self] notification in
                guard let data = notification.object as? Data else { return }
                self?.finishRegistration { $0.resolve(Self.registration(of: data)) }
            },
            center.addObserver(forName: .capacitorDidFailToRegisterForRemoteNotifications, object: nil, queue: .main) {
                [weak self] notification in
                let reason = (notification.object as? Error)?.localizedDescription ?? "unknown"
                self?.finishRegistration { $0.reject("iOS gave no push token: \(reason)") }
            },
            center.addObserver(forName: PushTapInbox.didReceive, object: nil, queue: .main) { [weak self] _ in
                self?.notifyListeners("tap", data: [:])
            }
        ]
    }

    deinit {
        observers.forEach(NotificationCenter.default.removeObserver)
    }

    @objc func getPermission(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            call.resolve(["permission": Self.name(of: settings.authorizationStatus)])
        }
    }

    @objc func requestPermission(_ call: CAPPluginCall) {
        // iOS shows its question once; later calls answer with what the person chose.
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
            if let error {
                call.reject("The notification permission could not be requested: \(error.localizedDescription)")
                return
            }
            call.resolve(["permission": granted ? "granted" : "denied"])
        }
    }

    @objc func register(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.waitingForToken.append(call)
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    /// Logout: this device gets nothing more, even when the server could not be told.
    @objc func unregister(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.unregisterForRemoteNotifications()
            UNUserNotificationCenter.current().removeAllDeliveredNotifications()
            PushTapInbox.shared.clear()
            call.resolve()
        }
    }

    @objc func consumeTap(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let (link, age) = PushTapInbox.shared.consume() else {
                call.resolve([:])
                return
            }
            call.resolve(["link": link, "ageMs": Int(age * 1000)])
        }
    }

    // MARK: NotificationHandlerProtocol

    /// The open app shows new activity itself, like the web app, which shows no push in front either.
    func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions { [] }

    func didReceive(response: UNNotificationResponse) {
        PushTapInbox.shared.deliver(response)
    }

    private func finishRegistration(_ answer: (CAPPluginCall) -> Void) {
        let calls = waitingForToken
        waitingForToken = []
        calls.forEach(answer)
    }

    private static func registration(of token: Data) -> [String: Any] {
        // Xcode's debug builds are signed for Apple's sandbox, archives for production.
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        return [
            "token": token.map { String(format: "%02x", $0) }.joined(),
            "sandbox": sandbox
        ]
    }

    private static func name(of status: UNAuthorizationStatus) -> String {
        switch status {
        case .notDetermined: return "prompt"
        case .denied: return "denied"
        default: return "granted"
        }
    }
}

/// The latest tapped notification, until the web app has read it. A cold start can report the same tap
/// twice: in the scene's connection options and through the notification center. Main queue only.
final class PushTapInbox {
    static let shared = PushTapInbox()
    static let didReceive = Notification.Name("AlldonePushTapReceived")

    private var tap: (link: String, date: Date)?
    private var lastIdentifier: String?

    func deliver(_ response: UNNotificationResponse) {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let request = response.notification.request
        DispatchQueue.main.async {
            guard request.identifier != self.lastIdentifier,
                  let link = request.content.userInfo["link"] as? String, !link.isEmpty else { return }
            self.lastIdentifier = request.identifier
            self.tap = (link, Date())
            NotificationCenter.default.post(name: Self.didReceive, object: nil)
        }
    }

    func consume() -> (link: String, age: TimeInterval)? {
        guard let tap else { return nil }
        self.tap = nil
        return (tap.link, Date().timeIntervalSince(tap.date))
    }

    func clear() {
        tap = nil
    }
}
