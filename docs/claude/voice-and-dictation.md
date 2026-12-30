# Voice calls and dictation (Rambler)

Moved out of the root `CLAUDE.md` (2026-11-09); the index there says when to read this file.

## GPT-Live voice calls (in-app, phone, WhatsApp)

Every assistant call uses GPT-Live (`gpt-live-1.1`, AT-3144) for speech and client delegation to the current
assistant's configured chat model, instructions, history and tools. Voice is 40 Gold/min with
a 15-second minimum; backend reasoning uses the assistant's normal model rate. In-app calls use
WebRTC; phone and WhatsApp calls arrive over SIP as `live.transport.incoming` and run on the same
`assistantLiveController`, which greets SIP callers itself (no browser gates playback) and keys
transcripts, tool `sourceChannel` and billing on the session's `channel`. The Realtime SIP path
(`realtime.call.incoming`, `OPENAI_REALTIME_MODEL`) is now only a fallback while the OpenAI webhook
subscription still names it. See `functions/WhatsApp/GPT_LIVE_CALLING.md` for session, billing,
interruption, rollout and verification details. Keep the shared chat execution path and
model-specific pricing; do not introduce a separate voice backend model.

**A PSTN phone call is the account holder only when the carrier says so (NV-35).** Twilio passes
the STIR/SHAKEN verdict as `StirVerstat`; `handleIncomingPhoneCall` records it on the session as
`callerVerified` / `callerAttestation`, and only `TN-Validation-Passed-A` counts. Any other value,
or none (international calls, carriers without STIR/SHAKEN, sessions from before this change), makes
`runLiveAssistant` run as an unverified caller (`functions/shared/callerVerification.js`): no
`getOptimizedContextMessages` (no chat history, memory, instructions or project data) and no Anna
context, a fixed context saying the account cannot be used, `runtime.callerIdentityUnverified`, which
`filterAllowedToolsForRuntimeContext`, `isToolAllowedForExecution`, `interactWithChatStream` (no
implicit `load_skill` or wiki tools) and `resolveKnowledgeBaseAccess` all honour, so only `web_search`
remains, and no `post_voice_answer_in_chat`. WhatsApp and in-app calls are not affected. The
transcript still lands in the account's daily topic for display, but each turn carries
`callerUnverified: true`, and `getOptimizedContextMessages` and the WhatsApp `getConversationHistory`
skip such comments, so a later run never reads a stranger's words as the account holder's. Residual:
an unverified call still spends the account's voice Gold.

**The Apple Watch app proves its caller with a one-time code.** German carriers send no verdict, so every call
from there would be unverified. "Call" on the watch asks `iosWidgetActions` (`startCall`) for a code and dials
`tel:<number>,<code>`; the phone sends it as tones. `handleIncomingPhoneCall` answers with a `<Gather>` only while
a code is waiting for this caller's account, so other calls are not delayed, and Twilio repeats the request with
`Digits`. `functions/WhatsApp/phoneCallCode.js`: 8 digits, 3 minutes, one attempt, stored as a hash, valid only for
the account the caller ID belongs to. A missing or wrong code leaves the call unverified, never refused. The
session then has `callerAttestation: 'one-time-code'`. The watch cannot use the in-app call: watchOS has no
WebRTC and allows no UDP or WebSocket outside CallKit calls and audio streaming (Apple TN3135).

**Any other phone call is proven with a PIN that is part of the number the app shows (2026-12-30).** Nobody sets
it up: `phoneCallNumberSecondGen` (`functions/WhatsApp/phoneCallPin.js`) creates eight digits when the number is shown
the first time, and Anna's task page and her "Customizations" tab (both `WhatsAppAssistantLine.js`) and Settings → Profile (`AssistantPhoneNumberModal.js`)
show `<number>,<PIN>` through `hooks/useAssistantPhoneNumber.js`. Saved like that as a contact, the phone dials the
PIN as tones itself. The PIN can be shown at any time, so `phoneCallPins/{uid}` holds it readable; only the Admin SDK
reaches that collection. Never return it to an assistant, over MCP or to another user. It exists only for a user whose
own phone number is set and belongs to one account, because the call is matched by that number.
`handleIncomingPhoneCall` answers with the same `<Gather>` while the account has a PIN, also a locked one, because
the phone sends the tones anyway and the assistant should not hear them. A call made without the PIN therefore waits
5 seconds. Five wrong PINs in a row lock it until the user creates a new number; fewer or more than eight digits count
as lost tones, not as a guess. The one-time code of the watch is tried first, so that it never counts as a wrong PIN.
Twilio keeps the `Digits` in its own request log; our code must not log them. The session has
`callerAttestation: 'phone-pin'`.

**A call proven by the PIN or the watch code may do everything a WhatsApp call may**
(`isPhoneCallProvenByCode`): account context, all tools enabled on the assistant, and wiki corrections, which a call
with only STIR/SHAKEN attestation does not get.

**Phone and WhatsApp calls need the OpenAI webhook on `live.transport.incoming`.** Until 2026-12-29 it still named
only `realtime.call.incoming`, and every such call failed with "Dial failed" (`gpt_live_sip_subscription_required`).

**A slow OpenAI webhook must not lose the call (AT-3423, 2026-12-30).** An unanswered SIP call to OpenAI fails after
about 15 seconds. On 2026-12-30 at 12:00 the first request to `openAIRealtimeCallWebhook` took 20, although its
instance was already running: `index.js` loads the handler (and `assistantHelper.js`) only on the first request, so
`minInstances` alone would not have helped. In the logs this is `Dial failed` followed by `Route rejected {
reason: 'invalid_route' }`. Two things guard against it:

- `callWebhookWarmup.js` sends the webhook a GET, which only loads the module, when the watch asks for its code and
  when the call first rings. It waits until the request is sent, not for the answer.
- When the Dial fails and the webhook never picked the call up (session still `routing`), the status callback dials
  OpenAI once more with a new route (`renewCallRoute`, `redialedAt` on the session). `Dialing again` in the logs of
  `phoneCallStatusCallback` marks it. Not after `busy`, which is our own refusal, or when the caller is gone.

A `failed`, `busy` or `no-answer` notification of the SIP leg is therefore ignored: the Dial action reports the same,
and the notification was seen 13 seconds late, when it would end the second attempt.

**A voice call is a read of its topic, so it is gated like one (NV-28).** `startAssistantBrowserCall`
loads the topic's recent comments into a live session the caller controls. `resolveBrowserCallTopic`
therefore requires `projects/{projectId}.userIds` membership and a place in the topic's `isPublicFor`,
the same rule `assertObjectAccess` applies to `askToBotSecondGen`. It used to accept anyone listed in
`creatorId`, `lastEditorId`, `members` or `usersFollowing`, and `members` keeps every former commenter
after a topic is made private.

## Assistant voice calls survive the background differently on every platform (AT-2496)

**The call is a browser WebRTC connection to OpenAI, and the "recording" is a server-side text
transcript.** `AssistantVoiceCallButton` owns the `RTCPeerConnection`, the mic stream and a hidden
`<audio>` element; the Cloud Function only brokers the SDP, and the sideband controller writes
transcript turns into the call topic — no audio is ever recorded. So "the call continues in the
background" means exactly one thing: the peer connection and the capture keep flowing while the
page is hidden. What can keep them flowing is decided per platform, and
`components/UIComponents/assistantCallBackground.js` is the one place that spells it out:
desktop and Android (a TWA renders in Chrome, which owns the mic and its own "microphone in use"
notification) keep a capturing tab alive on their own; the **iOS Capacitor shell** needs the
`audio` entry in `UIBackgroundModes` (`ios-app/ios/App/App/Info.plist`) because WebKit proxies the
web view's AVAudioSession into the host app, so the app's background mode is what keeps the
capture alive after Home / lock; and an **iOS browser or home-screen PWA has no lever at all** —
WebKit mutes the capture track while hidden and unmutes it on return, which is why the connected
state shows a "keep Alldone open" hint there and nowhere else.

Two rules follow and the component wires them to the connection's lifecycle. **A hidden page never
opens the microphone**: `getUserMedia` is refused from a hidden page, and on iOS the muted track
comes back by itself, so a stall or an `ended` track seen while hidden is only remembered
(`micCheckPendingRef`) and replayed once visible — after `RETURN_MIC_SETTLE_MS`, because replacing
the track during the window in which WebKit unmutes the original would drop the first words spoken
after coming back. The first version of the health monitor did the opposite and, on iOS Safari,
called `getUserMedia` from the background on every stall. **A `disconnected` peer connection gets a
visibility-dependent grace** (`resolveDisconnectGraceMs`: 8s visible, 60s hidden), re-armed on
every visibility flip so a call that really died in the background still ends within seconds of
return rather than a minute later; `connected` cancels it and only `failed`/`closed` are terminal
on their own. The iOS shell additionally gets `CallAudioSessionPlugin.swift` (`CallAudioSession` on
`window.Capacitor.Plugins`): `begin()` configures `.playAndRecord`/`.voiceChat` **before** the web
view opens the mic and reports whether the build carries the background mode, `end()` releases
the session **after** the tracks are stopped; both are best-effort and a failing plugin never stops
a call. The Media Session registration is what Android's ongoing-call notification is built from,
and its `hangup` action is the only one wired to anything (play/pause/stop stay inert — a headset
"stop" must not hang up).

Only a device can verify any of it: jest has no WebRTC and no visibility semantics, so
`AssistantVoiceCallButton.test.js` drives the REAL component against a fake peer connection and
pins the rules, not the platform behaviour. Note the suite unmounts every tree it renders — a
still-mounted component keeps its `visibilitychange` listener and reacts to the NEXT test's events
with the next test's `getUserMedia` mock, which is how a "called twice" assertion came back as
three. The Info.plist mode and the plugin are native shell changes and therefore need a TestFlight
/ App Store release; OTA cannot add a background mode.

**The in-call keepalive must stay inaudible but not silent (AT-3406).** `createSilentAudioKeepalive`
plays an oscillator for the whole call so the tab counts as playing audio. It ran at the Web Audio
default of 440 Hz and -60 dBFS, a steady tone in the audible range. It now runs at 20 Hz with the same
gain: Chromium's `tab.audible` stays true (measured), while gain 0 turns it false. This tone exists
only in app calls, so a noise that is also heard on a phone call has another source.

## Rambler dictation — a microphone can hand the browser digital silence (AT-2357)

On macOS, `getUserMedia({ audio: true })` enables Chrome's default processing chain
(echoCancellation/noiseSuppression/autoGainControl), which routes capture through the system
**Voice-Processing I/O** audio unit. With some input/output device combinations — built-in mic
while output goes somewhere else, virtual audio devices, mic modes — that unit hands the page a
track of **literal digital silence**, while macOS' own input-level meter (which never goes near the
browser) keeps showing a healthy level. It works with AirPods because input and output are then the
same device. **The user-visible symptom is a server error**: MediaRecorder happily encodes the
silence, the blob is non-empty (Opus compresses silence to a few hundred bytes/s) so the client size
guard passes, the clip uploads, Gold is spent, and Deepgram correctly reports nothing —
`EMPTY_TRANSCRIPT` → "No speech detected". The signature in the Cloud Run logs for
`processramblesecondgen` is the **payload size**: the reported failures were 3.7–5.9 KB against
~102 KB for working takes of the same length in the same session.

`hooks/rambleMicCapture.js` therefore measures the captured signal in the browser, and
`useRambleRecorder` acts on it twice. **Before** recording, `acquireDictationStream` probes (≤350ms,
and a healthy mic clears it on the first read) and re-acquires the mic with the processing chain
disabled when the device delivers bit-exact silence or the track is already `muted`; the aliveness
test is `peak > 0`, so any energy at all — including inaudible self-noise — counts as a working
microphone, which is what keeps a quiet room from being mistaken for a dead device. Because the
rescue happens before `MediaRecorder` starts, the broken take never happens and no speech is lost.
**After** recording, a peak below `SILENT_PEAK_THRESHOLD` (~-66 dBFS, three orders of magnitude
under speech) means the take is never uploaded: no Gold, and a message that names the device instead
of blaming the speech. Everything degrades to "unknown" without Web Audio, and **unknown never
blocks an upload** — a false "silent" verdict would throw away a recording the user actually made.

What is remembered, and what retires it, is the fiddly half. A capture that is silent processed
**and** alive raw is the only proof that the processing path is the broken one, so only that
combination writes the learned record (`rambler.captureMode`), and the record carries the
**deviceId** it was learned on. It is retired three ways, because a workaround that outlives its
hardware is the same bug in reverse: a `devicechange` event drops it (plugging in headphones or
switching the system default does **not** change the `"default"` deviceId, so the event is the only
signal there), a recording whose actual device differs from the learned one re-acquires with the
normal defaults and gets a fresh verdict, and a raw capture that is silent too clears it rather than
pinning a degraded mode forever. Above all that sits the user's own setting
(`rambler.micMode`, Settings → Customizations → "Dictation microphone": Automatic / Standard /
Compatibility) — deliberately localStorage and not the user doc, since it describes one machine's
audio hardware. **An explicit choice is obeyed as written**: no probe, no second acquisition, and a
silent take is reported without overriding it. Pinned by `hooks/rambleMicCapture.test.js` and the
`silent microphone (AT-2357)` block in `hooks/useRambleRecorder.test.js`.

**The processing chain was only half of it: the browser also hands you a different microphone than
macOS does.** The first fix shipped and the same user still failed — with an error naming
"MacBook Pro Microphone" while macOS System Settings was set to his webcam, level meter healthy.
A browser keeps its **own** microphone preference (Chrome: Settings → Site settings → Microphone,
and an installed PWA gets a **separate** entry from the browser tab), and a device pinned there, or
a stale cached `"default"`, outranks the system input source. No web API can read or change that
preference — `enumerateDevices` will not tell you which entry the browser would pick, and
`getUserMedia({audio: true})` just returns it. So switching the capture mode on that device could
only ever produce silence more efficiently, which is exactly what the user saw. Two consequences:
**every re-acquisition pins the device** (`deviceId: { exact }` — `ideal` is a preference the
browser may silently ignore, and a silently ignored pin means the probe measured one mic and the
recording used another), and when the acquired device is silent **both** ways the automatic path
**walks the other audio inputs** (`findWorkingInputDevice`, capped at `MAX_FALLBACK_DEVICES`) and
records from the first one that is alive, remembering it as `rambler.inputDevice`. Declining to
record from a device that demonstrably produces nothing is the only lever the page actually has.
Alias entries (`default`, `communications`) are never walk candidates — they point at the hardware
we just measured — and neither are devices sharing its `groupId` or label; a candidate that cannot
be opened is skipped rather than retried unpinned, because the unpinned retry would reopen the
device we are escaping. The learned device retires exactly like the learned mode (devicechange,
still-silent raw), and **an explicit device chosen in Settings → Customizations → "Dictation
microphone" is never walked away from**, same rule as the mode. That row now lists the real devices
(`rambler.micDevice`), which is the only thing that can overrule a browser pinned to the wrong mic;
labels are empty until permission has been granted once, hence the opt-in "Show my microphones".
The failure message had to change too: naming only the device we recorded from reads as an
accusation to someone who picked a different one in macOS, and it sends them to the one place that
cannot fix it — it now says the microphone is the **browser's** choice and points at the picker.

**The learned device is a rescue, never the starting point (2026-12-22).** It used to be opened
first, ahead of the browser's choice. Karsten had AirPods set in macOS and in Chrome's microphone
setting, and dictation still recorded "MacBook Pro Microphone" and reported no speech: the walk had
once learned the built-in mic, and `devicechange` only retires that record while a page is open, so
AirPods connected with the tab closed never cleared it. The built-in mic then delivered silence while
the output ran on the AirPods. Now `acquireDictationStream` always measures the browser's choice
first (with the normal processing unless the learned raw mode belongs to that very device). Only
when it is dead does it try the learned device (one pinned raw acquisition, before the raw retry of
the browser's choice and before the walk); a learned device that is gone or silent then is
forgotten. Cost: nothing on a working microphone, one ~350 ms probe more when the browser's choice
is the broken one. An explicit device in Settings still wins over everything and is never walked
away from. Pinned by the three tests after "the walk stops after MAX_FALLBACK_DEVICES" in
`hooks/rambleMicCapture.test.js`.
The reporting user confirmed both halves: Chrome's site-settings microphone was pinned to
"MacBook Pro Microphone", and he was in the **installed PWA**, whose entry is separate from the
browser tab's. He also could not open DevTools — which is why `rambler.lastDevice` records the
device each recording actually came from and the picker shows it under "System default": from
inside a page there is otherwise no way to learn which microphone that resolves to, and a settings
row reading "System default" teaches a mis-pinned user nothing.
Pinned by `components/UIControls/RambleButton.test.js` (message branch) plus the device blocks in
the three suites above.

## Dictation gets a light-to-medium edit, nothing cut (AT-3105, AT-3127, AT-3253, AT-3339, AT-3437)

The rambler's LLM cleanup (`functions/Assistant/ramblerCleanup.js`) has been tuned in both
directions, and both ends failed. Originally it asked for "clear, coherent, well-written" text,
"concise prose", "reasonably brief" comments, a "concise" title and notes "structured for
readability", and the model condensed and summarized what was said (AT-3105). AT-3105 then made it a
near-verbatim transcription (speaker's wording and word order, minimal grammar fixes, no synonyms),
and users found that too raw: spoken German stayed spoken German (AT-3127).

AT-3127 put it in the middle with a long list of rules: the model could restructure and rephrase
sentences and split run-ons, with enumerated fillers and enumerated categories that had to stay
(reasons, examples, conditions, hedges, ...). AT-3253 (below) replaced that list with a short
light-to-medium instruction. Still true from AT-3127: every target gets the same edit strength,
titles included (still one line, never shortened into a summary title). Notes and descriptions get
paragraphs where the topic changes and a list wherever several separate items, steps or points are named, not only on an
explicit "first, second". The assistant persona is background only and may not change edit strength
or kept content, because personas such as "concise answers" pulled the cleanup towards brevity.
Meeting transcription (`transcribeMeetingAudio`, the "Transcribe" tag) never had an LLM step and is
unchanged.

**AT-3253 simplified the system prompt to a light-to-medium edit and leaves the judgment to the
model.** The prompt now says, in a few plain instructions: keep the original structure, order,
meaning, every substantive detail and the speaker's voice; remove fillers, hesitations and
accidental repetitions; fix grammar and punctuation and smooth the wording; replace a word speech
recognition likely misheard with the word the speaker most likely meant in context; do not
summarize, shorten into keywords or add anything. The AT-3127 permission to restructure sentences
and its lists of filler words and preserved categories are gone. A rule-based output check
(rejecting short, number- or negation-losing outputs) was built and then dropped as a product
decision: no special rules or thresholds. `processRamble` still returns the raw transcript only when
the cleanup throws or comes back empty (billing transcription only), with no retry. The per-target
layout rules are unchanged. `ramblerCleanup.test.js` pins the prompt, fails if the AT-3105 verbatim
wording or the restructuring permission returns, and fails if any prompt part asks for brevity.

**AT-3339 (2026-12-24) removed the misheard-word rule and fenced the content.** The kept dictation
samples (15 takes, Scribe v3 Live with a Deepgram comparison) showed the transcripts right and Luna
changing the content in 3 of 10 takes: an unclear sentence asking for the input to keep focus came
out as the opposite request with an invented "visible", the English half of a code-switched sentence
was dropped, and words were added that were never said. The AT-3253 sentence "where a word does not
fit, replace it with the word the speaker most likely meant" invited exactly that guessing. The
prompt now says: an edit of the wording, never of the content; every request, statement, negation
and condition must keep its meaning; parts in another language stay as spoken; the transcript is
usually right, so only glossary spellings are corrected; an unclear passage stays close to the
transcript instead of being guessed. Edit strength, smoothing and the per-target rules are
unchanged, so this is not a return to the AT-3105 near-verbatim wording (the test still forbids it).
Reasoning stays `none`; it was not tested because the comparison had no OpenAI key, and the errors
traced to the instruction, not to missing reasoning. Pinned by the AT-3339 test in
`ramblerCleanup.test.js`, which also fails if the misheard-word rule returns.

**AT-3437 (2026-12-30) removes spoken residue more thoroughly.** Fillers had only half a sentence
next to several "stay close to the transcript" rules, so texts kept "also so", "und so" and
abandoned sentence beginnings. The prompt now has a separate instruction for what only comes from
speaking: filler words and empty phrases (a few German and English examples, "equivalents in any
other language"), hesitations, repetitions and sentence beginnings the speaker abandoned and said
differently. It states that these are not statements, so the keep-every-statement rules do not
protect them, and that such a word stays where it carries meaning ("so" = in this way, a real
doubt). What remains keeps the speaker's own, also casual, words: a trial run without that sentence
turned "guck dir an" into "schau dir an". The AT-3339 content rules, the per-target rules and
reasoning `none` are unchanged. The prompt was tried on four dictations with another small model,
not with Luna (no OpenAI key locally); judge it on kept dictation samples, and if content goes missing, narrow this instruction, not the AT-3339 rules.

## Holding the floating "+" is a hold on the add-task mic (AT-2823)

Pressing and holding the task board's floating "+" (`FloatingAddTaskButton` → `AddTaskTag`
`holdToDictate`) enters the same push-to-talk mode as holding the mic inside the open add-task popup:
ring, slide-to-cancel, timer, and release → transcribe → create the task. It is **not** a second
recorder. After `PUSH_TO_TALK_HOLD_MS` (400ms) the "+" opens the popup and hands the press still in
progress to the title input's `RambleButton` through `components/UIControls/pushToTalkHandoff.js`
(`AddTaskTag` → `RichCreateTaskModal` → `MainModal` → `TaskEditForm` → `InputArea` →
`CustomTextInput3` → `RambleButton`, prop `pushToTalkHandoff`). The "+" keeps tracking the gesture
with `usePushToTalkGesture`; the mic claims the handoff once, starts recording and shows the ring
immediately, and the forwarded release takes the ordinary `resolvePushToTalkRelease` path. Unlike the
mic, nothing records on press-down, because a tap on "+" must never switch the microphone on, so the
first ~400ms are not captured (product decision). A tap shorter than that opens the popup on release,
as before. Two click traps are handled: the mouse press's trailing `click` would reach the popover's
outside-click dismissal, since the "+" stops taking pointer events once a task editor is open, so
`utils/swallowNextClick.js` consumes it (mouse/pen only, since touch produces none). RNW's
`onPress` is also suppressed for `POINTER_CLICK_SUPPRESSION_MS` so the popup is not remounted, and
keyboard activation still opens it. Pinned by `components/Tags/AddTaskTagHoldToDictate.test.js`
(real `AddTaskTag` + real `RambleButton`, real DOM events) and `pushToTalkHandoff.test.js`.

**Letting go closes the popup at once, and the task is created in the background (PT-5424).** Every
release of a hold closes the popup in `AddTaskTag` (`closePopupNow`), whether the take is submitted,
slid out to cancel or too short, so "+" can be held again for the next task while the previous one is
still being created. That only works because the take outlives the popup, which takes two pieces. The
mic stops a submitting take with `stop({ detach: true })`, and `useRambleRecorder`'s unmount cleanup
then leaves it alone: a real MediaRecorder fires `onstop` after `stop()` returns, i.e. after the
popup unmounted, and the old cleanup cancelled it there, losing the task silently. And
`RichCreateTaskModal` registers `createDictatedTaskInBackground` on the handoff
(`setBackgroundSubmit`) on every render. On release `RambleButton` hands the take to it
(`runDetachedRambleSubmit`): it transcribes under the bottom-left `LoadingData` spinner
(`runWithLoading`) and creates the task through the same `persistNewTask` as Enter, i.e. with the
popup's project and Automatic routing. Nothing is inserted into the closed editor. Failures alert
(`reportRambleProcessingError`, "Task could not be created"); offline stays silent as before because
the connection toast explains it. A hold-opened popup never focuses its title (`InputArea`), which on a
phone would open the keyboard under the finger. The hold starts on "Automatic" in All projects and
on the open project inside a single project. Pinned by the PT-5424 cases in
`AddTaskTagHoldToDictate.test.js`, `useRambleRecorder.test.js`, `FloatingAddTaskButton.test.js`,
`RichCreateTaskModal/InputArea.test.js` and
`__tests__/UIComponents/FloatModals/RichCreateTaskModalBackgroundDictation.test.js`.

**The same holds for a hold on the popup's own title mic (PT-5425).** There is no opener to close
the popup, so the mic asks the host: `RambleButton`'s `claimBackgroundSubmit` →
`CustomTextInput3`'s `claimDictationBackgroundSubmit` → `TaskEditForm` (Enter's guards: mention
picker, tag editor, assignee popup) → `RichCreateTaskModal.claimDictatedTaskInBackground`, which
answers `null` (the interactive insert-then-Enter path stays) or `{ dismiss, submit, onFailed }`.
Order matters: the mic stops the take with `{ detach: true }` FIRST and calls `dismiss` only when
the recorder promised to deliver, so a take too short to keep never closes the popup. A draft with
dropped `blob:` files declines, because the popup revokes them on unmount. `dismiss` also locks the
popup's single-flight guard, so one release creates one task. `CustomTextInput3` splits the draft at
the caret at release time through the same `getFinalText` as typing (`backgroundDictation.js`), and
`submit` receives that composed title plus its linked-object URLs. Every failure (a recorder error
such as a silent microphone, a failed or empty transcription, a failed write, and an `onstop` that
never arrives, after `DETACHED_DELIVERY_TIMEOUT_MS`) reopens the draft in the global
`DictationTaskRecoveryModal` (`dictationTaskRecovery.js`), with the dictated title once it is known.
A failed write after a "+" hold is restored the same way. Pinned by
`components/UIControls/RambleClaimBackgroundSubmit.test.js`, the PT-5425 blocks of
`RichCreateTaskModalBackgroundDictation.test.js` and `useRambleRecorder.test.js`,
`TaskEditFormBackgroundDictation.test.js` and `CommentsTextInput/backgroundDictation.test.js`.

## An empty composer shows the mic where Send sits (AT-3025)

In the four send composers (assistant line `AssistantOptions`, Anna pane `AnnaConversation`, chat
`ChatInput`, comment popup `RichCommentModal/EditForm`), an empty draft no longer shows a greyed-out
send button. The send button's place holds a blue mic (`RambleButton variant="send"`) and the usual
small mic hides, so there is only one mic on screen. With text, Send comes back and the small mic
reappears. One rule decides it: `components/UIControls/composerMicSlot.js`
(`resolveComposerMicSlot`). **The two mics are separate `RambleButton`s that both stay mounted**, and
only `visible` changes. A recorder lives inside its button, so moving one button between the places,
or unmounting the hidden one, would cancel a take whose transcript has just filled the field while
the button was still `processing`. For the same reason a busy mic always keeps its place until it is
idle. The CustomTextInput3 hosts pass `sendSlotDictation={{ target, empty, style }}`: the host owns the
slot node next to its send button, the input portals the blue mic into it and reports
`onSendSlotDictationChange(bool)` from a layout effect, so the host hides Send before paint. Anna
renders both buttons itself. Where dictation is unavailable (offline, unsupported browser,
read-only, editing a chat message, a popup with `hideDoneButton`) the old greyed-out Send stays.
Pinned by `composerMicSlot.test.js`, `RambleSendVariant.test.js`, the AT-3025 blocks in the four
hosts' tests, both `SubmitButton.test.js` files and the wiring guard in `dictationVisibility.test.js`.

## Holding the mic: the release follows the touched element (2026-12-14)

On an iPhone, holding the comment popup's blue mic started a take that never ended, and the mic
jumped sideways. A touch's move/end/cancel events go to the element the finger went down on, even
after it left the page, and a detached element's events no longer bubble to `window`. The
innermost element under the finger was the mic icon, which the recording pill replaces as soon as
the take starts, so `usePushToTalkGesture`'s window listeners never saw the release. The hook now
also listens on the touched element itself (`watchTouchTarget`; `lastTouchEvent` keeps one event
from counting twice while the element is still attached). And a held take keeps the button's size:
`RambleButton` draws only the pulsing dot while `hold` is set (the hold overlay shows timer and
level); the wide pill is for a take started with a tap. Pinned by `usePushToTalkGesture.test.js`
(release on a removed element) and `RambleHoldIndicator.test.js`. Not verified with a real
microphone on a phone.

## A recording started from the iOS widget (PT-5866)

`composeAssistantMessage('record')` (`annaHomeBridge.js`) opens the assistant's chat and hands
`RambleButton` a `startRequest`; `'write'` only focuses the composer. Such a recording has no finger on the
button, so it is **sent when it is stopped**, like a hold, and an "x" beside the pill discards it. With a
draft already in the composer the transcript is only added to it. A request expires after 30 s and does
nothing during a call. Pinned by `RambleStartRequest.test.js` and `AnnaConversation.test.js`.

From iOS 26 the widget, Control Center and the Action Button record **without the app**
(`VoiceMessageRecorder.swift`) and send the audio to `iosWidgetActions`, which transcribes it with
`handleProcessRamble` like a dictation in the app and posts the text into the daily assistant chat. The path
above remains for iOS 17 to 25 and for a missing microphone permission.

## Dictation vocabulary — "Alldone" is a homophone of "all done" (PT-4648)

Transcription biases towards a curated product glossary in **two** places, and both are required.
`functions/shared/transcriptionVocabulary.js` is the single source: `getTranscriptionKeyterms()`
feeds Deepgram's Nova-3 `keyterm` parameter (the acoustic layer, in
`functions/Notes/deepgramTranscribe.js`), and `buildVocabularyPromptSection()` is embedded in the
rambler cleanup **system** prompt (the semantic layer, `functions/Assistant/ramblerCleanup.js` — it
sits in the system message because it never varies, so it belongs in the prefix `prompt_cache_key`
caches).

**One layer is not enough, and the reason is the brand itself.** "Alldone" is pronounced exactly
like the ordinary English phrase "all done", so boosting it acoustically trades one error for its
mirror image: _"are we all done here?"_ starts coming back as _"are we Alldone here?"_. Only the
cleanup LLM has the surrounding sentence and can tell the product from the adjective, which is why
the prompt rule is deliberately **two-sided** — it protects the ordinary phrase as explicitly as it
pushes the brand. This is also why Deepgram's `replace` (find & replace) is **not** used here: a
blind `all done` → `Alldone` rewrite would clobber every legitimate use of the phrase.

**`language: 'multi'`, never `detect_language`.** `keyterm` requires an explicit language, and
`detect_language` is the one mode the docs never bless alongside it. Worse, detection **silently
downgrades the model**: it covers 35 languages, Nova-3 does not, and when the detected language is
missing from the requested model Deepgram walks down Nova-3 → Nova-2 → Nova-1 → Enhanced → Base on
its own. **Nova-2 does not support `keyterm` at all**, so keyterms would have died on exactly the
requests nobody can see. `multi` is Nova-3 multilingual (en, es, fr, de, hi, ru, pt, ja, it, nl)
with **word-level** code-switching, which also fits dictation better than per-clip detection — a
mixed-language sentence cannot be represented by picking one language. Detection would _override_
`language`, so the two must never both be set. The accepted trade-off is that a language outside
those ten transcribes worse than it did under detection; the logged `detectedLanguages` is what
makes that visible if it ever happens.

**Dictation now asks for the app language, meetings keep `multi` (2026-12-21).** Karsten found
German dictation quality poor. `multi` is the ten-language code-switching model and is weaker on
plain German than Nova-3's monolingual model. So `processRamble` resolves
`resolveDeepgramLanguage(appLanguage)` (the same value AT-3335 hints with and the cleanup prompt
reads: the client's `language`, else `users/{uid}.language`): `en`/`de`/`es` (region suffix allowed)
get the monolingual model, anything else keeps `multi` (plus the AT-3335 hint, see below). Still an explicit language, so `keyterm` keeps working, and
`detect_language` stays banned. The keyterm-free retry and the empty-dictation retry keep the same
language. Meeting transcription passes no language and keeps `multi`. The trade-off: a user whose
app language differs from the spoken language (English UI, German speech) now gets a wrong-language
model; the `deepgramLanguage` and `transcriptConfidence` fields in the `[processRamble] timing` log
make that visible. Pinned by the `dictation language` blocks in `deepgramTranscribe.test.js` and
`processRamble.test.js`. The samples below exist to judge this change and the next model choice.

**Failure is absorbed, not predicted.** Keyterm support per detected language is not documented, and
a rejected parameter would take down dictation for whoever speaks that language — far worse than
losing a spelling boost. So a 4xx-shaped rejection retries **once** without keyterms and sets
`keytermFallback`; a transport/5xx failure is _not_ retried (it would just fail twice and double the
latency of an outage). A silently degraded configuration therefore shows up in the logs instead of
only in transcript quality.

**Adding terms:** distinctive proper nouns only. Deepgram explicitly warns that generic common words
dilute the prompt and cause false boosts, so no `task`/`goal`/`note`/`assistant` — they are
transcribed correctly already and would only cost accuracy elsewhere. Budget is 500 tokens per
request (Deepgram errors past it; the docs recommend 20–50 terms). Casing is preserved, so write
each term exactly as it should appear. **Never use the legacy `keywords` weight syntax**
(`keyterm=Alldone:2`): Deepgram does _not_ error on it — it accepts the whole string as one literal
keyterm and boosts nothing, so it fails silently and looks like keyterm simply not working.

**The static glossary is the floor; a per-user list is merged on top of it.** A workspace's own
proper nouns — colleagues' names, their employers, project and assistant names — are exactly the
words a speech model cannot guess, and they are per-user by definition. `mergeVocabulary` in
`transcriptionVocabulary.js` is the **only** place the final list is decided, and both
`getTranscriptionKeyterms()` and `buildVocabularyPromptSection()` are thin wrappers over it: if the
acoustic and cleanup layers were allowed to hold different lists, the cleanup could "correct" a
spelling Deepgram was told to emit and the two halves would fight. The static glossary is placed
first and can never be displaced by a workspace term — combined cap 40 (`MAX_TOTAL_KEYTERMS`),
dynamic cap 30.

**Do not put a workspace scan on the transcription critical path (~1s today).** The per-user terms
are precomputed into `users/{uid}/private/voiceVocabulary` (owner read/write under the existing
`users/{userId}/{document=**}` rule — **no rules change**, and the Admin SDK writes it), and a
dictation pays exactly **one document read** for them. `functions/shared/userVoiceVocabulary.js`
implements a **stale-while-revalidate** cache: fresh (< 24h) is used as-is; **stale is used anyway**
for the dictation in flight while a rebuild runs alongside it; only a **cold** miss waits, bounded
by `COLD_BUILD_TIMEOUT_MS`, so a user's first-ever dictation already benefits without a slow
workspace costing them their text. The cache read itself is bounded too
(`CACHE_READ_TIMEOUT_MS`) — it sits directly in front of the Deepgram call on every dictation, and
a timed-out read deliberately does **not** fall through to a build, because a degraded Firestore
would only compound the delay. Triggers on contact/project/assistant writes were rejected as
the refresh mechanism (they pay on every contact edit, for every member, to keep a list fresh that
is only consumed when somebody dictates), as was a scheduled rebuild (it scans the workspaces of
users who never touch the microphone). The lazy cache is self-limiting: a user who never dictates
costs nothing, one who dictates fifty times a day rebuilds once.

**The rebuild must be awaited before the response returns.** Cloud Run may freeze the container once
a response is sent, so an un-awaited rebuild is a cache that never fills — the user would silently
get the static glossary forever and nothing would say why. It started before transcription, so by
the time `processRamble` drains it (`VOCABULARY_REBUILD_DRAIN_MS`) it has already had the whole
transcription + cleanup window and costs no wall clock in practice.

**Two things the scan must not do.** It must filter contacts by `isPublicFor` — this runs through
the Admin SDK, which **bypasses security rules**, so without the filter a colleague's private
contact leaks into another user's keyterm list through a spelling hint. And it must stay on
**active** projects (`resolveScopeProjectIds`): on the reporting account that removes 64 guide
projects full of other people's names, which is also the difference between a bounded scan and an
O(projects) one. Caps are `MAX_PROJECTS_SCANNED` 25 / `MAX_CONTACTS_PER_PROJECT` 200, and what was
skipped is reported rather than silently truncated.

**Ranking is written to reject, not to collect** (`functions/shared/voiceVocabularyTerms.js`, pure
functions). A generic keyterm is not neutral — Deepgram warns it dilutes the prompt and costs
accuracy on every other word — so a candidate must clear a stoplist (Alldone's own domain nouns,
organisational filler, role titles, legal-form suffixes, function words in all ten `multi`
languages) **and** a structural check: at least one meaningful word shaped like a proper noun.
The structural check is what generalizes, since no stoplist can enumerate every generic phrase
("my project" is rejected by shape, not by list). Contact given names are deliberately dropped
while surnames are kept as separate terms — a phrase keyterm does not boost its parts, and
"Somova" is the word a model cannot guess whereas "Anna" collides across a contact list. Company
legal forms are stripped ("Heyflow GmbH" → "Heyflow"). Score is source weight × recency ×
cross-project repetition, and ties break alphabetically so an unchanged workspace always produces
an identical list — non-determinism there would churn the `prompt_cache_key`.

**The cap is on TOKENS, not on terms — a term count silently fails for non-Latin workspaces.**
Deepgram's limit is 500 tokens, and 40 Latin names cost ~110 while 40 Japanese organisation names
cost ~750. The failure is invisible: Deepgram 4xx → the keyterm-free retry re-uploads the whole
audio buffer, so that user's acoustic vocabulary (including "Alldone") is permanently dead AND
every dictation pays a doubled round trip, with `keytermFallback: true` as the only symptom.
`mergeVocabulary` therefore spends a `MAX_KEYTERM_TOKENS` budget using `estimateKeytermTokens`,
which deliberately OVER-counts (2 tokens per non-ASCII character, one per two ASCII characters) —
verified never to under-count across Latin, Cyrillic, CJK, Arabic and Thai, since under-counting is
the only direction that breaks the request. A realistic Latin list scores 217 of 450, so the
ordinary case loses nothing. Related and deliberate: `isDistinctiveTerm`'s proper-noun shape check
only means anything for scripts that HAVE case — `toUpperCase()` is the identity for CJK/Arabic/Thai,
which is why the naive `word === word.toUpperCase()` acronym test admitted **every** caseless word.
Those are now admitted on length alone via `hasLetterCase`, with the token budget (not the shape
check) bounding the damage. **Known gap:** `GENERIC_WORDS` is Latin/Cyrillic-only, so a generic
caseless word (「テスト」 = "test") is not filtered.

**An incomplete scan must never overwrite a good vocabulary.** `scanProject` swallows per-project
errors and contributes nothing for a project it could not read, so a transient blip produces a
shorter — possibly empty — list that is indistinguishable from a genuinely smaller workspace.
Persisting it would stamp `updatedAt: now`, i.e. mark it **fresh**: one blip during a background
rebuild would destroy the user's vocabulary and then serve the empty result confidently for 24
hours, with `vocabularyCacheState: 'fresh'` in the logs saying everything was fine. So a rebuild
with `failedProjectCount > 0` is discarded when a cached document already exists (`hasExistingCache`),
and written only on a cold cache, where some terms beat none.

**Every failure degrades to the static glossary and nothing throws into the rambler.** Losing the
personalized boost is a bad day; losing the dictation is a broken feature. `getUserVocabularyTerms`
has no rejecting path at all, a failing project contributes nothing rather than failing the build,
and a failed cache write still returns usable terms for the dictation in flight. In `processRamble`
even the `require`s are inside the try/catch — the same shape as the `loadCleanupContext` incident,
where a module-level throw surfaced to the user as "Failed to transcribe audio" — and the
post-billing summary call is guarded too, since a throw there would charge the user and then return
an error instead of their text. The rebuild is drained on the failure paths as well as the success
one (`failAfterDraining`), because `EMPTY_TRANSCRIPT` is the documented silent-microphone symptom
(AT-2357) and repeats: each attempt would otherwise pay for a full scan and have it killed by the
container freeze.

**Two smaller traps.** The contacts query orders by `__name__` **descending**: contact ids are
timestamp-prefixed push ids, so an unordered `.limit()` returns the OLDEST contacts, dropping
exactly the newest colleagues while the recency multiplier ranks the survivors by freshness. It
falls back to the unordered query if Firestore rejects the ordering, because a missing index would
otherwise make the project contribute nothing at all. And `sanitizeStoredTerms` re-applies the
build path's normalizer and limits to terms read BACK from the cache — that document is writable by
its owner under `users/{userId}/{document=**}`, and a stored term containing a newline would escape
the `- <term>` bullet structure of the cleanup **system** prompt.

**Observability:** `[processRamble] timing` carries `keytermCount`, `keytermFallback`,
`detectedLanguages` and `summarizeVocabularyUsage`'s raw-vs-cleaned **counts** — never the dictated
content, so it is safe to leave on. That is the only way to tell the layers apart: a brand hit
already in `raw` means keyterm caught it, a hit appearing only in `cleaned` means the LLM fixed it,
and a confusable form shrinking from raw to cleaned while the brand grows is the mirror-image error.
Pinned by `functions/shared/transcriptionVocabulary.test.js` and
`functions/Notes/deepgramTranscribe.test.js` — the latter drives the **real** `@deepgram/sdk`
against a mocked `fetch`, because the wire format is the thing that breaks and a mocked SDK would
green-light a comma-joined keyterm that boosts nothing in production.

**The per-user terms are counted in aggregate and NEVER named.** The static glossary is Alldone's
own vocabulary, so `Alldone: 2` in Cloud Logging is fine; the dynamic list is made of contact names
and employers, and `Somova: 1` would put a colleague's surname — plus the fact that this user
dictated it — into the logs. `summarizeVocabularyUsage`'s third argument therefore produces only
`vocabularyDynamic` totals, alongside `vocabularyCacheState` (`fresh` | `stale` | `cold` |
`unavailable`) and `vocabularyDynamicCount`. `cacheState` is the one to watch: a persistent `cold`
or `unavailable` means the rebuild never lands and the personalization is silently doing nothing.
Note `unavailable` is reported — rather than `cold` — when every project in a build failed to read,
because "an outage" and "a cold build of an empty workspace" are exactly the two states that log
line exists to tell apart. Pinned by `functions/shared/voiceVocabularyTerms.test.js` and
`functions/shared/userVoiceVocabulary.test.js`.

**Meeting transcription shares the same helper.** `functions/Notes/transcribeMeeting.js` used to
repeat the Deepgram call inline with its own copy of the options; it now calls
`transcribeAudioBase64`, so the model, formatting and vocabulary cannot drift between the two paths.

## Dictation language hint (AT-3335, follow-up to AT-3333)

> **Superseded for en/de/es on 2026-12-21.** Karsten chose the monolingual Nova-3 model of the app
> language over `multi` + hint (see "Dictation now asks for the app language" above). The hint code
> stays: `processRamble` passes it only when `resolveDeepgramLanguage` returned `multi`, and
> `buildTranscriptionOptions` attaches it only under `multi`. With today's two allowlists (both
> `de`/`en`/`es`) no hint reaches the wire; it becomes live again if a language is hinted but not
> given its own model. The comparison script below and the kept dictation samples are how to decide
> between the two on real audio.

AT-3333 found that the app language the client sends to `processRambleSecondGen` (`language`, from
`loggedUser.language`) reached the cleanup prompt but never Deepgram. Microphone dictation now also
sends it as Nova-3's **`language_hint`**, on top of `model=nova-3&language=multi`, which stays the
default. A hint biases the per-word language detection without restricting it, so English technical
terms can still come through.

- **Scope: microphone dictation only.** `transcribeAudioBase64` takes `languageHint` as an opt-in
  option, and only `processRamble` passes it. Meeting/note transcription, WhatsApp and live calls send
  the exact request they sent before. `transcribeMeeting.test.js` pins that a meeting chunk passes
  only the audio.
- **Strict allowlist: `DICTATION_LANGUAGE_HINTS = ['de', 'en', 'es']`,** the app's UI languages, each
  in Deepgram's Nova-3 multilingual hint table (https://developers.deepgram.com/docs/nova-3-language-prompting,
  checked 2026-12-21). `resolveDictationLanguageHint` takes the base code (`de-DE`, `de_AT` → `de`) and
  returns null for anything missing, malformed or not listed. Null means `multi` with no hint, as
  before. The code outside the table is the dangerous case: Deepgram fails the **whole** request with
  HTTP 400 `INVALID_QUERY_PARAMETER`. Exactly one hint is sent, the user's own app language. No `en` is
  added next to `de` without test evidence; Deepgram's advice for code-switching is "hint every
  language you expect, or send no hints".
- **SDK ≥ 5.16 is required.** `language_hint` became a request field of
  `listen.v1.media.transcribeFile` in `@deepgram/sdk` 5.16; 5.7.0 dropped it **silently**. The SDK was
  raised to 5.24.0 for this. Before downgrading the SDK, check that the wire test still sees
  `language_hint` in the URL.
- **Bounded retry without the hint.** A 400 is blamed on the hint unless its error text names
  `keyterm` and not the hint. Then the request is retried once without the hint, keeping the keyterms.
  A second 400 still takes the existing keyterm fallback, and a keyterm-named 400 drops the keyterms
  but keeps the hint. Each fallback fires at most once, so there are three requests at most. 401, 403,
  429, 5xx and transport errors never trigger the hint retry. The empty-dictation retry reuses the
  accepted configuration and never re-sends a rejected hint.
- **Observability:** `[processRamble] timing` adds `languageHintRequested`, `languageHint` (what the
  final transcript used), `languageHintFallback`, and `languagesHinted`, which is Deepgram's
  `languages_hinted` echo. A sent hint with `languagesHinted` `[]`/`null` means it was accepted but
  **ignored**. That is the signal to watch for on the EU endpoint, whose `language_hint` support is
  not documented.
- **Pre-rollout comparison, still open:** `functions/Notes/eval/compareDictationLanguageHint.js` runs
  `multi`, `multi+hint=de` and `de+keyterms` on the same recordings and writes the raw transcripts,
  WER and the English terms that survived to one HTML report. Its input is either labeled test
  recordings of `dictationHintSentences.de.json` or real dictations only with
  `--confirm-real-dictations`. The `--dry-run` mode prints the request URLs without a key.

## Kept dictation samples for model comparisons (2026-12-21)

To compare transcription models and settings on real audio, `functions/Assistant/dictationSamples.js`
keeps each dictation of the accounts in `DICTATION_SAMPLE_USER_IDS` (only Karsten's, his decision;
widening it is a privacy change that needs consent and a privacy-policy note). Everyone else's
dictation is still neither stored nor logged.

- **What:** the audio in the default bucket at `dictationSamples/{uid}/{sampleId}.{webm|m4a}`, and a
  document `dictationSamples/{sampleId}` with `rawTranscript` (Deepgram), `cleanedText` (after the
  LLM), `transcription` (model, language, detected languages, confidence, keyterm count/fallback,
  Deepgram request id), `cleanup` (model key, failed), `appLanguage`, `targetKind`, `timings` and
  `audio` (path, bytes, mime type, client duration, `saveError` if the upload failed). Empty
  transcripts are kept too (`rawTranscript: ''`): those are the takes most worth re-running.
- **Who can read it:** only the Admin SDK. Neither the storage folder nor the collection is matched by
  `storage.rules` / `firestore.rules`, so both are denied to every browser.
- **Retention:** 30 days. `expiresAt` is set on write; the daily `cleanupExpiredDictationSamples`
  (03:30 UTC) deletes expired documents with their audio, then any audio file older than 30 days that
  no document points to.
- **Never costs the dictation:** `saveDictationSampleBounded` runs beside the Gold settlement, waits
  at most 8 s, never throws and logs no dictated words.

Pinned by `functions/Assistant/dictationSamples.test.js` and the `dictation samples` block in
`processRamble.test.js`.

## Dictation engine: ElevenLabs Scribe v3 Live (for everyone since 2026-12-30, AT-3427)

It started as an optional engine on 2026-12-21. Since AT-3427 **every** microphone dictation uses it
(Karsten's decision), Deepgram is only the fallback, and the setting "Dictation transcription" is gone.
A stored `users/{uid}.dictationTranscriptionProvider` is ignored. Meeting and note recordings are a
separate path and stay on Deepgram.

**Model:** `scribe_v3_live` since 2026-12-22 (started on `scribe_v2_realtime` one day earlier;
Karsten's call). Same price, token endpoint and message protocol, so only `SCRIBE_MODEL_ID` and the
labels changed. A live check with a German clip and keyterms worked with `commit_strategy=vad`;
v3's new `turn_prediction` strategy closed the socket with 1006 in that check, so the client keeps
`vad`. The model id reaches the browser through the session callable, never hard-coded there.

The browser streams the microphone to ElevenLabs while the user speaks, so the words can be shown live
and the transcript exists when they stop; only the cleanup is left. The recording is still made and
uploaded as before: it is the fallback and it feeds the kept samples.

- **Token, never the key:** `processRambleSecondGen({ scribeSession: true })` (handler
  `createScribeRealtimeSession` in `functions/Assistant/scribeRealtime.js`) checks auth and the Gold pre-check, mints a single-use token (`POST /v1/single-use-token/realtime_scribe`,
  `xi-api-key`, `max_session_duration_seconds=330`), records `scribeSessions/{sessionId}` (Admin SDK
  only) and returns token, model `scribe_v3_live`, the app language (`de`/`en`/`es`, else Scribe
  detects) and up to 100 keyterms / 1000 chars from the shared dictation vocabulary. Needs
  `ELEVENLABS_API_KEY` in the functions env (`envFunctionsHelper.js`, GitLab `GOOGLE_FUNCTIONS_ENV_*`).
- **One function, one cold start (2026-12-22):** the token used to come from a callable of its own,
  `createScribeRealtimeSessionSecondGen`. That second function was never warmed, so a cold start
  delayed `session_started` by seconds and a short take could hit the 5 s start timeout and fall back
  to Deepgram. The token now comes from `processRambleSecondGen`, which the recording start already
  warms (`warmRambleBackend`), and the separate callable is gone (it was never in production). Do not
  split it out again without warming it too.
- **Browser (`utils/scribeLiveTranscription.js`):** starts with the take in `useRambleRecorder` on the
  same stream; an AudioWorklet (ScriptProcessor fallback) taps the mic, a linear resampler makes
  16 kHz Int16, 250 ms chunks go over `wss://api.elevenlabs.io/v1/speech-to-text/realtime` with
  `commit_strategy=vad`. Audio captured before `session_started` is buffered (the token callable can
  be cold). `finish()` sends the final `commit: true` and waits for the last `committed_transcript`
  (1.2 s if nothing was pending, else 4 s). It never throws: no session → `null`; an error mid-take →
  the session id with empty text, because an incomplete live transcript must not replace the recording.
- **Server (`processRamble`):** `liveTranscription` is consumed once per session by its owner within
  15 minutes (`consumeScribeSession`, a transaction). A valid session with text skips Deepgram; an
  invalid session, empty text or a failed check falls back to Deepgram on the uploaded audio.
- **Billing:** the session's server-measured wall-clock time (start of session to submission, capped
  at 330 s) at `SCRIBE_GOLD_PER_SECOND` = 2/60 (**2 Gold/min**, Karsten 2026-12-30; 1.8 before) plus the
  cleanup tokens, as one `rambler` transaction. Wall clock is an upper bound of what ElevenLabs bills
  (it bills open session seconds) and the client cannot shorten it. A session whose text is empty is
  **not** billed: the take falls back to Deepgram at 0.02 (1.2 Gold/min) and only that is charged, so a
  broken live session never costs the user both engines (until AT-3427 it did). Scribe lists at about
  $0.22/h + $0.05/h keyterms, similar to Nova-3.
- **Comparison:** for accounts that keep samples, a Scribe take also runs through Deepgram (unbilled,
  bounded by the sample save) and lands in the sample's `comparison` field.
- Pinned by `scribeRealtime.test.js`, the `Scribe realtime transcript` block in `processRamble.test.js`,
  `utils/scribeLiveTranscription.test.js` and the `Scribe live transcription` block in
  `useRambleRecorder.test.js`.

### Live text while speaking (AT-3427)

- **Path:** `startScribeLiveTranscription({ onText })` reports the text heard so far (committed segments
  plus the current partial) → `useRambleRecorder({ onLiveText })` → `RambleButton`, which passes it to
  its host as `onLiveTextChange(text)` (`''` = nothing to show). During a press-and-hold the words are in
  `RambleHoldOverlay` instead (last three lines, space reserved from the start), because the finger is on
  the field; after the release they move to the field.
- **Only drawn, never content.** `components/UIControls/dictationPreview.js` sets a CSS custom property
  and the class `ql-dictationPreview` on the Quill **container** (Quill observes the root), and
  `CommentsTextInput/styles.css` renders it as `.ql-editor::after` in Text03. The words still change
  while the user speaks; as content they would reach the draft, the undo history and a send. The preview
  sits after the draft, while the finished text is inserted at the caret.
- The raw words stay until the cleaned text replaces them; the button clears the preview **before** it
  inserts, so both are never on screen together. Escape, an error or an unmount removes it.
- **`isFinishing`** (recorder): the last live words arrive up to a few seconds after the microphone
  closed. The mic shows its processing state in that gap and cannot start a second take.
- While recording, the mic floating in a field is a wide pill. A float in `::before` keeps the first line
  clear of it; a single-line field reserves the space behind the words and scrolls to the newest ones.
- A host with its own mic outside `CustomTextInput3` (the Anna composer) calls the ref method
  `setDictationPreview(text)`.
- Pinned by `RambleLiveText.test.js`, `dictationPreview.test.js`, `RambleHoldOverlay.test.js` and, for the
  layout, `browser-tests/at3427/run.js` (real Chromium, input, mic and CSS; simulated recorder).

## Rambler dictation latency optimizations (2026-12-09)

Because no Cloud Function keeps `minInstances` (`cloud-cost.md`), a cold dictation previously paid
5–10s of Cloud Run cold start + module loading (including the 16k-line `assistantHelper.js` cycle),
three sequential trans-Atlantic Firestore reads (`europe-west1` → `nam5`), trans-Atlantic Deepgram
US uploads at default 128–192 kbps audio bitrates, OpenAI default medium reasoning effort on
`gpt-6-luna`, and an extra Firestore read + up-to-4s GA4 HTTP call inside `settleUsageGold`.

The pipeline now eliminates every layer of that wait without any idle Cloud Run cost:

- **Warmup while speaking (`utils/ramblerWarmup.js`, `RambleButton.js`, `processRamble.js`)**:
  Starting a recording fires a rate-limited (3 min per project, 5s global floor) authenticated
  `processRambleSecondGen({ warmup: true, projectId })` call in the background. Warmup boots the
  container, starts Firestore doc reads and lightweight `HEAD` TLS pre-warms to `api.eu.deepgram.com`
  and `api.openai.com` in parallel with eager runtime module requires, initializes cached SDK
  clients, and pre-fetches (and rebuilds if stale/cold) the user's vocabulary and cleanup context
  into a short 3-minute in-memory cache (sharing in-flight promises if a short take stops before
  warmup finishes). Auth, project membership, and Gold balance are NEVER cached and are always
  verified live on submission via a single batched `db.getAll(userRef, projectRef)`.
- **Decoupled from `assistantHelper.js` & compact cleanup context (`functions/Assistant/ramblerContext.js`, `ramblerCleanup.js`)**:
  `processRamble` no longer imports `assistantHelper.js` (`getTokensPerGold` comes from
  `assistantModelRuntime.js`, context from `ramblerContext.js`, reusing already-fetched
  `userData`/`projectData`). Dictation cleanup omits the 4,000-char nightly private assistant
  profile (`assistantProfiles/{uid}`) and caps assistant instructions/descriptions and workspace
  descriptions (workspace proper nouns are already supplied via `userVoiceVocabulary`), cutting
  uncached cleanup input from ~3,100 tokens to ~650–850 tokens. Guarded by
  `assistantModelRuntime.test.js`. `goldHelper.js` also lazy-loads `SendInBlueManager` and `moment`
  so cold dictations never load `sib-api-v3-sdk`.
- **No hidden reasoning on cleanup (`functions/Assistant/ramblerCleanup.js`)**: `resolveCleanupReasoningEffort`
  sets `reasoning_effort: 'none'` for Luna and Terra (which accept `none`, AT-3163), `'low'` for Sol
  (which rejects `none`), and omits the field on OpenRouter.
- **Deepgram EU endpoint + cached client (`functions/Notes/deepgramTranscribe.js`)**: `getDeepgramClient`
  caches clients per key and routes to `https://api.eu.deepgram.com` (co-located with `europe-west1`,
  same API key, full Nova-3 + keyterm support).
- **32 kbps speech audio (`hooks/useRambleRecorder.js`)**: `MediaRecorder` requests
  `audioBitsPerSecond: 32000` (with fallback if rejected), shrinking audio uploads ~4x.
- **Gold analytics reuse (`functions/Gold/goldHelper.js`, `functions/GAnalytics/GAnalytics.js`)**:
  `settleUsageGold` passes the transaction's already-read `userData` to `logEvent` (skipping a
  redundant `users/{uid}` read) with a 1s analytics timeout, and `processRamble` runs
  `drainVocabularyRebuild()` in parallel with `settleUsageGold`.

## One call UI in both shells (AT-3038)

The main app's floating call panel (`FloatingAssistantVoiceCall.js`, rendered by the provider
whenever Assistant Mode is off) renders the Assistant Mode call controls: `AnnaCallAudioControls`
(level meters, the call's name above the timer, the audio settings popover) and `AnnaCallActions`
(mute, enable call audio, hang up), shared with `AnnaConversation`. The card is
`.anna-floating-call` in `anna.css`; because it sits outside `.anna-shell` it sets the
`--anna-*` variables itself from `annaThemeVariables.js` (the same object `AnnaShell` spreads)
and repeats the shell's base button rules. Two differences from the composer are deliberate: the
settings popover opens above the panel's own layer (`settingsZIndex`, the panel is at 100000) and
never as a bottom sheet (`settingsUseSheet={false}`), because a sheet at the modal z-index would
open underneath the panel. The old `VoiceCallDevices` dropdown grid is gone; device switching is
covered by `AnnaCallAudioControls.test.js`, and `AssistantVoiceCallButton.test.js` drives the
panel through its aria-labelled DOM buttons.

## Live recording waveform (AT-3251)

A running dictation take turns the mic into a red recording pill (`UtilityRed100` tint): pulsing dot,
a 7-bar live waveform and the timer. The note recording banner (`MeetingMicrophoneStatus`) shows
the same dot + 9 bars in its heading. Both come from `components/UIControls/RecordingWaveform.js`
(`RecordingWaveform`, `RecordingPulseDot`; the hold overlay's dot is the same component). Controls
are unchanged: tap starts/stops, a hold keeps the AT-2408 overlay, the armed cancel state still shows
the bin, Escape still discards.

**It must stay truthful, and that is the design.** The pill exists only in `RAMBLE_PHASE_RECORDING`
(set after `MediaRecorder.start()`, cleared on stop), and the banner draws it only in `recording`.
`starting`/`stopping` keep a still **grey** dot, so nothing shows red before the microphone is
open or after it closed. The bars move only with measured sound: levels under `NOISE_FLOOR` lie
flat, and the per-bar wobble is multiplied by the level, so silence cannot animate. A level that
**cannot be measured** is `null`, never 0. `useRambleRecorder.getInputLevel` returns `null`
without a monitor or while the AudioContext is not `running` (iOS can keep it suspended, and a
suspended analyser reads zeros that would draw "silence" over speech). `meetingCapture.getLevel`
returns `null` before the first PCM window, after stop, or when the last window is older than
`MEETING_LEVEL_STALE_MS`. A `null` level renders flat and dimmed with
`data-level-mode="unavailable"`: the dot and timer still say "recording", and nothing pretends to
hear. Reduced motion (`useReducedMotion`, i.e. `prefers-reduced-motion`, which iOS "Reduce
Motion" drives) stops the frame loop and the pulse (`data-level-mode="static"`).

The level is polled from an animation frame into `Animated.Value`s, never React state (same rule
as the hold overlay meter). The note recorder takes its level from the PCM the worklet already
posts (`meetingPcmPeak`), with no second analyser and no second microphone. Pinned by
`RecordingWaveform.test.js`, the AT-3251 blocks in `RambleHoldIndicator.test.js`,
`RambleSendVariant.test.js`, `useRambleRecorder.test.js`, `useMeetingRecorder.test.js`,
`meetingCapture.test.js`, `NoteRecordingButtons.test.js`, and in real Chromium (iPhone viewport,
simulated recorder) by `browser-tests/at3251/run.js`. Not verified by any of them: whether a real
iPhone's AudioContext reports `running` during a dictation. If it does not, the pill shows the
honest "unavailable" state instead of moving bars.

## Note microphone: a transcript that is not in the note is an insert failure, not a transmission failure (AT-3218)

`meetingRecorderService` (AT-3398, below) → IndexedDB queue (`utils/meetingQueue.js`) →
`transcribeMeetingAudio` → `insertMeetingTranscript` (Yjs, through y-quill) → `persistMeetingChunk` upload. The reported
"Aufnahme beendet · Transkription ausstehend … Übertragung oder Transkription ausstehend" after a
7-second take was NOT the server: production logs showed every chunk answered 200 with text. The
transcript is written through Yjs, so y-quill hands Quill the change with the binding as source and
`NotesEditorView.handleChange` treats it as a REMOTE change; its `storeInitialUserMentions` read
`op.insert.mention` off every op and threw a TypeError on the `retain` op every insertion not at
index 0 carries. Yjs rethrows observer errors out of `transact`, so every chunk failed once, the
banner showed the catch-all text (an unknown code), and the backoff grew with every chunk.
Rules now:

- Read embeds from a change Delta only through `insertedMentions` (`noteDeltaWork.js`); `retain`
  and `delete` ops have no `insert`. The same bug had broken every collaborator edit since AT-2340.
- `insertMeetingTranscript` reports success when the error came AFTER its transaction committed
  (text and marker are in the note), so a broken editor listener cannot strand a chunk; a failure
  inside the transaction (`note-pending`) still throws and leaves no marker.
- `drainMeetingQueue` turns an exception from `persist` into `note-insert` (own banner text "Transkript
  liegt vor, konnte aber noch nicht eingefügt werden"), keeping audio AND transcript queued, so a
  retry never transcribes again. `note-pending` (a `false` from persist) is unchanged.
- A pass that inserted chunks retries at the base delay; only passes without progress back off.
- The real cause is logged (`Meeting transcription queue will retry`), the banner only shows a category.

Pinned by `hooks/useMeetingRecorder.test.js`, `utils/meetingQueue.test.js`,
`meetingNotePersistence.test.js`, `noteDeltaWork.test.js`, `NoteRecordingButtons.test.js` and
`browser-tests/at3218/run.js` (real note screen in Chromium, generated audio, simulated callable).

**The toolbar under the banner (same ticket).** The toolbar container is a plain div in the editor's
flex column; with the banner its height is `auto`, and with the app's `flex-basis: auto !important`
reset a long note squeezed it to its 76px min-height, painting the editor over the buttons. It is
`flexShrink: 0` now. Past the last AT-2427 fold the bar wraps (`[data-note-editor] #toolbar`), and
`measureToolbarWidths` counts wrapped groups as overflow so the bar does not expand back into it; the
editor avatars sit in a `width: 0; flex-grow: 1` slot so they never force a row of their own. On
phones from 390 to 402px (358 to 370px inside the page gutter) the "more" menu (⋮) is what wraps: the
text starts 32px lower, and before the fix that menu was past the right edge and unreachable. A
browser harness must include the index.html reset to see this; without it nothing shrinks.

## Meeting recording belongs to the app, not to the open note (AT-3398)

`utils/meetingRecorderService.js` is a module singleton with one controller per `userId:noteId` and at most
one recording at a time. `useMeetingRecorder` only connects an open editor to it (`attachEditor`), and
`components/MeetingRecording/MeetingRecordingBar.js` (mounted in `GlobalModalsContainerApp`, above the
assistant) shows a recording whose note is not on screen. Rules:

- **Leaving, closing or loading a note never ends a recording.** Only Stop, losing write access, the end of
  the shared tab, a fatal error (no Gold, no permission, note gone, storage) or signing out do.
  `logoutWeb` calls `shutdown()` before the sign-out; the audio stays queued. The daily reload
  (`dayReloadCoordinator`) and the note's inactivity popup wait while something is recorded.
- **Who writes the text**: the note's editor whenever one is open and ready, otherwise
  `utils/meetingHeadlessNote.js`, which inserts into the stored note and saves through
  `saveNoteContent`. The Web Lock `meeting-editor:<owner>` (shared by editors, exclusive for the headless
  writer) keeps both apart across tabs; `meeting-recording` and `meeting-queue` work as before.
- **No text twice.** The headless writer inserts nothing while the note is on the pending-upload list,
  because that unsaved copy may already hold the chunk; `NotesOfflineCatchUp` must clear it first. Every
  headless insertion is kept as a Yjs update and given to an editor before it inserts anything itself.
- **Pause** hands over the audio so far and closes the microphone. A shared tab stays shared (muted),
  since picking it again needs a click. **An interruption** (call, unplugged device: track `ended` or
  `mute`, suspended context) is a pause nobody asked for: it resumes by itself after
  `AUTO_RESUME_DELAYS_MS`, on `devicechange` and when the page becomes visible. A phone in the background
  waits for the page, because iOS refuses the microphone there. That still means no recording in the
  background on a phone, except with the iOS app's own recorder (AT-3399, below).
- **Tab/screen audio uses the same capture and queue** (`source: 'screen'`), with the microphone mixed in.
  The old MediaRecorder path in `EditorToolbar`, which lost a block on any error, is gone. The date
  heading is written only once sharing began, on a line of its own; the text goes below it. A lost
  microphone does not end a tab recording, it is reported and connected again.
- **Leftover audio** is processed at the next start of the app (`recover`) without opening its note. Chunks
  from before AT-3398 carry no `projectId` and wait for their note to be opened. A note moved to another
  project while audio waits reads as `note-missing`: opening the note still inserts it.
- **`pending` is counted in the queue**, never derived from the running pass: a block that arrives
  during a pass made it 0 for two seconds, and the bar went away although text was missing.
- **Preview**: headless text writes the note's `preview` with the editor's own function (`getNotePreviewText`).
  Without it the lists said "This note has no content" about a full note. It is also recorded when a repeated
  save changes nothing, because the answer to the first one may have been lost.
- Limit: another person's open editor sees headless text only with its next save.

Pinned by `useMeetingRecorder.test.js`, `meetingHeadlessNote.test.js`, `meetingCapture.test.js`,
`MeetingRecordingBar.test.js` and `browser-tests/at3398/run.js` (real note screen, worklet, queue and Yjs in
Chromium; generated sound, simulated callables). Not verified by any of them: a real phone call on iOS, the
real "Stop sharing" bar, and `AnnaShell` bringing the note forward.

### Meetings the iPhone recorded without the app (AT-3399)

The native side, and how recordings of the Apple Watch app join it, is described in `ios-app/README.md`. On the web side `utils/iosMeetingRecorder.js` only moves audio into
the queue above and then calls `recover`.

- Chunk ids are `<recording id>:<block>`, so a repeated import adds nothing twice. Audio is deleted on the
  phone only after every block is durable in IndexedDB. The chosen note is stored with the recording first
  (`setNote`), or an interrupted import would create a second one.
- **Note**: the calendar task whose time fits best (`findRecordedMeeting`, tasks from
  `getMeetingTimeStatsDataSecondGen`), created and linked like `TranscribeTag` does if it has none. Without one,
  or if the calendar cannot be read while online, a new note in the default project. Offline it waits.
- **A new note is announced** (`uploadNewNote(…, { announcement: { creator } })` → `createNoteFeedsChain`): the
  default assistant is the author in Updates and the note counts as unread for the user as well, like the
  meeting notes of alldone.team (`handleMenubarPushNote`). As the user's own action it was only history, and
  nobody noticed the note. The user follows the note in the same batch; that must not clear the counter
  (`batch.notifiesLoggedUser`). The owner stays the user. A recording that goes into a note the appointment
  already had is not announced, as with alldone.team.
- **The note looks like one of the Mac app of alldone.team** (2026-12-29): title `HH:mm | DD.MM.YYYY | topic`, the
  summary, `Meeting Notes — <date>`, a line with duration and language, then a block per speaker with its time.
  `utils/meetingTranscript.js` copies the wording of `saveMarkdown` in its `TranscriptionClient.swift`, also the English
  words; change both. `meetingTranscript.test.js` compares it with that markdown after the real `insertMarkdownToYjs`.
  The note an appointment already had keeps its title.
- **Transcribed as a whole, not block by block** (`whole: true` on the entries): speakers of one request mean nothing in
  the next. The drain leaves the blocks alone until the `:end` entry is there, then `transcribeMeetingRecording`
  (`functions/Notes/transcribeRecording.js`) names the blocks it lacks, `storeMeetingAudio` takes them, and a second
  call transcribes them with `diarize`. The blocks leave the queue only after the text is in the note. A lost
  answer or an interrupted upload continues where it stopped; Gold is taken once, 0.2 per 10 s as for the web recorder.
- **Audio on the server**: `meetingRecordings/{uid}/{sessionId}/` in the default bucket, which no Storage rule opens to
  clients. Deleted once the transcript is stored, else after 3 days (`cleanupExpiredDictationSamples`).
- Such text has no caret: `insertMeetingTranscript` starts a new line at the end of the note.
- The transcript entry carries the `owner` of its recording. Without it the open editor refused the text
  (`persistMeetingChunk` in `NotesEditorView.js`) and the note waited until it was closed (2026-12-30).
- The web recorder is unchanged: it writes live at the caret, without speakers. The Mac app uses another engine
  (ElevenLabs or local), so the text itself can differ.
- Deepgram reports the languages of `multi` in `alternatives[0].languages`, not on the channel, and leaves them out
  of some mixed audio; then they are counted from the words.
- `hooks/useIosMeetingRecording.js` feeds the app-wide bar while the phone records; notes cannot start another
  recording meanwhile. It has no note and no pause.

Pinned by `iosMeetingRecorder.test.js`, `meetingTranscript.test.js`, `meetingQueue.test.js`,
`functions/Notes/transcribeRecording.test.js`, `noteAnnouncementFeed.test.js` (the real feed chain),
`meetingNotePersistence.test.js`, `MeetingRecordingBar.test.js` and `useMeetingRecorder.test.js`.

### Every finished recording gets a summary (2026-12-29)

Web, iPhone, widget and watch, and the Mac app of alldone.team: the user's assistant summarizes the transcript in the
note, "Meeting details" from the calendar included. One prompt for all of them, `functions/Notes/meetingSummaryPrompt.js`,
and one switch, Settings > Customizations > Meeting summary (`users/{uid}.meetingSummaryEnabled`, missing = on). It costs
Gold like any answer.

- **When**: `stop()` (and the takeover from the iPhone) puts an entry `<sessionId>:end` behind the last block in the
  queue. The drain reaches it once all text is in the note and calls `summarizeMeeting`. So it survives a restart and
  waits for a connection. Its `text` is `''`, which makes an older app version treat it as silence.
- It is no audio: `count` and `pending` leave it out (nothing is shown as unfinished), `isEmpty` includes it (the
  service stays until it is done). A failure holds back neither the text of the next recording nor shows an error;
  after 5 attempts, or at once for a permanent refusal, it is dropped.
- **How**: a comment by the user in the chat of the note plus a queued assistant run (`postObjectAssistantMessage`,
  shared with `/api/menubar/assistant-message`), also when the chat's assistant is switched off. Once per recording:
  the request id is `meeting-summary-<sessionId>`.
- **No Gold for nothing**: the server looks for text in its own `meetingTranscriptionResults`; silence gets no summary.
- **Title**: the assistant may replace only an empty title or the one the recording gave its own note
  (`placeholderTitle`). The note of an appointment and a title somebody typed stay.
- **The Mac app** sends `purpose: 'meeting-summary'` and `customPrompt` with its comment. The server takes its own
  prompt unless the user wrote one there, and answers `skipped: true` when the switch is off. Versions before that
  send only the comment and work as before, without the account's switch.
- Limits: a browser tab that is closed or crashes while recording leaves no `:end` entry, so no summary. The
  watch and the widget get text and summary once Alldone is opened on the iPhone.

Pinned by `meetingQueue.test.js`, `useMeetingRecorder.test.js`, `iosMeetingRecorder.test.js`,
`functions/Notes/summarizeMeeting.test.js` and `functions/MenubarApp/menubarMeetingSummary.test.js`.
