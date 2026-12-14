import FirebaseCore
import Foundation

/// Configures the native Firebase app for the backend of the web bundle the shell is about to load.
///
/// Native Google and Apple sign-in (@capacitor-firebase/authentication, skipNativeAuth) take their
/// OAuth client from the native Firebase app, and the web Firebase SDK then signs in with that
/// token. When the native config is staging and the web bundle production (or the other way
/// round), Google sign-in fails with "Google sign-in could not be started". That used to depend on
/// running `set-env.sh` with the right argument before each build, and an OTA bundle could still
/// differ from the one in the build. Both configs now ship in the app
/// (`ios-app/firebase/GoogleService-Info.{staging,production}.plist`), both Google URL schemes are in
/// Info.plist, and the app picks at launch the config whose sender id the web bundle carries.
///
/// The web bundle is the current OTA bundle (Capacitor's `serverBasePath`, set by the updater) or
/// the one built into the app. An OTA update never changes the backend: a shell only updates from
/// the hosting its own bundle came from (utils/shellOtaUpdater.js), so the bundle read here and a
/// pending next bundle always share it. Without a match the default GoogleService-Info.plist applies.
enum FirebaseEnvironment {
    static let configNames = ["GoogleService-Info.production", "GoogleService-Info.staging"]

    static func configure() {
        if let options = optionsForActiveWebBundle() {
            NSLog("Alldone: native Firebase config %@ (matches the web bundle)", options.projectID ?? "?")
            FirebaseApp.configure(options: options)
        } else {
            NSLog("Alldone: native Firebase config from GoogleService-Info.plist (web bundle not matched)")
            FirebaseApp.configure()
        }
    }

    static func optionsForActiveWebBundle() -> FirebaseOptions? {
        guard let script = activeWebBundleConfigScript() else { return nil }
        for name in configNames {
            guard let path = Bundle.main.path(forResource: name, ofType: "plist"),
                  let options = FirebaseOptions(contentsOfFile: path),
                  !options.gcmSenderID.isEmpty else { continue }
            if script.contains("\"\(options.gcmSenderID)\"") {
                return options
            }
        }
        return nil
    }

    static func activeWebBundleDirectory() -> URL {
        let fileManager = FileManager.default
        if let stored = UserDefaults.standard.string(forKey: "serverBasePath"), !stored.isEmpty {
            // Stored as an absolute path; the container moves with every reinstall, so keep only the bundle id.
            let id = URL(fileURLWithPath: stored).lastPathComponent
            if let library = fileManager.urls(for: .libraryDirectory, in: .userDomainMask).first {
                let directory = library.appendingPathComponent("NoCloud/ionic_built_snapshots").appendingPathComponent(id)
                if fileManager.fileExists(atPath: directory.path) {
                    return directory
                }
            }
        }
        return Bundle.main.bundleURL.appendingPathComponent("public")
    }

    /// The webpack main chunk, which holds the web Firebase config (`messagingSenderId:"…"`).
    static func activeWebBundleConfigScript() -> String? {
        let scripts = activeWebBundleDirectory().appendingPathComponent("static/js")
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: scripts.path) else { return nil }
        for name in names where name.hasPrefix("main") && name.hasSuffix(".js") {
            if let script = try? String(contentsOf: scripts.appendingPathComponent(name), encoding: .utf8),
               script.contains("messagingSenderId") {
                return script
            }
        }
        return nil
    }
}
