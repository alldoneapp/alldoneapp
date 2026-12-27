import Capacitor
import UIKit

/// Lets the web app set the status bar's text color to match its own light or dark mode.
///
/// Alldone has its own Auto / Light / Dark setting. With the status bar style left at `.default`,
/// iOS picks the color from the device's appearance, so a user who chose Dark on a phone in light
/// mode (or Light on a dark phone) got a dark clock on a dark page. On the iPhone Duo the status
/// bar is a column on the right edge of the app, where this shows at all times.
///
/// `setMode({ mode: "dark" })` makes the status bar text light, `"light"` dark, anything else
/// hands the choice back to iOS. The web side (utils/nativeStatusBar.js) calls it whenever the
/// resolved mode changes; shells built before this plugin just ignore it.
@objc(AppAppearancePlugin)
final class AppAppearancePlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "AppAppearancePlugin"
    let jsName = "AppAppearance"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setMode", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatusColumnTop", returnType: CAPPluginReturnPromise)
    ]

    private let readStatusBar: () -> StatusColumnInsetObserver.Reading

    init(readStatusBar: @escaping () -> StatusColumnInsetObserver.Reading = { .init() }) {
        self.readStatusBar = readStatusBar
        super.init()
    }

    @objc func setMode(_ call: CAPPluginCall) {
        let style: UIStatusBarStyle
        switch call.getString("mode") {
        case "dark": style = .lightContent
        case "light": style = .darkContent
        default: style = .default
        }
        DispatchQueue.main.async { [weak self] in
            self?.bridge?.statusBarStyle = style
            call.resolve()
        }
    }

    @objc func getStatusColumnTop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            let reading = self?.readStatusBar() ?? .init()
            let top: Any = reading.top ?? NSNull()
            let rowSystemWidth: Any = reading.rowSystemWidth ?? NSNull()
            call.resolve(["top": top, "rowSystemWidth": rowSystemWidth])
        }
    }
}
