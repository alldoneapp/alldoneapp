import Combine
import SwiftUI
import UIKit

/// Alldone in the iOS share sheet: turns a link, a text, photos or files into a task.
final class ShareViewController: UIViewController {
    private let model = ShareModel()
    private var phaseObserver: AnyCancellable?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground

        model.onDone = { [weak self] in
            self?.model.cleanUp()
            self?.extensionContext?.completeRequest(returningItems: nil)
        }
        // A swipe down must not end a running upload.
        phaseObserver = model.$phase.sink { [weak self] in self?.isModalInPresentation = $0 == .sending }

        let host = UIHostingController(rootView: ShareView(model: model) { [weak self] in self?.cancel() })
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)

        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        Task { await model.load(items) }
    }

    private func cancel() {
        model.cleanUp()
        extensionContext?.cancelRequest(withError: NSError(
            domain: "app.alldone.ios.ShareExtension",
            code: NSUserCancelledError
        ))
    }
}
