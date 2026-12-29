import Foundation

// Compiled into the app, the widget extension and the watch app.

/// The widget and the watch POST their token to the stored endpoint (and to `iosWidgetActions` beside it), so
/// only the Alldone `iosWidgetTasks` function may be stored (same rule as IosShareEndpointPolicy). Keep in
/// step with utils/iosDeviceCredential.js.
enum WidgetEndpointPolicy {
    private static let trustedHosts: Set<String> = [
        "europe-west1-alldonealeph.cloudfunctions.net",
        "europe-west1-alldonestaging.cloudfunctions.net"
    ]

    static func isTrusted(_ value: String) -> Bool {
        guard let components = URLComponents(string: value),
              let host = components.host?.lowercased(),
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil else { return false }
        if components.scheme == "https", components.port == nil, trustedHosts.contains(host),
           components.path == "/iosWidgetTasks" {
            return true
        }
        #if DEBUG
        // The local Functions emulator, in debug builds only.
        if components.scheme == "http", host == "localhost" || host == "127.0.0.1", components.port == 5001,
           components.path.hasSuffix("/europe-west1/iosWidgetTasks") {
            return true
        }
        #endif
        return false
    }
}

/// The two functions behind the widget and the watch app (functions/IosWidget).
enum WidgetEndpoint {
    enum Function: String {
        case tasks = "iosWidgetTasks"
        case actions = "iosWidgetActions"
    }

    /// `endpoint` is the stored one, of `iosWidgetTasks`. nil when nothing was answered.
    static func post(
        _ function: Function, _ body: [String: Any], token: String, endpoint: URL, timeout: TimeInterval = 20
    ) async -> (status: Int, data: Data)? {
        var request = URLRequest(
            url: endpoint.deletingLastPathComponent().appendingPathComponent(function.rawValue),
            timeoutInterval: timeout
        )
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body.merging(["token": token]) { $1 })
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let status = (response as? HTTPURLResponse)?.statusCode else { return nil }
        return (status, data)
    }
}
