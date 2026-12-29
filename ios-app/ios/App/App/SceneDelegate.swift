import UIKit
import Capacitor
import WidgetKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = AlldoneBridgeViewController()
        window?.makeKeyAndVisible()

        deliverWidgetLaunch(connectionOptions.urlContexts)
        if let response = connectionOptions.notificationResponse { PushTapInbox.shared.deliver(response) }
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        if deliverWidgetLaunch(URLContexts) { return }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        if #available(iOS 26.0, *) { Task { await VoiceMessageRecorder.shared.sendUnsent() } }
    }

    // Tasks completed or added in the app show on the Home Screen right away instead of at the
    // widget's next own refresh.
    func sceneDidEnterBackground(_ scene: UIScene) {
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// A tap on the Home Screen widget; the web app follows it through IosWidgetPlugin.
    @discardableResult
    private func deliverWidgetLaunch(_ contexts: Set<UIOpenURLContext>) -> Bool {
        guard let launch = contexts.lazy.compactMap({ WidgetLaunch(url: $0.url) }).first else { return false }
        if case let .join(url) = launch {
            // After a cold start the app has to be on screen before iOS opens another one.
            DispatchQueue.main.async { UIApplication.shared.open(url) }
            return true
        }
        WidgetLaunchInbox.shared.deliver(launch)
        return true
    }
}
