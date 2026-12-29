import Capacitor
import UIKit

/// Tells the web app whether the Gmail app is installed (AT-3400).
///
/// The first time Alldone opens Gmail, iOS asks "Alldone wants to open Gmail". The web view stays
/// visible and focused behind that dialog, so the page cannot tell it from a missing Gmail app and
/// opened the web link in Safari on top of the question. Asking first makes that guess unnecessary.
///
/// `canOpenURL` only answers for schemes listed under `LSApplicationQueriesSchemes` in Info.plist.
@objc(GmailAppPlugin)
final class GmailAppPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "GmailAppPlugin"
    let jsName = "GmailApp"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isInstalled", returnType: CAPPluginReturnPromise)
    ]

    @objc func isInstalled(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let installed = URL(string: "googlegmail://").map(UIApplication.shared.canOpenURL) ?? false
            call.resolve(["installed": installed])
        }
    }
}
