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
/// AT-3377: with the inner display in portrait the status bar is a strip across the top instead, and a
/// Live Activity there grows to the LEFT (pill at the right edge, clock and ring pushed ~75pt left).
/// `rowSystemWidth` is the width the system takes at the strip's right end, from the same two APIs:
/// `.bar(onEdge: .top)` has a right inset of 144pt there without a Live Activity (iOS 27.2.1), i.e.
/// the glyphs' 120pt plus the 24pt clearance Apple also adds below the column's ring.
///
/// The observer publishes both readings (in points, `nil` where that shape of status bar does not
/// exist) on `window.__alldoneStatusColumnTop` and `window.__alldoneStatusRowSystemWidth` and
/// dispatches `alldone:status-column-top-change`. It re-pushes whenever the web view finishes loading
/// (so reloads never lose the values) and exposes `refreshAndRead()` for
/// `AppAppearancePlugin.getStatusColumnTop`.
final class StatusColumnInsetObserver {
    static let globalName = "__alldoneStatusColumnTop"
    static let rowSystemWidthGlobalName = "__alldoneStatusRowSystemWidth"
    static let changeEventName = "alldone:status-column-top-change"

    struct Reading: Equatable {
        var top: Double?
        var rowSystemWidth: Double?
    }

    // Same threshold as `isFloatingActionInInsetColumn` (56 + 2 * 8 = 72pt), also for the top strip's
    // height (`hasStatusRow`): no iPhone's notch or island inset (47-62pt) reaches it.
    private static let minimumColumnWidth: CGFloat = 72
    // Smallest valid column top (below any clock/ring). Guards against bogus 0/tiny readings.
    private static let minimumValidTop: CGFloat = 60

    private weak var webView: WKWebView?
    private var observerView: TrackingView?
    private var loadingObservation: NSKeyValueObservation?
    private var activeNotificationToken: NSObjectProtocol?

    private(set) var current = Reading()
    private var lastPushed: Reading?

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

        // Re-push after every load/reload so the published values are never wiped by a navigation or
        // page reload that did not trigger a native layout change.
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

    func refreshAndRead() -> Reading {
        if let view = observerView {
            measureAndPublish(in: view, forcePush: false)
        }
        return current
    }

    private func measureAndPublish(in view: UIView, forcePush: Bool) {
        let next = Reading(top: computeTop(in: view), rowSystemWidth: computeRowSystemWidth(in: view))
        current = next

        guard forcePush || next != lastPushed else { return }
        lastPushed = next
        pushToWebView(next)
    }

    /// The strip across the top (inner display in portrait): how far the system reaches in from the
    /// right edge. Called from `layoutSubviews()` like `computeTop`, so UIKit re-runs it when a Live
    /// Activity starts, resizes or ends.
    private func computeRowSystemWidth(in view: UIView) -> Double? {
        let bounds = view.bounds
        let safeInsets = view.safeAreaInsets
        guard bounds.width > 0, bounds.height > 0,
              safeInsets.top >= Self.minimumColumnWidth,
              safeInsets.right < Self.minimumColumnWidth else {
            return nil
        }

        var widths: [CGFloat] = []
        if #available(iOS 27.1, *) {
            for region in view.reservedRegions(kind: .occlusion) where region.isActive {
                let frame = region.frame
                // Only what sits in the strip's right half. A region across the whole strip says
                // nothing about where the clock begins.
                guard !frame.isEmpty, frame.minY < safeInsets.top, frame.midX > bounds.midX else { continue }
                widths.append(bounds.width - frame.minX)
            }
        }
        if #available(iOS 27.2, *) {
            widths.append(view.edgeInsets(for: .bar(onEdge: UIRectEdge.top)).right)
        }
        return Self.resolveRowSystemWidth(widths, stripWidth: bounds.width)
    }

    /// The widest plausible reading, or `nil` (the web app then keeps its measured constant).
    static func resolveRowSystemWidth(_ widths: [CGFloat], stripWidth: CGFloat) -> Double? {
        let plausible = widths.filter { $0.isFinite && $0 >= minimumColumnWidth && $0 < stripWidth }
        return plausible.max().map { Double(ceil($0)) }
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

    private func pushToWebView(_ reading: Reading) {
        guard let webView = webView else { return }
        let jsValue: (Double?) -> String = { value in value.map { String(Int($0)) } ?? "null" }
        let script =
            "if (typeof window !== 'undefined') {" +
            "window.\(Self.globalName) = \(jsValue(reading.top));" +
            "window.\(Self.rowSystemWidthGlobalName) = \(jsValue(reading.rowSystemWidth));" +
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
