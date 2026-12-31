# browser-tests

Browser-level regression tests for defects that **cannot** be reproduced in the repo's Jest
setup.

Why this directory exists: this repo's Jest runs on jsdom 15, which has no `Range`,
`document.createRange` or `document.getSelection`. Quill's constructor calls
`document.getSelection()`, so **a real Quill editor cannot be instantiated in a Jest test at
all** — every editor-behaviour test is therefore necessarily a test against a double. AT-2178
is the cautionary tale: two fixes (!244, !247) shipped with green unit tests against editor
doubles, and both were inert in production because the doubles never modelled the layer that
was actually broken.

A test here bundles the **real** app modules with the app's own build pipeline
(`web-bundler/webpack.config.js`, only the entry/output overridden — see
`webpack.harness.js`) and drives them in real Chromium through Playwright, asserting on what
the user sees in the DOM.

## Running

Not part of CI's `test:web:changed` / `test:web:full` jobs (those run Jest on Node 14).
Run locally:

```bash
nvm use 22
(cd web-bundler && npm install)      # build tooling, once
npx playwright install chromium      # once
node browser-tests/at2178/run.js
```

Exit code 0 = pass. Build output goes to `browser-tests/<case>/.build/` (gitignored).

`web-bundler/babel.config.js` runs react-native-dotenv with `allowUndefined: false`, so the
build needs every `react-native-dotenv` name to exist somewhere. `browser-tests/babel.harness.js`
uses the repository's real `.env` when there is one and falls back to the committed
placeholder `browser-tests/env.harness` otherwise, so a fresh checkout needs no secrets.

The app source must have the `replacement_node_modules/` overlay applied
(`cp -R -f replacement_node_modules/* node_modules/`) — without the
`react-native-gesture-handler` patch the bundle throws on module eval and nothing renders.

## Cases

### `at2178/` — note selection must pre-fill the create-task popup

Select text in a note, press the toolbar **Task** button: the create-task popup must be
pre-filled with the selected text **and stay pre-filled**.

The harness wires the real chain:

```
ReactQuill (note)  +  mentionsHelper.onChangeSelection
  -> EditorToolbarButton                     (real mousedown/click)
  -> mentionsHelper.captureSelectionFromEditor   (as NotesEditorView.renderTask calls it)
  -> react-tiny-popover -> ManageTaskModal -> TaskArea -> TaskEditionMode
  -> CustomTextInput3
```

Three details are load-bearing and were the difference between "reproduces" and "doesn't":

- **`ManageTaskModal` must be in the tree.** Its `CustomScrollView` performs a layout
  measurement that forces a synchronous re-render; that is the re-render that interleaves
  with the pending state update and lets react-quill wipe the pre-filled editor. A harness
  that renders `TaskEditionMode` directly passes even on broken code.
- **The popup text must be sampled over time** (`SAMPLES_MS`), not once. The bug fills the
  editor correctly and empties it a tick later.
- **Assert on every create-task input on the page**, not `querySelector`'s first match. The
  visible popup is the last one mounted; asserting on the first one passes while the visible
  one is empty.

Harness modes (query string): `?modal` (production-shaped tree), `?modal&churn` (same, with
redux dispatching throughout), plus `?popover`, `?full`, `?textinput`, `?nopopup`, `?yjs`
for narrowing a failure to a layer.

### `at2220/` — clicking a task line must not make the list jump

> "When I click into a 'new task line' or click into an existing task the app should not
> 'jump around' in scrolling .. currently the input fields almost go out of the screen
> (too much below)"

A scroll position cannot be tested in this repo's Jest setup for two reasons at once: jsdom
has no layout (`scrollHeight`, `clientHeight` and every rect are 0) and Quill cannot even be
constructed there. `run.js` therefore renders the real `CustomScrollView` the task list uses
(exactly as `MainViewsContainer` mounts it) with a real `NewTaskSection` and a real
`TaskItem` inside it, clicks the line with the real mouse, and asserts on real `scrollTop`.

Two independent causes are pinned:

- **Quill 2's ancestor walk.** `focus()` → `scrollSelectionIntoView()` scrolls _every_
  scrollable ancestor up to `document.body`; Quill 1 restored its own container instead and
  touched nothing else. The app focuses the editor on mount and again on every popup
  dismiss, mention insert and assignee pick.
- **The row quadruples in height** when it becomes an editor (~34px title → ~59px input +
  55px action bar), so a line opened near the bottom edge pushes its own input and buttons
  past the fold — and Quill's caret-level scroll does not help, because the caret is at the
  _top_ of the new editor and is already visible.

Asserted for the new-task line and an existing task, on desktop / narrow desktop / mobile,
with the line mid-viewport and at the bottom edge: an already-visible line must not move the
list at all; the whole editor must end up fully visible wherever it was opened; the reveal
must never overshoot; the document must never scroll; the position must settle once and stay;
and re-focusing an open editor must not pull the list back after the user scrolled away.

Three details are load-bearing:

- **Fonts must be installed.** Without them headless Chromium shapes no glyphs, every text
  box collapses to zero height, and the editor reports a 0×0 caret — the layout the whole
  test measures simply does not exist, and every case passes vacuously.
- **The user must be a project member** (`loggedUser.projectIds`), or `SharedHelper.isMember`
  makes every editor read-only (`ql-disabled`) and it never takes focus.
- The editor is measured by **painted boxes**, not by the line's wrapper: the wrapper reports
  16px more because the editor card carries a bottom margin, which is empty spacing the user
  does not need to see. The measurement is derived from the DOM rather than a `testID` the
  fix adds, so the same run works against the pre-fix code — where all 12 cases fail.

### `at2257/` — Escape must close the Search popup (and every other popup)

> "Search Popup: I should be able to press ESC on this popup (and all others) to close it
> again."

The Escape branch in `GlobalSearchModal.onKeyDown` was written in 2021 and had never once
run. The cause is one line in a dependency:

```js
// react-native-web/dist/exports/TextInput/index.js
function handleKeyDown(e) {
    // Prevent key events bubbling (see #612)
    e.stopPropagation()
```

react-native-web's `TextInput` stops propagation of **every** keydown, and React 18 attaches
its synthetic listeners at the **root container** rather than at `document` — so the native
event dies inside the app tree. Every Escape-to-close listener in this codebase sits on
`document` or `window` in the **bubble** phase (~116 hand-rolled sites, `react-dismissible`'s
`escape` prop, `react-tiny-popover`'s `onKeyDown`, `react-hot-keys`), so all of them are dead
whenever a field has focus — which, for a modal that autofocuses its input, is always.

Why a browser test: this is a DOM event-propagation defect. Reproducing it needs a real key
event travelling through a real React root at real focus. In jsdom every layer involved
(react-native-web, React's root delegation, the browser's capture/bubble phases) would have
to be a double, and the bug lives precisely in how those layers compose — the AT-2178
cautionary tale in reverse. The unit suites (`utils/escapeStack.test.js`,
`hooks/useEscapeKey.test.js`) pin the dispatcher's _logic_; this pins that it fires at all.

`run.js` renders the real `GlobalSearchModal` the way `GlobalModalsContainerApp` mounts it —
gated on the real `showGlobalSearchPopup` redux flag, so "closed" means the component
genuinely unmounted — and presses Escape with the real keyboard, on desktop and mobile
viewports:

- Escape closes the popup **while the search field has focus** (the reported bug);
- Escape still closes it with focus outside the field (the one case that already worked);
- Escape after typing is not eaten by `SearchForm`'s early-keystroke buffer;
- nested: the first Escape closes **only** the project picker and leaves the search popup up,
  the second closes the popup;
- the `ModalsManager` registry is left clean, so the next popup is not blocked by a ghost.

Three details are load-bearing:

- **`initFirebase()` must run.** Without it `watchUserProjects` / `getAllUserProjects` throw
  inside the modal's mount effects and React unwinds the tree before it renders — the popup
  never exists and every case fails for the wrong reason.
- **Wait out `SearchForm`'s focus retry.** It re-focuses the field on a 50ms interval for
  500ms after mount; pressing Escape earlier can land while focus is still on `body`, which
  is the one state where the bug does _not_ reproduce.
- **The nested picker is mounted directly**, not opened through the scope row: that row is
  `disabled` until `getAllUserProjects` returns and the harness has no backend. Both
  components are still the real ones and register on the real stack in the real order, which
  is the whole contract under test.

Verified against three builds: with no fix, 10 of the 16 cases fail (the only behavioural
case that passes is "focus outside the field" — exactly the diagnosis). With the dispatcher
installed but no component converted, the untouched 2021 handler works again and only the
nested cases fail, which is what demonstrates the legacy bridge repairs the other ~116 popups
without editing them. With the full fix, all 16 pass.

### `at2397/` — the @-mention popup must paint above the popup that hosts its input

> "If I do at-mention in the 'Add task' popup, the at-mention popup is rendered below the
> 'Add task' popup but should be rendered above it"

Why a browser test: this is a CSS **stacking-order** defect, and jsdom has no paint order at
all — it will report two overlapping elements and has no opinion about which one the user can
see. A Jest test can assert the z-index _values_ and reason about the rest, but it cannot
verify the claim the fix actually makes, which is "the mention list is the element under the
cursor". Only a real browser answers that.

The vendored popover library portals every popover to `document.body`, so the mention list and
the popup hosting its input are **siblings in the root stacking context** — being nested
inside that popup's React tree decides nothing. `createContainer` sets only
overflow/position/top/left, so a popover that passes no `containerStyle` is left at
`z-index: auto` and loses to any sibling that sets one. The "Add task" popup sets
`zIndex: 9999` (`components/Tags/AddTaskTag.js`), so the list opened behind the card:
correctly positioned, fully painted, and invisible.

`run.js` renders a popover host carrying AddTaskTag's **real** container style together with
the real `WrapperMentionsModal`, overlapping, and then asks the browser
`document.elementFromPoint()` over the overlap. It asserts the two really do overlap (else the
run proves nothing), that the hit lands inside the mention portal, and that the mention portal's
z-index is strictly above the host's — the last one so a pass can never be an accident of DOM
order. Desktop and mobile viewports both run.

The host popup is deliberately a plain popover carrying AddTaskTag's container style rather
than AddTaskTag itself: the harness must run against the **pre-fix** code to prove it catches
the defect, and mounting the whole create-task popup would drag in project/user fixtures that
have nothing to do with stacking. Verified both ways — against the pre-fix code both viewports
fail on the reported symptom (`hit HOST popup`, `mention z-index=""`), and both pass with the
fix.

### `offline/` — offline support end-to-end machinery (OFFLINE_SUPPORT_PLAN.md Stage 8)

Drives the real offline composition through Playwright's `context.setOffline()`, which
flips `navigator.onLine` and fires the real window online/offline events — the layer
every jest test necessarily stubs:

- the connectionState listener (real events → debounce → real redux store), including
  the `''` boot state and the `'online'` recovery transition;
- the cached-snapshot gate's **default store-backed** offline check delivering a cached
  snapshot immediately while offline, and the grace timer flushing cache-only snapshots
  with real timers while online;
- the y-indexeddb note round trip with **real IndexedDB** (jsdom has none, so the jest
  suites inject stubs): content written with only the local persistence survives a full
  teardown, reopens through `prepareSyncedNoteDocument` with no Storage and no
  collaboration server, and is flagged for the Storage catch-up upload; a note with
  nothing anywhere still rejects (locked-and-retry).

The full-app service-worker boot (precache → offline reload) is deliberately NOT here:
it needs real Firebase auth/env and is covered by the `ServiceWorkerPrecache` jest
guards plus preview-channel QA. If `playwright` is not resolvable from the repo root,
point `PLAYWRIGHT_HOME` at a directory whose `node_modules` contains it.

### `at2426/` — the connection chip must not be pinned in a header that cannot hold it

"On Tablet Sizes we should also show the 'Slow Connection' etc. chip below the header like on
mobile .. otherwise it doesnt fit"

The defect is a **width**, which is the one thing jsdom can never answer: every box there
measures 0x0, so "it doesn't fit" is structurally unassertable in Jest. The Jest suites
(`connectionChipPlacement.test.js`, `TopBar.test.js`, `MainViewsContainer.test.js`) pin the
_decision_; this harness pins that the decision is the _right_ one, by mounting the REAL
`TopBarContainer` — and through it the real `TopBar`, `TopBarStatisticArea`, `XpBar`,
`GoldArea`, `TasksStatisticsArea`, `QuotaBar` and `NotificationArea` — in the app's real
shell geometry and measuring `getBoundingClientRect()`s in Chromium.

10 viewports x 4 connection states x 3 languages. Two details are load-bearing:

- **Every measurement is against a chip-absent baseline** at the same viewport (the `live`
  state renders no chip at all), so what is asserted is the chip's _own_ contribution. The
  header has pre-existing problems of its own — at 820-834px the sidebar plus the desktop top
  bar already exceed the viewport with or without a chip — and this change must be neither
  blamed for nor credited with those.
- **Language is part of the geometry, not a detail.** German's "Langsame Verbindung" is
  182.7px against "Slow connection"'s 149.7px, and at 1180/1194px the header's slack is
  154.4px — so an English-only measurement calls that a comfortable fit and ships a bug. This
  is exactly why the breakpoint is `smallScreen` and not the narrower `isMiddleScreen`.

`KNOWN_HEADER_OVERFLOW_WIDTHS` records the 1234-1500px band, where `smallScreen` has switched
off (full-size XP bar and wide pills return while the margins stay at 104px a side) and the row
has ~23px of slack at 1280px. That is pre-existing and deliberately out of scope. It is
ratcheted **both** ways: an overflow at an unlisted width fails, and a listed width that has
stopped overflowing in every state and language also fails, so the list cannot outlive the
defect it documents. It is keyed on width alone on purpose — keying on (width, language,
state) would encode today's exact translations and break on any copy edit.

### `at2460/` — the empty-inbox celebration must be visible, and the new green dot must be findable

"The celebration of empty inbox in All Projects > Tasks should be much more celebratory /
longer. Also the new placement of the green dot should be a bigger deal."

This case exists because of how the two previous passes at this feature failed. AT-2418 moved the
celebration onto the one element that genuinely changes — an 11px cell in a 371-square grid — and
nobody could find it; AT-2445 found that a loading flash had been spending the day's once-per-day
marker before the animation was ever painted. Both were green throughout. The reason is
structural: jsdom has no layout and jest never advances `requestAnimationFrame`, so in a Jest test
every `Animated.Value` sits at whatever it was last `setValue`d to and every element is 0×0. A
suite there can prove a layer is MOUNTED. It cannot prove the dot grows, that the confetti covers
the page, or that the badge stays inside the card.

The harness mounts the REAL `AllProjectsEmptyInbox` — real congrats block, real `EmptyInboxConfetti`,
real `EmptyInboxOverview` with the real `EmptyInboxTodayDot` and the real motion hooks — against the
real redux store, with today already in `emptyInboxDays` so that mounting IS the trigger.

Two details are load-bearing:

- **The frames are captured in the PAGE, not from the runner.** `waitForTimeout` + `evaluate`
  drifts by a round trip per step and drifts cumulatively: marks of 300/950/1450ms were measured
  here at 538/1204/1718ms. That is the difference between landing inside the dot's hold and
  landing after it, so the assertions would silently describe a different beat than the one they
  name — and would do it differently on a slower machine. The page schedules its own
  `setTimeout`s from mount; the runner only reads the result.
- **The pass that decides pass/fail never screenshots.** A `page.screenshot()` costs a few hundred
  milliseconds, which is a large fraction of a beat. Pictures are taken on a second page load, so
  they can be looked at without perturbing anything. `HARNESS_SHOT_DIR=<dir>` collects them.

The reduced-motion half is run as a second context with `reducedMotion: 'reduce'`, where the rule
inverts: the congratulation and the green dot are simply already there, and not one decorative
layer is rendered.

### `at2492/` — a cleared project's line must actually sweep

"I don't see the animation on the project lines." AT-2492 shipped with 43 green Jest tests and was
invisible in production, and the reason it _could_ be is structural: `__mocks__/react-native.js`
replaces `Animated.timing` with a no-op `{ start }` stub, so **no Jest test in this repo can watch
an animation advance**, and jsdom computes no layout, so `onLayout` never fires and the sweep's
leading edge — gated on a measured row width — never renders at all. Both are exactly the parts
under test.

The harness renders the real `ProjectCompletedSweep` driven by the real `useProjectCompletedSweep`
and `useProjectCompletedSweepMotion` inside the complete rounded project-card box, and reads the
wash's **painted width** frame by frame. That is what separated the two candidate diagnoses: the
animation was never broken (96 → 900px across the row, edge travelling with it, correct colour and
geometry), the trigger simply never fired.

It then reproduces the actual defect end to end — All Projects drops a cleared project's block, and
the count proving it was cleared arrives from a _different_ Firestore listener, so it routinely
lands after the row has gone. Run it against the pre-fix commit and "a late clearing still sweeps"
fails while every other check passes.

`--reduce-motion` runs the second contract: nothing is rendered, and (checked in the Jest suites)
the once-per-day marker is not spent either.

### `at2495/` — a cleared project's card must come apart, right to left, in 1.2s

The card's exit is a CSS **mask** sliding across it, and jest cannot see one thing about that.
jsdom's `CSSStyleDeclaration` silently drops properties it does not implement, so `mask-image`
reads back as `''` there whether the code is right or completely wrong; `__mocks__/react-native.js`
stubs `Animated.timing`, so nothing advances; and a style object is not a paint in any case.

So the harness renders the real `useProjectCompletedSweepMotion` driving the real full-card
`ProjectCompletedSweep` and `useProjectLineExit` on a rounded card node with the real
`ProjectLineDisintegration` beside it, then **screenshots the card every ~50ms and counts surviving
pixels per column**. It also reads the sweep's painted DOM rectangle and computed accent colour.
Together those checks distinguish "the mask is applied" from "the sweep and mask cover the complete
card in the exact line colour, then erase it in the correct order and amount of time". The screenshot
is decoded back inside the page through a canvas, so no PNG dependency is needed. A row pixel is
identified by its signature — pure red thinning toward white, so green and blue stay equal — because
the particle layer paints over the same scanline and a gold spark would otherwise be counted as
surviving row.

AT-2535 moved the mask and collapse from the 57px header to the complete rounded `ProjectSection`.
This follow-up moves the coloured sweep there too and feeds both the sweep and sparks the resolved
project-line palette colour instead of the raw marker colour. The harness therefore verifies the
full card height, exact tint, and that its 28px bottom spacing reaches zero; `onLayout` excludes
margins, so height-only coverage would miss the final layout jump.

**The first pass of this aimed at the wrong row.** The disintegration originally replaced the
completed TASK row's 320ms collapse, and the ask turned out to be about the project line: a task is
completed dozens of times an hour, so its exit has to be short, quiet and repeatable, while a
project's line leaves at most once per project per day and only ever because something worth marking
happened. The task row has its AT-2404 exit back; the harness moved with the effect.

It caught two things a green Jest suite could not. The row node must be an `Animated.View`: handed
the same style, a plain `View` renders the interpolations once through `toString()` and then never
updates — the mask lands on the DOM correctly and is frozen at `0%` forever while the dust, which
is animated properly, keeps moving. And the first grain generator jittered its alphas around a
smooth ramp, which makes a band that takes a pixel, gives it back and takes it again as it slides:
flicker, not dust.

Five modes, each pinning a distinct branch:

- default — the board's verdict ("this line is leaving") lands before the celebration starts.
- `--direct` — AT-2558's production path: the same 1.2s mask, dust and sparks begin immediately,
  while AT-2551's disabled full-card colour sweep is never mounted.
- `--late` — it lands 900ms **after**, which is the ordinary production order: the celebration runs
  off the `sidebarNumbers` snapshot and the hide comes through `thereAreNotTasksInFirstDay`. Stage 4
  is therefore chosen 2.1s in, from a ref, and not at `start()`. Getting that wrong is invisible in
  production — the line settles instead, which is a perfectly plausible-looking animation.
- `--stay` — the selected-project board, where the header never leaves: no mask, no particles, no
  collapse, and the row still fully painted at the end.
- `--reduce-motion` — the inverted contract: no run at all, so the line leaves exactly as it always
  did.

Both leaving modes also sample past the run to watch the **abandoned-exit backstop**: the harness
never unmounts the line, so an exit the board never finished has to put the row back rather than
leave an erased, zero-height hole that a user can neither see nor click.

### `at2503/` — the Undo notification's show/hide animation

The Undo banner used to appear and vanish on a single frame. AT-2503 gave it four entry animations
(drop, pop, glide, tilt), picked at random with a no-repeat rule, an exit that mirrors whichever one
arrived, a small beat when its content changes in place, and a line along its bottom edge that
drains over the five seconds before it hides itself.

Jest covers the two halves it can: `undoActionBarMotion.test.js` checks the keyframe geometry
exhaustively (every entry lands at rest, every exit starts there, every entry overshoots, and no
displacement exceeds the card's own height), and `UndoActionBar.motion.test.js` drives the real
component through its real animated branch to check the lifecycle an exit animation needs — that a
dismissed banner stays mounted long enough to animate, leaves as the variant it arrived as, and is
then actually gone.

Neither can see it move. `__mocks__/react-native.js` stubs `Animated.timing` to a no-op, so no Jest
test in this repo has ever watched one of these variants advance by a frame; jsdom computes no
layout, so the countdown line — whose entire behaviour is a painted width shrinking — has no
observable width there; and `transformOrigin` is a react-native-web passthrough, so if RNW stopped
forwarding it the line would silently start collapsing towards its own middle with every Jest
assertion still green.

So this harness drives the real `useUndoActionBarMotion` on a real banner node and reads what the
browser painted: the computed transform matrix decomposed into travel, scale and rotation per frame,
and the countdown's transformed bounding box. It forces each variant in turn by patching
`Math.random` — which exercises the real picker, including the no-repeat rule, since the fraction has
to be computed against the reduced pool.

`--reduce-motion` asserts the **inverted** contract: no transform at all, no countdown line, and an
instant unmount. CLAUDE.md records a harness that asserted the animated expectations under reduced
motion and therefore reported the correct behaviour as a failure; this one does not repeat that.

### `at2507/` — a cleared goal's section must leave gracefully, not pop

When the last task a goal had for today is completed, the goal block used to be deleted between two
frames. It now fades over 1180ms while its height closes from 380ms to 1400ms, pulling the content
below it up rather than teleporting it.

Deliberately the quietest of the four completion effects: no flourish, no colour, no particles. The
app already congratulates the user twice within a second at that moment (the task row's green sweep,
and — if the project is also cleared — the project line's four-stage sweep and disintegration), so
the goal tier is the one that REMOVES a jarring frame rather than adding a happy one.

Jest can see none of it. `__mocks__/react-native.js` stubs `Animated.timing` to a no-op `{start}`,
so nothing advances, and jsdom computes no layout — which matters twice here, because the collapse
animates a MEASURED height and an unmeasured section deliberately falls back to fading only. Every
unit assertion can be green while the section still pops.

So this harness drives the REAL `useGoalSectionExit` and `useGoalSectionExitMotion`, triggered by
the REAL `publishGoalTaskCompletion` — the same call `TaskPresentation` makes — and reads painted
geometry: the section's transformed bounding box and computed opacity, frame by frame.

The check it exists for is not on the section at all. A pop is jarring because the content
underneath TELEPORTS, so the board renders a sibling block below the goal and asserts its `top`
moves continuously (largest single step well under the section's own height). A version that
collapsed correctly but let the list jump would pass every other check here.

Three of the cases are about NOT animating, because a goal block disappears for several reasons and
only one of them is finished work:

- a cleared goal that is still active today does not leave at all — it comes back as an `EmptyGoal`
  under the same key, so it must be left alone;
- a section whose last task was moved or deleted rather than completed leaves instantly, exactly as
  it always did;
- finishing one of two tasks starts nothing.

`--reduce-motion` asserts the **inverted** contract: the hold is not taken and the section is
dropped instantly. Holding it anyway would strand a block on the board for 1.4s doing nothing —
a worse bug than the pop.

### `at2511/` — a newly arrived comment must ROLL in, without moving the card

When a comment lands in the assistant line's "Last comment" slot, the card used to swap its text
silently — indistinguishable from a re-render — so the moment the assistant answers, the payoff of
the whole line, had no shape at all. It now plays a **ticker roll**: the comment that was on screen
travels up and out of the card while the new one comes in from below, like a departure board.

The harness drives the REAL `LastAssistantComment` through the REAL `useLastCommentArrivalMotion`
and samples painted geometry across the run, checking each beat where it is visible rather than
where its `Animated.Value` is:

0. **NO FLASH** — the first painted frame is the START of the roll, never the finished state
1. **ROLL** — both rows travel one full card height, and the row leaving is the OLD comment
2. **CLIP** — neither row is ever painted outside the card
3. **POP** — the unread badge grows to full size, stays pinned to the card's corner, is never clipped
4. **REST** — the new comment settles exactly where the old one was and the outgoing row unmounts

Neither jest suite can answer any of it: `__mocks__/react-native.js` stubs `Animated.timing` with a
no-op, and jsdom computes no layout — so `onLayout` never fires, the roll distance falls back to a
constant, and `overflow: hidden` clips nothing because nothing has a box.

Four checks carry most of the value:

- **The card's height is constant across every frame**, including the resting ones. That fixed
  `LAST_COMMENT_PREVIEW_HEIGHT` is what stops the assistant line reflowing (AT-2344/AT-2504), so the
  roll is clipped by a viewport that fills the card rather than by resizing anything.
- **The two rows stay exactly one card apart** for the whole roll, so no band of empty card is ever
  visible between them. That is what one shared `Animated.Value` buys, and painted pixels are the
  only place it is observable.
- **The row rolling away is the old comment and the row rolling in is the new one**, read from the
  rendered text. No positional check can prove this — a roll that animated the same text twice
  would pass every one of them.
- **The first painted frame is the start of the roll.** This is the check that found the one real
  defect: the animation's values were reset in a _passive_ effect, which runs after paint, so frame
  0 of every arrival painted the FINISHED state (`outgoing y: -90`) and only frame 1 jumped back to
  the start (`-0.06`). The answer appeared, then visibly fell back down to roll in again. Fixed by
  moving the reset into a `useLayoutEffect` — the same reason AT-2418 claims its celebration marker
  in one.

Also pinned: the clip is INSIDE the card, not on it, and the unread badge lives outside the clip —
it sits at `top/right: -5`, so clipping the card would cut its corner off. The badge is animated
through its own `style` prop rather than a wrapper, because a react-native-web `View` is
`position: relative` by default and a wrapper would silently re-anchor it to a zero-sized box.

`--reduce-motion` asserts the **inverted** contract: the new comment is shown immediately, with no
outgoing row mounted at all, no travel and no pop. Nothing is lost — "this is new" is carried by the
unread badge, which is static. `--compact` runs the same roll against the 24px collapsed chip.

```bash
node browser-tests/at2511/run.js
node browser-tests/at2511/run.js --reduce-motion
node browser-tests/at2511/run.js --compact
```

### `at2518/` — the browser tools against a real Chromium

The only place Playwright is actually executed for the `browser_*` assistant tools. Unlike the other
cases here it does not build the web app: it starts the **real worker process**
(`functions/Assistant/browser-worker/server.js`) against a real Chromium and drives the **real**
`executeBrowserTool` against a fixture site, so policy, worker, allowlist, approvals, evidence, audit
and billing are all the shipped code.

```bash
npx playwright install chromium      # into PLAYWRIGHT_HOME, default /home/user/repro
node browser-tests/at2518/run.js
```

The fixture is served on loopback but reached under a public-looking NAME
(`--host-resolver-rules=MAP tickets.example 127.0.0.1:<port>`, passed to the worker as
`BROWSER_WORKER_HOST_RESOLVER_RULES`). That is required rather than convenient: the allowlist refuses
IP literals and private hosts by design, so a fixture reachable only as an address could not be
allowlisted and the test would be exercising a bypass instead of the product.

Checks navigate, inspect, type + submit (the GET-search carve-out), wait, screenshot (real PNG
bytes), the approval pause on a booking button, approve → resume, a denial sticking for the run, an
off-allowlist host, a redirect off the allowlist blocked inside the worker, the audit trail and the
Gold charges.

It also runs a **second project in `all_public` mode** against the same worker, which is the only
place the "all public websites" promise is actually tested end to end: an unlisted public host opens,
the very same host stays refused in the selected-sites project, the denylist still wins, and
localhost / a private range / an IP literal / the cloud metadata endpoint / a single-label host / a
`file:` URL all stay refused — including as **redirect targets**, and including a chain that goes
through an internal host and back out to a permitted one. 51 checks; exit code 0 = pass.

### `at2588/` — Project Detail property-row alignment

Renders the real `IntegrationsLinkProperty` and measures its Flexbox geometry in Chromium at the
reported 1993×1280 desktop viewport, a responsive 1024×768 desktop viewport and a 390×844 mobile
viewport. It verifies one 56px row, a shared vertical center, right-aligned link placement, contained
children and 11px regular link typography.

```bash
node browser-tests/at2588/run.js
```

### `at2594/` — responsive Global Search popup

Renders the real `GlobalSearchModal` in Chromium and measures the popup, filters,
search field, results region, and five-tab strip. It covers a 390×844 phone, a
320×568 narrow phone, and a 568×320 landscape phone, asserting that the search
sheet uses the available height without clipping or horizontal page overflow.
The desktop case pins the existing centered 640×512 card.

```bash
node browser-tests/at2594/run.js
```

### `rage-mode/` — the rage-mode raid over a real page

Runs the REAL three.js raid (`components/RageMode/raidArena.js`) over a stand-in page wrapped in
a `#root` like the app's, in Chromium (SwiftShader WebGL). The default run asserts that Anna takes
off and mission 1 starts; that the task rows on screen (found by their real `task_body_…` ids)
become targets and the auto-firing main gun knocks them off; that `#root` slides down while
generated ground is drawn above it (a pixel read from the canvas in the frame it was rendered);
that the first wave arrives; that no click or key reaches the page's own handlers; and that
leaving removes every layer, leaves the page DOM byte-identical and leaves no `style` attribute
on `#root`, `<html>` or `<body>`. `--touch` covers a 390×844 phone: relative drag steering
(real CDP touch events), the 💣 button and leaving through ✕. `--game` covers the boss built from
the open-task count, a mega bomb finishing it, the hangar (credits, buying a bomb, the Gold weapon
shop with a fake server, Escape closing the shop before the raid), launching mission 2, and a game
over that submits the score once and plays again on Enter. `--cast` flies every new enemy at once
with power-ups collected at lift-off (drones, spread), checks kills, combos and drops, and that an
empty inbox still gets its boss showing 0. `--bosses` fights each of the five bosses and leaves a
screenshot of each in `.build/`. It waits on the arena's own `data-*`
signals rather than fixed delays, because software WebGL slows the arena's clock. Screenshots land
in `rage-mode/.build/`; `--serve` just builds and serves the harness so you can play it.

```bash
node browser-tests/rage-mode/run.js [--touch | --game | --cast | --bosses] [--headed]
node browser-tests/rage-mode/run.js --serve
```

Jest's `components/RageMode/raidArena.test.js` drives the real arena lifecycle with a renderer
stub: take-off, the page transform and its exact restoration, keys kept from the app, bombs, boss →
hangar → mission 2, game over → play again, stale frames after an immediate stop, and resize.

### `at2660/` — opening the add-task popup a second time

Renders the real `AddTaskTag`, `RichCreateTaskModal`, `CustomTextInput3`, Quill,
Redux store and responsive popup shells. At desktop (1280px), phone (390px) and
narrow phone (320px) widths, it opens with two presses in one browser turn,
types a draft, closes, and repeats three times. It asserts one editor, balanced
popup/editor locks, and no browser errors. External network requests are blocked;
this fixture does not save tasks to Firebase.

Before AT-2660, the second phone-width open crashed with an undefined `classList`
in `CustomTextInput3`: the sheet's portal renderer survived closing, so the editor
mounted into a detached container before the new sheet attached it.

Run with Node 22, installed root and `web-bundler` dependencies, the repository's
`replacement_node_modules` copied into `node_modules`, and Playwright/Chromium:

```bash
node browser-tests/at2660/run.js
```

If Playwright is installed outside the repository, set `PLAYWRIGHT_MODULE` to its
module path and, when needed, `PLAYWRIGHT_BROWSERS_PATH` to its browser directory.
`--skip-build` reuses the previous harness bundle.

### `at2911/` — the assistant workspace bezel and the real floating "+"

Renders the real `FloatingAddTaskButton`, `AddTaskTag`, `AppPopover`/`BottomSheet`,
`RichCreateTaskModal` with its due-date, assignee, recurrence and project menus, the
global `LoadingData` spinner and the real Redux store inside the assistant shell's
workspace column. That column is AnnaShell's markup, with the same class names,
`anna.css` and `useWorkspaceViewportOwner`. The shell itself needs the chat transport
and is covered by `anna-workspace/`. Checked at 1600, 1440, 1373, 1100, 1024 and 900px:

- a 1px bezel in the chat card's line colour (`--anna-border`, AT-3065; it was a 6px
  gray frame) on all four sides fills the column from the divider to the window edge,
  with padding inside it on the left and right only;
- the measured workspace viewport equals the app box;
- the "+" sits 24px from the app's right and bottom edges, on the loader's baseline;
- the "working" bezel is blue, and its label is centred on the bottom edge, clear of
  the "+";
- every popup and menu stays inside the app, including while the window or the
  divider is resized.

Below a 640px app the popup becomes a bottom sheet. The sheet must end at the app edge
and leave the bottom bezel visible: its fixed 48px overdrag bleed used to paint over
it. An upward overdrag must still be backed. Chat-only, non-assistant and mobile
(760/390px) keep their previous layout with no bezel and no padding.

The run also prints, without asserting it, where the create-task popup opens the
second time. That popup lands lower than on the first open, the same way on master
and outside assistant mode.

```bash
node browser-tests/at2911/run.js
```

### `at3318/` — iPhone Duo portrait: the top bar in the status strip

The Duo's inner display in portrait (669×951) has the status bar as an 84px strip across the top.
Mounts the real `TopBarContainer` → `TopBarMobile` (as in AnnaShell's phone
layout) and the real `MainSectionTabsHeader` below a drawn stand-in for the iOS clock and
ring, emulating `env(safe-area-inset-*)` through the probe. Asserts the row sits in the strip and
before the clock, 44px targets without overlap, the old row gone, the section card still there,
taps (search, Home, ⋯ panel below the button), in light and dark and outside AnnaShell; and
that a plain iPhone, the outer display, inner landscape and desktop are unchanged. Synthetic data,
no network. `SCREENSHOTS=1` writes PNGs; `--before` takes screenshots without assertions (for
master).

```bash
node browser-tests/at3318/run.js
node browser-tests/at3318/run.js --webkit
```

### `section-tabs/` — every root tab label fits on a phone

Renders the real `MainSectionTabsHeader` at the widths the app gives it on 320–419 px phones (a
project's navigation is 48 px narrower than the viewport, All projects 32 px) in German, Spanish
and English, with the app's own Roboto, and fails when any label is cut off. "Artefakte" /
"Artefactos" took the Chats slot and are the longest labels, which is why the row has a second,
13 px tier below `TIGHT_TABS_BREAKPOINT` (360 px). jsdom has no text metrics, so the jest suite can
only pin the styles this measurement was taken with. Run before changing the tabs, their labels or
a translation of one: `node browser-tests/section-tabs/run.js`.

### `artifacts/` — an HTML artifact runs, and can do nothing else

Project artifacts (`functions/Artifacts/`, `ARTIFACTS_PLAN.md`) are served by `serveArtifact` from
an origin that is not the app's, with a CSP sandbox, and framed by `ArtifactPreview` with an
iframe sandbox. Both omit `allow-same-origin` and `allow-top-navigation`. The guarantee lives
entirely in how a browser applies origins and sandboxes, so it is only observable here.

The harness runs the REAL `serveArtifact` handler (in-memory Firestore and Storage doubles) on
`127.0.0.1` and a stand-in app page on `localhost` that holds a session in `localStorage`, a
cookie and IndexedDB, and frames a two-file artifact with the sandbox string read straight out of
`ArtifactPreview.js`. The artifact's script is loaded by a relative path (so the bundle case is
covered) and tries to read the parent document, the app's session and cookies, its own storage,
cookies and IndexedDB, and finally to navigate the app away. A second artifact is opened on its
own, as "Open full screen" does, where only the CSP header protects it.

It needs no build. Mutation-checked: adding `allow-same-origin` to the frame and dropping the CSP
header fails 8 of the 19 checks (the artifact gets a real origin with storage of its own), while
the app's session stays unreadable even then — the separate origin and the sandbox are two
independent layers.

```bash
node browser-tests/artifacts/run.js
```

### `at3037/` — the queued note in the task comment popup has a line of its own

Renders the real `CommentsList` → `Comment` → `MessageSendStatus` inside a popup card
(`data-ad-popup`, as the popover sets it) in light and dark mode at 720 px (the reported popup),
432 px and 320 px, with the German strings of the screenshot. Only the translation service, the
assistant avatar and the Firestore author lookup are stubbed. The author row of a comment is a
fixed 24 px; the queued note ("In der Warteschlange …", Jetzt senden / Entfernen) used to sit
inside it, cut the name and time to "Karsten …" / "5 minute…" and ran over the comment text. It
checks that the note sits between the header and the text, overlaps and overflows nothing, has its
own surface, keeps both actions visible and unfaded, and that the author name and time are whole;
a pending/failed sync status stays inline. Against the code before the fix 24 of 78 checks fail.

```bash
node browser-tests/at3037/run.js
```

### `at3044/` — Gold sits top left in the mobile header

Mounts the real `TopBarContainer` → `TopBarMobile` → `GoldArea` / `HomeButton` /
`MobileNotificationArea` at 320-768 px with balances 0, 1,234, 123,456 and 123,456,789, with the ⋮
row closed and open. It checks that exactly one Gold pill is shown and that it is in the top row,
that it overlaps neither the centred Home button nor the right-hand icons, stays in the viewport,
does not make the document scroll sideways, and that balances up to 123,456 are never truncated
from 360 px up. Against the code before the fix 88 checks fail (no Gold in the top row on phones).
`SCREENSHOTS=1` writes header PNGs into `.build/`.

```bash
node browser-tests/at3044/run.js
```

### `at3100/` — search in the assistant switch popup

Mounts the real `AssistantSwitchControl` → `AppPopover` → `AssistantSwitchModal` with the
screenshot's eleven assistants in four projects, at 1280 px (popover) and 390 px (bottom sheet).
It checks that the field is labelled and not autofocused, that the field does not move while the
list scrolls to the bottom, case-insensitive filtering with empty groups hidden, the empty state,
the clear button, Escape clearing the query, Enter picking the first match, and that a click on a
filtered row selects exactly that row.

```bash
node browser-tests/at3100/run.js
```

### `at3140/` — deleting the text line under an image keeps the image

Mounts the real `CustomTextInput3` with the chat composer's formats and the REAL
`customImageFormat` / `videoFormat` blots, drops a real image (or video) file on the editor and
types below it. Shift+Home then Backspace / Delete / typing must remove only that text, and Home
must put the caret after the image; extending past the line start (Shift+Left), Shift+Up, and
Backspace at the start of the text line must still delete the image. It also checks that the media
embed adds no empty line above or below the picture. `--unfixed` turns the AT-3140 CSS rule off
in the page and expects the five defect cases to reproduce.

```bash
node browser-tests/at3140/run.js
```

### `at3142/` — "Plan my day" review, postpone check, apply and undo

The real `DailyPlanEntry` → `DailyPlanModal` → Today pill chain with real translations, against
synthetic tasks; only the store, the project helper and the callable wrapper are faked
(`dailyPlanBackend.js`), and every request leaving 127.0.0.1 fails the run. Asserts in the DOM that
project subtotals add up to the cross-project capacity, rows are Must → Should → Could per project,
the postpone check is destination-first with Someday unticked and reconciles, Apply sends one
consistent payload and leaves Today unfiltered, the button opens the dialog again on a planned day, the overload and
missing-calendar states, and no horizontal overflow at 390 px. AT-3359: the dialog opens on the postpone step and only a
click leads to the priorities, with a slow, empty or failed read (every step shown is recorded, so a flash fails), and
after a reset and a confirmation without Must and Should it opens empty again. `--screenshots` writes PNGs to
`at3142/.build/screenshots/`.

### `at3208/` — Calendar, Messages and Regular tasks chips in the task filters

The real `TaskFiltersLine` and `taskPriorityFilterHelper` with real (German) translations against
synthetic days; the list under the chips runs the same type → priority chain as `filterOpTasks`.
Only the store, the `openTasks` section constants, the VM-session watcher, the Auto-postpone popup
and the project helper are faked, and every request leaving 127.0.0.1 fails the run. Asserts that
a type chip appears only when the displayed day has that type, each type and both types switch on
and back off, priority and type chips combine with AND while the type chips keep their unfiltered
counts, "Alle" clears both, a day switch drops a selected type the new day does not have (and keeps
one it has), days with one or neither type, and no page overflow at 390 px. The follow-up adds the
"Normale Aufgaben" chip: alone, in OR combinations with the other types, AND with priorities, days
without regular tasks or with only regular tasks, the "All projects" view (`?allProjects`, two
projects) and the English labels. `--screenshots` writes PNGs to `at3208/.build/screenshots/`.

```bash
node browser-tests/at3208/run.js --screenshots
```

### `at3216/` — a calendar task is Done only after an answer

Extends the `at3204/` harness (real task rows, real `MeetingReviewHost`, the real task-detail
`StatusPickerStepItem`; fake task writes and meeting review backend with failure injection via
`window.__failSaves` / `window.__failCompletions`). Checks the four answers (three ratings plus
"Meeting didn't happen", keys 1–4: saved first, then completed once), that Escape / × / "Later" /
a click outside / a backdrop tap leave the task open and record nothing, a failed save (popup
stays with the error, retry completes), a failed completion (answer taken back), a former
"skipped", direct completion of ordinary / answered / other / all-day rows, and the detail-view
"Done" opening the meeting dialog. German (`?lang=de`) and mobile screenshots go to
`at3216/.build/*.png`. `at3204/run.js` was updated to the AT-3216 behaviour.

```bash
node browser-tests/at3216/run.js
```

### `at3217/` — goal header chips, General tasks header, task titles beside the checkbox

Real `ProjectSection` / `TaskHierarchyGroup` / `GoalItemPresentation` / `GeneralTasksHeader` /
`TaskItem` at 360, 466 (the reported column), a 570 px row (`dark-586-email`, dark mode) and 900 px,
plus a live resize. Rows: calendar, reminder, priority, ordinary (long title with inline links and
an ID badge, long plain title with estimate and ID badges, short title), Gmail "Email" badge, and
combinations (VM status, VM + priority, calendar + priority, priority + Email + reminder, VM +
calendar + priority + transcription, inbox-summary envelope, short calendar + priority).

Asserts goal chips stay inside the header, the General tasks header has no empty progress box,
trailing badges do not cover words, and for EVERY task row one rule (follow-up 3): the leading chips
are the title row's first items, the first title item sits beside the checkbox (no phantom first
line), the first word follows the last chip when it fits, every wrapped line starts at the first
chip's left edge (the first word's without chips), chip slots are one title line tall, and the
three-line box never cuts a line in half. Chips are found without the `data-title-leading-chip`
marker, so `AT3217_REPORT_ONLY=1` against older code reports their hanging indent. On the
`dark-586-email` page it also clicks the Email badge (opens the mail; `window.open` stubbed), the
time badge (opens the event) and the priority chip (opens the picker), none entering edit mode.

**Layout harnesses must load the app template's CSS reset.** `web-bundler/index.html` sets
`* { flex-basis: auto !important; }`; a harness page without it lays out `flexBasis` /
`flex: 1` differently from production. The first version of this case missed it and passed while
production showed the phantom line. `run.js` copies the template's universal-selector rules
(`APP_RESET_CSS`); do the same in new layout cases.

```bash
node browser-tests/at3217/run.js     # AT3217_REPORT_ONLY=1 to print findings without failing
```

### `at3235/` — the "General tasks" header as a section label

Real `ProjectSection` + `ProjectHeader`, a 0% goal (`GoalItemPresentation`) with its `NewTaskSection`,
and the General tasks group (`SwipeableGeneralTasksHeader`, `NewTaskSection`, `TaskItem`s) in All
projects, a selected project and the `embedded` (no card) context, at 360/466/860/1200 px, light and
dark, de and en. `?variant=a|b|c` renders the design mockups (label + divider, tinted band with the
project name, the pre-AT-3217 row copied from git) in the same slot; `real` is the app's header.
For `real` it asserts: the label text (project name only when embedded), no progress box or frame
of its own, a divider, at most 40px, label on the add-task icon / checkbox column, add-task line
directly below, one line, no overflow, and a swipe opens the postpone popup for the group.

```bash
node browser-tests/at3235/run.js   # AT3235_VARIANTS=real,a,b,c AT3235_REPORT_ONLY=1 for the options
```

### `at3219/` — sections inline in the "Anna on top" card, the rest under More

Real `MainSectionTabsHeader` ('sectionsTop') with its `SectionInlineGroup`, `AppPopover` and
section picker, beside a fixed-size stand-in for the Open / Done toggle, at 1100, 720 and 560 px
(desktop row; the phone's tabs are `at3447`), in de/en/es, dark and light, with Tasks and with
Wiki selected. Per layout: the inline options are the leading ones in order, none cut or
overlapping, More exactly when something overflows, no further option would fit (from the measured
widths), the selection is marked inline or on More with its name, the group stays left of the
toggle and the toggle keeps its size. Then a
host resize and an en→de switch on the same mount, the keyboard (Tab, Enter, Space, menu focus,
Up/Down, Escape, shortcut 7) and the phone bottom sheet. The page loads the app's
`flex-basis: auto !important` reset. Replaces `at3123` / `at3155` (the old name-and-arrow title).

```bash
node browser-tests/at3219/run.js [screenshotDir]
```

### `at3312/` — the "Anna on top" card outlined in the selected option's fill

Real `MainSectionTabsHeader` ('sectionsTop') beside a fixed-size Followed / All stand-in, at 1100 px
(desktop; the phone has no card since AT-3447), light and dark, in All projects and in a yellow, red and default
project. Asserts that all four sides of the card's border compute to exactly the selected option's
(or More's) background colour, carry the identical colour token in their DOM style (e.g.
`var(--ad-Grey200)` on both) and are 3px solid; then switches All projects → yellow → red →
default → All projects → red on one mount and checks again each time, and the four contexts give
four colours. With `--baseline` it also compares the card, group, option, toggle and frame boxes
with a geometry dump taken on the base branch (`--dump`), which must be identical.

```bash
node browser-tests/at3312/run.js [screenshotDir] [--dump file] [--baseline file]
```

### `at3447/` — the phone's icon tabs and the text filter below them

Real `RootSectionNavigation` with every section's own toggle on the real store, below a stand-in for
the All projects line, at 288 to 398 px in de/en/es, light and dark. Per section: one row inside the
line's width, tabs at least 40x40, only the current section named and never cut, accessible names, no
card, and the filter as a left-aligned line of named options. Then the height, taps on a tab, a filter
option and a section out of the "…" sheet, a wide phone layout and the unchanged desktop card.

```bash
node browser-tests/at3447/run.js [screenshotDir]
```

### `at3251/` — live recording waveform on an iPhone-sized screen

Real `RambleButton` (gesture, phases, recording pill, hold overlay), `RecordingWaveform` and
`MeetingMicrophoneStatus` at 390×844 @3x with touch, light and dark, against a simulated recorder
(`fakeRambleRecorder.js`, synthetic speech/silence/unavailable levels from `level.js`); the rambler
backend, warm-up and store are inert stubs, and every non-local request is aborted. Asserts that
idle, "microphone opening", processing and the note banner's starting/stopping draw no waveform;
that the bars move with speech and lie flat in silence, with an unknown level and under reduced
motion; that the hold overlay still appears; and that the pill stays inside a 390px screen.
`AT3251_VIDEO=1` also records short webm clips of the motion.

### `at3281/` — "Anna on top" is the only navigation

Real `LoggedUserSidebarBody` (inside the `AnnaSidebarModeContext` AnnaShell provides) and the real
Settings → Customizations screen on the real redux store, for an account with no stored
`sidebarNavigationMode`, with the retired `'simple'` / `'advanced'`, with `'sectionsTop'` and with an
invalid value, plus the anonymous shared-link viewer, in de and en. Every account gets the Anna button
and the project settings row; the anonymous viewer keeps the simple sidebar; Settings has no
"Sidebar navigation" row. `initFirebase()` runs with the placeholder env and every request that
leaves the harness server is aborted. On master the same run fails 18 of its 34 checks.

### `at3307/` — no "active assistant" bar in the fullscreen chat

Real topic-chat and task-chat detail-view headers (`ChatsView/ChatDV/Header`,
`TaskDetailedView/Header/Header`, plus the DV tab bar) above real `MessageItem`s on the real redux
store, desktop/tablet/mobile, light and dark, with synthetic messages (one of them asks about "the
active assistant"). Only the author lookup is stubbed (`at3236/setup.js`) and every non-local
request is aborted. In fullscreen it asserts that the header shows no assistant name or Gold and
nothing under the title line, that every message renders with its author, and that the chrome
fullscreen drops stays below the enter/exit threshold gap of `chatScrollFullscreen.js` (read from
the source). `--no-assert --out <dir>` records the same screens from another checkout (the old
layout from master). On master the run fails on the first check.

```bash
node browser-tests/at3307/run.js [--skip-build] [--no-assert] [--out <dir>]
```

### `at3311/` — the whole project line of a list view selects its project

Renders the real `ProjectHeader` lines (All projects list, and the selected project's own line), each
wrapped in the real `ProjectPostponeSwipe`, in Chromium and WebKit. Mouse: the name, the empty middle,
the empty part left of ⋮ and the top padding select the project; touch (390px): the name and the empty
part select it. ⋮, the user name and clicks inside the open user picker keep their own behaviour, a
drag, a swipe and a shift-click do not select, the selected project's line stays inert outside its
name, and the line adds no tab stop. On master the same run fails 10 of its 39 checks (exactly the
empty-part cases).

### `at3323/` — the Notes canvas follows editing focus, not scroll

Renders the real note detailed view body (`Sections`: Header, NavigationBar, EditorToolbar,
NotesEditorView, Quill 2) with the real store next to a stand-in sidebar; only the note's local copy
and its collaboration socket are fakes (`fakes.js`, wired by `setup.js`), and `run.js` aborts every
request that is not to the local harness server. Desktop (1280px) uses the real mouse and keyboard;
the phone (390px, `isMobile`, `hasTouch`) uses Playwright taps and raw CDP `Input.dispatchTouchEvent`
swipes — CDP's `synthesizeScrollGesture` does not reach a react-native-web ScrollView headless.
Asserted on where the writing canvas starts, sampled every animation frame where flicker matters:
open and scroll while reading keep the full header; a click/tap into the text expands at once, even
at the top, with the caret where pressed; scrolling while editing (down and back to the top) keeps it;
bold / heading picker / colour picker / Ctrl+B / Alt+1 / Escape never flicker; leaving (sidebar click,
header press, editor blur as when the phone keyboard closes) restores the header with the scroll kept;
maximize/minimize/F11 override. `--shots <dir>` saves screenshots; `HARNESS_BROWSER=webkit` runs the
same cases in WebKit (no CDP there, so the phone canvas is scrolled programmatically instead of by swipe). Needs
`cp -R -f replacement_node_modules/* node_modules/`; Playwright can come from `PLAYWRIGHT_HOME`.
45/45 on the fix; the unfixed code fails 25 of the 45.

### `at3328/` — the task chat takes the compact header while its text field is in use

Renders the task detailed view's chat tab as `TaskDetailedView` composes it: the real task `Header`,
`NavigationBar` (hidden in the compact layout), workflow bar and `ChatBoard` with
`expandOnInputFocus` (and through it the real `ChatInput` / `CustomTextInput3` / Quill 2 and
`MessageItem`s), with the DV's `isFullscreen` state in the harness. Only data reads are replaced
(`setup.js`: a synthetic 30-message thread and the AT-3236 synthetic authors); `run.js` aborts every
request that is not to the local harness server. Desktop (1280px) uses the real mouse and keyboard,
the phone (390px, touch) Playwright taps and raw CDP touch swipes. Checks: open (with the desktop
auto-focus) keeps the full header; scroll-only behaviour is unchanged; click/tap and typing (not
`Tab`) into the field take the compact header at the bottom, keep focus, caret and draft, and do not
remount the composer; scrolling anywhere while focused keeps it; blur at the bottom and near it
restores the header with the thread still on the newest message, and the message next to the
composer does not move in any frame of either switch; blur mid-thread stays compact (scroll calls for
it) until scrolling back to the newest message. `--shots <dir>` saves screenshots;
`--expect-broken` runs with `expand=0` (the DV not opting in = before the change). 69/69 on the
fix; `expand=0` fails 13 of the 69 (every focus check, none of the scroll ones).

### `at3324/` — the inline task editor's action bar stays inside the editor

Renders the real add-task line (`NewTaskSection`) and a real existing task opened into `EditTask`,
with the responsive flags from `getResponsiveLayoutState`, and measures the action bar: every control
inside the bar, Save right-most and inside it, equal left/right inset, one aligned 55px row, buttons at
least 40x40 (32x40 only at 320px), regular spacing unchanged from 390px up and on desktop. The iPhone
Duo outer display (466px, 84px status column as body padding, dark mode) is checked with the keyboard
open (layout viewport 306px high, `app-keyboard-visible`) and closed. `--webkit` adds WebKit,
`--report-only` exits 0, the first argument is the screenshot directory. Every request other than the
local harness server is aborted. The unfixed code fails 23 of the 140 checks per engine (Duo outer display, 320, 360 and 375px).

### `at3336/` — the reload popup stays out of the iPhone Duo's status column

Renders the real `WorkspaceOverlayLayer visibleWhenWorkspaceHidden` → `ConfirmPopup` →
`NotificationModalMandatory` / `NotificationTimeout` (as `GlobalModalsContainerApp` composes them),
the real `useWorkspaceViewportOwner` publishing a hidden or visible Alldone pane, and the real
`ShellInsetPainter`. The chat, the pane content and the column capsules are stand-ins. The harness
runs 14 scenarios: Duo outer display portrait and both landscapes (column right 84/106, left 84) in
Assistant mode, the timeout card and dark mode, the inner display in Assistant and Both, App mode,
320px, a standard iPhone, a landscape cutout, and desktop. It checks that the card, the texts and
Refresh are inside the safe rectangle, that nothing overlaps a capsule or the "+", that no text is
clipped, that nothing scrolls horizontally and that no inset strip is painted in the card's colour.
It also checks that Refresh is the element hit at its centre and that a tap reaches the reload
(recorded, not performed). `--webkit` for WebKit; `--before` with `AT3336_BUILD_DIR` measures a
master build without asserting (master fails the three outer-portrait Assistant-mode cases at
74.5..391.5). Every non-local request is aborted.

### `at3337/` — the contact profile header shows the whole name

Renders the real `ContactDetailedView/Header` and `UserDetailedView/Header` (both use `UserTitle`)
in the frame `ContactDetailedView` gives them (16/56/104px side padding, the sidebar's width as a
stand-in, the desktop back button), with synthetic contacts: a long two-part name with a long job
title, an unbroken 49-letter word, a seven-word name and a short one. 26 cases: 320px, a standard
iPhone, the Duo's outer display (column right 84, landscape left 84 and right 106, dark mode), the
inner display with the sidebar expanded or collapsed beside the right column, the inner portrait
with the docked sidebar, tablet and desktop. It checks that every word of the name is inside the
title block and none is clipped, that the job title stays inside the row and never overlaps the
name, that avatar, type icon and every button are whole, on screen, reachable (a column capsule
that scrolls counts once scrolled to) and clear of the name, that nothing overflows sideways, and
that tapping the name opens the name editor. `--webkit` for WebKit; `--before` with
`AT3337_BUILD_DIR` takes master screenshots without asserting. Every non-local request is aborted.

### `at3341/` — an open note follows an `update_note` made over MCP

End to end: the real MCP server class behind HTTP, called with `tools/call` as the same user who has the
note open, and next to it the real `saveNoteContent` callable; the Auth, Firestore and Storage emulators (project
`demo-alldone-at3341`, so no real project can be reached); a real y-websocket server; and the real
`Sections` → `NotesEditorView` in Chromium fed by `Backend.watchNote`. One thing is added: the Storage emulator ignores
`ifGenerationMatch`, so `mcpServer.js` enforces it as Cloud Storage does. 12 scenarios: clean editor
(prepend and patch), unsaved typing plus an MCP edit (both stay, caret included), an autosave that
starts before the MCP edit, a save already in flight, ordinary autosaves (no extra download), focus
(a reader keeps the header, typing beside the note goes on), two people, a closed note, leaving the page right after typing, a note closed while its autosave hangs and before it
heard of the MCP edit (held on the wire, and held in the server between read and commit), and a note
closed while saving fails. `AT3341_NO_PRECONDITION=1` is the negative control: the commit scenario must
then fail. Needs Java for the emulators and
`functions/node_modules`. `harness.env` is passed through `HARNESS_ENV_FILE`, so a developer's `.env` is never used.
Child processes get a scrubbed environment. `--only <text>` runs one scenario, `--shots <dir>` takes
screenshots.

### `at3346/` — a sent message leaves the assistant composer's focus alone

The real `AnnaShell`, `AnnaConversation`, Quill composer and `utils/virtualKeyboard.js` on the
`anna-workspace` fixtures, at desktop (Both and chat only), an iPhone and the iPhone Duo (outer display
portrait and landscape on both sides, inner display with the chat alone and Both) with the status
column's insets. For Send (a tap on the touch screens) and Enter it checks that a focused field gets no
blur or focus event during the send and the delivery, that the keyboard stays open, that composer and
status column do not move, and that typing at once writes the next message. A field left before the send
(also with Space on the Send button) or during the delivery stays left with the keyboard closed. A held
microphone leaves the focus as it was (touch only in Chromium). An empty draft, Shift+Enter and an
offline Enter keep focus and draft. The keyboard is a stand-in (`visualViewport` shrinks while a field
has focus). `--webkit` for WebKit, `--only=<scenario>` for one screen, `--build=<dir>` for a bundle built
from another branch. Every non-local request is aborted.

### `at3373/` — an artifact card opens the artifact over the chat on a phone

The real AnnaShell (`anna-workspace` harness) on phones, light and dark, and in the 700px phone layout:
the card opens exactly its artifact, the artifact scrolls, and closing by ×, backdrop, Escape or the back
button leaves the same chat, scroll position and draft. The tap marks all updates of that artifact as
read and no other card; with a failing save the popup opens all the same. A deleted artifact, a task card and the desktop
are checked too. A second bundle opens the real comment popup on top of the real artifact popup.
`--expect-broken` shows the old behaviour on older code. No network.

```bash
node browser-tests/at3373/run.js [--skip-build] [--shots <dir>] [--expect-broken]
```

### `at3366/` — Chat and Both in the assistant's one dropdown

The real AnnaShell through the `anna-workspace` harness, on a desktop in English, German and Spanish,
light and dark: no button beside the dropdown, Chat and Both above the screens with the active view and
screen marked, both ways between Chat and Both (the chat focused, the screen kept), Escape, a low window,
and no Both in a window too narrow for it or on a phone. No network.

```bash
node browser-tests/at3366/run.js [screenshotDir] [--skip-build]
```

### `at3380/` — where clearing the last unread messages leads

The real AnnaShell, home bridge, last-unread redirect and redux actions on the `anna-workspace` harness,
with small stand-ins for the Chats and Tasks screens, on a desktop and a phone: the assistant alone
(`assistant` and no saved mode) or the task list visited last (`app`), from Alldone and from Both; nothing
moves while another project of All Projects is unread, and a late clear leaves a person who has opened the
assistant there. No network.

```bash
node browser-tests/at3380/run.js [screenshotDir] [--skip-build]
```

### `at3426/` — a click in the assistant alone never opens Both

The real AnnaShell, activity cards, task routes and artifact popup (AT-3373's harness), at 1440, 2560 and 1100px,
light and dark. A task card opens in a popup over the chat (centred, in front, Alldone's menus above it), the X,
Escape and a click beside it lead back to the draft, an artifact card opens its popup with nothing of the chat
over it, and only the round button opens Both, where the same card then opens beside the chat.

```bash
node browser-tests/at3426/run.js [screenshotDir] [--skip-build]
```

### `at3368/` — global search over the assistant

The real AnnaShell, top bars, modal host, search dialog and Alt+F on the `anna-workspace` harness with
synthetic hits, on two desktop widths, a phone and the Duo's outer size, light and dark: search opens and
closes over the chat without the shell showing the app for a single frame or the address changing, the
draft, caret and focus come back, results open over the chat (beside it in Both, in front on a phone), and the app keeps its own
search. No network.

```bash
node browser-tests/at3368/run.js [screenshotDir] [--skip-build] [--webkit]
```

### `at3360/` — the tap that opens the comment popup's one-row composer keeps the keyboard

The real comment popup (entry and data of `at3352`) on the Duo's displays, an iPhone SE and an
iPhone 390, with a simulated keyboard that follows the focus and the tap's mouse events arriving after
it. First tap, typing, sending, closing and reopening. `--webkit` for WebKit; `--before` only reports.
No network.

```bash
node browser-tests/at3360/run.js [--webkit] [--skip-build] [--shots <dir>]
```

### `at3356/` — the saved home mode, the Home button and the sidebar's assistant button

The real AnnaShell through the `anna-workspace` harness (`?homeMode=assistant|app` sets the mode saved
in the synthetic account, an empty value leaves it unset), on a desktop, a phone and the iPhone Duo's
displays, light and dark: one Home button and no view switch, the app starts in the set mode (the
assistant when none is set) whatever the device showed last, opening and leaving the chat saves nothing,
so Home leads back to the set mode from both sides, an opened link keeps its own view, and Both opens
from the dropdown only (not by a start, the sidebar's button or unfolding a phone). No network.

```bash
node browser-tests/at3356/run.js [screenshotDir] [--skip-build]
```

### `at3355/` — the project line sticks above the unread emails

The real `RootView` (sidebar, top bar, `MainViewsContainer` and its scroll container) on the Chats tab
with 44 synthetic unread emails in three projects, under the shell CSS of `web-bundler/index.html`.
Sizes: the Duo's inner display (the reported screenshot, light and dark), an iPhone, a tablet, two
desktop widths, and one selected project on three of them. It scrolls the whole page in 90px steps and
checks that the current project's line is at the top with both bulk buttons hit at their centre, that no
line covers the top bar, the chat filters or another line, and that only the main view scrolls. It then
presses Archive, Mark as read and the menu halfway down the list, and Archive with a tag filter on. The
mailbox and read-state modules are recording stand-ins: exactly the emails of that project must arrive.
On the "All" filter the line must not stick. `--webkit` for WebKit; `--before` uses `.build-before`,
built with the old `components/` checked out (there the sticky checks must fail). Every non-local
request is aborted. Not covered: the assistant workspace's own top strip and a real device.

### `at3218/` — note microphone transcript reaches the note; toolbar under the recording banner

The real note screen (`NoteEditorContainer` → `NotesEditorView` → `EditorToolbar`, banner, recorder
hook, AudioWorklet capture, IndexedDB queue, Quill/Yjs) with a generated 440Hz tone. Faked:
Backend/Firestore (`fakeBackend.js`: simulated `transcribeMeetingAudio`, note upload kept in
localStorage) and the collaboration websocket. The page includes `web-bundler/index.html`'s
`flex-basis: auto !important` reset; without it the toolbar never gets squeezed. Checks: toolbar
and recording controls visible and hit-testable with and without banner in eight layouts (desktop,
fullscreen, 900px, "Both" at 760/520/440px, phones 390/320); record → stop → transcript once;
service outage with manual and automatic retry; failed note save with manual retry; offline take
recovered after reload; one provider call per chunk. `--screenshots <dir>` writes the review images.
Fails on the unfixed code (`desktop with banner: toolbar overlaps the editor`).

```bash
NODE_PATH=/tmp/pw/node_modules node browser-tests/at3218/run.js [--screenshots /tmp/at3218]
```

### `at3384/` — Reload on the iOS update card never ends on the crash page

The green update card, `deleteCacheAndRefresh`, the OTA updater, the error boundary and `InitLoadView`
with the real Firebase SDK and its IndexedDB cache; the native updater plugin and the account are fakes,
and every non-local request is aborted. `terminate()` takes 2.5s, so the deferred startup listeners
mount while Firestore is shutting down. Checks: update notice instead of the crash page and one journal
entry; a quiet switch is unchanged; a real defect during and without a switch still shows the crash page.
`--webkit` for WebKit; `--before` only records what an unfixed build shows.

```bash
NODE_PATH=/tmp/pw/node_modules node browser-tests/at3384/run.js [--webkit]
```

### `at3391/` — "Latest messages" reaches the end while the log still coasts

The real `AnnaShell`, `AnnaConversation` and `utils/virtualKeyboard.js` (the `at3346` harness) on an
iPhone-sized touch viewport with the keyboard closed and open, and on desktop. The pill is pressed with the
log at rest, with momentum going on from the jump or along its own path, and with a single position
reported 10px back; each ends at the newest message. A reader who scrolls away during the jump keeps their
place. The iOS momentum (a script writing `scrollTop` between frames) and the keyboard are simulated.
`--webkit` for WebKit, `--build=<dir> --report` for the results of a bundle from another branch.

```bash
PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright node browser-tests/at3391/run.js [--webkit]
```

### `at3436/` — the project selector and "All projects" start at the left of their line

The real `ProjectHeader` with the section card, for a short, a normal and a very long project name on lines
of 304 to 860px, in Chromium and WebKit: the dot sits at the left padding, nothing overlaps, the name is
cut only when no room is left, the actions keep their place, and the project picker, person picker,
workflow button and ⋮ work. Then the real `AllProjectsLine` as Notes, Chats and the task boards mount it, in
German, English and Spanish: the avatar sits at the left padding, the title is cut only without room, and
the project picker, the actions of each view and the grouping in the ⋯ menu (AT-3439: both directions, the
check, the stored preference, on the Open, Workflow and Done boards) work (backend calls are recorded, not
sent; the time to work and the plan are the fakes of `at3315/`). `--before` only prints the figures (for a build of older code). No network.

```bash
node browser-tests/at3436/run.js [screenshotDir] [--skip-build] [--before]
```

### `at3427/` — live dictation text inside the input

Real `CustomTextInput3` with Quill, its CSS, `RambleButton` and the hold overlay; the recorder is
simulated and the page feeds it words. For a task field, a single-line field and both assistant
composers, light and dark, asserts that the words replace the placeholder, continue an existing draft on
the same line, let the field grow, never enter the content or the undo history, disappear on Escape, stay
until the cleaned text arrives and are replaced by it without a jump; and that a press-and-hold shows
them in the overlay card, clear of the ring. Screenshots land in `at3427/.build-shots/`.

```bash
node browser-tests/at3427/run.js [--skip-build]
```

### `at3448/` — the flat list on the task board and in the goals view

Real project strips, goal rows and task rows, and the real `MilestonesListByProject` fed through the store,
on 320 to 1100px, light and dark. Asserts that nothing runs past the edge, the strip has its height and
stays at the top while its rows scroll, all titles start at one edge beside their checkbox, long titles are
cut after two lines (one on desktop) also when the fonts load late, the info line is plain text in its place,
and only the focused task has the bar. Screenshots land in `at3448/.build/` (or `$AT3448_SHOTS`). No network.

```bash
node browser-tests/at3448/run.js
```
