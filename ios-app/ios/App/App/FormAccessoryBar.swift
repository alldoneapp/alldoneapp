import ObjectiveC.runtime
import UIKit
import WebKit

/// Hides WebKit's form accessory bar, the "^ v ✓" strip iOS shows above the keyboard for a focused
/// field in a web view.
///
/// Karsten (2026-12-14, iPhone Duo): "Das mit der Leiste über dem Keyboard sieht auch nicht so hübsch
/// aus". On the Duo's outer display it floats between a bottom sheet and the keyboard and takes about
/// 50pt of a 678pt screen. The app needs none of it: Return submits (global search, the task and
/// comment inputs handle Enter themselves), popups close through their own ×, and Add task's
/// primary action is its own ✓ in the status-bar column. Safari and the PWA keep the bar; only the
/// shell can remove it, so this reaches a phone with a new shell build, not with an OTA web bundle.
///
/// How: WebKit asks its content view (a private `WKContentView`) for `inputAccessoryView`. That
/// getter is replaced on the class with one that returns nil, as the Capacitor Keyboard plugin's
/// `hideFormAccessoryBar` does. The class is looked up from the live web view, not by name.
enum FormAccessoryBar {
    private static var hiddenClasses = Set<ObjectIdentifier>()

    static func hide(in webView: WKWebView) {
        guard let contentView = webView.scrollView.subviews.first(where: {
            NSStringFromClass(type(of: $0)).hasPrefix("WKContent")
        }) else {
            return
        }
        let contentClass: AnyClass = type(of: contentView)
        let key = ObjectIdentifier(contentClass)
        guard !hiddenClasses.contains(key) else { return }

        let selector = #selector(getter: UIResponder.inputAccessoryView)
        guard let method = class_getInstanceMethod(contentClass, selector) else { return }
        let noBar: @convention(block) (AnyObject) -> UIView? = { _ in nil }
        class_replaceMethod(contentClass, selector, imp_implementationWithBlock(noBar), method_getTypeEncoding(method))
        hiddenClasses.insert(key)
    }
}
