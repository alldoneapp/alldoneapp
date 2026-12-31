# Alldone iOS app (Capacitor shell)

A [Capacitor 8](https://capacitorjs.com) shell (bundle id `app.alldone.ios`)
that ships the **same web bundle** the web/PWA/Android platforms use. Unlike the
Android TWA (which renders the live site), iOS bundles the web build into the
app — so shipping a web change to iOS means re-running the sync (or, later, the
OTA update channel; see Roadmap).

## How it fits the one-codebase model

- Web code changes: made in the normal app source, nothing iOS-specific except
  branches gated on `isCapacitorShell()` (`utils/CapacitorShell.js` at the repo
  root). The web bundle has **no npm dependency on Capacitor** — inside the
  shell, plugins are reached via the injected `window.Capacitor.Plugins`
  global. Keep it that way: a root dependency change forces new CI images.
- Native shell changes (plugins, Info.plist, icons): live here, rare.

## Build & run (development, points at staging via root `.env`)

```bash
# 1. at the repo root
npm run build-web-webpack
# 2. here: copy web-build into www/ + cap sync
./sync-web.sh
# 3. build + run (any iOS way works, e.g. Xcode: ios/App/App.xcodeproj)
```

## Native Google sign-in (working)

Google blocks OAuth in WKWebView (`disallowed_useragent`), so the shell signs
in natively:

- Plugin: `@capacitor-firebase/authentication` with `skipNativeAuth: true` in
  [capacitor.config.json](capacitor.config.json) — the **web** Firebase SDK
  stays the single owner of the auth session; the plugin only produces a
  Google ID token.
- Web side: `signInWithGoogleRedirect()` in `utils/backends/firestore.js`
  branches to the native plugin when `getNativeGoogleAuthPlugin()` returns one,
  then calls `signInWithCredential` — same session, persistence, and
  `isNewUser` handling as the web popup path. Cancelling the native sheet
  resolves to `null` (not an error).
- Native side: the native Firebase app supplies the Google OAuth client, so it
  must belong to the same Firebase project as the web bundle. Both configs ship
  in the app (`firebase/GoogleService-Info.{staging,production}.plist`), both
  `REVERSED_CLIENT_ID` URL schemes are in `Info.plist`, and
  `FirebaseEnvironment.swift` picks at launch the config whose
  `GCM_SENDER_ID` appears in the web bundle that is about to load (the current
  OTA bundle or the built-in `public/`). A production web bundle in a shell
  built "for staging" therefore signs in fine; before 2026-12-14 that mix failed
  with "Google sign-in could not be started". `./set-env.sh` now only picks the
  fallback `GoogleService-Info.plist`, used when no web bundle can be read. The
  web bundle is still chosen separately: a production shell build needs the
  CI-built production web bundle, not a local `build-web-webpack` (which uses
  the root `.env` = staging).

The plist is referenced in `App.xcodeproj/project.pbxproj` as a bundled
resource (ids `AB00DDEE...FF`).

## Native Share Extension

The `ShareExtension` target adds Alldone to the iOS share sheet for web links,
text, pictures and documents. It opens a small native task composer (en/de/es):
title, note, the link and the files, each of which can be removed. Return in the
title or **Add** creates the task. It is initially written to a writable project
and stamped for the same automatic project-routing pipeline used by All Projects.

- A link ends up behind the title in the task name, where the task list shows it
  as a link. A long or multi-line text gives a short title and the full note.
- Files are uploaded by `iosShareTask` to `feedAttachments/` and embedded in the
  task description as the editor's media tokens. Pictures are scaled to 2048
  pixels and saved as JPEG first, which also drops their location (GIFs stay as
  they are). Limits: 10 files, 10 MB each, 20 MB in total (Cloud Run refuses
  bodies above 32 MB), enforced in `SharedContent.swift` and in the function.
- The request body is written to disk piece by piece: iOS ends an extension
  that needs much more than 100 MB of memory.
- The activation rule in `Info.plist` is a predicate. With the simple dictionary
  form Alldone was missing from the share sheet of a PDF in Safari.
- A failed share keeps the input; a retry sends the same `requestId`, so it
  cannot create the task twice.

The extension cannot use the web app's Firebase session, so the signed-in
Capacitor app provisions a narrowly scoped, revocable share token through
`mintIosShareExtensionToken`. The token and endpoint are shared with the
extension through App Group `group.app.alldone.ios`; logout revokes the token
and clears it locally. A newly installed native release must be opened once
while signed in before its Share Extension can add tasks.

Before an archive can be signed, register both the Share Extension bundle ID
(`app.alldone.ios.ShareExtension`) and App Group (`group.app.alldone.ios`) in
the Apple Developer account, then enable the group for both targets' signing
profiles. This is a native-shell change and therefore requires a TestFlight or
App Store release; OTA cannot add the target or entitlement.

Release in this order:

1. Deploy `mintIosShareExtensionToken`, `revokeIosShareExtensionToken`, and
   `iosShareTask`.
2. Deploy/sync the web bundle that provisions the scoped credential.
3. Archive and release the native app with the Share Extension embedded.

## Home Screen widgets (PT-5866)

The `AlldoneWidget` target holds three widgets and two controls:

- **Alldone** (`app.alldone.ios.widget.tasks`): small shows the number of open tasks, the assistant's picture (opens the chat) and a "+",
  medium adds the first tasks (a row for the project, below it one for each goal and for "General tasks" beside goals;
  spare height goes between the rows, most above projects, less above goals, least above tasks), large and
  larger (including the tall one of the iPhone Duo, iOS 27) show
  the grouped list with the number of tasks that did not fit ("more"), the next meeting with a button to join,
  and the assistant's chat below. It also has the lock-screen sizes. "Edit Widget" limits it to some projects. The "+" opens the app's add-task popup.
  The focus task has the blue outline of the app's task list (AT-3449), no symbol. Projects, goals and "General tasks"
  look as in the app's flat list: the project is a strip in its colour, a goal a quiet heading in the project's colour
  with its progress as a ring, "General tasks" the same with an icon, no frames. `iosWidgetTasks` sends the `progress`.
  A task opens the task list at its row and leaves the focus task alone, like in the assistant mode's task pill.
- **Assistant** (`…widget.chat`): the latest messages, a writing field and the microphone.
- A microphone for the lock screen.
- **Voice message** (`…widget.voice-control`, iOS 26+): for Control Center, the lock screen and the
  Action Button.
- **Record meeting** (`…widget.meeting-control`, iOS 26+): the same places, and the Apple Watch. See below.

How it works:

- `iosWidgetTasks` (`functions/IosWidget/`) answers everything in one call: the count (same rules as the
  Mac menu bar app), the list, the next meeting, the default project's assistant with its picture, and the
  last messages of its chat. Order and grouping are the task pill's, from `functions/shared/todayTasks/`,
  which the app uses too (`__tests__/todayTasksPreviewParity.test.js`).
- `iosWidgetActions` does the two things the widget may change: `completeTask` and `voiceMessage`.
- The app provisions a scoped token with `mintIosWidgetToken` (`utils/iosWidgetCredential.js`) and hands
  it over through the App Group. Logout revokes and clears it. A rejected token is dropped by the widget;
  the next start of the app gets a new one. A new release must be opened once while signed in.
- Taps go through `WidgetLaunchInbox` to `utils/iosWidgetLaunch.js`: a task, today's list, the chat with
  the keyboard up (`chat`), or a recording in the chat (`voice`).
- **Unread messages.** `iosWidgetTasks` counts them like the app's red Chats badge (`unreadMessages.js`: followed
  chats, no archived projects or templates). Above zero the red number takes the place of the assistant's
  picture, in the widgets and in the watch app, and a tap still opens the chat. In the chat only the latest answer
  carries it, and where only own messages show, it stands before the writing field.
  In the widgets a tap on the number opens the chat with "Unread only" on and without the keyboard (AT-3451). Where it
  is part of a bubble, the bubbles are the target, and in the small Assistant widget all but the microphone. The tap
  arrives as `chat` with `unreadOnly`, so an older web version still opens the chat.
- **Voice messages.** From iOS 26 the microphone records without opening the app (`VoiceMessageRecorder`,
  Live Activity and Dynamic Island, at most 5 minutes); a second press sends. A recording that could not be
  sent stays on the device and can be sent again or discarded. Its file name is the `requestId`, so it
  cannot arrive twice. Up to iOS 25 the microphone opens the app instead.
- The colours of the chat are copied from `chatColors.js` into `AlldoneWidget/ChatView.swift`. Change both.
- **Refreshing.** iOS limits it: every 30 minutes, about every 2 minutes while an answer is awaited (iOS may
  stretch both), and whenever the app goes to the background. From iOS 26 the assistant's answer and a
  change of the unread number also send a widget push (`functions/IosWidget/widgetPush.js`, topic
  `app.alldone.ios.push-type.widgets`). It needs the function secrets `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_PRIVATE_KEY`; without them it does nothing.

The bundle ID `app.alldone.ios.Widget` is registered with the App Group `group.app.alldone.ios` and Push
(2026-12-28). Release order as above: first the functions (`mintIosWidgetToken`, `revokeIosWidgetToken`,
`iosWidgetTasks`, `iosWidgetActions`, `iosShareTask`), then the web bundle, then the native app.

Verified in the iPhone Duo simulator (iOS 27.3) against a mock server: the tall size on both screens, taps on
task, chat and microphone, ticking a task, the project filter, joining a meeting, recording from the widget
and from Control Center, a failed send and its retry, and sharing a link, a text, photos and a PDF. Not
verified: a real device, the deployed functions, the sign-in handing over the token, the arrival of a widget
push (the simulator cannot receive one), the Action Button, tinted Home Screens. Once the simulator showed
the old picture for a while after a tick; check on a device that the list updates at once. Seen again on
2026-12-29: the widget had fetched the new list a second after the tick, but still drew the old one a minute later.

## Recording a meeting with one tap (AT-3399, iOS 26+)

One tap records at once, with the app closed or the phone locked: the control **Record meeting** (Control Center,
lock screen, Action Button), the red button in the Home Screen widgets, and the stop button in the Live Activity.

- **The phone only records.** `MeetingRecorder` writes blocks of 10 s (16 kHz mono WAV, the format of the web
  recorder) to Application Support/`Meetings/<id>/`. Transcription, Gold and the note are the web app's
  (AT-3398): `utils/iosMeetingRecorder.js` fetches the blocks through `IosMeetingRecorderPlugin`, puts them into its
  queue and deletes them here. The recording is transcribed as a whole, with speakers. So the text appears once Alldone is opened, not while it is closed.
- **Apple Watch, two ways.** Since watchOS 26 the watch offers the controls of iPhone apps in its Control Center,
  the Smart Stack and for the Action button of the Ultra. They run on the iPhone, which records. The watch leaves
  out controls that open the iPhone app: `MeetingRecordingIntent` must stay `.background` only.
- **The watch app records by itself** (the red one of its three buttons, `AlldoneWatch/MeetingRecorder.swift`), also without
  the phone and with the wrist down (`UIBackgroundModes: audio`). It cannot start the iPhone's recorder: a
  WatchConnectivity message gives the iPhone app no right to a Live Activity or the microphone in the
  background. It writes one AAC file (ADTS, so that a crash leaves it readable; about 11 to 14 MB an hour) and
  sends it with `transferFile`. `App/WatchMeetings.swift` turns it into the same blocks as above.
- **The watch deletes a recording only after the phone app's receipt** (`WatchRecording.receipt`). `didFinish` without an
  error is no proof: in the simulator it came although the phone app never got the file. Without a receipt the
  watch sends again after an hour; the phone keeps the last 100 ids, so a repeat makes no second note.
- **The Live Activity is required.** iOS ends a recording that began in the background without one. If Live
  Activities are off for Alldone, nothing is recorded. The same first tap asks to allow them, on the lock screen.
- **Cold start (PT-5879).** iOS can refuse the microphone to an app that was not open for a while; the simulator never
  does. So the recorder opens the microphone right before it shows the Live Activity, tries again for 1.5 seconds, and
  then the widget's button (`ToggleMeetingRecordingIntent`) brings the app to the front and records there. The controls
  cannot do that last step, see above. A second press within 2 seconds of the start does not stop the recording: it
  was meant for the app that was still starting. The log names the refusal (`Meeting: could not record`, with the code).
- **Microphone.** A background start cannot ask for it. The Live Activity says so, and the app asks when opened.
- **Interruptions.** A phone call pauses the recording. It goes on by itself when iOS reports the end, else with
  the button in the Live Activity or when the app is opened. It does not start during a call, a dictation or a
  voice message, and ends by itself after 4 hours of audio (about 116 MB an hour).
- **Crash or force quit:** the blocks on disk are the recording; at most the last 10 s are lost.
- **Accounts.** A recording belongs to the account that was signed in. Signing out ends it and keeps it for the
  next sign-in of that account.
- It hears the room. An online meeting on headphones needs the tab recording in the browser.

Verified in the simulators (iOS and watchOS 27.3, 2026-12-29): start with the app not running, from the widget (small,
medium, large) and from Control Center, going on while locked, stop in both places, a killed app, and the plugin
called from the web view; on the watch start, stop, going on behind the watch face, a killed app, and keeping the
file without a receipt; on the phone a recording of the watch, one of 30 minutes and a cut-off one turned into blocks.
Verified on a real iPhone with its watch (2026-12-29): both apps install, and a recording becomes a note with its
text in the signed-in account.

Not verified: the cold start of PT-5879 on a real iPhone (the fix was only compiled against test doubles, without
Xcode), the iPhone's control on a watch, the Action Button, a phone call, recording for an hour. The
simulator does not deliver from the watch to the phone. Its Home Screen drew the widget's button late (as with
ticking a task); that is why it is a `Toggle` whose intent looks at the real state.

## Apple Watch app (PT-5870)

The `AlldoneWatch` target (SwiftUI, watchOS 26+) is embedded in the iPhone app and installed with it. It
shows today's tasks with their number in the title and ticks them. They stand under their project's strip and their
goal's heading, as in the widget and the app's flat list; the focus task too, in the app's blue outline. Above them are the three buttons of the small
Home Screen widget (`QuickActions.swift`): write to the assistant, record a meeting, add a task. No complications
yet. watchOS has no web view, so nothing of the web app runs there and all of it is native.

- **Sign-in.** The watch has none. The signed-in web app fetches a token for it with `mintIosWidgetToken`
  (`utils/iosWatchCredential.js`), under an installation ID of its own, so that the watch and the widgets are
  revoked separately. `IosWatchPlugin` stores it, `WatchLink` sends it over WatchConnectivity (App Groups do
  not reach the watch) and `AlldoneWatch/PhoneLink.swift` keeps it. Only phones whose watch has the app
  fetch one. Logout revokes and clears it on both.
- **A token is missing or refused (401).** The watch asks the phone, which iOS starts in the background for
  this. If the phone has no valid one either, the web app fetches it when it is opened next.
- **Tasks.** The watch calls `iosWidgetTasks` (with `tasksOnly`, which skips meetings and chat) and
  `iosWidgetActions` (`completeTask`) itself, also without the phone nearby. Tasks that ask something when
  completed, such as meetings and workflow steps, have a dashed circle and are completed on the iPhone.
- **Chat** (`ChatModel`, `ChatView`): today's chat with the default project's assistant, the one of assistant mode.
  `iosWidgetTasks` with `chatOnly` gives the last 8 messages as plain text with their lines. Mentions, links,
  uploads and hashtags are stored as tokens; `functions/shared/plainText.js` turns them into the words on the app's
  tags (a link to a task or note shows its title, if the user may see it), for the widgets too. For the watch it also
  marks them (`parts`, `nameParts`), and `Text(tagged:or:)` colors them. They cannot be tapped. While an answer is on its
  way the watch asks every 4 s, else every 32 s, and only while the chat is open.
- **Unread number** on the chat button: loaded with the tasks, so when the app comes to the front and when the chat
  is closed. Reading the chat on the watch does not mark it as read, because the token may not write that
  (`docs/claude/security.md`); the number goes when the chat is read in the app.
- **Calling** (`ChatModel.call`): with the button at the top right of the chat. A tap on the assistant always
  opens the chat, without asking "Write" or "Call" first (Karsten, 2026-12-30). It is an ordinary phone call to
  the assistant's number through the iPhone or the watch's own cellular, so it costs what the carrier charges.
  The one-time code dialled after the number opens the account to the caller
  (`docs/claude/voice-and-dictation.md`). The simulator cannot call; on a real watch check that the tones arrive
  (`Phone Call: Routed eligible call` logs `callerAttestation`).
- **Writing** (`Outbox`): the "+" and the message button open the system's text input (keyboard, dictation) at once.
  What was written is stored on the watch until the server has it (`addTask`, `textMessage`), so a lowered wrist, a
  dead network or a killed app loses nothing. It is sent again when the app is opened, the phone is back or something
  else is written; its id is the `requestId`, so the server takes it only once. A task goes into the default project
  and from there through the project routing, as from the share sheet.
  What the server says no to stays in its place, marked "Not sent", to send again or delete. An alert on the Today
  view did not show over the open chat, so the text was just gone (2026-12-29).
- **Shared code** is in `WidgetShared/`: `TasksSnapshot.swift` (the answer), `WidgetEndpoint.swift` (calls
  and allowed endpoints), `WatchHandover.swift` (what phone and watch say to each other).

Building the App scheme builds the watch app too and needs the watchOS SDK. To run it, install the watchOS
simulator (Xcode > Settings > Components). Before an archive can be signed, register the bundle ID
`app.alldone.ios.watchkitapp`; it needs no capabilities. Build and version number must equal the app's: pass
`CURRENT_PROJECT_VERSION` to the whole build, not to one target. Release order: functions, web bundle, native
app.

Verified (2026-12-29) in the watchOS 27.3 simulator (42 mm) against a local server with the real
`iosWidgetTasks` code: the list in German, the empty day in Spanish, ticking, a failed tick, a task for the
iPhone, the last list without a connection. Against a small fake server: the three buttons, sending a message and
getting the answer, adding a task, and a task written without a server that arrives once after the app was killed. On the iPhone 27.3 simulator: storing, replacing and clearing the
token through `IosWatchPlugin`, a foreign endpoint refused, and the Home Screen widget after its code was
split. **Not verified: the handover from phone to watch.** In the iOS 27.3 simulator `WCSession` never
activates, because the service that lists the watch's apps (`appconduitd`) is not registered there
(27.2 lacks it too). It needs a real iPhone and watch: install the watch app while signed in, sign out and in
again, and revoke the token.

To see the watch app in the simulator without a phone, start it with a token as launch arguments:
`xcrun simctl launch <watch> app.alldone.ios.watchkitapp -watch.userId <any> -watch.token <token> -watch.endpointUrl <url>`.

## Verified so far (2026-08-19, simulators + iPad Air 5 device, staging)

- Web bundle boots cleanly from `capacitor://localhost` (login screen pixel-correct)
- Native Google sign-in end to end (system consent → accounts.google.com →
  logged-in workspace)
- Session persists across app termination/relaunch (IndexedDB persistence)
- Sign in with Apple end to end on a real device (needs `apple.com` in the
  plugin's `providers` list — without it the sheet never opens; simulators
  cannot verify this flow at all)
- Content flows edge-to-edge under the home indicator (AT-2321 reservation
  removed repo-wide; ChatInput lifts itself via useHomeIndicatorLift)

## Over-the-air updates (working, self-hosted)

Every web deploy publishes itself as an OTA bundle (`ci/buildOtaBundle.js`,
runs inside web-bundler's npm build): `/ota/latest.json` + an immutable
`/ota/bundle-<sha>.zip` on the same Firebase Hosting as the web app (CORS for
`/ota/**` is in firebase.json — a capacitor:// origin cannot read it
otherwise). The shell checks on boot/foreground (`utils/shellOtaUpdater.js`),
downloads through `@capgo/capacitor-updater` (manual mode), applies with
auto-rollback, and only `channel: 'ci'` bundles ever update (local dev builds
stay put). Two hard-won invariants: `notifyAppReady()` fires at module
evaluation — racing the 60s `appReadyTimeout` against full app bootstrap
loses on slow boots and produces an endless download→revert loop — and the
E2E was verified in the simulator including an update applied while logged
in. Store releases are now only needed for native shell changes.

**The download has a hard deadline (2026-12-11).** The plugin waits
`responseTimeout + 5` seconds for the WHOLE zip (`performDownloadRequest` in
`CapgoUpdater.swift`), then cancels it, marks the bundle `error` and tries
again on the next launch, with the same result. With the default
`responseTimeout` of 20 s that was 25 s for a 25.8 MB zip: the iPhone Duo
simulator got 21 MB in, and any phone below roughly 8 Mbit/s never updates.
Two fixes: `ci/buildOtaBundle.js` leaves the source maps out of the zip (42% of
it; down to 14.9 MB) and `capacitor.config.json` sets `responseTimeout: 120`
(seconds; also the idle timeout of the plugin's other requests). The timeout
is native config: shells built before it keep the 25 s deadline and only gain
from the smaller zip. Diagnose a stuck shell from the simulator log
(`CapgoUpdater … timed out after 25s`) or from the app's preferences, where
`<id>_info` shows the bundle's `status`.

## Assistant voice calls in the background (AT-2496)

The assistant call is a WebRTC connection inside the WKWebView
(`components/UIComponents/AssistantVoiceCallButton.js`). Two native pieces let
it keep running when the user presses Home or locks the screen:

- `UIBackgroundModes: audio` in `ios/App/App/Info.plist`. WebKit proxies the web
  view's AVAudioSession into the host app, so this mode is what keeps the app
  (and with it the capture and the peer connection) alive in the background.
  Without it iOS suspends the app seconds after it leaves the foreground and the
  call dies. App Store review accepts it because the app really does play and
  record audio in the background during a call.
- `CallAudioSessionPlugin.swift` (`CallAudioSession` on `window.Capacitor.Plugins`).
  The web side calls `begin()` before it opens the microphone (category
  `.playAndRecord`, mode `.voiceChat`, Bluetooth + speaker allowed) and `end()`
  after it has stopped its tracks. `begin()` reports `backgroundAudio`, i.e.
  whether the running build carries the mode above, so an older shell logs a
  warning instead of promising a background call it cannot deliver. All of this
  is a no-op outside the shell (`utils/CapacitorShell.js`).

Both are native shell changes and need a TestFlight / App Store release; OTA
cannot add a background mode. Verify on a device, not the simulator: start a
call, press Home, keep talking for a minute, lock the screen, return — the
transcript in the call topic must show the turns spoken while backgrounded.

### Audio devices during calls

Assistant mode's audio settings and the floating call controls expose microphone
and audio-output selectors while connected. The selected input's meter remains live; changing
devices replaces the WebRTC sender track without restarting or unmuting the call.
Device changes and a foreground-only inventory refresh detect newly connected
headsets and fall back to the system route after unplugging. Phones never open
unused microphones for level comparison.

The iOS plugin advertises `audioRouting` in `begin()`, provides `getAudioDevices`,
`setInput` and `setOutput`, and emits `audioDevicesChanged` for AVAudioSession route
changes. It exposes the speaker, the iPhone earpiece and available headset routes.
Bluetooth HFP ties input and output together; selectors reflect the current native
route. Connecting a new headset clears a prior speaker override and prefers that
headset. These plugin methods need a new TestFlight / App Store binary; an older
binary continues using browser routing.

Browsers use `setSinkId` / `selectAudioOutput` when available. Android may expose
Speakerphone and Headset earpiece as communication inputs instead. Safari and other
browsers that do not expose output routing show a system-audio hint rather than
inventing selectable routes. Test iPhone native, Safari and Android with real
headphones: speaker -> earpiece -> AirPods, attach/detach during a muted call,
denied device access, and background/return. Mocked and simulator checks cannot
prove Bluetooth audibility or microphone capture on physical hardware.

## Camera and photo library in file inputs (AT-3351)

There is no native upload code. Every `<input type="file">` in the web app opens WebKit's own menu
(`WKFileUploadPanel`), and its entries need different things from this app:

- **Take Photo or Video** opens `UIImagePickerController`. iOS terminates an app that opens the
  camera without `NSCameraUsageDescription`, so the key must stay in `ios/App/App/Info.plist`
  (pinned by `__tests__/IosShellPrivacyKeys.test.js`). Recording a video also uses
  `NSMicrophoneUsageDescription`. The same camera key is what lets "Record a video"
  (`getUserMedia`) work: WebKit refuses the camera without it.
- **Photo Library** opens `PHPickerViewController`, created without a photo library. It runs
  outside the app and needs no permission, so `NSPhotoLibraryUsageDescription` is deliberately
  absent. A crash there has another cause: get the crash log before adding keys.

These keys are native: they reach a phone with a new Xcode, TestFlight or App Store build, never
over the air. The simulator has no camera and does not show the camera entry, so test on a device.

## Push notifications

`ios/App/App/IosPushPlugin.swift` (permission, token, taps); how the server decides what to send is in
[docs/claude/push-notifications.md](../docs/claude/push-notifications.md). It is a local plugin instead of
`@capacitor/push-notifications`: a tap has to survive the login, which that plugin does not offer.

Needed once: the capability "Push Notifications" on the App ID `app.alldone.ios`, and the secrets `APNS_KEY_ID`,
`APNS_TEAM_ID` and `APNS_PRIVATE_KEY` (the widget uses the same key). It must be a key for all topics, not only for
the widget's ("Alldone_app Push" is one). `functions/shared/apnsCredentials.js` reads it with escaped, missing or
replaced line breaks. Capability set on 2026-12-29. The entitlement `aps-environment` is native: it reaches a phone with a new build, never over the air.

## TestFlight builds

The App Store Connect record is called "Alldone.app" ("Alldone" is taken in the store); the name on the
Home Screen stays "Alldone". Build 1.0 (11) was the first upload (2026-12-29). Every upload needs a higher
build number and reaches the internal test group "Alldone intern" automatically.

1. Take the web bundle from production (`https://my.alldone.app/ota/latest.json`) for
   `ios/App/App/public`: a local web build points at staging. Regenerate `ios/App/App/capacitor.config.json`
   from `capacitor.config.json` and keep its `packageClassList`; a stale copy ships old settings.
2. Archive in **Release**, with `CURRENT_PROJECT_VERSION=<n>` for the whole build. A Debug build registers the
   push tokens of the app and the widget for Apple's sandbox.
3. Export and upload with `xcodebuild -exportArchive` (`method` `app-store-connect`, automatic signing,
   `-allowProvisioningUpdates`, `manageAppVersionAndBuildNumber` false). Export once with `destination`
   `export` first and check that `aps-environment` is `production` in the app and the widget.
4. `ITSAppUsesNonExemptEncryption` = `NO` in the app's `Info.plist` answers Apple's encryption question for every
   build from 16 on. It is a legal statement that Karsten made on 2026-12-30 and it covers linked libraries. Ask him
   again before adding encryption of our own, a library that brings its own, or a `publicKey` for
   `CapacitorUpdater`: that would put the updater's own RSA code to use, which is linked but idle today.

**Privacy manifests:** the app, the widget, the Share Extension and the Watch app each have their own
`PrivacyInfo.xcprivacy`, because Apple checks every bundle that contains an executable. When native code
starts using another "required reason" API (UserDefaults, file timestamps, disk space, boot time, active
keyboards), add its reason to the manifest of that target. The manifests do not declare collected data;
that belongs to the privacy details of the store listing.

## Roadmap (in order)

1. **Push notifications** — built (PT-5882), see "Push notifications" above; needs the setup there.
2. **Apple sign-in** — required by App Store review once Google sign-in is
   offered (guideline 4.8).
3. **OTA updates (Capgo)** — CI uploads the same web bundle to an update
   channel so iOS tracks web deploys without store releases.
4. **Store payments compliance** — hide Gold/premium purchase UI inside the
   iOS shell (v1), or adopt StoreKit IAP (later decision).
5. Device testing + TestFlight + App Store listing.
