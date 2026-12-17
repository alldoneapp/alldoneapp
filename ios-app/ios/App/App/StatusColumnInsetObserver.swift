import UIKit
import WebKit

/// Tracks where the iPhone Duo's system status-bar column ends at the top (camera, Live Activity,
/// clock and signal/battery ring) and publishes that live Y offset to the web app.
///
/// CSS `env(safe-area-inset-*)` only tells the web view the column's width (84pt on the right); it
/// never changes when a Live Activity expands the top of the status bar from ~98pt to ~202pt on the
/// inner display. On iOS 27.1+, `UIView.reservedRegions(kind: .occlusion)` reports the system's
/// occluded rectangles (measured on the Duo outer display as `(382, 0, 84, 174)`, already including
/// Apple's clearance below the Wi-Fi ring) and automatically re-runs `layoutSubviews()` whenever
/// those regions change (Live Activity start/update/end, fold/unfold, rotation). On iOS 27.2+,
/// `UIView.LayoutRegion.bar(onEdge: .right)` reports the same top inset (`174.0`) already on the
/// first layout pass before occlusion regions populate.
///
/// The observer publishes the measured `top` (in points, or `nil` when there is no right status-bar
/// column) on `window.__alldoneStatusColumnTop` and dispatches `alldone:status-column-top-change`.
/// It re-pushes whenever the web view finishes loading (so reloads never lose the value) and exposes
/// `refreshAndReadTop()` for `AppAppearancePlugin.getStatusColumnTop`.
final class StatusColumnInsetObserver {
    static let globalName = "__alldoneStatusColumnTop"
    static let changeEventName = "alldone:status-column-top-change"

    // Same threshold as `isFloatingActionInInsetColumn` (56 + 2 * 8 = 72pt).
    private static let minimumColumnWidth: CGFloat = 72
    // Smallest valid column top (below any clock/ring). Guards against bogus 0/tiny readings.
    private static let minimumValidTop: CGFloat = 60

    private weak var webView: WKWebView?
    private var observerView: TrackingView?
    private var loadingObservation: NSKeyValueObservation?
    private var activeNotificationToken: NSObjectProtocol?

    private(set) var currentTop: Double?
    private var lastPushedTop: Double?
    private var hasPushed = false

    func install(in containerView: UIView, webView: WKWebView) {
        uninstall()
        self.webView = webView

        let trackingView = TrackingView(frame: containerView.bounds)
        trackingView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        trackingView.backgroundColor = .clear
        trackingView.isUserInteractionEnabled = false
        trackingView.onLayout = { [weak self] view in
            self?.measureAndPublish(in: view, forcePush: false)
        }
        containerView.addSubview(trackingView)
        observerView = trackingView

        // Re-push after every load/reload so `window.__alldoneStatusColumnTop` is never wiped by a
        // navigation or page reload that did not trigger a native layout change.
        loadingObservation = webView.observe(\.isLoading, options: [.new]) { [weak self] _, change in
            guard change.newValue == false else { return }
            DispatchQueue.main.async {
                guard let self = self, let view = self.observerView else { return }
                self.measureAndPublish(in: view, forcePush: true)
            }
        }

        // Re-measure when returning to the foreground (a Live Activity may have started or ended
        // while the app was backgrounded).
        activeNotificationToken = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self = self, let view = self.observerView else { return }
            view.setNeedsLayout()
            self.measureAndPublish(in: view, forcePush: true)
        }

        trackingView.setNeedsLayout()
    }

    func uninstall() {
        loadingObservation?.invalidate()
        loadingObservation = nil
        if let token = activeNotificationToken {
            NotificationCenter.default.removeObserver(token)
            activeNotificationToken = nil
        }
        observerView?.removeFromSuperview()
        observerView = nil
        webView = nil
    }

    deinit {
        uninstall()
    }

    func refreshAndReadTop() -> Double? {
        if let view = observerView {
            measureAndPublish(in: view, forcePush: false)
        }
        return currentTop
    }

    private func measureAndPublish(in view: UIView, forcePush: Bool) {
        let nextTop = computeTop(in: view)
        currentTop = nextTop

        let changed = !hasPushed || nextTop != lastPushedTop
        guard forcePush || changed else { return }
        hasPushed = true
        lastPushedTop = nextTop
        pushToWebView(nextTop)
    }

    private func computeTop(in view: UIView) -> Double? {
        let bounds = view.bounds
        let safeInsets = view.safeAreaInsets
        guard bounds.width > 0, bounds.height > 0, safeInsets.right >= Self.minimumColumnWidth else {
            return nil
        }

        let columnLeft = bounds.width - safeInsets.right
        var occlusionTop: CGFloat?

        if #available(iOS 27.1, *) {
            // Reading `reservedRegions(kind: .occlusion)` inside `UIView.layoutSubviews()` opts
            // into UIKit's automatic observation tracking so `layoutSubviews()` re-runs whenever a
            // Live Activity or system indicator appears, resizes, or disappears.
            let regions = view.reservedRegions(kind: .occlusion)
            var maxOcclusionY: CGFloat = 0
            for region in regions where region.isActive {
                let frame = region.frame
                guard !frame.isEmpty else { continue }
                // Keep only regions inside the right status-bar column's upper area (ignore the
                // full-width bottom home indicator or bottom controls).
                let inRightColumn = frame.maxX > columnLeft && frame.minX >= columnLeft - 24
                let inUpperHalf = frame.minY < bounds.height * 0.5 && frame.maxY < bounds.height * 0.65
                guard inRightColumn && inUpperHalf else { continue }
                // Verified on iPhone Duo (iOS 27.2): `frame.maxY` already includes the system
                // clearance below the status glyphs (174pt on the outer display, matching Settings).
                if frame.maxY > maxOcclusionY {
                    maxOcclusionY = frame.maxY
                }
            }
            if maxOcclusionY >= Self.minimumValidTop {
                occlusionTop = maxOcclusionY
            }
        }

        var barRegionTop: CGFloat?
        if #available(iOS 27.2, *) {
            let barInsets = view.edgeInsets(for: .bar(onEdge: .right))
            if barInsets.top >= Self.minimumValidTop && barInsets.top < bounds.height * 0.65 {
                barRegionTop = barInsets.top
            }
        }

        let resolved: CGFloat?
        switch (occlusionTop, barRegionTop) {
        case let (a?, b?): resolved = max(a, b)
        case let (a?, nil): resolved = a
        case let (nil, b?): resolved = b
        case (nil, nil): resolved = nil
        }

        guard let value = resolved, value.isFinite else { return nil }
        return Double(ceil(value))
    }

    private func pushToWebView(_ top: Double?) {
        guard let webView = webView else { return }
        let jsValue = top.map { String(Int($0)) } ?? "null"
        let script =
            "if (typeof window !== 'undefined') {" +
            "window.\(Self.globalName) = \(jsValue);" +
            "window.dispatchEvent(new Event('\(Self.changeEventName)'));" +
            "} void 0;"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private final class TrackingView: UIView {
        var onLayout: ((UIView) -> Void)?

        override func layoutSubviews() {
            super.layoutSubviews()
            onLayout?(self)
        }

        override func safeAreaInsetsDidChange() {
            super.safeAreaInsetsDidChange()
            setNeedsLayout()
        }
    }
}
