# Web shell scrolling, safe areas, modals and popovers

Moved out of the root `CLAUDE.md` (2026-11-09); the index there says when to read this file.

## App shell scrolling (sidebar vs. main content)

The web shell must keep a **definite** height: `html, body, #root { height: 100% }` in
`web-bundler/index.html` (deployed) and `web/index.html` (legacy template). react-navigation
used to supply that height — every screen lived in an absolutely-positioned card — and
migration Stage 2 deleted it, so for a while the shell only had `min-height: 100%`. With no
definite height every `flex: 1` box grows to its content, the inner `CustomScrollView`s
(sidebar body, `MainViewsContainer`, each DetailedView) stop scrolling internally, and the
**document becomes the only scroller**: scrolling the main content then drags the sidebar
navigation and the top bar off-screen (AT-2177), and popovers need scroll-offset hacks
(`getScrollOffsets` in `utils/HelperFunctions.js` is a leftover of that era). Keep
`body { overflow-y: auto }` as the safety valve for a screen with no inner scroller, and keep
`box-sizing: border-box` so the safe-area padding cannot push the shell past 100%.
`__tests__/WebShellScrollContainers.test.js` guards the rule in both templates.

**iOS standalone PWA safe areas (AT-2314)**: both HTML templates keep
`viewport-fit=cover`, the Apple standalone metadata and a light/default status bar, and
pad all four body edges with `env(safe-area-inset-*)`. Never reintroduce the old iOS-only
black `body` background: it was exactly what painted the top and bottom PWA bars black.
Fixed portal content does not inherit body padding. `hooks/useModalSizing.js` therefore
subtracts the measured safe-area rectangle as well as the keyboard, the bottom sheet
paints through the home-indicator region while padding its content above it, and the
vendored `react-tiny-popover` clamps anchored/fixed portals inside the safe rectangle.
The sheet's upward handle over-drag is limited by its remaining top clearance, so a
full-height sheet cannot be pulled into the status/header safe area.
Browsers without safe-area insets resolve every value to zero, preserving desktop,
Android and ordinary mobile-browser geometry. Keep the deployed `web-bundler/` and legacy
`web/` templates/manifests aligned; `__tests__/WebShellScrollContainers.test.js`,
`utils/safeAreaInsets.test.js`, `hooks/useModalSizing.test.js`, and the modal/popover suites
pin the contract.

**Every other popup sizes itself through `utils/modalSafeArea.js` (AT-2339).** AT-2314
above only reached the two surfaces built on `useModalSizing` — the bottom sheet and the
comment popup — because it fixed **position**, not **height**. The vendored popover patch
nudges a portal into the safe rectangle, but a card taller than that rectangle simply
overflows the opposite edge once its top is clamped, and **~10 call sites pass
`disableReposition`, which skips that nudge entirely** (the comment popup is one; it reads
correctly only because `popoverToTop` pins it at a hard 80px). Everything else measured
against the raw window: ~75 popover-content modals capped at `windowHeight -
MODAL_MAX_HEIGHT_GAP`, and the centred `position: fixed` overlay family capped in percent
— `maxHeight: '90%'` is a ~42px top gap on an 844pt iPhone against a 47px inset, which is
how the "new day" popup (`EndDayStatisticsModal`) ended up under the Dynamic Island.

The module is the single authority for popup geometry: `getSafeAreaModalMaxHeight`
(the drop-in for `height - MODAL_MAX_HEIGHT_GAP`), `getSafeAreaModalMaxWidth` (now behind
`applyPopoverWidth`, so the landscape cutout no longer makes a "full width" card overhang),
`getSafeAreaModalMaxHeightBelow` (the mentions dropdown — its top offset is **already** a
clamped viewport coordinate, so subtracting the top inset again would double-count it) and
`getSafeAreaOverlayPadding` via `hooks/useSafeAreaOverlayPadding.js`.

Two rules that are easy to get wrong. **Overlay padding goes on the overlay, never on the
card** — a percentage `max-height` resolves against the containing block's CONTENT box, so
padding the inset-0 centring parent is exactly what makes the family's existing
`'90%'`/`'94%'` caps correct with no per-modal retuning; padding the card would instead
shrink its content. And the padding uses **minimum semantics, `max(existingGap, inset)`,
not additive** — that is what makes the sweep provably non-regressive: a dialog whose gap
already clears the system UI does not move a pixel, so the comment popup's 80px offset is
byte-identical to before and only gains a horizontal clamp. Additive would have shoved the
one surface that was signed off as correct 47px down the screen.

**Minimum semantics are for gaps measured from the SCREEN edge; an offset measured from
the CONTENT area is additive instead.** The two header project switchers pin themselves at
a literal `{ top: 60, left: 16 }` _and_ pass `disableReposition`, so nothing clamps them at
all. But `60` was measured against the app header, and the shell already pads `body` with
`env(safe-area-inset-*)` — so the header starts at `insets.top` while a `position: fixed`
portal does not inherit that padding. `max(60, 59)` would leave one pixel of clearance
under a Dynamic Island; `offsetPopoverInsideSafeArea` (`utils/popoverPositioning.js`)
therefore ADDS the inset and then clamps, so the offset cannot push a tall popover off the
bottom. Getting this backwards is silent — it looks fixed and is still one pixel wrong.

A second sweep covered the spellings the first codemod could not see, and each needed its
own ratchet: a cap re-derived from a local constant (`windowHeight - MODAL_VERTICAL_MARGIN

- 2`, where that constant is exactly the 32 of `MODAL_SAFE_AREA_GAP`—`ConnectRepoModal`even called the inset-aware`useModalSizing`and then discarded its`maxHeight`), a raw
`vh`unit (a fraction of the RAW viewport, blind to the insets — use`getSafeAreaViewportHeightCap`), and a literal `contentLocation` coordinate pair. Treat
  "the guardrail is green" as meaning only "no file matches the idioms we already know";
  the misses were found by auditing for the geometry, not by grepping for the pattern.

The hook exists rather than a bare function call because these dialogs subscribe to redux,
not to the viewport: without its `useWindowSize()` a rotation would leave a landscape
overlay padded with the portrait insets. `__tests__/PopupSafeAreaGuardrails.test.js`
ratchets the whole thing — no component may subtract the raw gap from a window height
again, and every overlay-family member must apply the shared padding **last** in its style
array (first would let the static `paddingTop` it is meant to override win). Note the
`react-tiny-popover` ratchet in `__tests__/ModalSystemGuardrails.test.js` is a **substring**
match over file sources, so even naming the package in a comment counts as a new importer.

**"Open view in new window" cannot reach a browser tab from an installed PWA without an
out-of-scope hop (AT-2345).** The top-right button in every detailed view
(`OpenInNewWindowButton`, plus `OpenInNewWindowModalItem` in the more-menus) was a bare
`window.open(window.location, '_blank')`. That is correct in a browser tab and wrong in an
installed app window: Chromium and WebKit both keep a navigation whose target falls inside
the app's **manifest scope** inside the app, so the click spawns a second PWA window. Neither
manifest declares a `scope`, so it defaults to the `start_url` directory (`/`) — the whole
origin — and every Alldone URL is in scope. Nothing changed in the button; the app only
recently became a _genuinely installable_ desktop PWA (the web-bundler manifest became the
deployed pipeline on 2026-08-04, then the workbox service worker landed with offline support),
and before that a macOS "app" was a plain shortcut window that delegated `_blank` to the
browser. **No web API overrides the scope decision** — the only lever the page has is making
the destination out-of-scope. `utils/openInNewWindow.js` therefore opens the
`openInBrowserTab` Cloud Function (`functions/WebApp/openInBrowserTab.js`, on
`*.cloudfunctions.net`, a different origin and so unambiguously out of scope), which 302s to
the real URL; the browser opens the out-of-scope target in a normal tab and follows the
redirect there. Three carve-outs are deliberate and load-bearing: an ordinary browser tab
keeps the direct `window.open` (no hop, no dependency on the redirector being reachable);
**iOS/iPadOS home-screen apps keep it too** (`navigator.standalone === true` — there `_blank`
already hands the URL to the browser, so the bounce would only add a failure mode); and every
way of failing to build the bounce falls back to the direct call, so the button can never
become a no-op. The redirector is an open-redirect by construction, hence the explicit host
allowlist (`isAllowedRedirectTarget`) — anything not an Alldone origin is 400, never
redirected to. `window.open` must stay **synchronous** in the click handler on every path or
desktop popup blockers eat it. Pinned by `utils/openInNewWindow.test.js` and
`functions/WebApp/openInBrowserTab.test.js`. Note the browser, not the app, has the last
word: if a future Chromium re-captures redirect chains back into the app window, the result
degrades to today's behaviour rather than breaking.

### "Keyboard visible" signal vs. the shell-shrink class (AT-3076, 2026-11-17)

`utils/virtualKeyboard.js` sets two different classes on `<html>`. `app-keyboard-open` means
"the shell is shrunk by `--app-keyboard-inset`". Only the iOS-style inset path sets it, and CSS
plus `useHomeIndicatorLift` depend on exactly that meaning. `app-keyboard-visible`
(`KEYBOARD_VISIBLE_CLASS`) means "a software keyboard is up" on **either** path, including
Android's layout-viewport resize (`interactive-widget=resizes-content`). It is also cleared on a
deferred `focusout` when no field is focused and no inset is measured, so a resize-path reading
cannot stay stuck. UI that should get out of the keyboard's way reads it through
`hooks/useVirtualKeyboardVisible.js`. Do not use `app-keyboard-open` for that: it is never set
on Android. The floating add-task "+" (`FloatingAddTaskButton`) hides while the keyboard is
visible, in the same way it hides while a task editor is open: opacity 0, no pointer events,
hidden from accessibility, "+" shortcut off, and **never unmounted**, because `AddTaskTag` owns
the add-task popup and the web-share auto-open. Pinned by the AT-3076 blocks in
`utils/virtualKeyboard.test.js`, `FloatingAddTaskButton.test.js` and
`hooks/useVirtualKeyboardVisible.test.js`.

### No form accessory bar in the iOS shell (2026-12-14)

The iOS shell hides WebKit's "^ v ✓" bar above the keyboard (`ios-app/ios/App/App/FormAccessoryBar.swift`,
called from `AlldoneBridgeViewController.capacitorDidLoad`). On the iPhone Duo's outer display it
floated between bottom sheets and the keyboard. Nothing in the app needs it: Return submits (global
search's `onSubmitEditing`), popups close through their own ×, and Add task's ✓ is in the status-bar
column. It is native, so it reaches a phone only with a new shell build, never with an OTA bundle;
Safari and the PWA still show the bar. Checked in the simulator: Return still searches, and the
search sheet now ends directly on the keyboard.

### Document scroll after a fold with the keyboard up (iPhone Duo, 2026-12-14)

The document scroll that iOS adds for a focused field is undone once per keyboard opening
(`resetDocumentScrollForKeyboard`, AT-2177). Folding the Duo with a field focused keeps the
keyboard up, and WebKit then scrolls the document again on the outer display. The simulator showed
it animating from 0 to 25px over about 300ms after the new width. Its last step arrives only as a
window `scroll`, with no `visualViewport` event. The page then had `scrollY` 25, an `innerHeight` of
653 on the 678px display, and a `visualViewport.offsetTop` of 25. As a result the top bar was cut
off and the measured keyboard inset came out 25px short. Global search's bottom sheet ran behind the
keyboard's accessory bar, and its column ×
sat over the Wi-Fi ring. A new width now counts as a new screen. For `NEW_SCREEN_SETTLE_MS` after it,
the document scroll is undone on every viewport event and on a few timed passes. After that window,
a scroll belongs to the person again. Pinned in `utils/virtualKeyboard.test.js`.

To check such things on the simulator: the iOS shell's simulator build is a Debug build, so its web
view is inspectable over the simulator's `com.apple.webinspectord_sim.socket` (WebKit remote
inspector protocol), but only while the app is in front. Read-only `Runtime.evaluate` is enough to
read `innerHeight`, `visualViewport`, `scrollY` and element rects.

### iOS 27.3 shrinks the layout viewport for the keyboard, silently (iPhone Duo, 2026-12-14)

The shell's viewport tag carries `interactive-widget=resizes-content` (for Android). From iOS 27.3
on, WebKit honours it: on the Duo's outer display `window.innerHeight` went from 678 to 306 with
the keyboard up, the visual viewport equal to it, so the keyboard inset reads 0 (the Android
path). The iOS 27.2 simulator does not do this: it keeps 678 and only shrinks the visual viewport,
which is why global search looked fine there and broken on Karsten's phone. Three things followed,
each fixed separately:

- **No window `resize`.** WebKit fired only the visual viewport's `resize`. `useWindowSize` and
  react-native-web's `Dimensions` kept 678, so the search sheet stayed 662px high with its top
  336px above the screen. `startVirtualKeyboardViewport` now dispatches a window `resize` when the
  layout size changed without one (`announceSilentLayoutResize`; test "announces a layout resize
  the browser did not, once").
- **Portrait read as landscape.** 466x306 is wider than high, so `getStatusColumnTop` gave the
  landscape top (120) and the column's × sat over the Wi-Fi ring. Orientation decisions use
  `getLayoutHeightWithoutKeyboard()` (the height from before a layout-resize keyboard).
- **Keyboard-tight search never engaged**: it required an inset > 0. `getGlobalSearchSheetLayout`
  also takes `keyboardVisible` (from `useModalSizing`).
- **The bottom safe area stayed.** With the inset at 0, sheets kept the 34px home-indicator padding
  above the keyboard, and Add task's ✓ in the column sat that far too high ("the ok button is too
  high"). `useModalSizing` reports `bottom: 0` while a keyboard is visible without an inset.

- **The "+" stayed high after Add task was cancelled (inner display, Anna split view).** As the
  keyboard closed, the Alldone pane was 669 high a moment before `innerHeight` left 391, and
  `getWorkspaceInsets` added that difference to the bottom inset (34 + 278): `bottom: 336px`, read
  on the phone. Nothing re-rendered afterwards because the pane's size did not change again.
  Workspace insets are now clamped to the screen's (`overlap`), and `useWindowSize` re-renders
  when the window changes around an unchanged pane.

The synthetic `resize` is only for a new height at the same width: on a fold the visual viewport
reports the new size a moment before the browser's own `resize` (seen in the 27.2 simulator), and
that one should not be doubled.

Anything new that asks "is the keyboard up" must not rely on the inset alone, and anything that
asks "portrait or landscape" must not use `innerHeight` while a keyboard is up. The simulator
cannot show this path; on a device, a Debug shell can log page values (`evaluateJavaScript` from
the bridge view controller) to the device console (`devicectl device process launch --console`).

## Modals and Popups

Handle event propagation carefully. Set proper z-index and container `<div>` elements.

**A `document`-level keydown listener never sees a key while a react-native-web `TextInput` has focus (AT-2257).** `TextInput.handleKeyDown` opens with an unconditional `e.stopPropagation()` ("Prevent key events bubbling", upstream react-native-web #612), and React 18 attaches its synthetic listeners at the **root container**, not at `document` — so stopping propagation there kills the **native** event while it is still inside the app tree. Every Escape-to-close handler in this codebase was registered on `document` or `window` in the **bubble** phase: ~116 hand-rolled `document.addEventListener('keydown', …)` sites, `react-dismissible`'s `escape` prop (`keyCode === 27`), `react-tiny-popover`'s `onKeyDown` (window) and `react-hot-keys`/hotkeys-js. All of them were dead whenever a field had focus, which for a modal that autofocuses its input is **always** — the global search modal's `if (key === 'Escape') hidePopup()` was written in 2021 and had never once run in production. The failure is invisible rather than loud: the code reads correctly, and it works the moment you blur the field, which is exactly what you do when you go looking for the bug.

The fix is the **phase**, not the handler. `utils/escapeStack.js` installs ONE `keydown` listener on `document` in the **capture** phase (installed from `AppNavigator`'s `AppContainer`, the one component that mounts once for the whole app and already owns the app's document-level listeners). Capture runs on the way down, before the event reaches the input, so nothing downstream can swallow it. Two things sit on top: a **LIFO stack** for components that opt in via `hooks/useEscapeKey.js` — the most recently mounted layer gets the key, which is what makes a picker opened inside a modal close itself and leave the modal up, and what a bubble-phase `document` listener structurally cannot do (`stopPropagation` does not stop a **sibling** listener on the same node, so the picker and the modal underneath both closed on one keypress) — and a **legacy bridge** for the ~116 popups that are not on the stack: if the event never completes its trip to `document`, it was swallowed, so an equivalent Escape is re-emitted there. Detection is behavioural (a second listener on the document **bubble** phase records arrival), not a guess about which widget swallows what, so the bridge is self-limiting: the day react-native-web stops calling `stopPropagation` it goes quiet on its own, and it never double-fires. Three things it deliberately keeps its hands off, because they own Escape themselves: an in-progress IME composition, a native `<select>`, and Quill's open toolbar picker (`.ql-expanded` — the same selector `GeneralAppShortcuts.openGloablSearchModal` already gates on). It also never calls `preventDefault()`; Escape has real browser-level meaning and the popups only ever wanted to close themselves. **Do not fix this by re-vendoring react-native-web** — that patch was retired on purpose in migration Stage 2. Pinned by `utils/escapeStack.test.js`, `hooks/useEscapeKey.test.js` and `browser-tests/at2257` (a real browser is required: in jsdom every layer involved would be a double, and the defect lives in how they compose).

**Chat message edit dismiss race**: In `components/ChatsView/ChatDV/EditorView/MessageItem.js`, opening the per-message edit `DismissibleItem` directly from the timestamp/pencil click can mount `react-dismissible` early enough that the same click is interpreted as an outside-dismiss click. Symptoms: the edit handler fires, `openModal()` runs, `onToggleModal(true)` is immediately followed by `onToggleModal(false)`, and nothing appears on screen. Defer the `openModal(true)` call with `setTimeout(..., 0)` after dispatching `setActiveChatMessageId(message.id)`, and clear the timeout on unmount. If diagnosing this path, use scoped logs around `MessageItemHeader` click handling, `enableEditMode`, and `MessageItemContent`'s `onToggleModal`.

**Modal system (target state — MODAL_IMPROVEMENT_PLAN.md)**: new/migrated popups size
themselves through `hooks/useModalSizing.js` + the tokens in `components/styles/modals.js`
(width scale S/M/L/XL, `MODAL_EDGE_GAP` 16/side, `MODAL_SHEET_BREAKPOINT` 640 — a **pure
window-width** mobile check, unlike `smallScreenNavigation` which flips at 818/611 depending
on `loggedUser.sidebarExpanded`). The hook is reactive (resize + visualViewport) and
**keyboard-aware**: it subtracts the visual-viewport keyboard inset from `maxHeight`,
because popover portals are `position: fixed` and the app shell's `--app-keyboard-inset`
shrink cannot move them (iOS never resizes the layout viewport for the keyboard). The
`contentLocation={mobile ? null : undefined}` idiom has a named home:
`nudgeIntoViewportWhen` in `utils/popoverPositioning.js` (`null` is `typeof 'object'`, which
makes the vendored react-tiny-popover skip its position-flip search — pinned by
`__tests__/ModalSystemGuardrails.test.js`, which also ratchets direct `react-tiny-popover`
imports: the count may only go down; build new popups on the shared system instead).

**ModalShell (Phase 2)**: `components/UIComponents/ModalShell/AppPopover.js` is the drop-in
replacement for a direct `<Popover>` — desktop renders the vendored react-tiny-popover
unchanged (all props pass through); below `MODAL_SHEET_BREAKPOINT` the content renders as
`BottomSheet.js`: a full-width bottom sheet portal with scrim, bounded bidirectional handle
dragging, distance/velocity swipe-down dismissal, snap-back motion (reduced-motion aware),
document scroll lock (`utils/bodyScrollLock.js`), safe-area padding
(`utils/safeAreaInsets.js` — env() measured via probe, CSS can't reach fixed portals),
keyboard-riding (`bottom: keyboardInset`), Escape via `useEscapeKey` (LIFO — a nested sheet
closes first), and the AT-2236 mount-grace + dismiss-replay guards baked in. **Sheet
dismissal is its own backdrop element, not a window click listener**, so taps in nested
portals can structurally never dismiss the parent (the EmailLabelChip/RichCommentModal bug
class). Sheet close is synchronous by design — wrappers unmount the subtree on close, so an
exit animation could never play (and RNW Animated completion callbacks don't fire under
jsdom); slide-out polish is Phase 5. The sheet card is `colors.Secondary400`, matching the
FloatModals card color, so existing modal contents render seamlessly inside it without
relinquishing their own chrome (that migration comes per-modal via `ModalShellContext`).
Migrated so far: DueDateButton, EstimationButton, TaskPriorityWrapper, TaskDetailedView
Assignee + ProjectPicker, MorePopupsOfEditModals MoreButtonWrapper.
**The breakpoint may change while a popup is open, but its content tree must not (AT-2607).**
`AppPopover` owns one stable `display: contents` portal container and its desktop/sheet
hosts only move that container in the DOM. This preserves component state, uncontrolled
form state and editor instances while rotation still switches presentation responsively;
the stable portal also provides the current `ModalShellContext`, since a React portal
inherits context from its logical owner rather than its physical DOM parent. Do not put
the content back under the conditional `<Popover>` / `<BottomSheet>` branches. Pinned by
the form-state rotation case in `ModalShell.test.js` and `browser-tests/modalsheet`.
**`PopupDismissSurface` must stand down inside a sheet (AT-2287)**: the surface's
window-capture outside-gesture guard treats the sheet's own chrome (handle strip,
backdrop) as "outside" — it swallowed the handle's `touchstart` at capture (so the
drag never started; "dragging does nothing") and dismissed the popup on release
(so a partial drag closed instead of springing back). The surface now skips
installing the guard when `useModalShellPresentation() === 'sheet'`; the
BottomSheet owns dismissal there (backdrop, Escape, handle drag). Desktop popover
mode is unchanged — there the guard IS the outside-click dismissal. Pinned by
`RichCommentDismissSurface.test.js` ("stands down inside a bottom sheet"). Pinned by
`components/UIComponents/ModalShell/ModalShell.test.js` (jsdom, real guard + escape stack)
and `browser-tests/modalsheet` (real Chromium: touch grace timing, focused-input Escape,
nested LIFO, scroll lock).

**The assistant line (2026-11-13 layout; only in the app mode since 2026-12-31, see "The saved home mode").** `AssistantOptions` is a compact header (32px avatar,
the assistant's name, "How can I help?") above ONE composer box: a multi-line field (two lines at
rest, six before it scrolls, `assistantInputLayout.js`) with a toolbar under it — + and **Templates**
("Vorlagen", the all-projects pre-configured task picker, current assistant listed first) on the
left; mic, call and send on the right. The per-assistant task chips, the Search pill, More, the
measuring copies, the side-by-side send/call stacking and the round switch button are gone: the
name is the switcher (`AssistantSwitchControl` with `label`). The + and mic still belong to
`CustomTextInput3` (dictation and push-to-talk live there) and are portalled into the toolbar slots
through `inlineControlTargets`; with it set the field reserves no strip for them. The skeleton
reserves `ASSISTANT_COMPOSER_BOX_RESTING_HEIGHT`. The Last comment header reads "Last comment in ● Project"
… "All chats": the comment's project as caption text with its coloured dot (a ProjectTag pill there
looked heavy), shown only on the All projects line, since inside a project it is always that
project. The card's title line is the topic name alone. "All chats" (`openChatsList.js`) opens the line's project, or all projects
on the All projects line. The rage
mode crosshair moved to the Empty inbox card (`rage-mode.md`). Pinned by `AssistantOptions.test.js`,
`AssistantLineSkeleton.test.js`, `openChatsList.test.js` and `AssistantTaskSearchButtonWrapper.test.js`.
AT-3020: the popover a Last comment card opens (real comment or pending send) shows "All chats" next
to "open chat" (`CommentPopupFooter`), with the same target as the header link. `RichCommentModal`
shows it only when the caller passes `onOpenAllChats`; no other comment popup does.

**Simple sidebar Wiki and Chats rows** (AT-3020): under the people list of the selected project, the
simple sidebar has a Wiki row and, directly below it, a Chats row (`SidebarMenu/Items/WikiItem.js`,
`ChatsItem.js`, both drawn by `SidebarLinkItem`). Neither hides behind "show more", and neither shows
for a guest of a shared project. Chats opens the same tab as the advanced sidebar's Chats header
(`SidebarMenu/openSidebarChats.js`): Followed, unless only unfollowed chats have unread comments.
Pinned by `ChatsItem.test.js`, `openSidebarChats.test.js` and `TasksBoards.test.js`.

**"Anna on top" sidebar (AT-3121; the default since AT-3122; the only navigation since AT-3281).**
`loggedUser.sidebarNavigationMode` used to offer simple, advanced and "Anna on top" in Settings →
Sidebar navigation; "Anna on top" is stored as `'sectionsTop'` and read through
`isSectionsTopSidebarNavigation`, names from its first version, which had the sections fixed at the top.

- **Only navigation (AT-3281, 2026-12-14, decided with the user; see the people variant below)**: the Settings row
  (`Properties/SidebarNavigation.js`), its writer `setUserSidebarNavigationMode` and the four
  translation keys are gone. `getSidebarNavigationMode` in `utils/SidebarNavigationModes.js` resolves
  every stored value (missing, invalid, the retired `'simple'` / `'advanced'`, `'sectionsTop'`) to
  "Anna on top". **Runtime only, no migration and no Firestore rule** (the user's choice): stored values
  stay in `users/{uid}` and are simply ignored, so an old client writing a retired pick changes nothing
  for a current client; only that old client itself still shows its old mode until it updates. In
  production on 2026-12-14 one account had `'advanced'`, one `'sectionsTop'`, none `'simple'`.
  The simple sidebar survives only for anonymous viewers of shared links: `ANONYMOUS_USER_DATA` sets
  the internal `SIDEBAR_NAVIGATION_SIMPLE` (`'sharedLinkSimple'`), deliberately not `'simple'`, so no
  stored account value can reach it. Tests that cover simple-mode behaviour pin
  `sidebarNavigationMode: 'sharedLinkSimple'`. The advanced-only branches (people under Tasks/Goals,
  chat media) are now unreachable but were left in place (no layout change in AT-3281); remove them in
  a separate cleanup. Read the mode only through `getSidebarNavigationMode` / the
  `is…SidebarNavigation` helpers, never compare the raw value. Pinned by
  `utils/SidebarNavigationModes.test.js` and `browser-tests/at3281/`.
- **People variant (AT-3465, 2027-01-02, asked for by the user as a variant to try)**: Settings → "Sidebar shows"
  (`Properties/SidebarContent.js`, writer `setUserSidebarNavigationMode`) offers Sections (the default,
  stored as `'sectionsTop'`) and Team & assistants (`'people'`). `'people'` is "Anna on top" in every
  other respect: `isSectionsTopSidebarNavigation` is true for it, and only the rows under a project ask
  for `isPeopleSidebarNavigation`. The selected project then lists its members and assistants
  (`TasksBoards`, without contacts and workstreams, cut off by "Max users in sidebar") and its settings
  row; All projects has only the general settings row. The sections are switched in the row above the
  lists. A person's row opens their open tasks and is marked only while tasks or goals are on screen
  (`Items/Common/useBoardHighlight.js`). Pinned by the tests next to these files and
  `browser-tests/sidebar-people`. An old client ignores the value and shows the sections.
- **History (AT-3122, 2026-11-23)**: the default became "Anna on top" (it was simple) and the value
  was written only by the Settings pick, never stamped into user documents.

- **No Anna button any more** (removed on 2026-12-28, product owner: the button in the middle of the top
  bar is prominent enough). `AnnaSidebarModeContext` only tells the sidebar whether the chat is on screen
  and how to leave it. In the app mode ("Home opens" = the tasks) the assistant line is the way into the
  assistant.
- **In Both each side closes with its ✕** (2026-11-21): the chat's (`anna-chat-close`, AnnaShell's
  `closeChat`) leaves Alldone alone, the one at the right of the bar above
  the screen (`anna-screen-close` in `.anna-stage-bar`, "Close %{screen}") leaves Anna alone. Desktop only,
  not when `narrow`. **AT-3308 (2026-12-17, decided with the product owner after IMG_0281):** the chat card
  in Both has no header row (since 2026-12-17's split polish), so its ✕ is a floating 32px glass circle at
  the card's top right (`.anna-chat-float-close`, a direct child of `.anna-conversation`, same
  `sidebarCardSwitches` condition as the screen's ✕). The card itself floats (soft shadow). One press
  leaves Both for Alldone alone and keeps Alldone's page, scroll, selection and drafts: Alldone beside the
  chat is the same mounted subtree, `closeChat` only switches the layout (an open Browser/VM screen goes
  back to Alldone). The screen's ✕ was deliberately left unchanged. Pinned by
  `AnnaShell.test.js` (the AT-3308 case) and `browser-tests/at3308`.
- **Projects**: the sidebar below is the advanced one (`isSimpleSidebarNavigation` is false): the
  selected project or All projects unfolds Tasks, Goals, Notes, Contacts, Chats, Artifacts and Wiki.
  A project or All projects press opens its Tasks, as in the other modes (decided 2026-11-21; for a
  while the section on screen was kept). The sidebar stops at the sections: no people under Tasks or
  Goals (`showBoards`), no media bar under Chats; a person's board is picked on the right, in the
  project line above the list (UserLine's "Switch user" picker). The Tasks row then counts the
  project's open tasks itself. The last row of a project (own projects only) is its settings
  (`SectionItems/ProjectSettings.js`, the screen InvitePeopleWrapper opened); on that screen it is
  the only marked row. TasksBoards' Wiki and Chats rows (AT-3020) show only in the
  simple sidebar, since the other two list them as sections. All projects has the same rows as a project
  (2026-11-21): Artifacts and Wiki switch the section there (`allProjectsSection.js`), and where a
  project has its settings it has the general settings (`AllProjectsSettings`, what the sidebar's
  Settings item opens), marked on every settings screen. That sidebar therefore leaves the lower
  Settings item out (`LoggedUserSidebarBody`). The advanced sidebar's All projects keeps its rows.
- **With Anna alone on screen** (`useAnnaAloneSidebar`: the chat open and `AnnaAppShownContext`
  false) nothing is marked and no project unfolded (`ProjectSectionList`
  renders nothing), and a project or All projects press leaves the chat for Alldone (`onLeaveChat`,
  AnnaShell's `closeChat`) instead of `showAlldone`. Beside Alldone the chat stays, the section is
  marked. Anna's own project is not touched (AT-3080).
- **The Home button** in the middle of the desktop strip (`.anna-strip-home`) and the phone bars is the
  same in every sidebar mode since AT-3356 (see "The saved home mode"). It is also the phone's
  way into the assistant.
- **The tab card** above the lists (`MainSectionTabsHeader`) shows the section switch and its
  toggle. In All projects it sits below the All projects line, as below a project's line:
  `AllProjectsLine` draws it (required on use, so the line's many importers do not load the tab
  header), and MainViewsContainer leaves its own out for those tabs and keeps the 24px gap above the
  line. Artifacts and the wiki have that line too since AT-3448. Only the plain-tabs branch (anonymous
  shared-link viewers) still is a card.
- **Inline sections with a More menu (AT-3219, 2026-12-04)**: the switch in that card is a row of
  the sections (`SectionInlineGroup`) in the picker's order (Tasks, Goals, Notes, Contacts, Chats,
  Artifacts, Wiki), each with its icon (AT-3155's glyphs, `utils/sectionIcons.js`) and name. As many
  leading options as the row holds are inline; the rest sit in "More" / "Mehr" / "Más" (key
  `More sections`), which opens the section picker limited to them (`ChangeObjectListModal`
  `sectionValues`, shortcuts keep their numbers, a bottom sheet on a phone). Room for More is kept
  only when something overflows. Decided with the user: the selected option is marked by accent
  icon and label on a tinted fill; when it is in the menu, More shows its icon and name
  ("Wiki ▾") marked the same way, never swapped into the inline order. On a phone the row looks
  different since AT-3447 (below).
    - **Fit from measurement, not breakpoints**: hidden copies of every option, of "More" and of More
      showing each option's name are measured with `onLayout` (ResizeObserver in RNW), so the group
      follows its row and its labels (language, selection) without a window resize;
      `computeInlineCount` picks the longest prefix that fits with More. Measure More for every option
      up front: when only the selected one was measured, a new selection unmounted the row for a frame
      and dropped the keyboard focus.
    - The group's row is `width: 0` + `flexGrow: 1` on desktop (never a flex basis; index.html forces
      `flex-basis: auto`), so it is as wide as the toggle leaves and not as wide as its content.
    - Keyboard: every inline option and More are buttons (Tab, Enter, Space); the current section has
      `aria-current="page"` (More too when it holds it), More has `aria-haspopup` / `aria-expanded`.
      The menu focuses the selected row (else the first) on every open (a new key per open, since
      AppPopover can keep content mounted), Up/Down move, Escape / ✕ / a pick give the focus back to
      More. Below ~one option of room only More is left, and it may shrink with an ellipsis.
    - Pinned by `SectionInlineGroup.test.js` and `MainSectionTabsHeaderCompact.test.js`;
      `browser-tests/at3219` measures every width, language and mode in Chromium, plus resize, language
      switch, keyboard and the phone sheet. It replaced `at3123` / `at3155`, which measured the old
      name-and-arrow title.
- **Icon tabs on a phone (AT-3447, 2026-12-31)**: in the phone layout (`useMobileLayout`) there is no
  card and no outline. `SectionInlineGroup` (`compact`) draws icon tabs: only the current section has
  its name, the others are 40px icon buttons, More is "…". Decided with the user from mockups.
    - Order `PHONE_SECTION_OPTIONS`: Artifacts before Chats, and never more than
      `ICON_TABS_MAX_INLINE` (5) inline, so Chats and Wiki are always in "…". Without that cap the
      icons moved with the length of the current section's name. A row with room for every name (a
      wide phone layout, about 700px) still shows them all.
    - Colours: `Primary100` on `UtilityBlue100` in All projects, `Text01` on the project's
      `PROJECT_ITEM_ACTIVE` in a project. No open count on the tab: the filter below says it.
    - The section's toggle is a line of text ("Open 23 Workflow 0 Done 10"), not the pill. The
      header sets `ToggleVariantContext` (`MultiToggleSwitch/toggleVariant.js`), `MultiToggleSwitch`
      then draws `TextOptions` and ignores the caller's centring `containerStyle`; the shortcut stays.
      Every other `MultiToggleSwitch` in the app keeps the pill. `ChatsSwitchableTagContainer` uses
      the same line there, with its unread tags.
    - Tabs start and end with the line above (`belowLine`: 12px below it). `browser-tests/at3447`
      measures it for every section, language and mode at 288 to 398px.
- **No card on desktop either (AT-3448, 2026-12-31)**: the sections are a plain row
  (`section-plain-tabs`) on the page, with the filter as text at its right end (`ToggleVariantContext`, as
  on the phone) and the phone's colours for the selected section. The outline of AT-3312 went with the
  card. The tab carries no open count: the filter beside it says "Open 23".
- **Picker arrows**: the card's More opens the section picker (`ChangeObjectListModal`
  with `withArtifacts` and `withWiki`, All projects included; a bottom sheet on a phone; AT-3219). In this
  mode the wiki has the card too, "Wiki" without a toggle (`RootSectionNavigation`; the project wiki
  asks for it under its line). The names in
  the lines above that open a picker carry the same small arrow (`HeaderPickerArrow`, drawn only in
  this mode): the open project (ProjectLine; in All projects a project's name switches to it, so no
  arrow), the person (UserLine, not in Notes, Contacts, Chats and Updates, which have no person
  picker) and All projects. The project picker opens centred on desktop (`popoverToSafePosition`),
  the person picker below the name, as before.
- **Shell-drawn sidebar**: with the chat open on a wide desktop window AnnaShell draws the one sidebar
  itself, left of the chat (sidebar | chat | Alldone). AppNavigator passes `<CustomSideMenu>` as
  AnnaShell's `sidebar`, it sits absolute in `.anna-shell-sidebar`, the layout and strip move by
  `--anna-shell-sidebar-width` (collapsed 56px, kept open 263px), and `AnnaShellSidebarContext` makes
  every `CustomSideMenu` inside the workspace render nothing. Alldone beside the chat uses its pane's
  full width (2026-11-21): `useCollapsibleSidebar` keeps no collapsed-sidebar room inside that pane
  (`overlay` is false under `AnnaShellSidebarContext`), and the main views' side margins are
  `CONTENT_MARGIN` / `CONTENT_MARGIN_TABLET` (`components/styles/global.js`): CSS variables with the
  old 104px / 56px as fallback, which only `.anna-shell-owns-sidebar .anna-workspace-content` sets to
  16px. A new main view takes its desktop margins from those constants, never a bare 104/56. The
  screen's ✕ sits in a 36px bar above the screen (`.anna-stage-bar`), not over its content. With the chat open the
  strip spans everything right of the sidebar, without its own logo (in Both above both sides, as
  decided 2026-11-21); only plain Alldone puts it in the screens' slot. While Alldone is on screen
  (`alldoneShown`) its actions act there and the chat stays; with Anna alone (or another screen in
  front) they leave the chat like everywhere else. The shell-wide `.anna-shell` resets in `anna.css`
  exclude `.anna-shell-sidebar *` like the workspace.
- **Anna alone keeps Alldone's side margins**: the strip is the card it is in Alldone's slot and the
  chat card lines up below it with the 24px gap, both inset by `--anna-shell-content-margin`
  (`getDesktopTopBarMargins`: 104px, 56px on a middle screen). Middle screen is computed from the window
  width as plain Alldone measures it (`getResponsiveLayoutState`, `underStrip`), not from the store's
  `isMiddleScreen`, which follows Alldone's own pane and so the narrowed card. `useAnnaChatWidth` adds
  those margins back (beyond the one card's 10px) to the room it measures, or Both would wait for a far
  wider window; it also returns the window width the shell uses.
- Keep what ProjectItem imports for this mode (`SectionsTop/useAnnaAloneSidebar.js`) free of heavy
  imports: `AnnaShell.test.js` (which mocks react-redux) imports ProjectItem.

Pinned by `AnnaShell.test.js` ("Anna on top"), `LoggedUserSidebarBody.test.js`,
`sidebarProjectNavigation.test.js`, `ProjectSectionList.test.js`, `TasksBoards.test.js`,
`MainSectionTabsHeaderCompact.test.js`, `HeaderPickerArrow.test.js`, `useAnnaChatWidth.test.js`,
`CustomSideMenu.test.js` and
`AnnaTopStrip.test.js`.

**The whole two-line field takes a click (AT-3028).** Auto-expand sets Quill's container and
editor to `height: auto`, so the contenteditable was one line tall inside the 56px field and the
blank line under "Start a new chat" was dead frame. `assistantInput.css` gives the composer's
`.ql-editor` a `min-height` of the resting lines (two, 48px, until 2026-12-11; one, 24px, since
then; the Anna composer follows in `anna.css`, AT-3262), which leaves the measured resting height
at min-height + 8. The field's few pixels of
padding go through `assistantComposerFocus.js`: a `mousedown` on the `assistant-composer-field`
wrapper (the field only, never the toolbar) focuses the editor at the end of its text. It must
check `field.contains(target)`: the + and the mic are portalled out of the field, and React
bubbles their presses through it. Pinned by `assistantComposerFocus.test.js` (also the CSS value
against `assistantInputLayout.js`), `AssistantOptionsFocus.test.js` and `browser-tests/at3028`
(real Chromium: click, tap, padding, toolbar controls, and a control run with the old CSS).

**The assistant line rests as one row on short viewports (2026-12-14).** At a viewport height of
720px or less (`ASSISTANT_LINE_SHORT_VIEWPORT_MAX_HEIGHT`: the iPhone Duo's 678/669, an iPhone SE,
phones in landscape) the composer box rests as ONE row, the text field plus the send slot (the blue
mic while empty), 46px instead of 88px. The rest of the toolbar is hidden with `display: none`,
never unmounted: the + and the mic are portalled into its slots. `useCompactAssistantComposer.js`
grows it back to the full box on a press in the FIELD or when anything in the box takes focus. A
press on the send slot does not grow it: push-to-talk holds that button and the growth would move
it from under the finger. It stays grown while the field holds text or has focus, and goes back on
a press outside the line, but not on a press inside an open popover, sheet or modal, nor while one
is open: the Templates and model pickers open from the hidden toolbar. A send also collapses it.
The header row is unchanged. The skeleton reserves the compact height on a short viewport. The box
carries `data-compact`. Pinned by `AssistantOptionsCompact.test.js` and `AssistantLineSkeleton.test.js`.
The press that grows it also puts the caret in the field (2026-12-14, Karsten: "man sollte auch
direkt anfangen können zu tippen"). On a phone the growth changes the page under the finger, and
WebKit then drops the tap's click, so the editor never took focus and a second tap was needed. The
hook takes `focusField` (`focusComposerAtEnd`) and calls it when that press ends (pointerup /
mouseup / touchend, on the document, since the box grows under the finger), still inside the tap,
as iOS needs to raise the keyboard. Only a press that started while it rested as one row does this.

**The tap that opens the one-row composer must not blur it again (AT-3360, 2026-12-27).** Karsten,
iPhone Duo, iOS app, iOS 27.3 or newer: in the task comment popup every tap on the field only made the
keyboard flicker. The hook focuses the editor on `pointerup`, before the tap is over; the browser
still sends the tap's `mousedown`/`click` to the same spot of the screen. If they arrive after the
keyboard has shrunk the page (678 to 306px), the popup's composer (y 600) is no longer there: the
`mousedown` hits `<html>`, blurs the editor and counts as a press outside, so the box is one row again
and the next tap does the same. iPhones taller than 720px never use the one-row composer. The hook
now cancels the `touchend` of exactly that tap, and ignores its mouse events if they come anyway, until
the next press or for `TAP_MOUSE_EVENTS_IGNORE_MS`. Taps in the open composer and real mouse presses
stay with the browser. The assistant line shares the hook. Pinned by
`useCompactAssistantComposer.test.js` and `node browser-tests/at3360/run.js [--webkit]`. The late
mouse events are simulated there; that iOS sends them this late is inferred from the symptom, not
measured on a device.

**The composer box outline (AT-3031).** The assistant line's composer box rests on a 1px
`colors.UtilityBlue150` border (adaptive: light pastel blue / blue mixed into the dark surface;
`Grey300` vanished on the `Grey200` card). While the editor has focus, `assistantInput.css` turns
it `#0C66FF` with a 3px `rgba(12,102,255,0.18)` box-shadow glow, via
`[data-testid='assistant-composer-row']:has(.ql-editor:focus)`. Only the editor counts, so the
toolbar's + / Templates / mic keep their own focus ring. The border width never changes (no layout
shift); the `!important` on the colour beats react-native-web's atomic class. Pinned by
`assistantComposerOutline.test.js`.

**The assistant line's top left is the edit pencil (AT-3069, 2026-11-17).** Decided with the
product owner: the pencil (`AssistantLine/EditAssistantButton.js`) replaced the assistant-mode panel
button there and shows on every line, for every signed-in person (not for anonymous visitors). It
opens the line's assistant's `AssistantDetailedView` on Customizations through
`AssistantLine/openAssistantEditor.js`: a project assistant in the project it lives in; a global
assistant in the global project only for the Alldone administrator, for everybody else inside a
project that carries it (`globalAssistantIds`: the line's, then the default, then any), read-only
with "copy to edit", never the global project (that is "access denied"). The assistant board passes
the same helper as `onEditAssistant`; its pencil also stays while the sidebar hides the header.
Assistant mode is entered from the top bar's Home button (AT-3356) and the line's enlarge button. `AssistantModeButton` is no
longer rendered anywhere but kept for the AT-3034 shell cases in `AnnaShell.test.js`. Pinned by
`AssistantOptions.test.js`, `AssistantLine.test.js`, `EditAssistantButton.test.js`,
`openAssistantEditor.test.js` and `OpenTasksAssistantPreConfigTasks.test.js`. The paragraph below
is the AT-3034 history.

**A project's assistant name opens the All Projects picker (AT-3093, 2026-11-18).** Decided with the
product owner. Inside a project the switch used to list only that project's options, and with two
(its assistant and "From your default project") it toggled without a popup. `AssistantLine` now
widens a switch marked `scope: 'project'` (from `useProjectAssistantLine`) through
`useProjectScopeAssistantSwitch` (`useAllProjectsAssistantLine.js`) to the same grouped
`AssistantSwitchModal` as on the home line: the current project's group first, with its in-place
options unchanged, then every other active project in the All Projects order
(`buildProjectScopeAssistantGroups`). A pick in the current group only sets the session-only
`assistantLineSelection`. It never writes `project.assistantId`. A pick from another project
navigates there with that assistant active, like the home line does. It cannot stay in place:
`getAssistantForChat` resolves a chat's assistant from the chat's project, the global assistants and
the user's default project only, so another project's assistant would answer as the default one.
The other projects' assistants load after startup (`useDeferredStartupWork`) through the shared
loader. `useProjectAssistantLine` itself loads nothing extra, because task boards and modals mount
it without a line. Pinned by `useAllProjectsAssistantLine.test.js`,
`assistantSwitchOptions.test.js`, `useAssistantLineSwitch.test.js` and `AssistantLine.test.js`.
Follow-up, decided with the product owner the same day: the default project's default assistant
(`state.defaultAssistant` in `loggedUser.defaultProjectId`, the All Projects line's own speaker,
matched by `isAllProjectsAssistantOption`) returns to All Projects through `utils/navigateToHome.js`
instead of opening the default project, also when picked inside the default project. The
"From your default project" entry in another project's group carries that project's id and still
switches in place.

**The switch popup has a search field (AT-3100, 2026-11-18).** Decided with the product owner:
it is always shown in `AssistantSwitchModal` (the popup only opens from three options), never
autofocused on phones (the keyboard would cover the list), and Enter picks the first match.
**On desktop it takes focus on open (AT-3113, 2026-11-19)**, matching the Templates popup
(`AssistantTaskSearchModal`, same deferred `setTimeout(focus, 0)`). Skipped when
`smallScreenNavigation` is set or the popup renders as a bottom sheet (`useModalShellPresentation()
=== 'sheet'`); decided once per opening, so a resize never raises the keyboard mid-browse. Never use
`autoFocus` for it: that would fire on phones too.
`filterAssistantGroups` (`assistantSwitchOptions.js`) matches the assistant's display name only,
case-insensitively, keeps the project grouping and drops groups with no match; a blank query hands
back the same `groups` array. The title and the field sit outside `CustomScrollView`, so they stay
put while the list scrolls. Escape clears a non-empty query first (`useEscapeKey`, enabled only
while there is text), on the desktop popover and in the bottom sheet. Empty state: `EmptyResults` with "No assistants found"
(shared with `AnnaProjectSwitcher`). Pinned by `AssistantSwitchModal.test.js`,
`assistantSwitchOptions.test.js` and `browser-tests/at3100` (real Chromium: sticky field, filter,
empty state, clear, Escape, Enter, focus on open at 1280 and none at 390 px).

**Assistant mode is entered from the assistant line (AT-3034, superseded by AT-3069 above).** The
panel button (`components/Anna/AssistantModeButton.js`, moved from `TopBar/`) sat at the top left
of the assistant line's header (`AssistantOptions`, before the assistant-board edit pencil). The
desktop top bar and the mobile header no longer carry it. The app sidebar's `DefaultAssistantButton` was
removed on 2026-11-16 in favour of the top bars' switch; since AT-3356 the switch
is gone too (the sidebar had an assistant button again until 2026-12-28). The line passes its project
(`assistantModeProjectId`: the line's project, null for `AllProjectsAssistantLine`), and
`AnnaShell.openChat({ projectId })` selects that project's daily chat in the sidebar, so whoever
answers there takes over. null or the default project means "Automatic", and an explicit pick of
the default project stays. It does not switch during a call, while offline, or to a project that
`isAnnaProjectSelectable` refuses. This is per project and frontend-only (decided with the
product owner): a second assistant picked in the line's switcher inside the same project is NOT
carried over, because the server's daily chat answers with the project's assistant
(`findProjectAssistantId`). `AnnaSidebarProjectContext` publishes the sidebar's project. The
button closes the desktop sidebar only when the sidebar already shows its line's project;
otherwise it moves the sidebar there. Next to the assistant's name at the top left of the sidebar,
a chevron (`AnnaProjectSwitcher variant="assistant"`) picks another assistant. Since AT-3055 it is
the only project/assistant switch in assistant mode (the composer's project chip is gone). It lists "Automatic" (labelled "All projects" since 2026-11-16), each project with an assistant of its own
and the active choice (`getAnnaAssistantChoices`), and loads every project's assistants only
while open. Rage mode is back at the top right of the line (`rage-mode.md`). Pinned by
`AssistantModeButton.test.js`, the AT-3034 cases in `AnnaShell.test.js`,
`AnnaProjectSwitcher.test.js`, `AssistantOptions.test.js` and `AssistantLine.test.js`.

**The sidebar header's assistant name is one line (AT-3040).** `.anna-brand` never wraps (it used to
clamp to two lines, "Anna / Alld…"); it ends in an ellipsis and the button's `title` carries the
full name. `.anna-header` is the `anna-header` size container: at 360px content width and less
(sidebar chat ≤ 408px, the minimum is 340) `.anna-header-sidebar` tightens its gaps and the
workspace picker (98 → 80px) so the name keeps ~72px instead of ~40px. Chosen with the product
owner over a bare ellipsis. Geometry is checked by `browser-tests/anna-workspace/run.js`
(`ACTIVITY_ONLY`), which asserts the name does not overlap the picker.

**The whole assistant name opens the assistant picker (AT-3047).** The name and the chevron are
one `<button>` (`AnnaProjectSwitcher variant="assistant"` with `name`, class
`.anna-assistant-picker-named`), so a press anywhere on the name opens the same picker; before, only
the 24px chevron did. The avatar keeps its own "Latest messages" button (`showLatestChat`) without
the name; at 360px and less, where the avatar is hidden, that button is hidden too. With nothing
else to pick (`canSwitchAnnaProject` false: one choice, or the active one missing) the switcher
renders nothing and the name goes back into the avatar's button. Offline or in a call the button is
disabled; only the chevron dims, the name stays readable. The accessible name is "Assistant:
{name}" (contains the visible name), the title keeps the full name for a truncated one. Pinned by
the AT-3047 cases in `AnnaProjectSwitcher.test.js` and `AnnaShell.test.js`.

**The header closes with the panel icon, fullscreen sits beside it (AT-3042).** The close
control (at the far right until AT-3045 put the workspace picker after it) is `AssistantModeIcon expanded` (panel, chevron
pointing right), the counterpart to the assistant line's open button, not an X. It is the same
`closeChat` and label ("Close assistant chat") on every device, mobile included (decided with the
product owner). The fullscreen toggle (`maximize-2` / `minimize-2`, desktop only) moved from after
the assistant chevron on the left to directly left of it; "Open app in new tab" comes before both.
The left group is now only avatar, name and assistant chevron. Pinned by "puts the fullscreen
action directly left of the right-pointing collapse action" and the AT-2954 new-tab case in
`AnnaShell.test.js`.

**The workspace picker is the last header control and its chevron points right (AT-3045).** The
"Alldone / Browser / VMs / app" `<select>` (`.anna-header-picker`) chooses what the right-hand pane
shows, so it sits after the panel/close button at the far right of `.anna-header-right` and uses
`chevron-right` instead of `chevron-down` (desktop and mobile alike). This overrides AT-3042's
"close control at the far right"; the order is now open-in-new-tab, fullscreen, close, picker.
Anna's assistant chevron on the left stays `chevron-down`. Pinned by "puts the workspace picker at
the far right" in `AnnaShell.test.js` and the header geometry in `browser-tests/anna-workspace`.

**Project switch: one project's chat on the left, the same project on the right (AT-3036).**
Every project has its own daily thread (`AnnaChat{YYYYMMDD}{uid}` in that project, reused all day
by `ensureAnnaConversation`). `useAnnaConversation` used to return every recent thread of every
project, so a switch to Steercom appended Steercom's thread under the previous project's messages
and the chat read as one transcript while the backend wrote elsewhere. The hook now splits the
loaded history by the project on screen (`conversation.projectId`): `threads` (that project's days)
and `otherThreads`. `scopeAnnaThreads` (`annaThreadScope.js`) does the same for pending/failed sends,
so another project's failed message is reached through its project, not shown here. The other
projects' chats are reached through the project picker; a row of jump buttons to them ("Chats in
other projects") was removed on 2026-11-16 (`scopeAnnaThreads` still reports `otherProjectIds`,
which nothing renders now). While a switch
resolves, the previous chat stays and sending waits (`switching`, unchanged). "Earlier days" pages
the shared registry three threads at a time, so `loadEarlier` keeps paging until the visible
project gains an earlier day, bounded at 8 pages per click. A choice made in the chat (the
assistant picker at the top left; the composer chip until AT-3055) also moves the Alldone workspace:
`syncAnnaWorkspaceProject` (`annaWorkspaceProjectSync.js`) dispatches the header project picker's
batch (`switchProject`, own board or All goals, active type), keeps the root tab (wiki falls back
to tasks on All projects), leaves an object's detail view of the old project for the root list,
and does nothing when the workspace already shows that project. "Automatic" matches All projects
and the default project; from any other project it opens All projects. Entering assistant mode from
an assistant line (AT-3034) passes `syncWorkspace: false`: the line already sits in the workspace's
project. An app or VM on the right stays on screen; the Alldone view under it moves. Pinned by
`annaThreadScope.test.js`, `annaWorkspaceProjectSync.test.js`, the AT-3036 cases in
`useAnnaConversation.test.js`, `AnnaConversation.test.js` and `AnnaShell.test.js`. The sync is
**one-way** (AT-3080): the workspace never moves the chat, see below. The chat loads only in
assistant mode, so until then `headerAssistant` takes the chat's selected project's own assistant
(`activeChoice`) instead of the unloaded conversation's.

**A project switch loads visibly and ends at the bottom (AT-3036 follow-up).** While `switching`
(the selected project's chat is still resolving and has no local copy), `AnnaConversation` shows a
`role="status"` loading state ("Opening the chat in …", the name from `AnnaShell`) in place of
the timeline: the previous project's messages and its "Earlier days" button
are not rendered, so nothing of the old project reads as the new chat. The composer stays mounted
(draft kept) and sending stays held exactly as before. Once the switch ends, the current thread
reports through `onLoaded` when its messages are loaded and rendered (a layout effect, so after
this commit's DOM), and the conversation snaps once to the very bottom (`activate`), also for a
cached reused daily thread or a new empty one. The pending snap is keyed to the conversation the
switch ended in, so an overtaken switch's thread never scrolls; a refused or taken-back switch
returns to the bottom of the old chat. After the snap the chat follows like any open chat (later
images/markdown keep it at the bottom through the ResizeObserver), and a reader who scrolls up is
not pulled down again. A new day in the same project is not a switch and does not force a scroll.
Pinned by "project switch loading and scroll (AT-3036)" in `AnnaConversation.test.js` and the
loading-name case in `AnnaShell.test.js`.
As of 2026-11-16 a selected project already present in the local history index opens immediately,
including offline, and syncs in the background (`selectAnnaCachedConversation`). A missing index
entry also probes today's Firestore document with `source: 'cache'`; it never creates a thread.
`resolveConversation` still validates every send independently. See `offline.md`.

**A switch picked in the chat ends with the composer focused (AT-3036 follow-up).** A project
picked in the chat sidebar (assistant picker at the top left, "Chats in other
projects"; the composer chip until AT-3055) goes through `AnnaShell.selectProjectFromChat`. It remembers the target
(`chatSwitchFocus`), and the composer takes focus when the switch has ended. The conversation reports
that through `onSwitchSettled(projectId)` from the same point as the snap to the bottom (messages
loaded and rendered, cached and empty chats included), right before the snap. A pick that keeps
the chat on screen ("Automatic" to the explicit default project) focuses at once. The draft stays
(the composer never remounts). It applies on desktop only (decided with the product owner): on a
phone the keyboard would cover the chat that just opened. A switch from an
assistant line never focuses here; `selectProject` drops the pending focus, and only the chat's
picks set it. The latest pick wins: a switch only ends in the latest selected project, so a report
for another project (refused, fallback to the default) drops it. Any pointer or key press while the
chat loads (in the workspace, the chat or a menu; capture phase, so the press that makes a new pick
re-arms it afterwards) drops it, as do leaving assistant mode and focus already sitting in a field
or modal outside the chat (`isFocusHeldElsewhere`). Not verified in a real browser: iOS opens no
keyboard for a focus this late, which does not matter on desktop. Pinned by "focuses the composer
after a switch picked in the chat" in `AnnaShell.test.js` and "reports the end of a switch" in
`AnnaConversation.test.js`.

**One-way: a project opened in the workspace never moves the chat (AT-3080, 2026-11-17).**
Decided with the product owner, replacing the AT-3036 follow-up ("a project opened in the
workspace moves the chat", 2026-11-16, also in the App view). Switching project in the Alldone
workspace (sidebar, header project picker, shortcuts, links, the assistant's reveal) leaves the
chat's project and its assistant alone, in Both and in every other view (App, narrow window, phone);
the chat keeps the assistant last picked on the left. Only the chat side moves the
workspace (`syncAnnaWorkspaceProject`, above), so there is no loop to guard: the press-intent hook
(`useAnnaWorkspaceProjectFollow`) and `resolveAnnaChoiceForWorkspace` / `getAnnaWorkspaceProjectKey`
were removed. Bringing a reverse sync back needs a product decision first. A press in the workspace
still drops a pending composer focus after a chat pick. Pinned by "one-way sync: a project opened
in the workspace leaves the chat (AT-3080)" and the focus cases in `AnnaShell.test.js`.

**With the sidebar open, the assistant line is only its Last comment (AT-3034 follow-up).** The
chat box is in the sidebar, so `AssistantLine` hides its whole `AssistantOptions` (header,
edit pencil (AT-3069), rage crosshair and composer) and shows only the Last comment card. Decided
with the product owner: header included, desktop only. The signal is `AnnaSidebarCloseContext`
being non-null, which the shell provides only while the desktop split view shows the sidebar. On
mobile (chat and app take turns) and in chat-only mode the line is unchanged. The composer stays
mounted under a `display: none` wrapper and the tree keeps the same shape in both modes, so opening
or closing the sidebar loses no draft and does not reset the Last comment slot. The grey card style
moves onto `LastCommentArea` (`style` prop), so an assistant board without a comment of its own
leaves no empty box. The assistant board's edit pencil stays visible. Loading shows
`AssistantLineSkeleton lastCommentOnly`. Pinned by the sidebar cases in `AssistantLine.test.js`,
`AssistantLineSkeleton.test.js` and the container-style cases in
`LastCommentAreaPendingSend.test.js`.

**The saved home mode and the Home button (AT-3356, 2026-12-27).**
Product owner: a person works either "agent first" (assistant mode) or "app first" (app mode); the
app remembers which, the top bar has one Home button instead of the view switch. This replaces `AnnaViewSwitch` (removed) and every "switch" in the older
notes below.

- **The field** is `users/{uid}.homeMode`, `assistant` or `app` (`utils/homeMode.js`,
  `setUserHomeMode`). New accounts get `assistant` (`getNewDefaultUser`), and an account without the
  field counts as `assistant` too (`getHomeMode`; decided with the product owner). Never derive it from
  the view shown last: Home then only leads to the view already open.
- **Only the setting changes the mode**: "Home opens" in Settings > Customizations
  (`Properties/HomeMode.js`). The first version (live for a few hours on 2026-12-27) saved the mode on
  every explicit switch (sidebar button, assistant line, "Tasks today", Alldone in the picker, the chat's
  X). On a phone those are nearly all the ways between the views, so Home always stayed in the current
  one (reported on the iPhone Duo). Now they only switch the view and Home leads back.
- **Home** (`TopBar/HomeButton`, told by `AnnaHomeContext`) opens the chat alone at its latest message
  or the open tasks of all projects (`goHome`), also from Both. It never changes the mode. The
  open-task badge shows only where Home opens the tasks. Outside AnnaShell (shared links) the context
  is null and Home is the open task list.
- **Where Home opens the assistant it shows that assistant, not the house** (2026-12-28): avatar and
  name of `state.defaultAssistant` (the default project's default assistant, whoever answers in the open
  chat) in the desktop strip (`showName`), only the avatar in the phone bars and the Duo's glass
  capsules, which have 40px for it. The house stays in the app mode, outside AnnaShell and until the
  assistants are loaded. Pinned by `HomeButton.test.js`.
- **Where Home opens the assistant, the app shows no assistant line and no Last comment** (Karsten,
  2026-12-31): one writes to the assistant in its chat. `useAssistantLineHidden` reads `getHomeMode`, so an
  account without a saved mode has no line either; in the app mode and for anonymous visitors nothing changed.
  It applies in every section, on every device and in Both. `AssistantLine` then mounts nothing (no composer,
  no rage crosshair) but the assistant board's edit pencil; `AllProjectsAssistantLine` leaves the 8px that
  complete the All projects line's gap and does not load all projects' assistants for its switch. Pinned by
  `AssistantLine.test.js` and `AllProjectsAssistantLine.test.js`.
- **Clearing the last unread messages** of the Chats list leads to the same mode (AT-3380): the chat alone,
  or the task list visited last (`annaHomeBridge.js`, `email.md`).
- **App start**: at a root URL (`/`, login, onboarding, payment return) without an explicit layout the
  saved mode decides the view, once per page load (`applyLaunchLayout`, `utils/annaMode.js`). An opened
  link keeps its own view.
- The assistant alone never shows the app's sidebar, on a desktop (`shellSidebar` is off) nor on a phone
  (AnnaShell's phone bar has no menu button, `showMenu={false}`), so the ways to the app there are the
  task pill, the round button over the chat and, for app-first people, Home.
- **One pill for "Tasks today" and the focus task** (`AnnaFocusTask`, 2026-12-28): focus icon, project
  tag, task name, the number of open tasks today; "Tasks today" without a focus task. **A click or tap goes
  straight to All projects and scrolls to the focus task it shows** (AT-3403, below). **The mouse over it does
  nothing** (Karsten, 2026-12-31; until then it unfolded the preview), so the pill has no chevron either. Only
  from the keyboard the arrow down still opens the preview, which is the one place with the buttons to pick or
  swap the focus task. The preview `AnnaTasksPreview`: the focus task and the next five tasks (without a focus task the
  first five), the buttons to pick a focus task or another one, and "Show all" (`goHome`). A task
  there opens in the list at its row (below) and leaves the focus task alone.
    - **A tap never changes the focus task (AT-3440, 2026-12-31).** Until then a task tapped here or in the iOS
      widget became the focus task. Only the explicit controls do that now: the two buttons above, the focus
      button of a task and `InFocus` / `InFocusModalItem`. The focus had also put the task on top of the list, so
      without it the row can be behind "show more" or in a project that All projects has not loaded yet. Karsten:
      show the list as far as the task. `showFocusTask` stores it as `taskShownInList`; `OpenTasksViewAllProjects`
      loads its project at once (in its usual place), `MainSection` and `CalendarSection` render as far as its row
      (`taskShownInList.js`), until another task is tapped or All projects is left. A board filter that hides the
      task still hides it. Pinned by `AnnaFocusTask.test.js`, `iosWidgetLaunch.test.js`, `taskShownInList.test.js`,
      `MainSectionGoalExit.test.js`, `CalendarSection.test.js`, `OpenTasksViewAllProjects.test.js`,
      `focusControls.test.js` and `browser-tests/at3440` (the real list).
    - **The pill leads to its focus task (AT-3403, 2026-12-29).** The first version opened only the list
      (`onShowAll`) and left the scroll to the preview's rows, which needed a mouse, so on iOS nothing ever scrolled.
      Now a click or tap calls `onOpen` with the focus task, on touch and desktop alike (decided with Karsten).
      Only the list opens without a settled focus task (none, not loaded, done, another one being searched) and
      from "Show all". Pinned by `AnnaFocusTask.test.js` and `browser-tests/at3403` (iPhone sizes, Duo, desktop;
      Chromium and WebKit, not a device).
    - **Order and grouping are the task list's** (All projects): `todayTasksPreview.js` puts the list's own
      helpers together (`getProjectIdsForAllProjectsTasks`, `sortGoalTasksGorups`, `pinSectionToTop`,
      `sortTasksByPriority`, `buildWorkflowTaskGroups`, `buildChronologicalCalendarRuns`). Change the
      list's order there, not in the preview. Near the end of the list the window starts earlier, so it still
      fills up. Mentions are included and board filters ignored, so it agrees with the number.
    - **Data** (`useTodayTasksPreview.js`, mounted only while open): not the list's redux store, which the
      chat does not load reliably, but `getTodayOpenTasksQuery`, the query the sidebar numbers keep open
      anyway. Goals come from the store or once from Firestore, only for the projects shown.
    - The project tag's width is a share of the header (`cqi`), never of the pill: the pill is as wide as its
      content, so a percentage cut short names too.
    - The text is 13px/500/18px (AT-3374). A header button's `font-*` needs a selector longer than a single
      class: `.anna-shell button { font: inherit }` beats that, and the text falls back to the browser's 16px.
    - The iOS widget shows the same list, so the logic lives in `functions/shared/todayTasks/` and
      `todayTasksPreview.js` wraps it (PT-5866, `todayTasksPreviewParity.test.js`). A task tapped there does what
      one in the preview does (`openTaskInList` in `annaHomeBridge.js`, `utils/iosWidgetLaunch.js`).
    - Pinned by `AnnaFocusTask.test.js`, `AnnaTasksPreview.test.js`, `todayTasksPreview.test.js`,
      `useTodayTasksPreview.test.js` and `annaPhoneHeader.test.js`.
- Pinned by "the saved home mode (AT-3356)" in `AnnaShell.test.js`, `homeMode.test.js`,
  `annaMode.test.js`, `HomeButton.test.js`, `LoggedUserSidebarBody.test.js`, `ContactsHelper.test.js`
  `HomeMode.test.js` and `browser-tests/at3356` (desktop, phone and the Duo's displays, light and dark).

**One top bar in assistant mode, and Both by its round button (2026-12-28).** Product owner: no second row under the
top bar, no chat dropdown. This replaces "Chat and Both in one dropdown" (AT-3366).

- **The bar**: the task pill on the left, the Home button in the middle, the gold directly left of search.
  No logo in assistant mode, the pill has its room; 32px stay free between a long task name and Home.
  The gold has the same place in the app, where the left has the done-task count and the quota
  (`TopBarStatisticArea showGold={false}`). In assistant mode those two open from the gold
  (`AnnaGoldMenu`).
- **The pill looks the same in every bar** (white, blue-grey border) and is never higher than the Home
  button in the middle: both are 32px. Its look is on `.anna-focus-pill` itself, never on a bar. Only its content gets shorter.
- **It gets shorter in two steps** (container queries on `anna-tasks`, the pill's side of the bar): up to
  360px the project is only its colour dot, up to 260px the focus icon and the chevron go too.
- **Phone**: the pill is in `TopBarMobile`, 16px before Home and 32px from a 480px wide row on
  (`getPillGap`); gold in the ⋯ menu. On the Duo, whose bar is a column (or
  row) of glass capsules, the pill floats over the chat (AT-3392, below).
- **Both only opens by a click** (AT-3361's rule; following the window's width was tried and dropped the same
  day, Karsten: "nur wenn der Button gedrückt wird"). What shows by itself is only the round button at the
  chat's top right (`anna-open-beside`), as soon as the window has the room (`roomForBoth`). Since AT-3426
  nothing else opens Both, not even a click on something in the chat (below).
    - Every way to the assistant opens it alone (`openAssistantLayout`; one that is open keeps its view). An app
      start after Both does too; a reload of `?assistant=1` keeps Both. Back never turns it on.
    - `split` can be set without Both on screen (phone, narrow window). When the room appears, `bothShown` turns it
      into the assistant alone with the same pane in front; a Both that was on screen before comes back.
- **The pill in Both** opens the task or the task list beside the chat (`showOpenTasks`); with the chat
  alone it leaves for the app (`goHome`).
- **One card at a time** (phone, window too narrow for Both): while a VM, an embedded app or the
  assistant's browser is active, a round button over the chat (`AnnaScreenPicker floating`,
  `screensButtonShown`) lists the screens. There is nothing to pick otherwise, so it is not shown.
- **The preview's marks**: a crosshair for the focus task, an empty checkbox for every other one. Both are
  decoration; a task is ticked off in the list.

**A click never opens Both; it opens a popup over the chat (AT-3426, 2026-12-30).** Karsten: a link or a
notification switched to Both whenever the desktop was wide enough; "wie auf dem Handy - einfach ein Popup".

- **One rule** in `AnnaShell.bringScreenForward`, the one way a screen comes forward (link, activity card,
  tapped push, search result, VM, embedded app, browser login, "View Premium", the recording bar): in an open
  Both it opens beside the chat; with the assistant alone it opens over it. Only `showAlldoneBeside` (the round
  button) sets `split`; on a phone `split` still means "a screen in front", which is no Both. It reads the view
  through a ref, because callers outlive their render (a navigation, `openBrowserTakeover`).
- **The popup is the stage itself** (`screenPopup`, `.anna-screen-popup`): the same mounted Alldone, VM, app or
  browser, drawn as a dialog over the dimmed, inert chat. So every destination works in it and nothing remounts.
  The X, a click beside it and Escape lead back to the chat. Escape is left to an edited field, to an open popup of
  Alldone's own (most are not on the escape stack) and to the shared browser. Picking Alldone in its screen
  picker stays in the popup.
- **Chats and artifacts keep their own popups**: comment threads as before, and artifact cards open
  `ArtifactPopup` here too (`getAnnaArtifactPopupTarget({ overChat })`), which marks the artifact as read.
- **Indirect ways closed**: "Open in assistant mode" of an embed window starts with the assistant alone, a
  screen opened in a narrow window no longer stores `split`, and an archived search result reloads with
  `?assistant=1` only from Both (else in the app, where it shows).
- **Stacking**: Alldone's popovers are portals in the body without a z-index, so the shell (with the popup) and
  the chat (alone) are `isolation: isolate`; otherwise the popup, or the chat's round button and pills, lie over
  them.
- Unchanged: a desktop window too narrow for Both opens a link in the app (`leaveChatForApp`), a reload of
  `?assistant=1` keeps Both, and so does opening an address that carries it.

Pinned by "links and notifications never open Both on a wide desktop (AT-3426)" in `AnnaShell.test.js` and
`browser-tests/at3426`.

Pinned by "Alldone closed beside the chat" and "Both only opens by its button (folding a phone)" in
`AnnaShell.test.js`, `annaMode.test.js`, `AnnaTopStrip.test.js`, `AnnaGoldMenu.test.js`,
`AnnaTasksPreview.test.js`, `annaPhoneHeader.test.js` and `annaScreenPickerStyle.test.js`.
`browser-tests/at3356`, `at3366` and `anna-workspace` still expect the old header and dropdown in places
and have to be adapted before their next run.

**On the iPhone Duo the task pill floats over the chat (AT-3392, 2026-12-28).** Karsten: the pill had a line of its
own (42px, the shell's grey) above the chat on every Duo display, because the bar's buttons are in the status bar's
column or row there. Decided with him: it floats on all of them, opaque as before with a stronger shadow, and the
messages still dissolve at the chat's top edge, now behind the pill.

- **Where it is mounted.** `AnnaTasksLine` portals the pill into `.anna-tasks-float`, an element in
  `.anna-conversation` that AnnaShell offers through `AnnaTasksSlotContext`. The bar still decides (only a bar without
  a row uses the slot), the chat's own box gives the place, so it is right in the framed card of the inner display
  too, in line with the round button. It stays a React child of the bar: clicks bubble there.
- **With a VM, the browser or an app in front** there is no slot and the pill keeps its line above that screen.
- **Only the pill takes touches** (`pointer-events`), so a swipe beside it scrolls the chat.
- **The room at the top** (42px: 10 + the pill's 32) goes to whatever follows the slot directly: the messages
  (`::before`, inside the scroller, so it scrolls away) or a notice above them. Keep the slot right before them in
  AnnaShell; the phone's and desktop's bars leave it empty and nothing changes there.
- In Both at the fold the cards keep a 10px gutter at the top, which the line used to give.

Pinned by `annaTasksFloat.test.js`, `AnnaTopStrip.test.js` and `browser-tests/at3392` (all Duo displays, iPhone and
desktop; Chromium with real touch swipes, WebKit with taps). Not verified on a real iPhone Duo.

**Global search over the assistant (AT-3368, 2026-12-27).** Karsten: search pressed in assistant mode
opens as the normal popup right there; it used to switch to the app first and leave the person there
after closing. Decided with him: in Both the popup covers the whole window. (A result opened Both until AT-3426;
now it opens in Both only when Both is open, else over the chat.)

- **The press** no longer leaves the chat: the top bars' search buttons carry
  `data-global-search-button` (`globalSearchButton.js`), which `leaveChatFromStrip` and
  `leaveChatFromPhoneBar` skip. A new search button in a top bar needs the mark too.
- **The dialog** is mounted by `GlobalModalsContainerApp` in a `WorkspaceOverlayLayer fullWindow` while
  assistant mode is on (the pane it belongs to in the app is hidden behind the chat, or a part of the
  window), and in the pane's layer in the app, as before. Such a dialog must also be sized by the window:
  `useModalSizing({ windowScoped })`, `useWindowSize({ windowScoped })` and `BottomSheet windowScoped`, fed
  by `useOverlayWindowScope()`. Opt-in, because popovers anchored in the pane need the pane's sizes.
- **Closing** gives the composer its focus and caret back if it had them (`useAnnaSearchFocusReturn`); on
  a touch screen the keyboard stays down.
- **A result** goes through `annaSearchResultBridge.js` to `present(…, { appPath: true })`: beside the chat in
  Both, over the chat alone (AT-3426), or in front on a phone. `appPath` skips the check of which routes a chat may open (a wiki page, a note
  tab); it is a second argument so that a stored `annaPresentation` can never set it. An archived project's
  result still loads the page anew, with `?assistant=1` only from Both.
- **On a phone** the search sheet owns a history entry and gives it back with `history.back()` after the
  tap. A route opened before that lands is taken back with it, so the result waits for
  `whenSheetHistoryUnwound()`.
- Pinned by the AT-3368 blocks of `AnnaShell.test.js`, `sheetHistoryLayers.test.js`,
  `useModalSizing.test.js` and `GlobalReloadPopups.test.js`, by `searchFunctions.test.js` and by
  `browser-tests/at3368`.

**Desktop strip and two cards (2026-11-15 prototype, "variant C").** What this section says about a chat
header row and its picker is history: see "One top bar in assistant mode" above (2026-12-28). Above 760px `AnnaShell`
renders `AnnaTopStrip` above everything, in all three views; in plain Alldone a screen with a top
bar slot shows it there instead (2026-11-16: `AnnaStripSlotContext`; RootView's `TopBarContainer`
claims it, so the sidebar runs up to the top as it does without AnnaShell; there the strip is a card as
wide as the content below, with TopBar's margins (`getDesktopTopBarMargins`, the shown sidebar
state) and rounded bottom (`[data-anna-strip-slot]` in anna.css), but the strip's own height,
padding, type and background (TopBar's `GraySidebar`, also in assistant mode) in every view; the
detail views (Task, Goal, Note, Contact, User, Project, Skill, Assistant, Chat, Settings, Admin) wrap
the column right of their sidebar in `TopBarColumn`, which renders `TopBarContainer` there inside
AnnaShell (the strip's slot, `AnnaStripSlot`, on desktop; the phone bar in AnnaShell's phone layout,
whose menu button opens the sidebar, so the detail views render `CustomSideMenu` on phones while
`showWebSideBar.visible`, as RootView does; outside AnnaShell, on shared links, no bar). Its tree
is the same with or without the bar, so switching views never remounts the screen and their absolute
back buttons stay at the top of the content, below the bar; a screen without a slot, such as
PrivateResource, keeps the strip above everything). When the strip's left side overflows (a narrow card), its statistics give up one thing at a time:
first the labels (`compact` on `TopBarStatisticArea`,
`TasksStatisticsArea`, `QuotaBar`; `PremiumBar` is the crown alone at every size since 2026-11-16,
so `compact` only narrows its gap), then the done-task count (there was an XP bar step before
the labels until AT-3068 removed the XP bar from every top bar, 2026-11-17). The strip always passes
`compact` explicitly, so Alldone's `smallScreen` flag (measured on the pane beside the chat) never
shrinks statistics in a strip that has the room; left out, as in TopBar, the flag decides. A render may only add a
step; a size change of that side (ResizeObserver) takes steps back, one per render while the side
is as wide as the step needed, so a render can never undo the previous one (an earlier version that
checked both ways on every render looped). Pinned by `AnnaTopStrip.test.js`. It replaces Alldone's top bar: `TopBarStatisticArea` (task statistics,
quota/premium) on the left, the Home button in the
middle (AT-3356; the code and tests call the app's view `alldone`), `ConnectionStatusChip` and
the gold and `NotificationArea` on the right. Where the strip spans the window in the app (screens
without a top bar slot) it starts with Alldone's logo (`showLogo`, `.anna-strip-logo`), at the 16px
inset where the sidebar shows its logo in the App view, so the logo stays put across views; like the
sidebar's it opens All projects (`navigateToHome`). In assistant mode the task pill has its place
(2026-12-28). In the slot it has none: the sidebar's is beside it
(2026-11-16). In assistant mode a click on chats or updates (not on search, AT-3368, nor on the pill and the gold,
which open popovers)
first leaves the chat for the app (`leaveChatFromStrip` through `onLeaveChat`, on click capture), so
they act in plain Alldone; it queues no focus move, so a popup keeps
the focus it takes. Leaving moves the strip into Alldone's top bar slot,
which remounts it, and the browser re-renders between the click's capture and bubble phases, so the
strip is held in place (`stripHeld`, released on a `setTimeout`) until the click has reached the
control; without that hold the controls only switched views (2026-11-16). jsdom's `fireEvent` does
not re-render between the phases: the test checks that the clicked strip is still the same element. It reports its width through `setTopBarWidth`, which
TasksStatisticsArea and the chip placement read. `AnnaTopStripContext` makes `TopBarContainer`
render nothing inside the workspace: Alldone never repeats a bar below the strip. With no bar left to
open a mobile sidebar from, Alldone below the strip never uses mobile navigation either
(2026-11-16): `ScreenWrapper` passes the context into `getResponsiveLayoutState` as `underStrip`,
which keeps `smallScreenNavigation` false and sets `sidebarCompact` where the pane is at most
`SCREEN_BREAKPOINT_NAV` wide. There the sidebar shows collapsed and floats open on hover whatever the
stored preference says: read the shown state through `selectSidebarExpanded` (`UseCollapsibleSidebar.js`;
the sidebar's hover, the detail views' back buttons, AddProject), never write it, and `CollapseButton`
hides. The tag lists keep reading the preference on purpose (it picks their more compact layout).
"Both" needs room for the chat (`MIN_CHAT_WIDTH`) beside Alldone at the collapsed sidebar's breakpoint
plus the screen's margin, bezel and gutters (`useAnnaChatWidth`'s `splitFits`, which still counts
AT-2911's frame, see AT-3065 below; about 1036px of window). Narrower desktop windows show one card at a time,
like a phone (`narrow`, `singlePane`, `mobilePane`; Anna only on a wide window is the same one card,
`oneCard`/`anna-one-card`, so a screen picked there shows below the row and never opens Both, and
entering Anna only always brings the chat to the front; `frontPane` says which is in front): the strip
drops the done-task count (`TopBarStatisticArea showTasksStatistics`), which ran into the middle,
and the chat comes to the front when the window shrinks from both. The layout is one card
(`.anna-one-card .anna-layout`) whose first row is the chat header, rendered above both panes so it stays
put; below it the chat or the screen (`anna-screen-only`, no bezel). Its picker offers "Chat"
(`chat`, a chat bubble, also on the button: the row shows the assistant already) beside Alldone (as it does whenever the chat is alone, Anna only on a wide window too: `chatPicker`), then Browser, VMs and apps. Chat
in the picker brings the chat back and keeps the split layout, so both
return when the window widens, if Both was on screen before (2026-11-16, narrowed 2026-12-27).
While the strip shows, the workspace viewport owner is on in plain
Alldone too (`.anna-has-strip` also gives `.anna-workspace-content` its transform), so modals and
inline fixed overlays use the pane below the strip. Both and the assistant alone, entered from
plain Alldone, open the chat focused like the assistant button. In assistant mode the chat is a card and the workspace keeps its bezel. The
desktop chat header keeps the assistant (with AT-3047's name picker), `AnnaFocusTask` in the
middle (only while the chat shows alone: in Both, Alldone beside it shows the focus task) and
`AnnaScreenPicker`
(Alldone, Browser, VMs, apps; a menu on `AppPopover`, sized to the chat pane) in place of AT-3045's
select, AT-3042's fullscreen toggle and close control and the Home button: the strip's views do their
work (merged with master on 2026-11-16; the AT-3042/AT-3045 notes above now describe the phone
header). A notch (`.anna-conversation::after`) in `--anna-workspace-notch-color` (the stronger
`--anna-bezel` gray) points from the picker into the screen and turns accent with the bezel
(`anna-workspace-busy`). Phones (2026-11-16) mirror the desktop narrow window: the first line is Alldone's
own phone bar (`TopBarMobile`), which AnnaShell renders above the chat in assistant mode
(`.anna-phone-bar`; a click on anything but Home (`data-home-button`) and search
(`data-global-search-button`, AT-3368) leaves the chat once the control has acted,
`leaveChatFromPhoneBar` on a `setTimeout`: leaving at once swaps this bar for Alldone's in the
microtask between React's capture and bubble listeners, so chats or updates would
never get the click; jsdom runs no microtask there, so only a browser shows this)
and which plain Alldone shows anyway. `TopBarContainer` takes this phone bar whenever
`AnnaPhoneLayoutContext` is true, also
between 612 and 760px where a collapsed sidebar still keeps Alldone's desktop navigation (no desktop
TopBar with Home there). On a narrow phone `getCenterLeft` moves the Home button left until it clears
search, chats and updates, and Gold shrinks. The second line is the chat header, the same three cells
as on desktop (assistant with name, focus task, a native select at the far right with Chat,
Browser, VMs and apps and a downward chevron); no close control and no Home button any more. While
Alldone is in front in assistant mode (a link from the chat), only Alldone's own bar shows;
Home leads back to the chat in assistant mode. The top bar marks Chats or Updates as the current view only while Alldone is on
screen (`useTopBarViewSelected` in `topBarNavSelection.js`, fed by AnnaShell's `AnnaAppShownContext`):
back in the assistant, the view still mounted behind the chat is not where the user is. `AnnaFocusTask` (2026-11-16) shows the user's focus task
(since 2026-12-28 in one pill with today's open tasks, and the link in its preview, see AT-3356 above)
(`loggedUser.inFocusTaskId`, read through InFocusTaskWatcher's `taskInFocus`) as a task link, at most
400px wide: the focus icon, then a tag of the task's project (color dot and name, at most 140px and 40% of
the pill, ellipsis beyond; 2026-11-16; none while the project is not in `loggedUserProjectsMap`). A click leaves the chat for the app's open task list (`goHome`, like App from the chat) and
scrolls the list to the task once its row is there (`scrollToTaskWhenShown` in
`annaFocusTaskScroll.js`: up to 8s, with the reveal's `findWorkspaceObject` and
`scrollWorkspaceObject`, so only Alldone scrolls; on a phone the assistant line pushes the task below
the fold). It centres the row even when it is already in view (`center: true`; the reveal leaves a
visible row alone, which on production left the focus task low on the screen, 2026-11-16), and keeps
it centred while the list still loads: it re-centres whenever the scroll position that centres the row
(`workspaceCentredScrollTop`, which scrolling does not change) moves, until that has held
still for 1s (at most 5s). That position is capped by the content's height, so it also moves when content
arrives only below one of the last rows (2026-12-31: following the row's own place missed that and left the
row below the fold once the assistant line was gone; `browser-tests/at3440`). It stops at once when the person scrolls, clicks or types in Alldone. The link's own target is the task, for a modified click (a new tab); it carries
`data-anna-open-in-app`, which `interceptLink` skips, so it never opens on the screen below the chat's row. With none (or a stale or done one) it offers
"Get a focus task", which runs `pickNewFocusTask` in `tasksFirestore.js`:
the same `findAndSetNewFocusedTask` pick as after completing the focus task, under `awaitWriteAck`,
starting in the focus or default project. Only tasks due today count, so it can answer "No open task
for today". The header grid gives the sides `minmax(max-content, 1fr)`, so the middle stays centred
and is the part that shrinks. Pinned by `AnnaFocusTask.test.js`. The chat's menus (`.anna-project-menu`, also the project chip's) spell out a
dark card under `:root[data-theme='dark']`, because popup scope keeps light tokens there. Pinned
by `AnnaShell.test.js` (`layoutButton`, `pickScreen` helpers; "the strip in plain Alldone", "a desktop
window too narrow for both"; the file runs at a 1440px window), `TopBarContainer.test.js`,
`responsiveLayout.test.js` and `UseCollapsibleSidebar.test.js`. `browser-tests/anna-workspace`
runs at 1440, 1024 and 390px: Both fits at the first two, the phone shows one card.

**The phone's chat header gives the focus task the room (AT-3056; the row is gone since 2026-12-28, see "One
top bar in assistant mode").** On a phone (`mobile`, the
`(max-width: 760px)` query) the chat header carries `.anna-header-phone`, and its grid is
`auto minmax(0, 1fr) auto` instead of `.anna-header-sidebar`'s centred
`minmax(max-content, 1fr) …`: the sides take what they need and the focus task takes the rest (pill
`max-width: 100%`). The assistant on the left is only its avatar, a 44px button (decided with the
product owner on 2026-11-16, replacing a first version with the first name): with another assistant
to pick (`canSwitchAnnaProject`) the avatar is the picker's trigger (`AnnaProjectSwitcher`
`avatar` prop, class `.anna-assistant-picker-avatar`, no name, no chevron; label "Assistant: {full
name}", title with the full name; disabled offline or in a call), and the "Latest messages" button
is not rendered on phones; otherwise the avatar stays that button, labelled with the full name. The
avatar shows on every phone width (`.anna-header-phone .anna-header-left .anna-small-avatar`
overrides the ≤360px rule that hides it beside a name). The native
screen select is a 52x44 box showing the chosen view's icon (`pickerOptions`' `icon`: chat bubble,
globe, terminal, box) and a chevron, with the select transparent over all of it, so a tap opens
the system list with every label; its `aria-label` stays "Workspace" and the label's `title` names
the view. Up to 480px header content width the focus task's project is only its colour dot; the
link's label and title still name it. Desktop and the sidebar chat are unchanged (name picker,
AT-3047). Pinned by "the compact phone chat header (AT-3056)" in `AnnaShell.test.js`,
`annaPhoneHeader.test.js` and the AT-3056 case in `AnnaProjectSwitcher.test.js`. Not verified in a
real browser at 320/360/390/430px yet.

**Both phone header pickers look alike and show their chevron (AT-3056 follow-up, 2026-11-16; gone since
2026-12-28).**
Decided with the product owner: the avatar alone did not read as a picker, and the screen picker's
bordered box did not match it. The avatar picker shows the avatar and the 16px down-chevron
(`.anna-assistant-picker-chevron`, `aria-hidden`); the screen picker shows the chosen view's icon on
a 32px disc in the avatar's tint (`--anna-tint`) and the same chevron (both classes on its span).
One rule gives both the same box: borderless, transparent, 44px high, `min-width: 44px`, 8px
radius, tinted on hover with an accent chevron, and the accent focus ring with a 3px offset (the
shell's for the button, `:has(select:focus-visible)` for the select). The chevron is part of the
affordance; do not drop it to save width. The avatar alone (nothing else to pick, "Latest
messages") stays a round 44px button without chevron. Desktop is unchanged. Pinned by "gives the
assistant picker and the screen picker one shared look" in `annaPhoneHeader.test.js` and the chevron
cases in `AnnaShell.test.js` and `AnnaProjectSwitcher.test.js`.

**The desktop screen picker is borderless too (AT-3060, 2026-11-16).** The chat header's
`AnnaScreenPicker` button (`.anna-screen-picker`: icon, label such as "Chat", down-chevron) lost
its 1px `--anna-border` outline and white surface to match the phone pickers above: transparent at
rest, 8px radius, `--anna-tint` background with accent label and chevron on hover and while its menu
is open (`aria-expanded`). Keyboard focus keeps the shell's `button:focus-visible` accent ring; do
not give the button a resting border or outline back. Its 36px height, label and menu are
unchanged. Pinned by `annaScreenPickerStyle.test.js`.

**A different focus task, and a slot-machine roll while one is searched (AT-3067, 2026-11-17).**
Decided with the product owner: the focus task and a round "Show a different focus task" button
(`.anna-focus-reroll`, refresh icon, own `aria-label`/`title`) share one pill (`.anna-focus-pill`);
the button is a sibling of the task link, never inside it, so a click on the rest still opens the
task. It calls `rerollFocusTask` (`components/Anna/annaFocusReroll.js`) → `pickDifferentFocusTask`
in `tasksFirestore.js`, the same `findAndSetNewFocusedTask` pick with options: the current task and
every task passed over in this session (module memory, per tab) are excluded, so each click brings
a task not shown yet; once nothing is left it **starts over** (clears the list, excludes only the
current task) and says so. `keepFocusWhenNone` makes the pick return false instead of clearing the
focus, so "no alternative" keeps the current task ("No other open task for today").
`previousFocus` unpins the replaced task in the same batch (ordinary `generateSortIndex()`, no
due-date change, unfocus feed), like a manual focus change. The swap runs as a focus handoff
(`startFocusHandoff`), so a focus set by hand meanwhile wins (`'superseded'`, no notice); it is
online only (`code: 'offline'`); one swap at a time across mounted headers (`busy`). While "Get a
focus task" or a swap searches (both buttons are in the pill's preview since 2026-12-28), the pill rolls (`phase` `rolling` → `landing` → `idle` in
`AnnaFocusTask`): candidate names (reported through the pick's `onCandidates`) slide through a reel
at 70ms ticks for at least ~1s, it keeps rolling until the new task is actually shown (at most ~3s
after the answer), slows down over four ticks and the found task drops in with a glow. A radar ping
on the focus icon and a light sweep use theme tokens only; under reduced motion the reel shows
static "Finding a focus task…" and nothing moves. Screen readers get one `role="status"` "Finding a
focus task…". Notices hang below the pill (`.anna-focus-notice`, `role="status"`, 4s). Pinned by
`AnnaFocusTask.test.js` (AT-3067 block), `annaFocusReroll.test.js` and
`utils/backends/Tasks/focusSwap.test.js`.

**Assistant workspace viewport**: `AnnaShell` measures its Alldone content with
`useWorkspaceViewportOwner`. `utils/workspaceViewport.js` publishes browser-relative
bounds and a deduplicated change event for portals, including the vendored popover.
`useWindowSize`, `useModalSizing`, the safe-area helpers and positioning helpers use
this pane while assistant mode is active, and revert to the whole window on zoom-in.
Keep physical browser sizing (`matchMedia` / `window.innerWidth`) for the assistant
shell itself. `WorkspaceOverlayLayer` gives global dialogs and notifications a fixed
containing block matching the pane; inline fixed overlays get that block from the
workspace's transform. Body portals must keep global coordinates and add the pane's
origin exactly once. Use `WorkspaceModal` for standalone dialogs instead of a native
web Modal that creates a browser-wide portal. Never remount popup content when the
pane changes size: drafts must survive desktop/sheet transitions. Browser coverage:
`browser-tests/anna-workspace` (global and anchored dialogs, notifications, divider
resize, mobile and zoom-in). System status-bar paint remains outside this scope.

**The new-day popup covers the whole window in Assistant and Both (AT-3083, 2026-11-18).** Decided
with the product owner. `EndDayStatisticsModal` used to sit in the pane-scoped
`WorkspaceOverlayLayer` next to `UndoActionBar`. Whenever the assistant hid the Alldone pane
(Assistant mode, Both on a phone or narrow window with the chat in front, the browser/VM screen)
that layer was `visibility: hidden`: the popup was mounted, held the daily reload
(`dayReloadCoordinator.hold()`) and could not be seen. It is now mounted once in `AppContent`
through `NewDayPopupHost`, which reads `useAnnaLayout()`: App (`alldone`) keeps the pane; `chat`
and `split` pass `fullWindow` to its own `WorkspaceOverlayLayer` (browser window, even while the
pane is visible beside the chat) and to the modal, which then sizes its card, compact layout and
safe-area padding from the window (`newDayPopupScope.js`), not from the pane-following redux flags
and modal helpers. One instance for every layout, so Both never shows two and a layout switch keeps
its state. Eligibility, timing and dismissal are unchanged (since AT-3326 the popup opens only
after a server-confirmed day status, the same in every layout; see `offline.md`). Pinned by `NewDayPopupHost.test.js`,
`newDayPopupScope.test.js`, the AT-3083 cases in `__tests__/AppContentGlobalDialogs.test.js` and
`__tests__/FloatModals/EndDayStatisticsModal.test.js`, and `browser-tests/at2770`.

**The workspace frame in Both is the chat card's fine line (AT-3065, 2026-11-17).** Decided with
the product owner: AT-2911's 6px `--anna-bezel` frame and 24-48px gutters looked heavy beside the
chat card. The bezel (`--anna-workspace-bezel`) is now 1px in `--anna-border`, the chat card's
line and radius, so light and dark mode follow the same token; the gutter inside it is 12px (8px
up to 1100px). While a tool changes the workspace only the line's colour turns accent; it stays
1px. The notch keeps the stronger `--anna-bezel` through its own `--anna-workspace-notch-color`.
`useAnnaChatWidth` deliberately still reserves the old frame's room (`minWorkspaceWidth`), so
Both opens from the same window width as before (about 1036px) and the freed room goes to
Alldone; change both together if that threshold should move. Pinned by
`annaWorkspaceFrame.test.js` and `browser-tests/at2911`.

**The workspace bezel turns blue only while a tool changes the workspace (AT-2926).** The
blue accent on the frame around the Alldone pane (and its "… is working here" notch) used to
follow any live assistant run, so thinking and a plain streamed answer lit it too. It now
follows `assistantRun.activity.phase === 'tool'` with `changesWorkspace === true` on a live,
non-VM run (`isAnnaWorkspaceChangeRunning` in `annaWorkspaceWorkState.js`); a send in flight
no longer counts. The server stamps `changesWorkspace` from an explicit allowlist of tools that
create or change Alldone objects (`functions/shared/assistantWorkspaceChangeTools.js`: tasks,
notes, contacts, comments, artifacts, project description, wiki). Reads, web/email/calendar,
settings, memory, delegation and VM hand-offs stay grey, and an unknown tool stays grey until it
is added there. A flip inside a mixed batch is published at once from `toolCallBatch`'s
`onState` (deferred one macrotask so two consecutive writes do not flicker), instead of on the
7s progress tick. `composing` and any terminal status clear it. Pinned by
`annaWorkspaceWorkState.test.js`, the AT-2911/AT-2926 case in `AnnaShell.test.js`,
`assistantWorkspaceChangeTools.test.js` and the AT-2926 case in `assistantHelper.test.js`.

**Activity rows open their object, checked first (AT-2906).** Each row names
`Project · Actor(s)` (since AT-3046 only when they differ from the thread's, see below), the
object as title, the preview and what happened. A row links to the object
(`getAnnaActivityTarget`); a chat message whose thread type was never saved links to its chat
object (`/projects/{p}/chats/{id}/chat`), never to the followed chats inbox. On click
(`data-anna-activity-link`) `AnnaShell` runs `resolveAnnaActivityPath` (one read-only `get`):
a chat object is rewritten to its task/goal/note/contact, and a deleted object, a lost access or
a project this session cannot select shows an inline error instead of the router's silent
fallback to "All projects". Where it opens: beside the chat in an open Both, else in a popup over it (AT-3426); in a desktop
window too narrow for Both it leaves assistant mode for the App view (`leaveChatForApp`, as a link in
Alldone would), not the screen in the chat's card below the chat's row (2026-11-16); phones show
Alldone in front under its own bar as before. Offline/transient errors do not block. Navigations are serialised
(the later of two quick clicks lands last), which is why `processUrlAsLoggedIn` now awaits the
route handler. The crash behind the report: `TasksHelper.getUserInProject` answers `undefined`
(not null) for a project whose members are still loading, `processURLProjectsUserChats` tested
`!== null` and stored `undefined` as `currentUser`, and every `currentUser.uid` reader plus the
members-snapshot reducer threw. Never compare that lookup with `null`; the `Store current user`
reducer now falls back to the logged user. Pinned by `annaActivityNavigation.test.js`,
`__tests__/Chats/ProjectsUserChatsColdProject.test.js` and the AT-2906 blocks of the Anna suites.

**Activity rows are cards (AT-3046, variant C).** Chosen by the product owner from four drafts
(A compact list, B bundled block, C cards, D digest). Each `AnnaActivityGroup` is one card, and the
whole card is the link (no arrow). The order is: `Project · Actor` (only when needed; a colour chip
and avatars since AT-3367, see below), then
title with the time on the same line, then up to 2 lines of preview, then small blue type labels
at the bottom (`💬 Antwort` / `%{count} Antworten` for chat messages, `✓ <action>` for feed
changes). The icon is the icon font glyph in `data-icon`, drawn by `::before`, so the label stays
plain, ellipsised text (AT-2918). A row that is not enriched yet has its action as the title and
no label. The left edge is `--anna-unread` (red since AT-3075, see below; `--anna-accent` before)
while the item is still unread and `--anna-border` once it is read. "Unread" is the same red followed activity that creates the rows and drives the
badges (`useAnnaUnreadActivityIds`, computed once per conversation). Opening the item elsewhere
turns the edge grey, and the card stays. `Project · Actor` shows only when the object's project
is not the thread's `projectId` or an actor is not the thread's assistant
(`isForeignAnnaActivity`). Without a `context` prop the line always shows. Hover/focus turns the
border blue. The project-switch and view notices are thin centred dividers. Colours are Anna
tokens only (`--anna-neutral` card, `--anna-accent-text` labels). Pinned by the `cards (AT-3046)`
block in `AnnaActivityNotice.test.js`, the AT-3046 case in `AnnaConversation.test.js` and
`browser-tests/at3046` (dark/light at 300/380/560px).

**One card per object between two messages (AT-3424, 2026-12-30).** Three arrivals on one task (11:20,
11:34, 11:54) stood as three cards, because `groupAnnaTimeline` joined only neighbours at most 10 minutes
apart. Asked for by the product owner: one card. The time window is gone, and cards about other objects in
between no longer split it. The card stands where its newest arrival is and shows that time, the newest
preview and all labels ("3 Antworten"); it is unread while any of its arrivals is, and ✓✓ reads them all. A
chat message still ends the run, so nothing moves past a reply; days are separate threads and never join.
Its React key is its first notice, so it moves instead of being mounted again. Pinned by the AT-3424 cases
in `annaActivityGroups.test.js` and `AnnaConversation.test.js`.

**Activity cards are marked read in place, and unread is red (AT-3075, 2026-11-17).** Decided with
the product owner: the unread edge is `--anna-unread` (`UtilityRed200`, the red of the followed
unread badges that create the rows; the same in light and dark mode), not the link blue, so the
edge and the red counters read as one thing. Links, hover borders and type labels stay blue. An
unread card has a round ✓✓ `AnnaActivityMarkReadButton` at its top right (`compact`, 32px circle,
44px hit area through `::after`, the card reserves `padding-right: 44px`), and a pill for the whole chat
("Unread only" with ✓✓ at its right end since 2026-12-30, see below) sits beside "Latest messages" in `.anna-chat-pills`
(between the log and the composer in the DOM, so Tab reaches it after the log; since AT-3308 the row is
0px high and its glass pills overflow upwards over the end of the log, so it neither moves the chat
nor reserves a white line, and the log keeps focus after a keyboard jump to the latest messages). The button is a **sibling** of the
card's `<a>`, never inside it (invalid HTML, and AnnaShell's `interceptLink` would open the item),
and still `preventDefault`s/`stopPropagation`s click and pointerdown. Marking clears exactly what
opening the item clears, through the persisted read state, never a local hide
(`markAnnaActivityRead` in `annaActivityReadState.js`; ids parsed by `annaActivityReadTargets.js`):
a chat notice runs `markChatMessagesAsRead` for its whole chat (as ChatBoard/RichCommentModal do:
`chatNotifications` deletes + activity summary in one batch, plus the server's email/push
cleanup), a feed notice runs `queueObjectActivityFeedUnreadClear` for its object (both Updates
tabs + summary). The card turns grey only when the badge listeners deliver the cleared state, which
is the same moment every counter moves. The chat half needs the server, so the action fails fast
offline (`code: 'offline'`) and the button is not offered offline; a failure shows a retry state.
Pinned by `annaActivityReadState.test.js`, the AT-3075 blocks of `AnnaActivityNotice.test.js` and
`AnnaConversation.test.js`, and `browser-tests/at3046` (edge colour, button geometry, no navigation).

**The floating pill filters the chat: "Unread only" (2026-12-30).** Karsten: the pill that marked everything
as read becomes a filter, with ✓✓ (mark all as read) at its right end. One pill, two buttons
(`.anna-unread-pill`): `.anna-unread-toggle` (`aria-pressed`) and the compact `AnnaActivityMarkReadButton`.
State and rules are in `useAnnaUnreadFilter.js`:

- Shown: unread activity cards and unread messages of the threads on screen. Dividers, the welcome text and the
  progress row are hidden. Cards are filtered after `groupAnnaTimeline`, so a card looks the same either way.
- A card leaves the filtered chat once it is read. A message is acknowledged by being on screen
  (`useAnnaMessageReadState`, which gets only the rendered messages), so it is kept until the filter ends or the
  conversation is left; otherwise it would vanish while being read.
- The filter ends by itself when nothing is left to show, with a project switch, after ✓✓, and with anything sent
  from the chat or a call, whose message it would hide. Both directions snap to the end of the chat.
- Offered from one unread card (it was two objects), or for unread messages that stay unread for 1s
  (`ANNA_UNREAD_SETTLE_MS`): every reply is unread for a moment, and the pill must not flash for it.
- ✓✓ marks what the filter shows, so also unread replies of the chat itself (before, only cards: AT-3334).
- The red number of the iOS widget opens the chat with the filter on (AT-3451): `composeAssistantMessage('unread')`
  becomes the hook's `request`. It waits up to 30s for the first unread card or message, because after a cold start
  the unread state arrives after the chat, and turns the filter on in a layout effect, before a message is
  acknowledged by being on screen. Sending something first gives it up. The composer gets no focus.
- The keyboard rule that hides the pill (AT-3397) needs `.anna-shell` in its selector to win over the pill's `display`.

Pinned by the `"Unread only" in Assistant mode` block of `AnnaConversation.test.js`, `annaPaneMargins.test.js` and
`browser-tests/at3389` (hidden with the keyboard up).

**Activity cards are one timeline per account, on every device (AT-3239, 2026-12-08).** Reported
with Assistant Mode open on two computers: the newest cards showed on one only. Cause: a card is
created in the browser (`useAnnaActivityNotices`) from the moment a followed item turns red while
that session watches, and was kept only in that browser's localStorage. A computer that was
elsewhere in the app (`enabled` false reset the baseline, so everything that arrived meanwhile was
swallowed on return), was reloading, had no thread loaded yet (arrivals were marked seen and
dropped), was in another assistant's thread, or heard of a read on the other computer within the
300ms chat settle never got the card, and nothing could bring it later. Decided with the product
owner: same cards everywhere, caught up after App view or reload, grey when already read elsewhere,
in the thread where the card first arrived. Now every recorded arrival is also written (not awaited)
to `users/{uid}/private/annaActivity/notices/{encodeURIComponent(noticeId)}` (`annaActivitySync.js`;
owner-only by the existing private nested rule), and every mounted conversation listens to the
latest 200 there, also in App view (a listener that ends with an error is reopened with backoff,
`ANNA_ACTIVITY_RETRY_DELAYS_MS`). A shared copy wins over the local one (`history.adopt`: placement
and time follow it, locally loaded `content` stays), its id is marked seen so no session files a second
copy; when two sessions record the same arrival at once both write and the listeners converge on the
last write. Only the arrival is shared (no `content`, no `source`); read state stays the badges'.
Cards show only for projects in `loggedUserProjects`. Leaving Assistant Mode now pauses the tracker
instead of resetting it, so still-unread arrivals become cards on return. `created` is the item's
own time clamped to [baseline, now], so sessions sort a card alike. `expireAt` (created + 90 days)
is written for an optional TTL policy, which is not configured. Limit: when no session of the account is in
Assistant Mode, nobody records an arrival; unread messages are caught up on later (AT-3442, below), updates
are not (only a server-side creation would change that). Pinned by
`useAnnaActivityNotices.multiDevice.test.js` (two sessions, own storage and redux, shared fake
Firestore), `annaActivitySync.test.js`, the AT-3239 cases in `useAnnaActivityNotices.test.js` and
the rules case in `firestoreRules.emulator.test.js`. Verified once (not in CI) with two
`authenticatedContext('u1')` clients against the Firestore emulator and the real rules: the session
elsewhere in the app had the cards ~80ms after the other, a fresh session caught up, a race converged.

**The default project's chat shows every unread message (AT-3442, 2026-12-31).** Asked for by Karsten: a
thread started in another project got an answer, and Assistant Mode never showed it. Two causes, both in
where cards come from, not in the notifications. (1) A card is filed in the thread that is open when the
item arrives, and starting something in project B moves the conversation to B's daily thread, so the card
was only there. (2) What was already unread when a session started was its baseline and never got a card.
Now:

- **Placement is derived** (`annaActivityPlacement.js`), the filed thread is not changed. In the default
  project's chat a card filed in another project's thread stands in the section of the same day (the daily
  thread id is the same in every project). An unread message whose day is not on screen stands in today's
  section, and stays there for the mounted conversation once read. Any other project's chat shows only the
  cards filed in it.
- **Older unread messages are filed** by `getAnnaUnreadBacklog`, only while the default project's chat is
  open: one card per chat (its newest unread message; marking it read reads the chat), the newest
  `ANNA_BACKLOG_MAX_CHATS` (100) chats, at the message's own time. They first wait until the shared
  timeline has answered from the server (`synced`, at most `ANNA_BACKLOG_SYNC_WAIT_MS`), so another device's
  card is adopted instead of filed twice, and are written in one batch (`publishAll`). Unread **updates**
  from before the session are still a baseline: only messages are caught up on.
- Followed (red) messages only, as for every card. A card from another day than its section's names its date.

Pinned by `annaActivityPlacement.test.js`, the AT-3442 cases of `useAnnaActivityNotices.test.js`,
`useAnnaActivityNotices.multiDevice.test.js`, `annaActivitySync.test.js` and `AnnaConversation.test.js`, and
`UNREAD_BACKLOG_ONLY=1 node browser-tests/anna-workspace/run.js`.

**A task the user asked Anna for makes no red card (AT-3327).** Cards follow the followed unread
counters, so the fix is server-side: the created/followed feeds of a task asked in a typed turn and
the automatic goal routing on the creator's own task do not count as unread for that user
(`acknowledgedUserIds`, see `notes-tasks-feeds.md`, "A task you asked for is not unread for you").

**A card never repeats a message of the chat it is filed in (AT-3334, 2026-12-21).** Reported on the
iPhone: Anna's reply showed in full and right below it again as a card (same preview, "Antwort").
Cause: a reply that stays unread (the app in the background, so `useAnnaMessageReadState` does not
acknowledge it) is a followed red chat notification like any other, and `useAnnaActivityNotices`
files its card in the thread open at that moment, which is the reply's own chat. Decided with the
product owner: such a card is never shown there, whether or not the message has loaded. Then neither
arrival order (message or card first, thread still loading, a copy from another device) makes it
flash. Since AT-3442 `placeAnnaActivity` (`annaActivityPlacement.js`) compares the notice id's source
(`chat/{projectId}/{chatId}/…`) with every thread on screen, never text or time, so yesterday's section
does not get its message repeated in today's either ("Mark all as read" covers the message itself). The notice
stays in the local and shared timeline, and the notifications, badges and read state are unchanged.
Cards about another chat, an Anna thread that is not on screen, another project or an object update show,
link and mark read as before. Pinned by the AT-3334 cases of `AnnaConversation.test.js` and
`annaActivityPlacement.test.js`.

**Returning to a busy Assistant Mode (AT-3293).** In `useAnnaActivityNotices`, chat arrivals
from one snapshot share one 300ms check of the unread list and one state update. Individual reads
and shared copies still cancel just their own ids. Each later snapshot gets its own deadline.
`annaActivityContent` starts each set of preview reads at the newest card, keeps the four-read
limit and publishes ready previews together when idle or after at most 180ms.
`AnnaActivityNotice` and `AnnaConversation` request immediate bottom alignment for cards, preview
changes, initial history and backlogs, including a full page whose size stayed the same.
`useAnnaChatScroll` cancels any pending animation before aligning. The reader's manual scroll
and the earlier-message anchor still take precedence. Single live messages and streamed replies
keep smooth following. Covered by the activity hook, content and conversation tests.

**"Latest messages" on a coasting iPhone log (AT-3391, 2026-12-28).** Reported from the iOS app: the pill
went away on the tap, but the chat stayed where it was. iOS keeps a scroller's momentum running through a
tap outside it and through a page's `scrollTop` write (WebKit's `handleScrollPositionRequest` only stops
programmatic animations), so positions moving up keep arriving between the frames of the jump.
`useAnnaChatScroll.onScroll` took the first of them for the reader and stopped. A jump asked for with
`latest()` is now over only once it has rested at the end for 150ms; until then a position alone never
stops it, only input in the log does (wheel, finger, keys, `onMouseDown` for the scrollbar). The automatic
follow keeps the old rule. Found from WebKit's source and a simulated momentum, not on a device. Pinned by
the AT-3391 block of `annaChatMotion.test.js` and `browser-tests/at3391`.

**Every activity card has a type icon (AT-3087, 2026-11-18).** Decided with the product owner: the
icon names the card's **object type** (task, note, goal, chat topic, contact, member, skill,
assistant, artifact, project), not the source (update vs. chat message). A card bundles both, and
the blue labels at the bottom already say what happened. The icons are `getChatIcon`'s
(`check-square`, `file-text`, `target`, `comments-thread`, …); a chat message whose thread type is
unknown is `chat` (`comments-thread`), custom objects and notices without an object are `update`
(`bell`). `getAnnaActivityType` (`annaActivityGroups.js`) takes the type from any notice of the
group. The badge is the first child of the card link, a 22px grey circle
left of the content's first line (the lines below start under it, AT-3379), at the top of the card beside its first line: the title, or the
`Project · Actor` line when there is one, and its first row when the names wrap (AT-3375, asked for
by the product owner; it sat on the title line before). It is drawn from the icon font through
`data-icon`/`::before` like the labels, has `role="img"` with the translated type as `aria-label`/`title` (`Anna activity type
<type>`), and uses only `--anna-border` (fill) and `--anna-muted` (glyph): never the blue of
actions/links or the red of unread, and never a glyph of the action labels (`check`,
`message-circle`) or the ✓✓ button. Its selector has two classes, because
`.anna-context-notice span { flex: 1 }` would stretch it. Pinned by the AT-3087 blocks of
`AnnaActivityNotice.test.js` and `annaActivityGroups.test.js` and `browser-tests/at3046` (now 9
cards incl. a note and a topic: badge present, left of the first line and centred on it,
clear of the read button, colours; dark/light at 300/380/560px).

**The project's colour and the assistant's avatar on a card (AT-3367, 2026-12-27).** Decided with the
product owner: the `Project · Actor` line is a chip in the project's colour (dot and border `MARKER`,
fill `PROJECT_ITEM_SECTION_ACTIVE`) followed by each assistant's 18px avatar and name. It still shows only
when project or actor differ from the thread's (`isForeignAnnaActivity`), and the red/grey edge (read
state) and the grey type badge keep their meaning. Names are always there, in `--anna-ink`, never the
colour alone, and wrap under the chip on a narrow card. Fallbacks: a project without a valid
colour has the default one, a project the session does not know a grey chip, an assistant without a
photo or profile the generic avatar, a person only the name. The saved content keeps the author's id
as `actorAssistantId` ('' for a person), never the picture: `useGetUserPresentationData` reads the
current profile, also of a project that is not loaded. A card saved before has no id; it is read once
more when it shows the line, and only the id is added (`history.enrich`). Never match an assistant by
name. The id stays in the browser: the shared timeline and the assistant context do not carry it. The
card's root is a `div`, because the avatar renders `div`s, which a `p` may not contain. Pinned by the
AT-3367 blocks of `AnnaActivityNotice.test.js`, `annaActivityContent.test.js` and
`annaActivityHistory.test.js`, and by `browser-tests/at3367`.

**Activity cards are as wide as the answer bubbles (AT-3376, 2026-12-27).** Asked for by the product
owner (IMG_0834): the cards spanned the whole column between narrower answers. `.anna-activity-notice`
now sizes by the rule of `.anna-message`: `width: fit-content` up to `--anna-bubble-max`, on the left.
So a card with little text is short, like a short answer, and one with a preview or a long title ends
where the long answers end. The link still fills the card, so the free room beside it opens nothing.
The project-switch and view dividers keep the whole column. Pinned by the AT-3376 case in
`annaMessageBubble.test.js` and by `browser-tests/at3376`, which measures the cards against a rendered
answer rather than a percentage.

**Only a card's first line sits beside the type badge (AT-3379, 2026-12-28).** Asked for by the product
owner (IMG_0836): title, preview and labels were indented by the badge's column, which wasted room on a
phone. `.anna-activity-content` reaches back under the badge (`margin-left: -32px`, badge plus gap) and
its first child gets the 32px back. So the names (or the title, on a card without them) stay beside the
badge, and every line below starts at the badge's left edge. Change the badge's size or the card's `gap`
and both margins together. The badge is positioned so the content box does not cover its tooltip. Pinned
by the AT-3379 case in `AnnaActivityNotice.test.js` and by `browser-tests/at3376`.

**A card says who does what, and a VM that waits for the user stands out (AT-3382, 2026-12-28).** Reported with
IMG_0838: a card named "Anna Alldone" and "Alldone CTO" side by side, and "Claude needs your input before
continuing" was its muted preview. Checked against that task's documents: `groupAnnaTimeline` had joined
two arrivals on one object (then: within 10 minutes), the workflow change (the feed's `creatorId` is Anna, 00:10)
and the VM's status comment (its `creatorId` is the task's assistant, the CTO, 00:13), and the header
listed every distinct `actorName`. Decided with the product owner:

- **The header names who the card is from; everyone else is named at what they did**
  (`getAnnaActivityHeaderActors`, `getActionCredit`): the authors of the card's messages, or without a
  message whoever changed something, leaving out the thread's own assistant while someone else is there
  (unless the card shows her message). "Workflow geändert: Open → AI: please build · Anna Alldone". A card
  with one name is unchanged.
- **An amber box directly under the title** while the VM waits: "Claude wartet auf deine Antwort", the
  question and "Jetzt antworten"; other words for a plan review and a tool approval (operation and reason,
  never the command), the agent's name from `interaction.provider`. It replaces that message's preview and
  "Antwort" label, so the request shows once. The whole card stays the one link to the task's comment
  popup, so the button is drawn (`span`), not a control inside a link. Waiting is not unread: the red edge
  and ✓✓ keep their meaning, and a read card still shows the box.
- **The state is live and structured** (`annaActivityVmRun.js`). A VM run has one comment, rewritten in
  place, and a card saved its preview once, so it went on claiming "needs your input" after the answer. A
  chat card's saved content now has `vmRun` (`''` / `live` / `settled`; a card saved before reads it once), and a
  `live` card listens to that comment's `assistantRun` (`status: 'awaiting_user'`, `requestUserId`,
  `interaction.expiresAt`). Never use the comment's wording, the notification (reading the chat deletes it
  while the VM still waits) or the mere presence of `interaction` (merged writes can leave it behind). Only
  the user who started the run is asked; answered shows "Arbeitet weiter an der Aufgabe.", and the outcome
  is saved as the preview and ends the listener. A second question reuses the comment and so the card,
  which keeps its place and time in the chat.
- Not covered on purpose: a browser approval (its turn has ended, nothing is paused), and Anna's own
  "needs your input" message for delegated work (`vmInputNotice`), a chat message that stays as written.

Pinned by the AT-3382 blocks of `AnnaActivityNotice.test.js` and `annaActivityContent.test.js` and by
`browser-tests/at3382`.

**A notification that asks for an answer opens the task's comment popup in place (AT-3244, 2026-12-09).**
Decided with the product owner. Three entry points open `TaskChatPopup`
(`components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup.js`) instead of the task detail
view. It is the same RichCommentModal, `popoverToTop` placement, phone sheet and outside-click
dismissal as a task row's comment bubble, plus Escape (`useEscapeKey`), with no anchor button. The
entry points:

1. An Anna activity card about **messages in a task chat**, whose target is `/tasks/{id}/chat`, for
   every task-chat card including new comments and @mentions. A card about task changes only
   (`/properties`) still opens the details (a workflow card in Both: its Chat tab, AT-3372), and
   goal, note and topic cards are unchanged.
2. The task link of a server notice that carries a structured **`replyTarget`**
   (`functions/Assistant/noticeReplyTarget.js`, stored by `createInitialStatusMessage`'s options).
   Three notices carry it: VM input, plan review and tool approval (`vmInputNotice`), a template
   that waits for the user's message (`preConfigOriginNotice`, outcome `waiting` only), and a
   delegated task ready for review (`delegationReviewNotice`, human step). `AnnaConversation` puts it
   on the `<article>` as `data-anna-reply-path`, and `AnnaShell.interceptLink` opens the popup only
   when the clicked link IS that path (`annaReplyTarget.js`). It never matches the localized wording.
   Every other task link in a message, such as "Follow it here", the step-change notice or links
   written by the model, keeps opening the details. Notices posted before this change have no
   marker and keep the old behaviour.
3. A task row's **"Waiting for you"** chip (`TaskExecutionStatusTag`, `answerInPopup`), which was
   inert before. It is off inside the comment popup itself.

In AnnaShell the target is still checked first (`resolveAnnaActivityPath`), so a deleted task shows
the inline error. The popup changes nothing about the layout, the route or the chat's scroll, and
it is rendered outside the shell's click capture. Its "Open chat" (`RichCommentModal` `onOpenChat`)
opens the task chat the way Anna's links do. Opening it approves nothing: VM answers, plan and tool
approvals, and workflow moves stay the explicit buttons inside the popup (or a reply to Anna). Left
as they were, on purpose: the chats list, Updates, push, email and WhatsApp links (dedicated chat
surfaces, or a fresh app start with no context to keep), and the assistant line, which already
opened the popup in place. Pinned by the AT-3244 block of `AnnaShell.test.js`, `annaReplyTarget.test.js`,
`TaskChatPopup.test.js`, the AT-3244 cases of `TaskExecutionStatusTag.test.js` and
`AnnaConversation.test.js`, the functions suites above (`noticeReplyTarget.test.js`,
`workflowStepMove.test.js`) and `browser-tests/at3244`.

**Anna's link interception inside the iOS shell (AT-3316, 2026-12-17).** Reported on the iPhone Duo:
tapping the chip after "Antworte im Task-Chat:" did nothing. Two causes, both specific to the
Capacitor shell (`capacitor://localhost`), invisible in any browser:

- An internal `LinkTag` keeps only the route (`/projects/p/tasks/t/chat`). `getSafeNavigationUrl`
  resolves it against the page, `capacitor:` is not a navigable scheme, so the chip rendered **without
  an href**. `AnnaShell.interceptLink` only sees `a[href]`, so the tap fell through to the chip's own
  `openLink`, which navigated the app hidden behind Anna. `getLinkTagHref` now anchors such a route at
  `getAppLinkOrigin()` (the hosting URL in the shell). The chip's `onClick` still `preventDefault`s,
  so outside Anna a tap behaves as before; the href never opens a window by itself.
- `URL.origin` of a non-special scheme is the string `'null'` (WebKit, Chromium and Node agree), so
  `resolveAnnaLink` compared `'null'` with `'capacitor://localhost'` and rejected every relative Anna
  link in the shell (activity cards too). It now derives the origin from protocol and host, accepts
  the shell origin and the app's link origin (staging hosting), and still rejects every other host.

Pinned by `LinkTagAnnaShellHref.test.js`, the AT-3316 cases of `annaNavigation.test.js` and
`AnnaShell.test.js`, and `browser-tests/at3316` (`--expect-broken` reproduces the defect on the old
code). The harness emulates the shell's page origin for the safe URL check only; it is not a device.

Generated chat cards had the same defect without the shell: a card's task was a touchable, not a link,
so Anna never saw it. Since AT-3317 every card destination is a real link (`ChatUiOpenLink`), and a card
inside Anna's task chat popup opens through `ChatUiOpenerContext`; details in
`assistant-models-and-tools.md`, "A card's object opens the same way in every chat".

**A "Workflow changed" card opens its task on the Chat tab in Both (AT-3372, 2026-12-27).** Reported as
"the created artifact card opens the task's properties"; the card clicked was the workflow card below
it. Decided with the product owner: only the workflow card changes, because what a step produced is in
the task's chat. "Created artifact" keeps opening the artifact (AT-3066). The card keeps its `href`
(`/properties`) and names the chat in `data-anna-activity-both-path` (`getAnnaActivityBothTarget`,
recognised by feed type or saved `actionKey`, never the label). `AnnaShell.interceptLink` uses that
path only while Both is on screen (`splitSideBySide`) and skips the comment popup for it (AT-3244), so
the task itself opens beside the chat. The chat alone, a window too narrow for Both and phones keep the
properties; a card that also holds a chat message keeps its popup. Pinned by the AT-3372 cases in
`annaActivityGroups.test.js`, `AnnaActivityNotice.test.js` and `AnnaShell.test.js`, and
`browser-tests/at3372`.

**Every chat topic card opens the topic's comment popup in place (AT-3252, 2026-12-10).** Reported
with the Daily Briefing card: a click opened the topic's detail view, while the assistant line opened
the same briefing in the comment popup, so it read as "sometimes the popup, sometimes the details".
Cause: AT-3244 gave the popup to task-chat cards only (`opensInTaskChatPopup`); a topic card's target
`/projects/{p}/chats/{id}/chat` still went to `URLTrigger.processUrl`. Decided with the product owner:
**every** activity card about a chat topic (Daily Briefing `DailyBriefing_<uid>_<date>`, Gold notice,
WhatsApp day topic, ordinary topics) opens `TaskChatPopup` with `objectType: 'topics'` (same
`RichCommentModal` the assistant line uses for a topic; no karma receiver, named by the topic title).
The decision is `getAnnaChatPopupTarget` (`annaReplyTarget.js`): a task chat as in AT-3244, or an
activity card whose chat path is a topic, known from the stored chat type `resolveAnnaActivityPath`
read (it now answers `objectType: 'topics'`), or, when that read could not tell (offline), from the
card's own type badge (`data-anna-activity-type`). It never matches the title or the `DailyBriefing_`
id. The "Antwort" label is part of the card link (AT-3046), not an action of its own, so it opens the
same popup. Unchanged: goal, note, contact and task-change cards (artifact cards: AT-3373), and topic links inside a
message. "Open chat" in the popup opens the topic the way Anna links do. Pinned by the AT-3252 block
of `AnnaShell.test.js`, `annaReplyTarget.test.js`, `annaActivityNavigation.test.js`,
`TaskChatPopup.test.js` and `browser-tests/at3252`. Known, not changed: reopening a popup within a
second of its "Open chat" can need a second Escape (the previous popup's layers are still on the
escape stack for a moment).

**On a phone, every artifact card opens the artifact in a popup over the chat (AT-3373, 2026-12-27).**
Below 760px a screen replaces the chat, so tapping "created artifact" lost the conversation. Decided
with the product owner: all activity cards about the artifact itself (created, new version, renamed, …)
open `ArtifactsView/ArtifactPopup.js`, a sheet like the comment popup with title, full screen,
comments, close and the scrolling preview. No tabs: details, updates and versions stay in the artifact
view. The decision is `getAnnaArtifactPopupTarget` (`annaReplyTarget.js`), after the same target check
as every card. Since AT-3426 the chat alone on a desktop does the same. Unchanged: Both (the artifact opens beside the chat), a card with a message in
the artifact's chat (`…/artifacts/{id}/chat`), and artifact links and previews in Anna's answers.

- The comments open on top (`ArtifactCommentsPopup`, `onOpenChange`). While they are open, the artifact
  popup ignores outside clicks and its `useEscapeKey` layer is **disabled**: an enabled layer that
  refuses to close still swallows the key, and the comments' popover (not on the stack) never got it.
- "Open chat" in the comments needs `onOpenChat`; without it the app hidden behind Anna navigates.
- Opening the popup also marks the artifact as read (decided 2026-12-27): `markAnnaArtifactUpdatesRead`
  passes every unread Updates entry of that artifact to `markAnnaActivityRead`, the write behind the
  card's ✓✓ button (AT-3075). Other artifacts and messages in the artifact's chat stay unread. The popup
  opens first and never waits: a failed save (offline) only leaves the card red, with its button. A
  deleted artifact opens no popup and marks nothing; on a desktop the click itself marks nothing.
- 640-760px with a mouse is a popover without a z-index, so `.anna-conversation` is `isolation: isolate`
  in the phone layout; before, the chat's floating pills were drawn over the popup.

Pinned by the AT-3373 blocks of `AnnaShell.test.js`, `annaActivityReadState.test.js` and
`annaReplyTarget.test.js`, `ArtifactPopup.test.js` and `browser-tests/at3373`.

**Every comment popup reads like a chat (AT-3248, 2026-12-09).** Decided with the product owner:
for all comment popups (one component, `RichCommentModal`), not only the one Assistant Mode opens.
The object header stays on top, the thread runs oldest first with the newest comment right above
the composer, and the composer with the footer links ("open chat", "All chats") stays at the
bottom. Only the thread scrolls. It is a `CustomScrollView` that takes its content's height and
shrinks first when the card reaches its `maxHeight` (grow/shrink only; the basis stays `auto`).
The card itself (`overflowY: auto`) scrolls only when the header and composer leave the thread less
than 96px. The thread uses the full chat's `useChatAutoScroll` (AT-2439): it opens on the newest
comment, follows a streaming answer while the reader stays there, and leaves a reader who scrolled
up alone. Sending re-pins it. The assistant's waiting placeholder is the last item in the thread.
The popup now loads the newest **5** comments (was 3, product decision); `useGetMessages` already
returns them in chat order, so the popup no longer re-sorts. Pinned by
`RichCommentModal.chatOrder.test.js` and `browser-tests/at3248`: desktop dark/light, a 560px-high
window, 390px and 375×600 phones, send plus answer, and 2 or 0 comments.

**A chat opened with unread messages opens at the first of them (AT-3309, 2026-12-17).** Decided
with the product owner: for the comment popup (`RichCommentModal`, every way it opens) and the full
chat (`ChatBoard`). The popup shows an "Unread messages" divider (`UnreadMessagesDivider`) above the
first unread comment; the full chat keeps its existing highlight of new messages as the marker (an
invisible zero-height marker is what it aligns to). Without unread messages both open on the newest
message exactly as before.

- **The boundary is captured at opening.** Opening clears the unread state at once
  (`markChatMessagesAsRead`), so `useOpeningUnreadBoundary` takes `projectChatNotifications` on the
  first render (or later, while the thread has not loaded yet) and then fixes it for the mount
  (`nextOpeningBoundary`). The read transition and messages that arrive while the chat is open do
  not move it. The first unread message is found by id (unread is not always the newest, AT-3149),
  falling back to the count like the full chat's highlight.
- **`useChatAutoScroll` holds the anchor instead of pinning.** With `unreadAnchor` it does not pin
  to the bottom; it scrolls the anchor `UNREAD_ANCHOR_TOP_GAP` (8px) below the top of the scroller,
  measured with `getBoundingClientRect` against `CustomScrollView#getScrollableNode`, and re-aligns
  on every content-size and viewport change (late snapshot, an older page, images). While the
  thread is still loading (`pending`) it neither pins nor aligns, so there is no visible jump down
  and back up. No "new messages" pill while holding (the AT-3438 arrow does show), and the full chat does not expand to fullscreen
  for its own opening position.
- **Only the reader ends the hold**: `wheel`, `touchstart`, `keydown`, `mousedown` on the scroller
  (scroll events cannot tell the reader from the layout or the browser's own scroll anchoring),
  sending (`pinToBottom`) or "show earlier" (`releasePin`). After that the AT-2439 rules apply.
- **The popup loads all unread comments.** It normally loads the newest 5; opened with unread ones
  it loads `unread + 1` (the last read one as context), at most 30 (`getPopupCommentsLimit`),
  decided once at opening.
- Known, not changed: the popup's comment window is a "newest N" listener, so a message that
  arrives while it is open drops the oldest loaded comment. While the anchor is held this is
  re-aligned; after the reader took over, the content above them shifts as it did before.

Pinned by `openingUnreadBoundary.test.js`, `useChatAutoScroll.unreadAnchor.test.js`, the AT-3309
cases in `RichCommentModal.chatOrder.test.js`, `CommentsList.test.js` and `ChatBoard.test.js`, and
`browser-tests/at3309` (several unread, more than 5 unread, delayed load with read transition, late
growth and a new message, phone sheet, the reader scrolling, and opening without unread messages).

**Every chat offers a floating arrow back to its end (AT-3438, 2026-12-30).** Decided with the product
owner: a small round arrow, centred above the message field, whenever the reader is not at the very end;
when something new arrives below, the same button becomes the labelled pill in the same place. There are
three transcripts, and all three have it: `ChatBoard` (topics and the chat of tasks, goals, notes, contacts,
users, skills, assistants, artifacts), `RichCommentModal` (every comment popup; it had no pill before) and
`AnnaConversation`. A new transcript should use the same parts:

- **`useAwayFromChatEnd`** answers "not at the end" from the scroller's real geometry
  (`CHAT_END_TOLERANCE`, 4px, `components/ChatsView/Utils/chatEnd.js`). That is not the 50px follow
  tolerance: 30px up, new messages are still followed and the arrow shows. It waits 120ms before showing,
  so a streaming answer or the keyboard does not flash it, and hides at once.
- **The press is `jumpToLatest`** (`glideToChatEnd`), not `scrollToEnd({ animated })`. A browser smooth
  scroll aims at the end as it was, and iOS momentum pulls it back (AT-3391). The glide reads the end on
  every frame and is over only when it rests there or the reader's own input takes over. Sending still uses
  `pinToBottom`. The assistant chat keeps its own loop in `useAnnaChatScroll` and shares the step.
- **A wheel or a swipe on the button scrolls the chat** (`createScrollThrough`). It sits outside the scroller,
  so without that it is a dead spot in the lower middle, where a thumb starts.
- **The press never takes the focus** (`mousedown` is cancelled), so a phone's keyboard stays open.
- **A layout change is not the reader scrolling.** Opening the keyboard at the end of a task chat left it
  220px short: the scroll event with the smaller viewport arrived before the layout report and dropped the
  pin. `handleScrollPosition` now follows when the end moved and nobody scrolled up (the AT-3389 rule).

`JumpToLatestButton` (was `NewMessagesPill`) draws it in the first two, `.anna-latest` / `.anna-latest-arrow`
in the third. Pinned by `useChatAutoScroll.jumpToLatest.test.js`, `JumpToLatestButton.test.js`, the AT-3438
cases in `ChatBoard.test.js` and `AnnaConversation.test.js`, and `browser-tests/at3438` (all three on desktop
and phone: streaming, momentum, resizing, keyboard, take-over, dark mode).

**Review follow-up (2026-12-17): verify through the user's own entry point.** Right after the deploy
the reviewer opened the popup from the assistant line's "Last comment" card and saw it at the bottom
without the divider. `browser-tests/at3309` mounts `TaskChatPopup` directly, so it could not speak
for that click. `browser-tests/at3309-last-comment` renders the real `LastCommentArea` (project line
and All projects line), waits for the unread card and clicks it, through the real
`LastAssistantCommentWrapper` → `AppPopover` → `RichCommentModal` with the REAL `useGetMessages` and
`useLastCommentPreview`; only Firestore leaves are faked (listener with Firestore's
limit/order/`fromCache` metadata, chat doc, direct reads, read-clear). On the merged code all its
cases pass (1, 4, 5, 8 unread, delayed load + read transition + late growth + new message, instant
read-clear, phone sheet, reader scrolling, no unread); built from the commit before AT-3309 it fails
exactly as reported (no divider, at the end). The production report did not reproduce after a reload
(the reviewer confirmed it works): the tab was still running the pre-deploy bundle. A green deploy
pipeline says nothing about the bundle an open tab runs, so ask for a reload before diagnosing a
"fix not live" report. With a single short unread message the divider cannot reach the top; the
thread then rests at its end with the divider in view, which is "as high as possible".
`LastAssistantCommentWrapper.test.js` pins that the card hands the popup the chat key its unread
state lives under.

**A lost callable response is not a failed message (AT-2921).** The Anna composer starts each run
with `askToBotSecondGen`, and a phone drops that connection when the app goes to the background.
The Firebase callable SDK reports any failed `fetch` (status 0) as `FunctionsError('internal',
'internal')`, so the question showed "internal" + Retry while the server, which logged a 200, had
already written the full answer below it. `useAnnaMessageSends` now judges a dispatched request by
the chat first: a persisted reply with `assistantRun.triggerMessageId === messageId` that is not
`failed` settles it, whatever the transport said, and Retry is refused for it. A transport loss
(`isConnectionLoss` in `annaSubmissionReconciliation.js`, which keeps upper-case `INTERNAL` and
other server-sent errors as real failures) enters `confirming`: a waiting indicator, no error and no
Retry, until a reply arrives. If none arrives within the AT-2848 catch-up window of 120s after the
message was saved, and at least 15s while the page is visible, the hook shows a readable "connection
was interrupted" error. A `failed` reply still offers Retry. Pinned by
`annaSubmissionReconciliation.test.js` and the AT-2921 block of `AnnaConversation.test.js`.

**Holding the Anna composer's microphone sends on release (AT-2929).** The shared mic
(`RambleButton`, AT-2405) decides what a release means: a tap keeps toggle mode and leaves the
transcript in the composer for review, a hold of 400ms or more submits, sliding out of the ring or
recording less than 1s discards. `AnnaConversation` passes `onSubmit={sendDictation}`, which sends
the draft (text typed before plus the transcript) through the ordinary `send()`, so the offline,
Gold, project-switch and voice-call guards apply and a refused send leaves the text in place. Two
details: the mic calls `onSubmit` while its phase is still `processing`, so `send` lets exactly this
path past the `dictationBusy` check; and `insertDictation` reports whether the transcript landed,
so an empty or failed take can never send the bare draft. A voice send leaves the focus as it
was before the transcript (AT-3346), so a closed phone keyboard stays closed. Pinned by the AT-2929
block of `AnnaConversation.test.js`, `browser-tests/at3346` and the hold-to-send step of
`browser-tests/anna-workspace` (`DICTATION_ONLY=1`).

**A send leaves the composer's focus alone (AT-3346, 2026-12-22).** Decided by Karsten, also for the
iPhone Duo: a field that has the focus when a message is sent keeps it, with a phone's keyboard open,
so the next message can be typed at once. A field the user has left stays left, before the send or
while it is on its way. (`send` used to call `focus()` after every typed send, which also opened a
closed keyboard; an interim version of the same MR blurred the field.) So `AnnaConversation.send`
calls neither `focus()` nor `blur()`; three things around it matter:

- A press on Send cancels its `mousedown` while the field has the focus (`keepComposerFocus`).
  Without that the browser moves the focus on the press, for a tap too, and the keyboard closes.
- A DOM blur (closing the keyboard) leaves the caret behind, and Quill and react-quill put a
  remembered caret back when the content changes, which focuses the editor. `AnnaChatComposer.clear`
  drops it first when the field has no focus, but only a caret inside this editor: the page has one
  selection and it may be in a note. Jest editor doubles do not show this; the double in
  `AnnaConversation.test.js` models it.
- Inserting a held take's transcript restores the caret the same way, so `sendDictation` blurs again
  when the field had no focus before. A tapped take, which stays for review, is unchanged.

Only the Anna composer: `ChatInput`, the assistant line and the shared `CustomTextInput3` are
unchanged. Pinned by the AT-3346 blocks of `AnnaConversation.test.js` and `AnnaChatComposer.test.js`
and by `browser-tests/at3346` (real Quill in Chromium and WebKit, simulated keyboard).

**In chat-only mode the composer is as wide as the top bar (AT-3385, 2026-12-28).** From 761px, the field
(`.anna-one-card.anna-chat-only .anna-composer-field`) spans the whole card, whose side margin
(`--anna-chat-only-margin`) is the strip's; the messages keep their 1040px column. The card draws the
field's sides and bottom, the top corners stay round (20px) so it still reads as an input field, the
focus ring is `inset` because the card clips, and the home indicator's room is inside the field.
Notices above the field (offline, error, Gold) keep a 24px side margin. Both and phones are unchanged.
Pinned by `annaPaneMargins.test.js`.

**The composer has the top bar's grey (2026-12-28).** `--anna-composer-surface` is `GraySidebar`, the strip's
own token, in light and dark, so the bar and the composer frame the chat. Decided by Karsten from mockups: a
light blue field looked like one of Anna's answers. It also has the strip's shadow
(`0 0 6px`, all round; in chat-only mode the card clips it to the top) instead of a line. Focus changes only the ring: 2px in
`--anna-composer-ring` (`#0C66FF`, dark `#5AACFF`), the fill stays. `.anna-composer-field` re-declares
`--anna-surface`, so the level bars of a call in the field match it. The messages dissolve at the composer as
they do at the top (`.anna-messages-fade`, a 0px row with the same 32px gradient as
`.anna-conversation::before`): the composer has no padding above the field, which cut the messages off along a
white line, and the log's bottom padding (32px, 36px in chat-only) keeps the last message out of the fade.
Pinned by `annaPaneMargins.test.js`.

**With the software keyboard up the log ends 16px above the composer (AT-3389, 2026-12-28).** Karsten, iPhone
Duo: the 32px padding plus the last card's 8px margin left 40px of blank height above the focused composer. While
`app-keyboard-visible` is set (not `app-keyboard-open`, which iOS 27.3 never sets), `.anna-messages` ends with 8px
and the fade is 16px high; change the two together, or the fade dims the last card. The "Unread only" pill
(`.anna-unread-pill`) floats in the room this takes away, so it is hidden while the keyboard is up (AT-3397; until
then the log kept its full padding under it, 47px on Karsten's screenshot). Keyboard closed and desktop are unchanged. When the keyboard closes, the growing viewport clamps `scrollTop`
upwards while the padding grows back; `useAnnaChatScroll` read that as a reader scrolling up and stopped following
(WebKit, iOS 27.3 path), so a scroll event that comes with a new viewport height no longer ends the follow. Pinned
by `annaPaneMargins.test.js`, `annaChatMotion.test.js` and `node browser-tests/at3389/run.js [--webkit]`.

**The home indicator gets no room while the keyboard covers it (AT-3397, 2026-12-29).** iOS keeps
`env(safe-area-inset-bottom)` at 34px with the keyboard up, so the composer ended 34px above it (iPhone Duo,
measured on Karsten's screenshot). `.anna-shell` therefore holds the inset as `--anna-safe-bottom`, which is 0 under
`app-keyboard-visible`, and everything in `anna.css` and `ANNA_COMPOSER_MAX_HEIGHT` reads that variable, never `env()`:
the composer ends 8px above the keyboard, and a long draft on the Duo shows five lines instead of three. With a
hardware keyboard or none, the room stays. Up to 760px the text starts 8px below the composer's top edge
(`--anna-composer-top`, 14px on wider layouts), so the empty box is 92px there; the field and `.anna-call-audio` share
the variable. Decided by Karsten: 8px to the keyboard, 8px above the text, the pill hidden. Pinned by
`annaPaneMargins.test.js` and `browser-tests/at3389` (it simulates the inset). Not checked on a real iPhone.

**Anna composer toolbar order (AT-3029, AT-3032).** Like the assistant line's composer:
`.anna-composer-tools` (left) holds the assistant picker (moved here from the header), +, the model
button (AT-3162) and **Templates**; `.anna-composer-actions` (right,
`flex: none`) holds mic, call, send. With an empty draft the small mic hides and the AT-3025
send-slot mic takes Send's place, so the right group reads call, mic (`voice-and-dictation.md`).
Offline hides the mic only. Templates is the assistant line's own `AssistantTaskSearchButtonWrapper`
(same list, same pre-configured task run), not a copy. Below a 360px composer
(`ANNA_TEMPLATES_COMPACT_WIDTH`, measured on the form; 460px beside the assistant picker) it shows only its icon, keeping its accessible
name, so the row fits at 320px. Anna passes it `position` (open upwards) and a window-sized
`getPopoverViewport`. Without a viewport, any popover is clamped to `window.__alldoneWorkspaceViewport`
and the list opened inside the workspace pane, away from its button. The same applies to any other
popup put in the Anna chat pane: pass a viewport.

**The Anna composer rests at one line (AT-3262, 2026-12-12).** Product owner feedback (iPhone,
keyboard open): the blank second line under the placeholder cost height. `ANNA_COMPOSER_MIN_HEIGHT`
(24, `AnnaChatComposer.js`) and the `.anna-rich-composer .ql-editor` `min-height` in `anna.css`
must stay equal: the editor's `scrollHeight` (which includes the CSS min-height) feeds
`fixedHeight`. Wrapping still grows the field up to `min(240px, 35dvh)`, and never past what a short
page has left (`ANNA_COMPOSER_MAX_HEIGHT`, 2026-12-27: at 568x320 a long draft pushed + and Send below
the screen; pinned by `browser-tests/at2739`); the empty box is 98px
(was 122px; 92px up to 760px since AT-3397). A call's `.anna-call-audio` covers exactly that resting box (AT-2779: no layout jump
when a call starts or ends), so inside `.anna-composer-field` its summary is ONE 24px row (22px
meters, label beside the clock); decided with the product owner instead of letting the box grow
during calls. The floating call panel (AT-3038) keeps the roomy two-row summary. Pinned by
`AnnaChatComposer.test.js` ("resting height") and `CALL_AUDIO_ONLY=1 node
browser-tests/anna-workspace/run.js` (98px box and 22px meters at 1440/1024/390/320, no jump).

**No project chip in the Anna composer (AT-3055, 2026-11-16).** The composer used to carry a
project chip (AT-2903; on the field's top edge since AT-3032). The product owner removed it:
"Dont show the project tag in the assistant mode chat input field. Its enough to just select the
assistant at the top." `AnnaShell` no longer passes `renderProjectSwitcher`, `AnnaConversation` has
no `.anna-composer-project` slot, and the CSS that reserved room for the chip is gone, so the field
keeps its chip-less geometry at every width. The assistant picker (now first in the composer's toolbar) is the only
switch, with the same state and `selectProjectFromChat`. Accepted consequence: a project the
default assistant answers in can no longer be picked in the chat (the picker lists assistants);
it is still reached from the assistant line, a jump to another project's chat or the workspace.
The project variant of `AnnaProjectSwitcher` (and `.anna-project-chip` CSS) is unused but kept.
Pinned by the AT-3055 cases in `AnnaConversation.test.js`, `AnnaShell.test.js` and
`annaProjectChipText.test.js`, and by `browser-tests/anna-workspace` (`PROJECT_SWITCH_ONLY=1`).

**Font sizes on Anna buttons (AT-3032).** `.anna-shell button:not(.anna-workspace-content *)
{ font: inherit }` has specificity (0,2,1), so a `font-size` in a single-class button rule such as
`.anna-project-chip` (0,1,0) never applies; the button inherits the composer's 16px. The (since
AT-3055 removed) composer project chip's intended 12px was dead for that reason and "Automatisch" was cut to "Automa…". Put the size on
a child span (`.anna-project-chip-name`, now 13px / 16px line, like the project menu rows) or raise
the selector's specificity. Pinned by `components/Anna/annaProjectChipText.test.js`.

**The chat shows the view open NOW, not a list of visited views (AT-2914).**
`useAnnaContextNotices` returns one notice ("Looking at: …"), or `null` while no view is open
(chat-only mode). `AnnaConversation` renders it as the last entry of the current thread, after
newer messages. Re-opening the same view keeps its original time. A project picked in the
assistant picker (formerly also the composer's chip) becomes a local "Switched to project: …" entry
(`useAnnaProjectSwitchNotices`). It is placed by time in the thread that choice resolves to (since
AT-3036 that thread is shown alone), and re-picking the active project adds nothing. Neither is written to Firestore or seen by the
assistant. Pinned by the AT-2914 cases in `AnnaConversation.test.js` and `AnnaShell.test.js`.

**Navigation dividers only in Both (AT-3079, 2026-11-17).** Product owner: the "Switched to
project: …" and "Looking at: …" dividers show only in Beides/Both, never in Anna only. AnnaShell
passes `showNavigationNotices={shownLayout === 'split'}`, so it follows the layout
in front: a narrow desktop window or a phone (no Both there) hides them too. It is a render
filter only: `useAnnaProjectSwitchNotices`/`useAnnaContextNotices` keep recording while hidden, so
returning to Both brings every divider back with its original time, and what the assistant is told
(`annaPageContext`) does not depend on it. Activity cards are not affected. `AnnaConversation`
defaults the prop to `true` (tests, browser-test harnesses). Pinned by the AT-3079 cases in
`AnnaConversation.test.js` and `AnnaShell.test.js`.

**The assistant is told what the work pane shows, not the Alldone route behind it (AT-2955).**
`annaPageContext` on the Anna chat used to be only `{ path, title }`, and every non-Alldone surface
wrote `{ path: '/', title: 'Anna' }`. With Story Builder on screen the assistant answered about the
hidden "Open tasks" page, or about an app it had opened earlier. AnnaShell now publishes
`buildAnnaPaneContext` (`components/Anna/annaPaneContext.js`), validated by the dependency-free
`functions/Assistant/annaPaneContext.js` on both sides. It adds `surface` (`alldone`, `app`, `vm`,
`vms`, `browser`, `none`) plus `app` (kind, name, MCP server/tool or iframe origin) or `vm` (run =
correlationId, task, status), and still keeps `path`/`title` for voice calls and older readers. An
app or VM therefore gets its own title, never the page behind it. `formatAnnaPaneContext` keeps three
things apart in the prompt: OBSERVED (Alldone's own metadata), APP-REPORTED and AVAILABLE ACTIONS.
APP-REPORTED is fenced as untrusted, and Alldone never reads a frame's DOM: apps are cross-origin and
sandboxed. It comes from MCP Apps `ui/update-model-context` (`mcpAppHost`, previously accepted and
dropped) or from an iframe tool's `{ type: 'APP_CONTEXT', context: { text?, structuredContent? } }`
(`EmbeddedAppFrame`, only from its own frame and origin and only in the pane). Both land in
`utils/annaAppModelContext.js`, in memory, capped at 2,000 characters and never logged. AVAILABLE
ACTIONS reuse existing tools only. They come from the answering assistant's real configuration
(`annaInstructions(context, { allowedTools, mcpServers })`): that app's MCP server, matched by
server id or same host, when the `mcp_servers` toggle is on. For a VM they are `get_vm_job` and
`execute_task_in_vm` with `continue_in_object_id`. Otherwise the prompt says plainly that no tool
operates the app. Answering a VM's question and stopping it stay UI-only. The shared browser's page
title is third-party text and is deliberately not sent. Pinned by
`functions/Assistant/annaPaneContext.test.js`, `components/Anna/annaPaneContext.test.js`, the
AT-2955 cases in `AnnaShell.test.js` / `mcpAppHost.test.js`, and
`IframeModal/embeddedAppContext.test.js`.

**Assistant mutation feedback**: `annaWorkspaceChanges.js` publishes short-lived,
bounded visual cues after successful native task/note/contact mutations in the
owner's sidebar conversation. Use the final persisted object/project identity
(especially after project moves), never title matching or model-provided selectors.
`AnnaWorkspaceReveal` waits for real DOM anchors, scrolls only the Alldone pane,
and acknowledges only an actually visible frame. It defers during user control or
the hidden mobile workspace, cancels on interaction, and uses `appResume` for page
lifecycle signals. Keep feedback failures separate from mutation success so they
never trigger a repeated write. Rows and detail titles expose `data-anna-object-*`
and `data-anna-project-id`; new supported object views must use those same anchors.
Keep the current view when the saved row is already mounted; otherwise try the cue's
`listPath` before its detail `path`. Task lists use the persisted current reviewer
for open tasks and the original assignee for completed tasks. Notes and contacts
use the project's All list. Allow the list listener to mount the row before falling
back to details, and cancel either navigation when the user interacts.
Coverage: `annaWorkspaceChanges.test.js`, `AnnaWorkspaceReveal.test.js`,
`annaWorkspaceRevealTargets.test.js`, and `browser-tests/anna-workspace`.
React Native Web replaces a ScrollView DOM node's `scrollTo` with its `{ x, y,
animated }` API. Reveal and cancellation must call the browser prototype with
`{ top, left, behavior }`; passing DOM options to the replaced method scrolls to
zero. The browser harness must use a real `ScrollView`, not a plain div stand-in.
After the final reveal, return to Home (`/projects/tasks/open`) only once the
persisted assistant runs for every cue's `triggerMessageId` are completed and no
other work is running. An HTTP response or spinner timeout does not prove success.
User interaction, zoom-in or hiding the workspace cancels the pending return;
manual navigation/surface selection must not be overwritten. Keep assistant mode
and the chat draft intact. Legacy cues without a request identity do not auto-return.

**Popover Width Control (legacy, unmigrated modals)**: Most modals still use
`applyPopoverWidth()` from `utils/HelperFunctions.js`, which applies an exact width per
breakpoint — since Phase 0 that is **full window width minus 32 on mobile**
(`smallScreenNavigation`), 368 tablet / 432 desktop — clamped to the window, read
imperatively from the store (not resize-reactive). It overrides inline styles due to how
it's applied via `style={[localStyles.container, applyPopoverWidth()]}`. Prefer
`useModalSizing` for anything new.

**React Native Dimensions Compatibility**: Do not use `useWindowDimensions()` in this codebase. The current React Native/web setup does not provide it reliably and it causes runtime failures such as `TypeError: useWindowDimensions is not a function`. Use `Dimensions.get('window')` instead when sizing responsive modals or panels.

**Popover Positioning and Viewport Safety**: Popovers using `react-tiny-popover` position content relative to the trigger element by default. Do not override `contentLocation` unless there is a clear reason and the behavior has been checked at narrow and short viewport sizes. The known-good task reminder/postpone date pattern is in `components/UIControls/DueDateButton.js` + `components/UIComponents/FloatModals/DueDateModal/DueDateModal.js`: keep desktop positioning library-managed with `contentLocation={smallScreen ? null : undefined}`, and make the modal itself fit the viewport with `applyPopoverWidth()`, `maxHeight: windowSize[1] - MODAL_MAX_HEIGHT_GAP`, and an internal `CustomScrollView`. For global centered popups such as `DueDateSinglePopup`, use a centered overlay wrapper and only center the popover on small-screen navigation (`contentLocation={smallScreenNavigation ? null : undefined}`). Avoid custom coordinate functions for large modals; they can render the `.react-tiny-popover-container` off-screen or invisibly. Fix size issues in the modal content instead: cap width/height to the available viewport, remove fixed minimums that exceed small screens, and scroll inside the modal.

**A popover that fits nowhere used to render nothing at all (AT-2189)**: `renderPopover` walks the position priority order (`['top','right','left','bottom']` by default) and recurses to the next candidate whenever the current one "violates" the viewport. Upstream, running off the end of that order `return`s without committing anything — but `renderWithPosition` has already written `popoverInfo` to state by then, so `render()` **mounts the portal** (and whatever full-screen overlay the caller wraps it in) while the container keeps its initial `opacity: 0` / `top: 0` / `left: 0`, and an active `contentLocation` **function is never called**. The result is the worst state available: invisible content that still swallows every tap. This is not a corner case on mobile — a popover anchored to a **zero-size target at the centre of the viewport** (the `DueDateSinglePopup` swipe-postpone pattern: `<Text />` inside a centring full-screen overlay) cannot fit left or right of centre if it is wider than ~half the screen, nor above or below it if it is taller than ~half the screen, so a 305×450 modal on a 390×664 phone violated all four candidates 100% of the time. Desktop escaped only because there is room at `'right'`. The patch in `replacement_node_modules/react-tiny-popover/dist/Popover.js` keeps the search but **commits the last candidate once the order is exhausted** (still nudged into the viewport), so coordinates are unchanged for any popover that already found a viable position. When writing jsdom tests against this library, **model the target rect realistically** — mocking every non-container element as `0×0 at (0,0)` parks the target in the top-left corner where `'right'` is always viable, which silently masks this entire class of bug. See `__tests__/UIComponents/ReactTinyPopoverNoFittingPosition.test.js` for the contract and `components/UIComponents/DueDateSinglePopupPositioning.test.js` for the app-level regression.

**Nested `react-tiny-popover` dismisses its parent on tap (mobile tap/click timing)**: `react-tiny-popover` (v4) closes a popover by attaching a `window` `'click'` listener and calling `onClickOutside` whenever the click target is not inside **that** popover's own `document.body` portal. A nested popover (a dropdown/picker opened from inside a popover-based modal) renders in a **separate** portal, so tapping an item in the child is "outside" the parent — the parent's `onClickOutside` fires and the whole modal closes. This reproduces mainly on **mobile web**: a tap emits the touch press (`onPress`, which does the selection) and then a **synthesized `click` shortly after**, and it is that trailing click that reaches the parent's window listener — on desktop the RN-web press typically stops the click from bubbling to `window`, hiding the bug. The ordering is dependable: `onPress` (pointerup/touchend, or the click at the event target during bubbling) always runs before the trailing `click` reaches `window`, so a flag set in `onPress` is readable by the parent's `onClickOutside`. Fix (see `components/TaskListView/EmailLine/EmailLabelChip.js` + `EmailLabelModal/EmailRow.js` + `emailLineHelper.js`): on the child item's `onPress`, stamp a module-level interaction (`markEmailLabelPickerInteraction`); in the parent's `onClickOutside`, swallow the dismiss **once** (`shouldIgnoreEmailLabelModalDismiss` clears the stamp and returns true). Prefer this **consume-once** guard over a fixed time window so it does not depend on how far apart the tap and click land; keep a generous sanity cap (~2s) so a stamp whose dismiss never arrives (the desktop case) can't later swallow a genuine outside tap. Do not reach for `contentDestination` to re-parent the child into the modal DOM — it breaks the library's viewport-relative positioning math — and avoid an in-flow inline dropdown (it expands the modal) or an absolute in-modal overlay (it gets clipped by the modal's `CustomScrollView`).

**Gold sits top left in the mobile header on every phone width (AT-3044).** `TopBarMobile`'s left
group (hamburger + `GoldArea`) always shows Gold for signed-in users, also in the compact band
(`reallySmallScreenNavigation`, ≤ 459px), where an earlier change had moved Gold into the ⋮
secondary row and left a gap before the centred Home button. Gold is not repeated in the ⋮ row. The
Home button is absolutely centred, so the left group is capped with `getLeftAreaMaxWidth(rowWidth)`
(row width from `onLayout`, minus half the Home button, the row padding and an 8px gap); a long
balance on a narrow phone ellipsizes inside the pill (`numberOfLines={1}`) instead of sliding under
Home. Pinned by `TopBarMobile.test.js` and, for real geometry at 320-768px, `browser-tests/at3044/`.

## Top bar statistics: no XP progress, short "Tasks" label (AT-3068, 2026-11-17)

No top bar shows the XP bar (`components/XpBar/XpBar.js`) any more: not `TopBarStatisticArea`
(desktop TopBar and AnnaTopStrip) and not `TopBarMobile`'s expanded statistics. The avatar inside it
was the bar's link to the profile settings. That link is gone too; the profile is reached through the
sidebar and Settings. XP, levels and skill points are still tracked and shown in Settings > Profile
(`GlobalXP` / `XpBarSetting`). `TasksStatisticsArea` labels the count with the existing `Tasks` key
("Aufgaben" / "Tareas"); `Done tasks` ("erledigte Aufgaben") stays on the statistics pages, the export
and the charts, which share that key. Pinned by `TopBarStatisticArea.test.js`, `TopBarMobile.test.js`
and `AnnaTopStrip.test.js`.

## Compact task header and slim workflow bar (AT-3081, 2026-11-17)

The task detailed view used to spend ~250px before the first chat message. It now has two tight
header rows and a one-row workflow bar.

- **Header rhythm lives in `components/TaskDetailedView/Header/headerLayout.js`.** The title
  spacer (`TITLE_UPPER_SPACER_HEIGHT`), the back arrow (inline on mobile/tablet, absolute in the
  desktop gutter) and the TASK/SUBTASK chip all read their offsets from there, so they stay on
  the first title line. Change the constant, not one of the three components. (The 140px
  `minHeight` that the fullscreen chat header kept for `BotLine` is gone with AT-3307.)
- **No assistant bar in any fullscreen chat header (AT-3307, 2026-12-17).** `BotLine` (✕, assistant
  avatar + name with the assistant options popover, Gold) used to sit under the title of the
  fullscreen chat in the topic, task, note, goal, contact, user, skill and assistant detail views.
  Karsten: "Lets not show these 'active assistant' lines anymore"; he chose to drop the whole bar,
  everywhere, and the component is deleted. The assistant is still named on each of its messages
  and in the composer avatar; it is switched from the header's assistant tag outside fullscreen.
  The fullscreen header is just the title row for members too (the compact layout shared viewers
  already had: no reserved height, no padded wrapper). The reader leaves fullscreen by scrolling to
  either end of the thread (`resolveChatFullscreenChange`); the note editor keeps its
  minimize button and the iPhone Duo topic chat its column ✕ (`chat-exit-fullscreen`).
  The bar used to add ~90px back to the fullscreen chrome, so the chrome fullscreen drops grew from
  30–60px to ~100–128px. The enter thresholds in `chatScrollFullscreen.js` were raised (mobile
  120→200, tablet 160→220, desktop 200→240) so that entering cannot immediately satisfy the exit
  condition; `browser-tests/at3307` measures the dropped chrome against the threshold gap.
- **The task chat also goes compact while its text field is in use (AT-3328, 2026-12-21).**
  `TaskDetailedView` passes `expandOnInputFocus` to `ChatBoard`; no other chat opts in (topic, goal,
  contact, user, note, skill, assistant chats and the artifact chat keep the scroll-only rule).
  `ChatBoard` keeps the scroll decision (`scrollWantsFullscreenRef`, the old `resolveChatFullscreenChange`
  hysteresis, unchanged) apart from the composer's focus; the layout is the OR of both, so focus
  leaving falls back to exactly what scrolling would show (blur mid-thread stays compact, blur near
  an edge restores the header). Focus comes from the Notes controller (`noteEditingFocus.js`)
  through `ChatDV/useChatInputFocus.js` in **focus-only mode**: only a click/tap into the text or an
  editing keystroke engages (the composer is focused programmatically on open on desktop, after a
  quote, a draft hand-off, a mention pick, so focus alone never does; `Tab` switches the detail
  tabs and does not count), and only focus leaving the composer and anything it opened ends it — a
  touch swipe of the thread with the phone keyboard up keeps the layout. A focus-driven switch
  keeps the thread's distance from the newest message in a layout effect (before paint), so the
  messages next to the composer never move and a thread at the bottom stays there; it also starts
  the 300ms cooldown so that re-anchor's scroll event cannot flip the layout. The composer is
  wrapped in a `display: contents` View only in the opted-in chat, so it is never remounted (focus,
  caret and draft survive). A DV-side collapse while focused suppresses typing-to-expand until the
  next click/tap (the Notes minimize rule). Pinned by "ChatBoard compact layout while the composer
  is in use" in `ChatBoard.test.js`, "focus-only mode" in `noteEditingFocus.test.js` and
  `browser-tests/at3328` (69 checks, desktop + 390px touch). Same Android gap as Notes: a keyboard
  hidden by the back gesture without a blur keeps the compact header until focus actually leaves.
- **What stays in the metadata row:** project, task ID, recurrence and estimation chips, Copy link
  and the assistant button. Search, Open view in new window and the default **Project-wide**
  visibility live in the "⋯" menu (`TaskHeaderOverflowButton` → `TaskHeaderOverflowModal`). A
  **private** task keeps its visibility chip in the row, because a restricted audience must stay
  visible. The menu's visibility entry swaps in the same `PrivacyModal` the chip opens, with the
  same lock rules (assistant tasks, guide members, shared viewers).
  `DetailViewHeaderTags` accepts `privacyTag={null}` and then reserves no width for it.
- **Workflow bar:** `TaskChatWorkflowControls` passes `layout="bar"` to
  `CommentPopupWorkflowControls`. It renders the current-step selector and
  `WorkflowModal/WorkflowBarButtons` (32px Back/Forward) on one row, and the step list opens
  under it. The buttons show only the destination step name behind an arrow, not "Send back" /
  "Send forward" (the action word is the fallback when a step has no name). On a phone the selector
  drops its "Current step:" prefix and Back becomes an arrow. The full "action: destination" text
  is always the accessible name. The comment popup still
  uses the stacked `MainButtons` panel on desktop (in a sheet it takes this bar, on a phone in two rows,
  AT-3352), so leave `layout` unset there. Tests:
  `CommentPopupWorkflowControls.test.js` (slim bar block), `WorkflowBarButtons.test.js`,
  `TagListSharedActions.test.js`, `TaskHeaderOverflow*.test.js`, `HeaderSharedChat.test.js`.
- `accessibilityHint` and `accessibilityState` are dropped by react-native-web 0.21. Use the
  `aria-*` props (`aria-checked`, `aria-expanded`) or the label instead. Found in the global search filter chips, whose checked state never reached the DOM (AT-3371).

## Assistant header focus pick: project-list order, calmer reel (AT-3085, 2026-11-18)

- **Order:** "Get a focus task" and "Show a different focus task" (`AnnaFocusTask`) walk the
  projects from the **top of the user's project list** (the sidebar order). Before this they started
  in the project of the last focus task, often the default project ("Privat") at the bottom of
  the list. Both call the app's `findAndSetNewFocusedTask` with `fromTopOfList: true`, which
  skips the "stay in the current project" phase. Completing or postponing a focus task still
  searches its own project first, then walks the list.
- **One order everywhere:** `functions/shared/projectListOrder.js` is the only implementation. It
  sorts by `sortIndexByUser[uid]` (highest first), then by name. A project with no sort index sorts
  first, as lodash `orderBy` always did. `ProjectHelper.sortProjects` (sidebar), the app pick and
  `FocusTaskService.findAndSetNewFocusTask` all use it. The app searches the listed active projects
  first, then other member projects (guide, archived) as the last fallback; the server only
  searches active projects. A project with no task due today is skipped, eligibility
  (`isTaskOnUserPlate`, due today, no calendar task) is unchanged, and an imminent calendar task
  still beats everything. Do not reintroduce a `|| 0` sort: it sends projects without an index to
  the end and breaks parity with the sidebar. Tests: `projectListOrder.test.js` (functions),
  lodash parity in `ProjectHelper.test.js`, `focusListOrder.test.js`, and the AT-3085 block in
  `FocusTaskService.test.js`.
- **Reel timing:** names change every `FAST_TICK_MS` = 130 ms (was 70 ms; too fast to read), with
  about the same total length: `MIN_TICKS` ≈ 1 s, `LAND_WAIT_TICKS` ≈ 3.1 s. The CSS slide-in
  `anna-focus-reel-fast` lasts one tick, so change both together.
- **Centring:** the reel item is keyed by its **text**, not by the tick. Keyed by the tick, the static
  "Finding a focus task…" restarted its slide-in from above on every tick and so sat above the
  pill's middle most of the time.

## Title alignment on the top project line (AT-3132, AT-3436)

- **A project's line is left aligned on every screen size** (`ProjectHeader`; AT-3436, 2026-12-30,
  user decision). AT-3132 centred the selected project on mobile with a spacer as wide as the actions
  on the right; on a phone that spacer left "Alldone …" where the full name fits. Do not bring it back.
  The name takes the room up to the actions and truncates only then; the actions never shrink (AT-2263).
  The invisible legacy `compass` placeholder in `ProjectAndUserData` is gone, it cost the name 19px.
- **"All projects" (`AllProjectsLine`) is left aligned on every screen size too, in every view** (Tasks,
  My Day, Notes, Chats, Goals, Contacts; same user decision, later that day). AT-3132 centred it on
  mobile, and AT-3136 had already made the task boards and My Day left aligned. The spacer
  (`centeredHeaderTitle.js`) is deleted. The title takes the room up to the view's actions and truncates only
  then.
- **"By project" / "By time" is in the line's ⋯ menu, not in the line** (AT-3439, 2026-12-31, user decision,
  mobile and desktop). `ProjectGroupingModalItems` is a pair of radio items (`ModalItem` with `checked`) at the
  end of the menu, so the number keys of the other items stay the same. On Open it is part of
  `TaskHeaderMoreButton` (only for All projects, never on a project's line); on Workflow and Done the ⋯
  (`ProjectGroupingMoreButton`) holds nothing else. Notes, Chats, Goals and Contacts have neither: the
  grouping (`loggedUser.showAllProjectsByTime`) only changes the task boards.
- Tests: `components/TaskListView/Header/headerTitleAlignment.test.js`,
  `ProjectAndUserData.test.js`, mobile/desktop snapshots in
  `__tests__/TaskListView/Header/ProjectHeader.test.js`; `browser-tests/at3436` measures both lines in
  Chromium and WebKit (widths, short and long names, the actions of Notes, Chats and tasks, controls).

## Gold notice above Anna's composer (AT-3211, 2026-12-03)

When the composer refuses for lack of Gold (send, hold-to-send, a template, a retry; all gated by
`user.gold > 0` in `AnnaConversation`), the error state holds the marker `ANNA_GOLD_REQUIRED`
instead of a sentence, and the composer shows `AnnaGoldNotice`: the coin, one friendly sentence
(`role="alert"`, the button outside it) and a "View Premium" button. Its destination is the same
one the run-out-of-gold modal (`RunOutOfGoldAssistantModal`) and the header's Premium pill use:
`NavigationService.navigate('SettingsView')` + `navigateToSettings({ selectedNavItem:
DV_TAB_SETTINGS_PREMIUM })`. That page sells both the subscription and the one-time Gold pack.
Before navigating it calls `AnnaWorkspaceNavigationContext` (like a sidebar pick), so Alldone opens
beside the chat (on a phone, in front of it) and the draft stays. The notice clears itself once
`user.gold` is positive again. Chat-card answers (AT-3209) still throw the plain sentence. The
CTA's font lives on `.anna-gold-notice button.anna-gold-notice-cta`: a plain class loses to the
shell's `.anna-shell button:not(…) { font: inherit }` reset. Pinned by `AnnaGoldNotice.test.js`,
the "Gold notice (AT-3211)" block of `AnnaConversation.test.js`, and `browser-tests/at3211/run.js`
(light/dark, 760px/360px, de/en/es).

## Assistant Mode messages are chat bubbles on both sides (AT-3233, 2026-12-08)

Anna's answers used to be plain text across the whole chat column, with only the user's messages
in a grey box, and the Thinking card (`AssistantProgress`, `width: 100%`) spanned the column too.
Now every message is a bubble (decided with the task owner): **Anna on the left in a very light
blue** (`--anna-answer` with `--anna-answer-border`), **the user on the right in the strong Alldone blue
with white text** (`--anna-own`, `--anna-own-ink`), each with a 4px corner on its sender's top side. Both **fit their content** up
to one shared maximum, `--anna-bubble-max`: 85% of the conversation column, 92% when the column
is 520px or narrower. The breakpoint follows the **conversation column**, not the window, because
that column is narrow in the desktop sidebar (Both) as well as on a phone. It is a plain-CSS step on
`.anna-messages`, `clamp(85%, (521px - 100%) * 1000, 92%)`, and **not a container query**: a query
container gets layout containment, which would make the scroller the containing block of every
`position: fixed` element inside a message. The custom property is substituted where it is used, so
its percentages resolve against each bubble's column.

**Colours (2026-12-28).** Until then answers were neutral grey and the user's bubble a light blue tint;
Karsten found the grey depressing, tried lavender and did not like it, and picked this pair from four
variants. All of them live in `ChatDV/EditorView/chatColors.js`, which also colours the live activity card
and the object chats (AT-3236). Text drawn straight on the strong blue is white, small text included (white
is only 4.8:1 there, so nothing paler fits): `MessageItemBody`, `MessageItemHeader` and `MessageSendStatus`
take `onAccent`. It is a prop and not a re-declared text token on purpose: cards, tags and attachments
inside the bubble bring their own light surface and would get white text on it.

The classes come from one helper, `annaMessageBubble.js` (`getAnnaMessageClassName`,
`isAnnaMessageWorking`): `anna-message-user` or `anna-message-assistant`, plus
`anna-message-working` while an assistant message shows a **card instead of text**. That covers the
Thinking card of a live chat run (`showsAssistantLiveActivity`) and a VM approval
(`isAwaitingVmInteraction`), which are the same cases `MessageItemBody` draws them for. A working message
takes the full `--anna-bubble-max` width on Anna's side and draws no bubble of its own: the card
already is one, and a bubble around it would be a card in a card. The local pending card before any text
exists (`.anna-pending-activity`) uses the same classes. A plain loading text with a spinner (no
chat run) keeps its bubble. The AT-3119 skeleton draws the same two bubbles.

Pinned by `annaMessageBubble.test.js` (helper and the CSS rules it relies on), the AT-3233
assertions in `AnnaConversation.test.js`, and `browser-tests/at3233`. That harness measures sides,
fit and maximum widths, and the Thinking width, at 1440px (chat alone and beside a screen), 390px
and 320px, light and dark. `browser-tests/at2917` and `at2927` render through the same helper, so
their overflow checks cover the answer bubbles too.

## Task/object chats and the comment popup use the same chat bubbles (AT-3236, 2026-12-08)

After AT-3233 only Assistant Mode had bubbles; the chat tab of a task (and every other ChatBoard
chat: goals, notes, contacts, topics, since they share `MessageItem`) and the task comment popup
(`RichCommentModal` → `CommentsList` → `Comment`) still drew avatar/name/time over unboxed text.
Decided with the task owner: **all ChatBoard chats** get bubbles, **your own messages on the right,
everyone else (assistants and other people) on the left**, and the always-navy popup gets **navy
bubbles** of the same shape rather than Anna's light ones.

The geometry lives once in `components/ChatsView/ChatDV/EditorView/chatMessageBubble.js`
(`getChatBubbleStyle`, `isOwnChatMessage`, `isChatBubbleWorking`, the latter being Anna's
`isAnnaMessageWorking`). These views are React Native styles, so they cannot use `anna.css`; the
helper repeats its numbers (16px radius, 4px corner on the sender's top side, the
`clamp(85%, (521px - 100%) * 1000, 92%)` maximum written straight into `maxWidth`) and
`chatMessageBubble.test.js` reads `anna.css` to keep them equal. Page bubbles use the same
`chatColors.js` pairs as Assistant Mode (pinned against `ANNA_THEME_VARIABLES`), so dark mode follows; popup
bubbles use `Secondary300`/`Secondary200` (others) and `Primary350` at 40% (own) with a tighter
10/12px inset. Own = `creatorId === uid && !fromAssistant`.

`MessageItem`: the bubble sits inside the opaque swipe row (AT-2963 still holds: the row is never
translucent). Header and content are dimmed separately for a queued message
(`message-item-foreground`, `message-item-content`), and the **queued note is a `prominent` line of
its own between them, undimmed**, as in Anna (AT-2927) and the popup (AT-3037): inline in a bubble it
squeezed name and time, and its light-blue actions were hard to read on the tint (they were faint on
white before too). `MessageItemHeader` takes `inBubble` (no top margin, and no inline queued
status); the body gets `marginLeft: 0` instead of the 36px indent under the name. A working
assistant message (live Thinking card, VM approval) and the ChatBoard `BotMessagePlaceholder` take
the bubble maximum on the left with no fill. While a message is open in the edit composer
(`activeChatMessageId`) its row is `alignSelf: 'stretch'` with no bubble, so `ChatInput` keeps the
full width (the composer overlapping the header row by a few pixels is older than this change).
`Comment`: column layout, bubble on its side, the live `contentOverride` card without a fill; the
time no longer shrinks (`flexShrink: 0`), the name truncates instead. Stop button, VM card and MCP
app views in `CommentsList` stay full width below the bubble.

Pinned by `chatMessageBubble.test.js`, `MessageItemBubble.test.js`, the AT-3236 cases in
`MessageItemQueuedLayout.test.js`, `MessageItemHeader.test.js` and `Comment.test.js`, and
`browser-tests/at3236` (820/390/320px chat column and the 305px popup, light/dark, done/Thinking/
pending, edit mode).

## Messages from another project carry its colour (AT-3395, 2026-12-28)

Decided with Karsten: a message or activity card about **another project than the chat's** gets a quiet
tint and edge in that project's colour plus a chip with its name, in Assistant Mode, every ChatBoard chat
and the comment popup. "Another" is measured against the project of the thread on screen, like the
`Project · Actor` line (AT-3046). Everything else keeps its role colours. Side, corner and text colour
still say who is speaking: your own bubble stays blue with a fifth of the project colour in it.

`ChatDV/EditorView/messageProject.js` owns it. **The project comes only from structured references on the
message, never from its words or links**: `sourceObject` (new: what a notice of Anna is about,
`functions/Assistant/noticeSourceObject.js`, written by the review, step change, VM result, VM input and
template notices), `replyTarget` (AT-3244) and `mirroredFrom` (WhatsApp mirror). A notice posted before
`sourceObject` existed stays untinted; there is no backfill. A new notice about an object elsewhere passes
`sourceObjectFields(...)` to `createInitialStatusMessage`. `gmailData.projectId` is the mailbox connection
and does not count. An invalid project colour is the default one; a project this session does not know
gives no tint.

Tones (all 11 colours, pinned at 4.5:1 for text, time and labels): light mode is between the two palest
pastels, dark mode one fixed contrast to the page (`tintForContrast`), the popup an overlay on its dark
card. On a tint the pale time moves up to `Text02` (popup: `Text04`). The chip is `MessageProjectChip`
(as on the cards, AT-3367). `getChatBubbleStyle({ project })` and `getAnnaProjectTint` apply the tones; a
working card without a bubble gets none. Pinned by `messageProject.test.js`, the AT-3395 cases in
`AnnaConversation.test.js`, `AnnaActivityNotice.test.js`, `MessageItemBubble.test.js` and
`Comment.test.js`, and `browser-tests/at3395`.

## The assistant's working status glows (AT-3238, 2026-12-08)

The live activity card (`AssistantProgress`, used by Assistant Mode, every ChatBoard chat, the
comment popup and both `BotMessagePlaceholder`s) had a hardcoded `#DFE7FA` 1px border that did not
follow dark mode and read as a white outline. Decided with the task owner: a **glow in two blues**
(Alldone blue `#0C66FF`/`#5AACFF`, sky blue `#38A3FF`/`#8FD0FF`; blue → violet until 2026-12-28, when the
card took the chat's light blue), a **light arc that travels round the
frame (6s) and a halo that breathes (3.2s)**, and the **workspace frame glows too**.

- Colours and layers live in `components/ChatsView/ChatDV/EditorView/assistantProgressGlow.js`.
  The card is wrapped in a frame whose 1px padding is the ring, so the card keeps the exact size
  and content position it had with the border. Halo (box-shadow, animates `opacity`), ring (static
  gradient) and arc (conic gradient in an oversized square, animates `transform`) are absolute,
  `aria-hidden` and `pointerEvents: 'none'`. Compositor-only properties: no repaint of the text, no
  flicker. Negative `animationDelay`s from the wall clock keep a remounted card (pending → live run)
  in phase. Page cards use `modeColor` pairs; the popup card (`appearance="dark"`) always takes the
  dark glow. Text colours and fills are unchanged.
- Reduced motion (`useReducedMotion`, read synchronously on the first render): no animation, halo at
  0.8 opacity, arc resting at the top-left. Still a glow, not a plain border.
- Workspace: `.anna-stage.anna-stage-working` keeps its accent bezel and adds a **still**
  `box-shadow: var(--anna-working-glow)` (fades in/out with a 400ms transition). Do not animate it:
  a shadow animation on a box that size repaints the whole Alldone pane every frame. The movement is
  in the small "… is working here" label (two deep blues, `--anna-working-gradient`, white text at
  ≥4.8:1, `anna-working-glow-breathe`, off under reduced motion). The variables come from
  `getAnnaWorkingGlowVariables()` through `ANNA_THEME_VARIABLES`.

Pinned by `assistantProgressGlow.test.js`, the dark-card case in `AssistantProgress.test.js` and
`browser-tests/at3238` (Assistant Mode, task chat and popup; light/dark; with and without reduced
motion; geometry, keyframe properties, contrast, aria).

## Side safe-area insets and resizing screens (iPhone Duo, 2026-12-11)

The iPhone Duo's outer display puts its status-bar column down the **right** edge (about 84pt of
466), and a landscape iPhone has a camera inset on one side. These rules came out of preparing
for it. They hold in Safari, the installed web app and the iOS shell alike.

- **Side insets are already reserved by `<body>`** (`padding-left/right: env(safe-area-inset-*)`).
  A control positioned inside the app tree (absolute, or in a `display: contents` overlay layer)
  adds only the bottom inset. `FloatingAddTaskButton` and `getUndoOverlayPosition` used to add
  the right inset again and sat a whole inset too far in. Only `position: fixed` portals, which
  ignore body padding, add side insets themselves (`LoadingData`, `FloatingAssistantVoiceCall`,
  the bottom sheet).
- **Side strips are painted from the page** (`ShellInsetPainter` + `utils/edgeSurfaceBands.js`).
  The strip beside each side inset copies the opaque surface that reaches that edge, in bands
  from top to bottom (top bar, content, sidebar, an open sheet). It looks through elements that do
  not reach the edge, that reach less than 32px into the content (an overflowing chip, a scroll
  track) and translucent overlays, and re-samples 120ms after a DOM change has settled (MutationObserver), so routes, drawers and dark mode follow without a hard-coded layout. Login-
  like routes use the LoginBg gradient instead; `LoginScreen` counts only while it shows the login
  page itself (`useLoginLikeScreen`). Every reload starts on that route with the white "Loading your
  info…" screen, and the gradient beside it flashed the iPhone Duo's column blue (2026-12-14). The
  top strip stays shell-only.
- **A list's colours scroll with it (AT-3449, 2026-12-31).** Karsten, on the iPhone Duo: the strips beside a
  scrolling list were pulled along only after it had stopped. They are `position: fixed` and were measured
  120ms after the last DOM change (the list's own scroll indicator kept restarting that timer). A scroll
  listener is not enough either: iOS scrolls on its own thread, so anything placed from JavaScript comes a
  frame or more late. `utils/insetScrollLayers.js` therefore puts the bands INSIDE the scrolling content:
  the scroller grows under the inset (negative margin, the same width as padding, so nothing in it is laid
  out differently), the boxes around it that clip there (`.anna-shell`, `.anna-stage`,
  `.anna-workspace-content`) get `overflow-x: visible; overflow-y: clip`, and one layer beside the content
  holds the bands for the whole list, also below the screen. Sticky strips get a sticky band in a track of
  their section's height; the layer itself must stay `overflow: clip`, because `hidden` would make it the
  scroller they stick to. The rules sit in **both** `index.html` templates (`[data-inset-…]`).
  Of several clipping boxes of one height only the outermost gets the one-sided clip, the inner ones none:
  WebKit drew a list right inside such a box 1 CSS px too far left (a white line at the edge of the Duo's
  screen, invisible in Chromium), so check a change here in the simulator, up to the last pixel column.
  It is done only where the list has a colour at the edge; the result is measured and taken back when the
  layout changed. Lists it cannot do it for keep the fixed strips and are re-measured per frame while they
  scroll. A new full-width surface in a list needs nothing. An element that writes its style on every scroll
  event should carry `dataSet={{ insetPaint: 'skip' }}`. `getBoundingClientRect()` of such a scroller
  includes the inset; its content's does not.
  **When it measures (AT-3457, 2027-01-01).** The full measuring hit-tests the edge in 56 points, which is slow
  on a long list (about 370ms at 4x CPU throttling). Running it every 120ms while the DOM changed left 5
  frames per second in every animation on the Duo. So: before the next paint only `layers.redraw()` runs (the
  lists' own colours, no hit test, not for a mere `transform`/`opacity`); the full measuring waits until nothing
  moves any more; and a change inside a list that carries its colours never needs it. What changes for longer
  than a second (a spinner, an answer being written) no longer holds the measuring back. The price: the fixed
  strips beside a sheet or drawer follow 120ms after it has arrived.
  `node browser-tests/at3449/run.js` compares both sides of the edge in every frame. The same comparison on
  a screen recording of the Duo simulator (built app in a WKWebView, page JavaScript blocked for 700 of
  every 750ms, flings and rubber band) had no differing row in any frame.
- **Same-size orientation changes.** A 180° turn keeps `innerWidth/innerHeight` but swaps the side
  insets. `useWindowSize` therefore re-renders on `orientationchange` / `screen.orientation`
  `change` (again after 300ms, because WebKit can publish the new `env()` values late) and calls
  `invalidateSafeAreaInsets()`. That bumps `window.__alldoneSafeAreaGeneration`, which the
  vendored popover's copy of the cache also checks.
- **A width change is a new screen for the keyboard tracker.** `utils/virtualKeyboard.js` resets
  its height baseline when `innerWidth` changes, even while a field has focus. Otherwise folding
  from the inner to the outer display (867 to about 618 CSS px) read as an open keyboard and hid
  the "+" until blur. Trade-off: rotating an Android phone with the keyboard already up reports it
  closed until it next opens or the field blurs (only the "+" reads the signal).
- **Insets can settle after the first reading** (2026-12-14). On some cold starts of the iOS shell
  the first `getSafeAreaInsets()` returned 0 and WebKit published the Duo column's 84px a moment
  later at the same size, so the cache kept 0: the login sat off centre and the column lost its paint
  until the next rotation. `safeAreaInsets.js` re-reads for 5s after start (and on `load`,
  `pageshow`, visible again); a difference drops the cache and fires `SAFE_AREA_CHANGE_EVENT`, on
  which `useWindowSize` re-renders. A component that reads the insets must re-render through
  `useWindowSize`.
- **The login centres on the physical screen.** `<body>` pads each side by its own inset, so with
  the Duo column the login sat 42px left of the middle; `getLoginInsetBalance` pads the opposite
  side by the difference.
- **Never size from a module-load `Dimensions` reading**; the screen changes while the app runs.
  `TaskItemTags` uses `calc(100vw - 24px)`.
- **Content that overflows past the right edge is invisible on a plain phone but shows in a side
  inset.** Anna's empty-chat card (`NoComment`) had a `width: '100%'` text column beside its icon,
  which pushed its project chip off the card into the Duo's status-bar column; the column now grows
  from zero and the chip is gone (the Last comment header names the project).

### The connection pill lies on the header line (AT-3449, 2026-12-31)

"Reconnecting", "Slow loading", "Offline" and the like float over the content where the top bar has no room.
The pill lies on the page's header line ("All projects … Plan my day", or an open project's strip), never
between two rows, and stays there while the list scrolls.

- `useConnectionOverlayPlacement` measures the line marked with `dataSet={{ headerLine: 'true' }}`
  (`AllProjectsLine`, `ProjectHeader`) and `placeOnHeaderLine` puts the pill into its widest gap, as near the
  middle as that allows. A page without such a line gets the All projects height (`CONNECTION_OVERLAY_TOP`).
- Without room for the label (phones) only the icon is left; the accessibility label stays. An open project's
  strip on a phone is full, so its milestone date hides for that time (`FlatStripMilestone`) and nothing moves.
- Anna's top strip carries the status itself. The pill shows below it only on the iPhone Duo, where the strip's
  buttons are in the status-bar column (`MainViewsContainer`); before, tablets said it twice.

### Layout between phone and desktop (iPhone Duo P2, 2026-12-11)

- **A docked sidebar from 641 to 818px.** With the sidebar expanded, Alldone used to switch to the
  phone drawer below 818px, so the Duo's portrait inner display (669px) had a drawer. Desktop
  content at 406px beside the sidebar breaks (headers overlap), so the content keeps its phone
  presentation and the expanded sidebar docks beside it: `getResponsiveLayoutState` returns
  `sidebarDocked` (with `smallScreenNavigation` still true) when the width is above
  `SCREEN_BREAKPOINT_SIDEBAR_DOCKED` (640, the popups' sheet breakpoint), the sidebar is expanded
  and neither the Anna workspace's compact navigation nor the strip applies. AppNavigator
  dispatches the flag before any visibility change, keeps `showWebSideBar.visible` true while docked
  and closes the drawer when the width drops to a phone. While docked, `hideWebSideBar()` is a
  no-op in the reducer (42 call sites close the drawer after a tap). `CustomSideMenu` and
  `CollapseButton` place it in the row without the backdrop, and TopBarMobile hides its menu
  button. Collapsing the sidebar there gives the desktop layout with the 56px rail (the collapsed
  breakpoint is 611), so `ScreenWrapper` re-applies the layout when `loggedUser.sidebarExpanded`
  changes, not only on a width change.
- **The shell's sidebar beside Anna alone follows the preference.** In assistant mode with "Sections
  on top" the shell draws the sidebar (`anna-shell-owns-sidebar`). `sidebarCompact` measures
  Alldone's pane, which is hidden behind the chat then (781px at a 951px window), so the sidebar
  stayed a rail and a tap floated it over the chat. With the chat alone, `AnnaShellSidebarRoomContext`
  lets the sidebar show as the person left it (`useSidebarShownExpanded`), and kept open it moves
  the chat over (`--anna-shell-sidebar-width`). Both, and the screen alone, keep the compact rule.
- **No composer focus on entry on a touch screen.** Entering assistant mode focused the composer
  synchronously so a phone opened its keyboard, which then covered the conversation that just
  opened. `focusChatInput` now focuses only the conversation where `opensOnScreenKeyboard()`
  (`utils/virtualKeyboard.js`: `pointer: coarse` without any fine pointer) holds; a tablet with a
  trackpad keeps the focus. A send leaves the focus as it is (AT-3346).
- **The "+" in the status-bar column.** Where the right inset holds the 56px task action with 8px
  on each side (`isFloatingActionInInsetColumn`, 72px; a landscape iPhone's camera inset is 47–59px),
  the action sits centred in it and the undo bar runs to the right gap. The app tree ends where
  `<body>`'s padding starts and its scroll containers clip anything reaching past, so the action is
  `position: fixed` and portaled into `<body>`. There it sits at `SYSTEM_INSET_PAINT_Z_INDEX + 1`:
  above the inset paint, which is on `<body>` at z-index 1 and covers the app tree's whole
  stacking context, and below every overlay. Moving into or out of the column (a fold, a rotation)
  remounts the button.
- **Tighter list views on every screen.** The section card (`MainSectionTabsHeader`) keeps 14px
  above and 16px below (24/26 before), and the assistant line's composer rests at one line
  (`ASSISTANT_INPUT_MIN_HEIGHT` 32, CSS `min-height: 24px`; two lines before) and grows as the text
  wraps. Together about 44px more of the list above the fold. The last-comment preview shows two
  lines (title and one body line; `PREVIEW_BODY_HEIGHT` in `lastCommentLayout.js`), and Anna's
  composer has no footer ("Shift+Enter for a new line" and its idle hint are gone in all three
  languages).
- **A compact sidebar on every screen.** Sidebar items are `SIDEBAR_ITEM_HEIGHT` (44, was 48) and the
  section rows (projects, archived, templates, settings, admin, footer, collapse button)
  `SIDEBAR_ROW_HEIGHT` (48, was 56), both in `styles/global.js`; the header is 64px (was 72) with
  16px below it, and the Anna button 6px/8px. On the Duo's inner display Settings ends about 58pt
  higher. `InvitePeopleButton` and `Version` keep their own heights.
  **The sidebar body reserves exactly the collapse row** (AT-3338): `CustomSideMenu`'s three container
  styles are `calc(100% - SIDEBAR_ROW_HEIGHT px)`. They kept a literal 56px after the row became 48,
  and the 8px strip let the floating row's upward shadow (`0 -16px 16px rgba(0,0,0,.56)`, normally
  hidden under the sidebar's z-index) show as a dark bar that users read as a horizontal scrollbar
  above "Collapse sidebar". Nothing in the sidebar scrolls sideways (RNW's vertical ScrollView is
  `overflow-x: hidden`). Pinned by `CustomSideMenu.test.js` and `browser-tests/at3338/` (geometry and
  real horizontal overflow in Chromium, expanded/collapsed/hover/docked/phone, long names).
- **Both from about 800px.** Beside the chat Alldone may take its phone layout in its pane, so
  `MIN_ALLDONE_WIDTH` is 360 (a small phone) plus the frame anna.css really draws (10 + 2 + two
  gutters of 8 or 12px); it was 612 plus the old AT-2911 frame, so Both opened from about 1036px
  only, never on the Duo. `AnnaShell.test.js` pins the narrowest window (`NARROW_FOR_BOTH`, 737
  beside the collapsed rail's layout).
- **A narrow pane gives the meeting header its compact row.** `AllProjectsLine` measured nothing:
  `mobile` decided the compact row, so in Both on desktop layout the meeting time overlapped the
  title. With a meeting time shown, the line measures itself and takes the compact row below
  `NARROW_MEETING_LINE_WIDTH` (560).
- **A first tap on the collapsed rail must keep it at 56px** (AT-3282).
  `LoggedUserSidebar` opens on mouse or trackpad entry only when the primary input supports hover.
  The iOS app disables hover expansion entirely, including when a mouse event arrives after a tap.
  `useCollapsibleSidebar` also ignores stale hover state there when switching between Anna and
  Alldone. Explicit expansion and the phone drawer still work. The original pointer-type check
  alone did not resolve the report on iOS 27.3. A late mouse pointer entry reproduces it in the
  browser harness, but the physical device's event sequence is unknown.
  A tap can synthesize mouseover after pointerdown. Opening the float then installs
  its listener too late to see that pointerdown, so the first tap left the 263px overlay open
  even when the pick succeeded. Test from the collapsed state (`LoggedUserSidebar.test.js`).
  If a mouse already opened the float, `touchFloatDismiss.js` still closes it on a tap outside
  or a touch pick inside that navigates.
- **All projects and the assistant button close the navigation like a project does** (2026-12-14).
  Neither need change the URL (All projects while it is already shown), so the URL check above
  missed them. They carry `dataSet={SIDEBAR_PICK_DATASET}`, and a touch on a marked pick closes the
  float in a zero-delay timer, not after the 60ms URL check. Never close it in the click's capture
  phase: that collapses the sidebar before the click reaches the row, the tapped label is gone, and
  React never runs the row's press, so the sidebar closed but All projects or the assistant did not
  open (the first version of this fix, seen with real touches in Safari on the iPhone Duo
  simulator). Switching between the assistant and the app redraws the sidebar, which ends the
  listener; a close or check still pending then closes the float in the cleanup (also a project
  picked beside the assistant).
  On the phone drawer, `AllProjectsButton` dispatches `hideWebSideBar` like `ProjectItem`.
- **Rage mode's HUD centres between the side insets.** Its pills are `position: fixed`, which ignores
  `<body>`'s padding, so on the outer display the ✕ ran under the camera column. `raidHud.js` centres
  and caps them by the width between `env(safe-area-inset-left/right)`.
- **Login side by side on wide, short screens.** `isSideBySideLogin` (`LoginScreen/loginLayout.js`:
  width from 640, landscape, height under 760) puts the video on the left and the sign-in on the
  right, the video sized to the height; it is kept out of `LoginScreenContent` so its test does not
  load Firestore.
- **The login column fits one page** (PT-5866). `getLoginColumnLayout` first tightens the spacing and then
  shrinks the video when the window is low (the Duo's outer display, 466×678). A new row in the column
  must be added to its two height budgets, or the terms slip below the edge again.

### At the fold (iPhone Duo P2, 2026-12-11)

- **WebKit on the Duo tells nothing about the fold.** A probe in the shell found no
  `window.viewport.segments`, no `horizontal-viewport-segments` media query, no
  `devicePosture`, and `screen` reporting the outer display (466×678) while the window is the
  inner one (951×669). `utils/viewportFold.js` (`getViewportFold`) uses the segments API where a
  browser has it (two side-by-side segments) and otherwise recognises the Duo's inner display by its
  window (951 wide, at most 669 high, a touch-only primary pointer); the hinge is its middle
  (475.5). Everywhere else it returns `null` and nothing changes.
- **Both splits at the fold.** `useAnnaChatWidth` measures the layout's left edge and, where a fold
  is found, the chat ends half a divider before it (`onFold`, `foldOffset`) as long as the chat keeps
  `MIN_CHAT_WIDTH` and Alldone `MIN_FOLD_WORKSPACE_WIDTH` (320). `AnnaShell` adds `anna-on-fold`
  and `--anna-fold-offset`: the strip's home button, which centred would sit on the hinge, starts
  Alldone's half (it follows the hinge, not the divider). Unfolding resizes the layout before WebKit
  publishes the new `innerWidth`, so the hook measures again 300ms after a `resize` or
  `orientationchange`.
- **The divider drags from the fold (AT-3310, 2026-12-17).** Until then it was locked there
  (`aria-disabled`, `pointer-events: none`); Karsten wanted to give either side more room. On the
  fold the range is `MIN_CHAT_WIDTH` (340) up to Alldone keeping `MIN_FOLD_WORKSPACE_WIDTH` (320 with
  its frame): chat 340–477 around the fold's 412 on the inner display, about ±70px. Karsten chose
  this moderate range over shrinking either card to ~280. The fold stays the start: a width within
  `FOLD_SNAP` (16px) snaps onto it, and two taps on the grip put it back (own detection on
  `pointerup`; `dblclick` is unreliable with `touch-action: none` on iOS). What is saved is the
  distance from the fold (`anna-chat-fold-shift:<uid>`), apart from the desktop width
  (`anna-chat-width:<uid>`), so neither overwrites the other. On a coarse pointer (from 761px wide,
  `pointer: coarse`) the grip always shows (nothing hovers) and the divider's `::before` is a touch
  area 6px over the chat card's edge and 8px into Alldone's gutter, never over Alldone's content. `touch-action: none` stays on the divider alone: both cards scroll vertically right up to
  it. A drag keeps where the finger took the divider (no jump on the wider area) and its
  `pointerdown` calls `preventDefault`: in WebKit the first drag selected text and the second started
  a native drag of that selection, so the divider stopped following (desktop Safari too).
  `browser-tests/at3310/run.js` (Chromium: real CDP touch drags, snap, reload, vertical swipes beside
  and on the grip, double tap; `--webkit`: taps, pointer drag, keyboard, touch area) hides Chromium's
  `window.viewport`, whose single segment otherwise reads as "no fold". Playwright cannot move a
  touch in WebKit, so the finger drag on iOS is checked on a device only.
- **The "+" lives in the status-bar column on every screen.** `FloatingAddTaskButton` renders in two
  places: the task board (`slot="board"`, as before) and AppNavigator's logged-in Anna shell
  (`slot="column"`), and exactly one shows. `getFloatingActionInsetRight`
  (`floatingActionLayout.js`) decides the column: in Both, Anna's workspace takes the right inset off
  Alldone's pane, but a pane that ends within `PANE_FRAME_SLACK` (24px; 19px measured) of the column
  still counts as reaching it, and beside the chat alone (hidden pane) the column is the screen's.
  Without a column the action stays in the pane.
- **What a fold keeps.** Checked in the simulator: Both, the open route and the "+" survive closing
  and opening. The note side chat needs 970px of content (`SIDE_CHAT_MIN_CONTENT_WIDTH`), so it never
  opens on the Duo.

### Top bar buttons in the status-bar column (iPhone Duo P3, 2026-12-14)

Apple's own apps use the column for their bar buttons (Settings: back right below the Wi-Fi ring,
search at the bottom; Safari: back and reader on top, new tab and tabs in a capsule at the bottom)
and drop the navigation bar. Alldone does the same wherever the right inset holds a column
(`hasStatusColumn` = `isFloatingActionInInsetColumn`, the same rule as the "+"):

- **Outer display (phone bar).** `TopBarMobile` drops its row and floats three glass capsules
  (`StatusColumnBar`): menu (not beside a docked sidebar) with home; search, chats, updates and more; gold (`GoldArea vertical`, the coin over its amount, still
  `nativeID="goldArea"` for the flying coins). The content gains the row's 56px.
- **The column's ⋯** (2026-12-14) opens the statistics (done tasks, quota or premium) as a glass panel
  beside the button (`StatusColumnMoreButton`: `AppPopover` with `useSheet={false}`, position left).
  It used to toggle the strip under the top bar, which in the column is gone: the strip opened alone
  at the page's top edge, a screen above the button, and Karsten read it as "the ⋯ does nothing".
  A second tap, a tap outside, Escape or opening a statistic closes the panel. Outside the column the
  ⋯ still opens the strip. **Glass in a popover:** react-tiny-popover's container clips to its box
  (`overflow: hidden`). With the shadow reaching past that box, WebKit (the iPhone) drew the round
  panel inside a grey square; Chrome hid it. So the glass sits in a transparent
  `.status-column-more-frame` whose 12px padding holds the whole shadow and is also the gap to the
  button (popover `padding={0}`). A test checks shadow offset + blur ≤ that padding. Any glass or
  shadowed content inside an `AppPopover` needs the same room.
  **Checking it on the simulator:** a Karsten report "still the old behaviour" right after a deploy
  was the old bundle. The shell queues an OTA bundle with Capgo's `kill` delay. Capgo clears that
  delay at launch but installs only in `appMovedToBackground`, so a queued bundle goes live after a
  kill, a relaunch and then a background. Before judging a fix there, check
  `Library/Preferences/app.alldone.ios.plist` in the app's data container (`nextVersion` still set
  means it is not live) or look for the change's class name in the running bundle.
- **Inner display (desktop strip/bar).** The strip goes too (2026-12-14, Karsten: "im aufgeklappten
  Modus gibts immer noch die Top-Bar zu sehen"; until then only search, chats and updates moved and the
  row stayed). `AnnaTopStrip` takes the column (`getStripColumnGroups`) and floats three capsules: the
  Home button; search, chats, updates and the ⋯ with the statistics panel;
  gold. Everything but Home leaves the chat first, as the strip's sides do. The logo stays out
  (the sidebar has it). The plain desktop `TopBar` (outside AnnaShell) still keeps its row and moves
  only search, chats and updates (`NotificationArea`).
- **Centred under the system's column, not the inset** (2026-12-14, Karsten: "ein Tick zu weit
  rechts und nicht richtig mittig unter dem Wifi symbol"). On both displays the inset is 84px, but iOS
  centres the camera, clock, Wi-Fi ring and its own buttons 48px from the right edge, 6px left of the
  inset's middle (measured from simulator screenshots: 811.75/905 on the outer, 1248/1314 on the inner
  display). `getInsetColumnRight` (`floatingActionLayout.js`, `STATUS_COLUMN_CENTER_SHIFT`) places the
  "+", the capsules and the sheet column there, never closer than the column gap to the content.
- **Geometry** (`statusColumnLayout.js`, measured in the simulator): the capsules start at 168
  (portrait, below camera, clock and ring, which end at 150), 120 (inner landscape, below the ring
  at 98), or 104 (outer display rotated to landscape, 678x466), and end a stack gap above the "+",
  which sits at `FLOATING_ACTION_COLUMN_BOTTOM` (18px) on portrait outer and landscape inner
  displays, and lifts to `FLOATING_ACTION_COLUMN_BOTTOM_SHORT_LANDSCAPE` (68px) on short landscape
  (678x466) so it clears the physical front camera cutout in the bottom-right corner (2026-12-15).
  The button size is the largest of 44/40/36/32 that fits (`resolveStatusColumnLayout`): 44px fits
  on both portrait outer display and landscape inner display (menu and Home). On
  short landscape (678x466), Gold folds into the ⋯ glass panel (`goldInMore`, `StatusColumnMoreButton
showGold`) so navigation + notifications fit above the lifted "+". Where they still do not fit below
  104 they start higher (`getStatusColumnMinTop`, down to 24, AT-3322) and end a stack gap above the
  "+"; only with a native top (a Live Activity) that leaves no room does `StatusColumnBar` cap
  `maxHeight` to scroll, and the phone top bar then keeps its row instead (`rowIfClipped`). A
  change to the capsules' padding, border or gaps must change the model too (`statusColumn.css` and
  `getStatusColumnHeight` agree; `statusColumnLayout.test.js`).
- **The closed Duo in landscape with the column on the right lost its navigation (AT-3322,
  2026-12-18).** Karsten's screenshots of the three orientations the iPhone app supports
  (`Info.plist`: portrait, landscape left and right; no upside down): portrait had the capsules in the
  column, landscape with the system inset on the left had the top bar row, and landscape with the
  column on the right (inset about 106, read off the "+" position) had neither: the bar had left its
  row for the column, the "+" was there, the column empty. Every time, also after a relaunch, in the
  iOS app. On the device AppNavigator measures 678 − 106 = 572, so the phone navigation applies and
  the menu joined the switch of that time (one Home button since AT-3356): menu, Anna, App, search, chats, updates, ⋯ need 256px at 32px where
  104..330 leaves 226, the only screen where the bar became a clipped scroll box (`maxHeight`).
  Desktop WebKit and Chromium draw that box cut off below the bell (⋯ and the Gold in it out of
  reach); the device drew nothing at all. The landscape column is empty above the capsules on the
  device (no clock, ring or camera there in landscape), so they now start higher instead (36px
  buttons from 46). The project tabs (Aufgaben / Ziele / …) were never affected; they are not the
  global navigation. Rotation: `useWindowSize` reads the insets at once and after 300ms, and a 180°
  turn keeps the size, so an inset WebKit publishes later stayed stale until the next turn (the column
  on the wrong side, or the row beside the column; simulated in WebKit with 900ms late insets);
  `watchSafeAreaSettling` now checks again 700 and 1500ms after a turn. `TopBarMobile.landscape.test.js`
  pins the three orientations and rotating both ways; `node browser-tests/at3322/run.js [--webkit]`
  checks them in a browser (every button whole, on screen, above the "+", no scrolling, taps, ⋯ with
  Gold, rotation with late insets, Live Activity → row) plus the inner display, a plain iPhone. Not
  checked on a device: whether 46 is clear of anything iOS draws at the top of that column in every
  state (with a Live Activity the native top takes over).
- **Turned 180°: the rail on the left (AT-3322 follow-up, 2026-12-18).** After !1063 Karsten reported
  the other landscape "still does not work" (screenshot 9B1EBA2E, Anna mode): the inset is on the
  **left** there (84px blank gutter), and the navigation stood in the top bar row, as designed until
  then (only a right inset was a column). Asked which part failed, he chose "Rail should be on left",
  with the "+" at its bottom. `getInsetColumnSide` (`floatingActionLayout.js`) says which side holds a
  column (the right wins; a landscape iPhone's 47–62px never qualifies). The phone top bar opts in with
  `useStatusColumn({ leftColumn: 'draw' })`: same capsules, `side: 'left'` with `left` instead of
  `right`, starting at `STATUS_COLUMN_TOP_LEFT_COLUMN` (68) and ending a stack gap above the "+", which
  `getFloatingActionPlacement(right, left)` puts at the column's bottom with the 18px gap. Inferred, not
  measured on the device: landscape iOS draws no clock or ring (none in any landscape screenshot), and
  the camera that sits bottom-right with the column on the right is top-left after the turn, hence 68
  at the top and no lift at the bottom. Menu, Anna | App, search … ⋯ fit at 40px, Gold in the ⋯ panel,
  which opens to the rail's right (`MobileNotificationArea columnSide`). The native column top
  (`StatusColumnInsetObserver.swift` measures `.right` only) is ignored there: before the shell's next
  layout it may still hold the right column's value. Detail views keep their header rows on the left
  (`leftColumn: 'yield'`) but still claim the column, so the list's rail gives way to them as on the
  right; sheets, `AnnaTopStrip` and the desktop `NotificationArea` ignore a left inset. The undo bar
  runs to the right gap there too.
- **Inset changes without an orientation event.** A 180° turn keeps the size (no `resize`), and the
  timed checks end 1.5s after `orientationchange`. `observeSafeAreaInsets` (`safeAreaInsets.js`, started
  by `watchSafeAreaSettling`) keeps one hidden probe per side whose only padding is that side's `env()`
  inset and watches its border box with a `ResizeObserver`; any change runs `checkSafeAreaInsetsChanged`.
  One probe per side, because left + right stays 84 across the turn. Simulated (Chromium and WebKit,
  CSS stand-in for `env()`): insets 2.5s late and a turn with no event at all; master left the column on
  the old side there. Whether iOS WebKit on the Duo publishes late at all is not known.
  `node browser-tests/at3322/run.js [--webkit]` covers both landscapes in App and Anna mode (taps, ⋯
  panel beside the rail), rotation with 0/900/2500ms late insets, the silent turn and a stale native top;
  `TopBarMobile.landscape.test.js` pins the same in Jest.
- **Claims re-taken in one render go by tree order.** Every claimer whose `wanted` turns true in the
  same commit (a rotation from a screen without the column) claims in tree order, so a mounted but
  hidden claimer later in the tree would own the column and draw nothing. Seen only as test pollution
  (an unmounted test's bar) while writing AT-3322's tests; unmount between such tests.
- **Status column with a software keyboard (AT-3297).** The floating "+" hides while typing.
  The column can extend to 12px above the keyboard. Use the physical window height minus
  `useVirtualKeyboardInset()` for an overlay keyboard. When iOS shrinks the window, this inset
  is zero. Reserving the "+" and camera clearance on a 951×391 note used to clip the updates
  badge. `browser-tests/at3044/run.js --webkit --duo-only` checks the full bar and restores Gold
  after the keyboard closes.
- **Live Activity clearance in the iOS shell** (2026-12-15). When a Live Activity runs in the Duo's
  right status-bar column, iOS places its pill above the clock and pushes the clock and 4G/Wi-Fi ring
  down by ~95pt (to ~193–202pt on the inner display), burying the Home capsule behind the clock and
  clipping Search behind the ring at the static 120px top; WebKit does not report this in
  `env(safe-area-inset-*)`. `StatusColumnInsetObserver.swift` (installed by
  `AlldoneBridgeViewController`) reads iOS 27.1+'s `UIView.reservedRegions(kind: .occlusion)` inside
  `layoutSubviews()` (opting into automatic UIKit observation tracking when Live Activities start or
  end; verified on the Duo simulator as `(382, 0, 84, 174)`, already including Apple's clearance) and
  iOS 27.2+'s `UIView.LayoutRegion.bar(onEdge: .right)`, publishes the live Y offset on
  `window.__alldoneStatusColumnTop` with `alldone:status-column-top-change` (re-pushed after every
  `WKWebView` load and foreground resume), and exposes `AppAppearancePlugin.getStatusColumnTop` for
  `utils/nativeStatusColumn.js`. `useStatusColumn` subscribes to the event so every bar, detail view
  and `SheetStatusColumn` updates live; Safari, the PWA and older shells keep the static fallback.
  Native, so it reaches a phone with a new shell build, not an OTA bundle alone.
- **One owner.** On a phone AnnaShell shows its own `TopBarMobile` above the chat while Alldone's stays
  mounted behind it. `useStatusColumn` lets the last mounted bar own the column (a claim stack); every
  bar in the column hides its row, only the owner draws. Clicks inside the portal still bubble through
  the React tree, so AnnaShell's `onClickCapture` (leave the chat first) applies as before.
- **The bar behind the chat does not claim the column** (2026-12-14, Karsten: in assistant mode the
  column's menu and chats did nothing). Mounted in one render (the app opening with the chat in
  front, a fold, the column appearing), both bars claimed in tree order, and Alldone's hidden bar
  comes after AnnaShell's, so it owned the column: its drawer and popups opened in the hidden pane.
  AnnaShell now passes `AnnaPhoneBarContext`: `'behind'` around its content while its phone bar
  shows, `'shell'` around that bar; `TopBarMobile` with `'behind'` stays out of the column. Do not
  make the hidden bar leave the chat itself before the press: AnnaShell's phone bar leaves only after
  the control's handler (`leaveChatFromPhoneBar`), because leaving first swaps the bars under the
  finger and the press is lost. Test: `TopBarMobile.column.test.js`.
- **Portal like the "+".** The bar is `position: fixed` in `<body>` at `SYSTEM_INSET_PAINT_Z_INDEX + 1`,
  so drawers, sheets and modals cover it. `<body>` is outside `.anna-shell`, so the bar carries
  `ANNA_THEME_VARIABLES` itself. The glass is `color-mix` of `--ad-Surface` with
  `backdrop-filter`, so it flips with dark mode.
- **Status bar text follows the app's colour mode** (2026-12-14). iOS colours the clock, Wi-Fi and
  battery from the device's appearance, so with Alldone set to Dark on a light phone (or Light on a
  dark one) they were dark on the dark page; on the Duo they sit in the column in plain view.
  `Themes/colorMode.js` `applyMode` calls `utils/nativeStatusBar.js`, which sends the resolved mode
  to `AppAppearancePlugin.swift` (`setMode` → `bridge.statusBarStyle` `.lightContent` /
  `.darkContent`). Native, so only shells built with the plugin get it; older shells have no
  `AppAppearance` plugin and keep iOS's choice.
- **Detail views use the column** (2026-12-14, Karsten: "Bei Popups und Detail Views sollten wir
  die Seitenleiste auf dem iPhone Duo auch besser nutzen"). Every `[Entity]DetailedView` header
  (task, goal, project, assistant, skill, contact, user, note, chat) wraps itself in
  `DetailViewStatusColumn`, which claims the column like a bar and draws two capsules: back (←) and
  the header's actions (copy link, assistant, ⋯ …). The header puts the buttons in
  `StatusColumnSlot`s (`DETAIL_COLUMN_BACK` / `DETAIL_COLUMN_ACTIONS`); a slot portals into its
  capsule when the column is there and renders in place otherwise, so the title gets the full width.
  The back buttons take `columnButtonSize` and turn into round icon buttons
  (`StatusColumnIconButton`); `statusColumn.css` makes the header's bordered action boxes round. A
  capsule nothing fills stays hidden. Most fullscreen views keep their row (`enabled={!isFullscreen}`).
  A slot in the column provides `InStatusColumnSlotContext` (`statusColumnSlotContext.js`), and
  buttons with a label drop it there: "Copy link" (`CopyLinkButton`, `NoteCopyLinkButton`) hid its
  text only in the mobile layout, so on the inner display's desktop layout "Link kopieren" overflowed
  the capsule (2026-12-14).
  While another owner holds the column (a bottom sheet a header button opened: the ⋯ menu, the
  assistant), `DetailViewStatusColumn` keeps its capsules mounted and only hides them
  (`StatusColumnBar hidden`): unmounting them unmounted the button and closed its sheet at once, so
  Karsten saw "nothing happens" (2026-12-14). `CopyLinkButton` shows a ✓ for 1.5s after copying: its
  "Link copied" tooltip only opens on a mouse click.
- **Contact and user headers: the name first (AT-3337, 2026-12-21).** Karsten's screenshot
  (IMG_0348, outer display) cut a contact's name mid-surname while the job title beside it took the
  rest of the row: `UserTitle` capped the name at `maxWidth: '50%'` on one unwrapped line
  (`whiteSpace: 'pre'`). Name and title now share one wrapping row (`flexWrap`, `columnGap: 12`):
  the name takes up to the whole row and wraps (an unbroken word breaks, `overflowWrap: 'anywhere'`),
  the title stays beside it where both fit (desktop, unchanged) and otherwise drops to its own line,
  cut with "…". Both headers are `minHeight: 140` (were a fixed 140 with `overflow: hidden`, which
  would have cut a second name line); fullscreen sets `minHeight: 0`. SocialText adds 3px above and
  below each wrapped word, so the name's `lineHeight` is 26 to keep the 32px line pitch; a single
  word that itself wraps (a long hyphenated part at 320px) has 26px between its own lines.
  `node browser-tests/at3337/run.js [--webkit]`.
- **Topic chat on the Duo (2026-12-16).** `ChatDetailedView` shares a single `DetailViewStatusColumn`
  between the header and the composer. The chat board keeps the column in fullscreen mode, with Back
  and Exit fullscreen below the system glyphs. The assistant stays accessible from the composer avatar.
  The fullscreen note still owns its own controls. `DETAIL_COLUMN_PRIMARY` holds Send or the empty
  composer's dictation mic above the app-wide "+" when reading and just above the keyboard when typing.
  When a Live Activity leaves insufficient space, Send returns to the composer. Message edits keep
  their own inline Save. `getChatComposerLift` uses keyboard visibility because a resized viewport
  can still report a 34px bottom inset. The scroller and new-message pill follow the same offset.
  Run `node browser-tests/at2438/run.js --duo-only` for the German 466×374 keyboard case.
- **Bottom sheets beside the column** (same day; updated 2026-12-15 for the inner display). The card
  ends at the column's edge (`Math.max(portalInsets.right, columnInsetRight)`) and is marked
  `data-inset-paint="skip"`, which `edgeSurfaceBands.readSurface` looks through, so the column shows
  the page under the scrim, and the clock and Wi-Fi ring keep the page's colour. `BottomSheet`
  resolves `columnInsetRight` through `getFloatingActionInsetRight` (so AnnaShell's workspace viewport
  stripping `safeAreaInsets.right` on the inner display no longer disables `SheetStatusColumn` or
  lets `ShellInsetPainter` paint the dark sheet colour across the right column), ignores hidden
  workspace `portalInsets` in Anna chat-only mode, and publishes `sheetWidth` via `ModalShellContext`
  (`useModalShellWide`, `>= 560px`) so `MoreButtonModal`, `ChangeObjectListModal` and
  `AssigneePickerModal` drop their 305px card chrome, move × into `SHEET_COLUMN_CLOSE`, and lay out
  items in a 2-column grid on wide sheets.
  `SheetStatusColumn` (inside `BottomSheet`) claims the column while the sheet is open and draws:
  the close capsule right below the system glyphs (a popup's own `FollowUp/CloseButton`, and global
  search's ×, portal there through `SHEET_COLUMN_CLOSE`; without one a plain × closes like the
  scrim), and the `SHEET_COLUMN_PRIMARY` slot where the "+" sits (just above the keyboard when it is
  up). Add task's `DoneButton` stands there as a blue ✓; Enter still adds. The ✓ is a round button
  as wide as the × capsule (`SHEET_COLUMN_PRIMARY_SIZE`, 50) on the same centre line
  (`getStatusColumnRight`), centred where the 56px "+" is centred; it used to be the "+"'s size,
  centred in the inset 6px right of the × (Karsten, 2026-12-14). Gotchas:
    - `AppPopover` renders popup content outside the sheet's React tree (a preserved DOM host), so the
      sheet hands its slots up through `onStatusColumnSlots` and `AppPopover` provides them to the
      content (`null` for popovers, so popover content never reaches a detail view's column).
    - `SheetStatusColumn` renders one tree shape with and without the column. Switching shape remounted
      the sheet, its Animated views detached from `progress`, which stops the running animation: the
      search sheet stayed at opacity 0 (`SheetStatusColumn.test.js` pins one mount).
    - The list's "+" stays under the light scrim beside other popups, as on every phone.
- **The comment popup on the outer display** (2026-12-14, Karsten: more room for the comments,
  above all with workflow steps). Beside the column a sheet may grow to 8px below the top
  (`SHEET_BESIDE_COLUMN_TOP_GAP`, elsewhere `MODAL_EDGE_GAP`). `BottomSheet` hands its content's
  max height down (`ModalShellContext.contentMaxHeight`, through `AppPopover`'s
  `onContentMaxHeight`; read with `useModalShellContentMaxHeight`), and `RichCommentModal` in a
  sheet takes all of it (`height`, the thread grows), drops its top padding (the handle strip
  separates it) and the "Chat öffnen" / "Alle Chats" footer (the ⤢ beside the × still opens the
  chat). With a right status column, × and ⤢ share the top capsule (`SHEET_COLUMN_CLOSE` and
  `SHEET_COLUMN_OPEN`). Archive all emails (`SHEET_COLUMN_ARCHIVE`) and workflow actions
  (`SHEET_COLUMN_ACTIONS`) share the second capsule. Single-email actions stay on the message.
  Without a column the project line reserves space for × and ⤢ and archive stays in the header.
  Only the opened workflow list takes room in the popup, and
  the current step is named on the project line ("Private life › Review"). The task title is cut
  at three lines with its badges on the third (`clampPopupTitleBeforeBadges`: hides, with
  `visibility`, the words under the badges and after them and adds "…"; it looks the marker up
  inside the popup's own title, because the list row underneath has the same element id). The
  composer rests as one row on short viewports, as the assistant line's does
  (`useCompactAssistantComposer` with a `fieldSelector`; an overlay that holds the composer is not
  "an overlay open over it"). The desktop popover keeps the footer and the stacked workflow panel.
- **The column's menu button toggles the drawer** (2026-12-14). It stays visible beside the open
  drawer, unlike the top bar's. `DismissibleModal`'s pointer-down handler closed the drawer for a
  press there (outside the drawer), and the button's press opened it again at once, so the drawer never
  closed. The handler now leaves presses on `[data-testid="top-bar-menu-button"]` alone, and
  `MobileMenuButton` hides an open drawer (`MobileMenuButton.test.js`).
- **Global search with the keyboard on a short screen.** The outer display (678 high, keyboard and
  accessory bar about 372) leaves the sheet under 300px. The title, two rows of chips and the
  divider filled it, and no result showed while typing. `globalSearchSheetLayout.js`
  `keyboardTight` (phone, keyboard up, `maxHeight < 400`) drops the title, divider and × (beside
  the column the × stays, in the column) and shows the chips as one horizontally scrolling row
  (`SearchFilterChips singleRow`). Hiding the chips as well left Karsten no way to reach the
  archived filter and the others while typing (2026-12-14). The scrim, a swipe and Escape still
  close the sheet, and the full layout returns when the keyboard goes.
  Add Task fits as it is (title, project row, input and buttons in about 265px).
- **Popup presentation on both Duo orientations (AT-3296).** `isSheetPresentation` uses the
  standard width breakpoint for all devices. With a primary touch pointer it also uses the sheet
  when the shorter side is at most 720px (`MODAL_SHEET_MAX_SHORT_SIDE`). This covers the 951×669
  and 669×951 inner display, while a full-screen iPad mini has a 744px short side. Measure the
  pane width and `getLayoutHeightWithoutKeyboard()` so a keyboard resize cannot switch
  presentations and blur the editor. Both `AppPopover` and `BottomSheet` pass the width into
  `ModalShellContext` so wide sheets already use the full safe width before the keyboard opens.
  In tests, match the specific pointer query instead of returning true for every media query.
  See `hooks/useModalSizing.test.js` and `ModalShell.test.js`.
- **Comment sheets on short displays (AT-3294).** The sheet owns the safe width and background.
  `RichCommentModal` stretches its dismiss surface and skips the desktop width and shadow. Its
  focus and deferral rules use the sheet presentation even on a wide display, so an unread chat
  opens for reading. Open topic headers omit the last comment and unread previews at every size.
  Above 720px of width (`MODAL_SHEET_MAX_SHORT_SIDE`) the project shares a line with the task or
  topic; narrower it has its own row (AT-3352, below). Without a status
  column a workflow uses the slim bar. Short sheets keep a single input row while typing, with
  tools beside it from 600px and under More below that width. Below 400px of available sheet
  content height the header and thread can scroll independently to keep Send visible. The Duo
  cases in `browser-tests/at3248` exercise an unread chat, the keyboard and sending by touch.
- **Project on its own row in every portrait comment sheet (AT-3352, 2026-12-23).** Karsten's
  IMG_0357 is the Duo's inner display upright (669px), where the shared line left the task 427px and
  cut all three workflow labels ("← O…"). Up to 720px the project stands above the object with ⤢ and
  × on its row. The rule reads the width only: with a keyboard up 669×585 looks like landscape. A
  667px landscape phone therefore gets the row too (6px more header).
  Below 640px of sheet width the three labels do not fit on one line even so. Karsten chose two rows
  (current step, then Back / Forward at full width) that fold into the task view's compact row while
  the keyboard is up (`useVirtualKeyboardVisible`), so the thread keeps its height. Both states render
  the same elements and change styles only: a tap on Forward blurs the editor and unfolds the bar, and
  must still land. The sheet header clips at the card's edge (`headerInSheet`): the task row breaks out
  16px for the desktop card and made the sheet draggable 8px sideways.
  `node browser-tests/at3352/run.js [--webkit]`. Simulated only, not checked on a device.
- **Add Task on short displays (AT-3282).** Use `useShortSheetStyle()` for the card inside
  the sheet. It reads `contentMaxHeight` after the keyboard, handle and safe areas have been
  deducted. The project and assignee share the title row. From 640px of pane width the actions
  sit beside the input. Keep the editor mounted when the keyboard changes the available height.
  `node browser-tests/at2911/run.js --duo-only` checks both Duo displays and a 375px phone in
  WebKit with German labels, a long title, the status column and the task pickers.
  The date picker uses a list on the outer display, two columns on the portrait inner display
  and three columns at 900px and above.
- **Overlay padding follows the box the layer renders in (AT-3336, 2026-12-21).** Karsten's
  IMG_0346: in Assistant mode on the outer display, the "Alldone.app needs to reload" card ran
  about 10px into the right column (at 74.5 to 391.5 of 466). `ShellInsetPainter` then painted
  the column navy from the card's band, so the card seemed to reach the screen edge under the
  capsules. The cause: with the pane hidden behind the chat, `WorkspaceOverlayLayer
visibleWhenWorkspaceHidden` (reload prompts) and `fullWindow` (the new-day popup) render
  window-relative (`display: contents`). `useSafeAreaOverlayPadding` still used
  `getWorkspaceInsets()`, which trims the insets to the hidden pane (0..382). That pane already
  ends at the column, so the trimmed right inset was 0 and the card was centred on the whole
  screen. The layer now provides `OverlayWindowScopeContext`
  (`components/UIComponents/overlayScopeContext.js`). Under it, the hook pads with the screen's
  own insets (`getWindowSafeAreaOverlayPadding`), so the column is padded on either side. A
  pane-scoped layer (Both, App below the strip) keeps the trimmed insets; otherwise the pane
  would get a second 84px gap. `ConfirmPopup` passes `useFixedModalOverlayPadding({ horizontal:
MODAL_EDGE_GAP })`, a 16px side floor with minimum semantics. The two reload cards
  (`NotificationModalMandatory`, `NotificationTimeout`) are `maxWidth: '100%'` with `minHeight`
  instead of a fixed height, so on 320px they shrink and wrap instead of touching the edges.
  `WorkspaceOverlayLayer.test.js` pins this. `node browser-tests/at3336/run.js [--webkit]` checks
  14 scenarios: both outer landscapes, the inner display in Assistant and Both, App mode, 320px,
  a standard iPhone, desktop and dark mode. Each check covers safe bounds, no rail overlap, no
  clipping or horizontal scroll, no inset strip in the card colour, and that a tap on Refresh
  reaches the reload. Simulated only (CSS stand-ins for `env()`); not checked on a device.

### The status strip across the top (iPhone Duo inner display in portrait, AT-3318, 2026-12-18)

Turned upright (669×951) the inner display has no right column: the status bar is an 84px strip
across the top, empty left of the clock and the 5G/Wi-Fi ring (measured on Karsten's screenshot: x
549–642, y 28–66, centred 48px down like the column's glyphs). Alldone left it empty and drew its top
bar row below it. Karsten: "nicht oben die ganze graue Leiste mit der Zeit nutzen, sondern diese
Leiste genauso wie die Seitenleiste. Dann brauchen wir die Top-Navigation wahrscheinlich nicht". He
chose (2026-12-18) to move the **top bar** there, not the left rail, and to keep the section card
(Aufgaben / Ziele / Notizen / Mehr with Offen / Workflow / Erledigt) unchanged: its tabs are per
project and its filters exist nowhere else.

- **`hasStatusRow(insets)`** (`statusColumnLayout.js`): the top inset holds a button with margin (the
  "+"'s 72px rule) and there is no right column. A plain iPhone's notch/island inset (47–62) never
  qualifies; where a right column exists it wins.
- **Opt-in per bar.** `useStatusColumn({ allowRow: true })` returns `row: true` with `top/left/right`
  from `getStatusRowGeometry`: centred on the clock line (`getInsetColumnRight` measured from the
  top), from 12px off the left edge to `STATUS_ROW_SYSTEM_WIDTH` (120) + 12px before the right edge.
  Always 44px buttons and Gold as its own capsule (the strip has the room; no keyboard reaches it).
  Only `TopBarMobile` asks for it (the bar Alldone shows at 669px, inside AnnaShell's phone layout,
  also the copy above the chat). Detail views (`DetailViewStatusColumn`) and sheets
  (`SheetStatusColumn`) keep their own rows there; moving them is a separate decision. `AnnaTopStrip`
  only shows above 760px, so it never meets the strip.
- **One row, three slots** (`StatusColumnBar row`, `StatusRowSlot`): Gold (with the menu button
  before it where a drawer exists) left, home centred, search, chats,
  updates and ⋯ right, where the old row had them. The outer slots grow from zero (`width: 0` +
  `flex-grow`, never `flex-basis`) with `min-width: max-content`. The ⋯ panel opens below the button
  (`panelPosition="bottom"`).
- **The same claim stack** as the column: the row and the column never coexist (a rotation moves
  every claimer from one to the other), and the bar behind the chat stays out as before.
- **A Live Activity in the strip (AT-3377, 2026-12-27).** Karsten's Wolt delivery (IMG_0835) covered the
  bell and the ⋯: iOS puts the pill at the strip's right edge and pushes the clock and ring left (the
  clock starts at x 474 instead of 549), and no `env(safe-area-inset-*)` changes. The 120px were fixed,
  and `StatusColumnInsetObserver.swift` measured only the right column. It now also measures the strip
  (`edgeInsets(for: .bar(onEdge: .top)).right` on iOS 27.2+, `.occlusion` regions in the strip's right half
  on 27.1+, the wider one) and publishes it as `window.__alldoneStatusRowSystemWidth`, with the same
  event and in `getStatusColumnTop`'s `rowSystemWidth`. `getStatusRowGeometry` takes iOS's own 24px
  clearance off (`STATUS_ROW_NATIVE_CLEARANCE`), since the reading without a Live Activity is 144 (measured
  by others on a Duo with iOS 27.2.1, github.com/tophatch/swift-pwa/issues/359), i.e. the glyphs' 120 + 24:
  the usual layout does not move a pixel, and a reading never brings the row closer to the clock than
  usual. Where the rest of the strip is narrower than the capsules (`getStatusRowMinWidth`), the bar
  returns to its own row below the strip (`rowIfClipped`).
    - **No reading, no change** (decided with Karsten): older shells, Safari and the PWA keep the 120px and
      so the overlap. The fix needs a new shell build; OTA brings only the web half.
    - **Not checked on a device or simulator:** that both APIs grow with a Live Activity in the strip as
      they do in the column, and the 24px clearance then. The Swift code was compiled only against
      stubs. To check: `window.__alldoneStatusRowSystemWidth` is 144 without and about 219 with the
      delivery.
- **Not checked on a device yet:** whether iOS delivers taps in that strip to the web view or keeps
  them for its tap-to-scroll-to-top. The column's buttons sit below the glyphs; these sit beside them.
  WebKit itself receives them (browser test). If the device keeps them, fall back by dropping
  `allowRow`.
- `node browser-tests/at3318/run.js [--webkit]` checks the row in the strip (bounds, 44px targets, no
  overlap with each other or the clock, taps, ⋯ panel, light and dark, inside and outside AnnaShell)
  and that a plain iPhone keeps its row, the outer display and inner landscape keep the column, and
  desktop has neither, and a simulated Live Activity (start, end, too little room).
  `TopBarMobile.row.test.js` and `statusColumnLayout.test.js` pin the rules.

Local check in the iPhone Duo simulator: point `ios-app/ios/App/App/capacitor.config.json`
(gitignored, rewritten by `cap copy` and by `build-web-webpack`'s OTA step) at
`http://localhost:19006/?emulator=true`. The shell never switches to the emulators on its own
(`isLocalBrowser` excludes it), and a previous OTA bundle on the simulator overrides `server.url`
until the app is uninstalled. A webpack live reload inside the simulator's shell often blanks the
app or opens Safari with the error overlay: relaunch the installed app after an edit instead.

## One-tap clear × in every text field (AT-3314, 2026-12-17)

Every editable text field that holds text shows a × that empties it in one click or tap; it is
hidden while the field is empty or read-only. Product decisions (Karsten): all entry fields
except documents (the note body, artifact/code editors keep none); visible whenever there is
text, not only on focus or hover, so it really is one tap on an iPhone; it clears at once, with
no confirmation, and Cmd/Ctrl+Z brings the text back.

- **One button**: `components/UIControls/ClearTextButton.js`. It is a plain DOM
  `<button type="button">` (never submits a form) labelled `translate('Clear text')`. It cancels
  `mousedown` so a click does not blur the field first, because inline task titles and artifact
  fields save or close on blur. It handles Enter/Space on keydown and swallows the key: a native
  Enter would click on keydown, and its keypress would then land in the field the clear just
  focused. The key would also reach document-level Enter handlers (ChangeTextFieldModal saved
  on it before the fix). It imports nothing from 'react-native', so the shim can use it.
- **Quill inputs** (`CustomTextInput3`, ~70 call sites): the × sits in its own 24px band left of
  the in-field + and mic (`clearInputText.js` holds the geometry), and the editor's right padding
  for it is set inline with `!important` for as long as the field is editable. The clear is
  `clearQuillText`: `deleteText(0, length - 1, 'user')`. That is a single `delete` op, so it
  runs onChangeText(''), lands in the undo stack, and carries **no inserted '\n'**. Never use
  `setContents` for it: title inputs treat an inserted breakline as Enter
  (`forceTriggerEnterActionForBreakLines`) and would submit. Opt out with `hideClearButton`.
  The band centres the × on the FIRST text line. Its default `top: 6` assumes the shared ~5px editor
  padding; a host that removes that padding passes `clearButtonTop`. The Anna composer (`padding: 0`
  in `anna.css`) passes 0: with 6 the × hung 6px low, cut off by the 24px field and close to Send
  (AT-3370). Pinned by `AnnaChatComposer.test.js` and `browser-tests/at3370`.
- **react-native `TextInput`** (~55 files): `utils/WebShims/reactNative.js` exports
  `clearableTextInput.js`, which wraps every TextInput in a View. That View takes the placement
  keys of the style (margins, flex, width limits, absolute position); the input keeps its look,
  plus `paddingRight + 28` while editable. The clear goes through `document.execCommand('delete')`
  on the selected native field, which gives a real `input` event (React onChange → onChangeText)
  and a native undo entry. The fallback (jsdom) is the native value setter plus an `input` event.
  Opt out with `clearButtonMode="never"`, only for fields that draw their own × (wiki search,
  assistant switcher). Jest maps react-native to `__mocks__/react-native.js` (plain
  react-native-web), so app tests never see the wrapper; it is tested in
  `clearableTextInput.test.js`.
- **Native `<input>`**: the Anna project search uses the shared button and hides the
  browser's own search ×. `AnnaBrowserWorkspace`'s input relays keys to a remote browser and
  keeps none.
- **Verifying locally**: a build in a VM whose `node_modules` was not patched crashes at load
  with `Cannot read properties of undefined (reading 'propTypes')`, thrown from RNGH
  `createNativeWrapper(DrawerLayoutAndroid)`. Run `cp -R -f replacement_node_modules/* node_modules/` first,
  as CI does.
