import Capacitor
import Foundation

/// Connects the web app with the Apple Watch app through WatchLink. The web side is utils/iosWatchCredential.js:
/// it stores a token for the watch here, again after a `change` event if there is none. Logout clears it.
@objc(IosWatchPlugin)
final class IosWatchPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "IosWatchPlugin"
    let jsName = "IosWatch"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCredential", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCredential", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearCredential", returnType: CAPPluginReturnPromise)
    ]

    private var changeObserver: NSObjectProtocol?

    override func load() {
        changeObserver = NotificationCenter.default.addObserver(
            forName: WatchLink.didChange, object: nil, queue: .main
        ) { [weak self] _ in
            self?.notifyListeners("change", data: [:])
        }
    }

    deinit {
        if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
    }

    @objc func getCredential(_ call: CAPPluginCall) {
        let link = WatchLink.shared
        call.resolve([
            "isWatchAppInstalled": link.isWatchAppInstalled,
            "installationId": link.installationId,
            "userId": link.userId ?? "",
            "token": link.credential?.token ?? "",
            "endpointUrl": link.credential?.endpointUrl ?? ""
        ])
    }

    @objc func setCredential(_ call: CAPPluginCall) {
        guard let userId = call.getString("userId"), !userId.isEmpty,
              let token = call.getString("token"), !token.isEmpty,
              let endpointUrl = call.getString("endpointUrl"), !endpointUrl.isEmpty else {
            call.reject("The Apple Watch credential is incomplete")
            return
        }
        guard WidgetEndpointPolicy.isTrusted(endpointUrl) else {
            call.reject("The Apple Watch endpoint is not an Alldone endpoint")
            return
        }
        WatchLink.shared.store(.init(token: token, endpointUrl: endpointUrl), userId: userId)
        call.resolve()
    }

    @objc func clearCredential(_ call: CAPPluginCall) {
        WatchLink.shared.clear()
        call.resolve()
    }
}
