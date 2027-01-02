# Redux state management and client performance

Moved out of the root `CLAUDE.md` (2026-11-09); the index there says when to read this file.

## State Management

Redux store in `redux/store.js` (~116k lines) with actions in `redux/actions.js` (~63k lines). Uses `@manaflair/redux-batch` for batched updates.

Since migration Stage 6: **redux 5 + react-redux 9**. The app is hooks-only — there are
no `connect()` call sites, just `useSelector`/`useDispatch`/`shallowEqual`/`useStore` —
so react-redux's class-era API surface is irrelevant here. `@manaflair/redux-batch` is
unmaintained and declares `peer: {redux: "*"}`; it was verified working against redux 5
(array and nested-array dispatch still coalesce to one subscriber notification), but it
is the thing to check first on any future redux bump, since nothing upstream will.
**The app stays on React 18.3.1 deliberately** — see `FRONTEND_MIGRATION_PLAN.md`
Stage 6 for why React 19 was measured and declined (13 live quill blots would have to
move from synchronous `ReactDOM.render` to asynchronous `createRoot`). Do not introduce
new `ReactDOM.render`, `unmountComponentAtNode`, or `findDOMNode` call sites regardless;
they are all React 19 removals and every one added now is future migration cost.

**Never subscribe an all-projects view to a whole `xByProject` map (AT-2336).** Nearly
every per-project slice in the store is a plain object that the reducer replaces
wholesale (`{ ...state.boardMilestonesByProject }`), so writing **one** project's slice
changes the identity of the map holding **all** of them. A component that selects the map
therefore re-renders on every per-project write, and the all-projects views fan out one
Firestore watcher **per project** — so the writes arrive in proportion to the project
count and the settle cost is O(projects²). This is not theoretical at dogfooding scale:
the reporting account has **78 active projects** (64 of them guides), and "All projects –
Goals" settled with a measured **12,168** renders of `MilestonesListByProject` versus 233
after the fix. Note the data was never the problem — those 78 `watchAllGoals` listeners
return only ~363 documents / ~1.4 MB in total; it is pure render amplification. The
pattern that fixes it, in `components/GoalsView/goalsBoardSelectors.js`: the parent
selects a **flat map of primitives** carrying only what it needs for ordering and
`canShowProject` (a `"<date>|<id>"` string, because objects allocate a fresh identity on
every selector run and defeat `shallowEqual`), compares it with `shallowEqual`, and the
per-project child reads its own slice with `useSelector(state => state.x[projectId])` and
is wrapped in `React.memo`. The memo only pays off if the callbacks the parent passes down
are `useCallback`-stable, which is why `GoalsView`'s dismissible handlers are.

Two related traps in the same view, both worth copying elsewhere. A per-project effect
whose **cleanup nulls the slices it is about to rewrite** turns every snapshot into a
redundant write pair and defeats any equality guard — clearing belongs in an
unmount/user-change effect, not in the recompute's cleanup. And an equality guard over
recomputed redux slices should compare **element references**, not deep values:
`mapGoalData`/`mapMilestoneData` rebuild every object per snapshot, so reference
comparison can never swallow real data while still catching the recomputes triggered by
mount, tab switches and unrelated store churn. Pinned by
`components/GoalsView/GoalsViewAllProjectsPerformance.test.js`,
`goalsBoardWrites.test.js` and `goalsBoardSelectors.test.js`.

**A task row renders only for what concerns it (AT-3457).** Until then every small action (an editor or popup
opening, a write to the user document, a new focus task) rendered all rows of the board: with 120 tasks at
4x CPU throttling 330–390 ms, now 15–100 ms. `ParentTaskContainer` is a `memo`; what keeps that working:

- A row selects an answer about itself (`state.lastTaskAddedId === task.id`), never the raw value, and never
  the whole `loggedUser`. A value that only a handler needs is read there with `store.getState()`.
- No new object or array as a prop or selector result: `NO_SUBTASKS` / `NO_OKRS` in `Utils/emptyLists.js`
  instead of `|| []`.
- `'Store logged user'` keeps the reference of every user field that is equal to before.
- Rows look up people, workflows, assistants and guide rights in the store WITHOUT subscribing
  (`TasksHelper.getTaskOwner` and others). `taskRowProjectData.js` renders them when something they show has
  changed. A new lookup of that kind in a row must be added there, or the row goes stale.
- `RowSwipeable` subscribes to `activeEditMode` itself, so the row's content is left alone.

Pinned by `taskRowRenders.test.js`, `taskRowProjectData.test.js`, `RowSwipeable.test.js` and `store.test.js`.

**Known remaining cost in the Goals board, not yet fixed:** `MilestoneStatistics` opens a
live `items/{projectId}/tasks` listener per milestone header to render one
`N Tasks · N Story Points` line, and the "Someday"/backlog header passes a milestone
timestamp of **year 5000**, so its window is effectively unbounded. On the reporting
account's main project that single line streams **1,165 task documents / ~5.7 MB**. It is
always mounted in the single-project Goals view. Fixing it means either sharing one
per-project task listener across milestone buckets or making the stats lazy — not a
cosmetic change, so it was left out of AT-2336.

**An open inline "Add new task" editor dies with its parent (AT-3010).** Its open state is
component-local (`DismissibleItem.visibleModal`), its draft is in Redux (`tmpInputTextTask`), so
when the task board replaces the composer's PARENT the editor closes and the keyboard drops while
the draft silently survives — reported on Android, typing in an empty project right after a
sidebar project switch. `utils/editingGuard.js` (`useIsUserEditing`) freezes the known
restructures (missing-dates composer in `OpenTasksByProject`, empty-list composer and grouping in
`MainSection`, the fallback ghosts in `OpenTasksByDate`), but the board renders today's general
composer in more than one parent and not every switch can be frozen — the date-section list in
`OpenTasksByProject` is read straight from the store, so its children cannot be held once their
data is gone. `inlineAddTaskReopen.js` is the safety net: `OpenTasksByProject` provides one
`InlineAddTaskReopenScope` per board; a `NewTaskSection` that unmounts while open records its line
(project, day, goal), and the next composer for that line on the same board reopens itself
(`EditTask` restores the draft and focuses). It is scoped to the board instance, not to time —
leaving the board drops it. When adding a new place that renders `NewTaskSection`, keep it inside
the board's scope. Pinned by `InlineAddTaskReopen.test.js` and `OpenTasksByDate.test.js`.

**Calendar section collapses to its first 3 tasks (AT-3027).** (Messages had the same until AT-3301 made email tasks main-list rows; they now follow the main list's show-more budget.) Each section of
each day has its own chevron (`ShowMoreButton`), independent of the main list and of the other
section. The limit (`collapsibleTaskSection.js`) counts tasks across goal groups/calendar runs, like
the main list's `numberTodayTasks` budget; Calendar cuts its chronological runs, so the first
meetings of the day stay visible (past ones included). No chevron at 0–3 tasks or in organize mode.
State is component-local (`useCollapsibleTaskSection`), keyed by project + day + section, never
persisted. In All projects the chevron jumps into the project like the main list; a one-shot,
expiring module-memory request makes the pressed section arrive expanded. Both sections run their
groups through `createSectionRenderBudget` so an incoming message/meeting cannot unmount an open
editor. Pinned by `MessagesSection.test.js`, `CalendarSection.test.js`,
`useCollapsibleTaskSection.test.js` and `collapsibleTaskSection.test.js`.

**Calendar and Messages task filters (AT-3208).** `TaskFiltersLine` has a third chip group,
`taskTypeFilters` (`'calendar'` | `'messages'`), next to priorities and VM states. A task's type is
the board section `getTaskTypeIndex` sorted it into (`CALENDAR_TASK_INDEX` / `MESSAGE_TASK_INDEX`),
so the filter always agrees with the Calendar and Messages sections. The chips work like the priority
chips: selecting one keeps only that type, both selected keep both, and `filterOpTasks` narrows type →
priority → VM state, so the groups combine with AND. The chip counts come from the UNFILTERED
`openTasksStore` (`collectTaskTypeCounts`), so a selected or filtered-out type stays switchable. A chip
exists only while the displayed list has that type; when the last task of a selected type leaves (new
day, completed, postponed) its selection is dropped, so the list is never stuck on an invisible chip.
Anything that asks "is a task filter active" (`OpenTasksByProject`, `MainSection`) must include
`taskTypeFilters`. Pinned by `taskPriorityFilterHelper.test.js`, `TaskFiltersLine.test.js` and
`browser-tests/at3208`.

**Messages chip without a Messages section (AT-3301).** Email tasks are ordinary rows (main list,
Suggested, Mentions, Workflow), so the Messages chip no longer reads a bucket: `getTaskTypeFilterKey`
returns `'messages'` for `isMessageTask(task)` (openTasks.js: `gmailData`, at most one user, the old
bucket's scope), except in the observed and workstream sections, which stay regular as before.
Calendar still comes from `CALENDAR_TASK_INDEX`. Counts and combinations are unchanged.

**Regular tasks filter (AT-3208 follow-up).** A third type key, `'regular'` ("Normale Aufgaben" /
"Regular tasks"), covers every row that is neither calendar nor message (main, mentions,
suggestions, workflow, observed, stream/user sections), so the three types split a day exactly once
and combine with OR like the other two. Product decision: the Regular chip only shows next to
Calendar/Messages. `collectTaskTypeCounts` counts regular rows but keeps them out of `available`, so a
day with only regular tasks shows no type group and no new filter line (the chip would select
everything); when the last calendar/message task leaves the day a selected Regular is dropped with the
group (`getVisibleTypeCount` in `TaskFiltersLine`).

**Chat rows render only for themselves (AT-3457).** A chat used to render all its messages every
second (the clock for "5 min ago" was state of `ChatBoard`) and again with every snapshot, several times
a second while an answer streams. On a phone that was 26% load in a chat nobody touched and 10 fps
during an answer. Now:

- `useGetMessages` returns the same object for a message that did not change and the same list when none
  did (`keepUnchangedMessages`, `usePendingChatMessages`). Do not spread messages on their way to a row.
- `MessageItem` is memoized. Every prop must stay identical while nothing changed: most hosts pass
  `chat` and `members` as new objects, so `ChatBoard` runs them through `useStableValue`, and only
  `id`, `type` and `isAssistantEnabled` of the chat go down. Whatever a row shows besides its props it
  must **subscribe** to; the old tick hid missing subscriptions (author name and photo in
  `useGetUserPresentationData`, the swipe being enabled, the five-minute end of a dead loading state,
  which is now a timer in `useLoadingExpiry`).
- Time goes through `useServerClock` and `MessageTime`, which renders when its text changes. Never put a
  ticking value into the state of a list.
- `MessageItemBody` keeps the elements of unchanged lines (`keepLine`). Anything new a line's look
  depends on must be part of its key. Lines with mentions or special tags always render, because those
  look names up in the store while rendering.
- Assistant Mode passes its message bodies only `{ id, type }` of the chat document, which changes with
  every screen the assistant is shown (`annaScreenContext`) and with every message.
- The screen scan (`AnnaWorkspaceHighlight`, every 750 ms, 30 to 40 ms on a phone with a long list)
  waits while the user scrolls the workspace, for three seconds at most.

Pinned by `keepUnchangedMessages.test.js`, `MessageItemRenders.test.js`, `MessageTime.test.js`,
`MessageItemBody.test.js`, `useGetUserPresentationData.test.js` and `AnnaWorkspaceHighlight.test.js`.

## Memory footprint on phones (2026-12-13)

A backgrounded phone tab is discarded by the OS under memory pressure, and the next visit is a cold
boot. Only a smaller footprint helps. Measured in a logged-in production session (12 projects,
desktop Chrome, "All projects – Open tasks"; JS heap from `performance.memory`, listeners from
IndexedDB `targets` × localStorage `firestore_clients_*.activeTargetIds`, see the slow-app triage
steps):

- **Listeners:** 191 active after boot, 195 after 10 minutes. 8 task queries per project
  (`items/*/tasks`, 96 of them), then `goals/*/items` 24, `assistants/*/items` 13 and one
  `projects/*`, `goalsMilestones`, `okrs` each per project. They scale with the **project count**,
  not with items. Zero `vmSessions` listeners: since AT-2907 (`hasVmSession`) only open tasks that
  ever hosted a VM job are watched, and this account had none open.
- **Heap:** 76–84 MB used after GC, peaks up to 112 MB, no growth over 10 minutes. The redux
  store is only ~2 MB as JSON (largest: `goalsByProjectInTasks` 0.5 MB; assistant docs carry up to
  10 prompt versions each in `heartbeatPromptHistory`/`instructionsHistory`, ~0.75 MB across
  `defaultAssistant`, `globalAssistants`, `projectAssistants`).
- **Code:** the boot bundle was **13.78 MB of minified JS** (`main` 8.55 MB + vendor chunk
  5.24 MB), all parsed and kept in memory on every boot. Now **12.74 MB** (−1.04 MB):
    - all ~137 moment locales were in the vendor chunk (274 `defineLocale` calls), because moment's
      loader does `require('./locale/' + name)`. Fixed: `ContextReplacementPlugin` in
      `web-bundler/webpack.config.js` keeps `de` and `es` (en is built in; `i18n/localizedMoment.js`
      is the only locale user).
    - lottie-web (~270 KB) and ~1 MB of unminified Lottie JSON (new-day stars/cloud/coin, gold chain,
      5 coin counts). A webpack JSON module becomes a live object as soon as the bundle runs. Fixed:
      `components/UIComponents/LazyLottie` loads lottie and each animation as chunks on first render;
      `GoldAnimationsContainer` loads the Lottie fallback pair only where the 3D coins do not run.
      Any new Lottie use goes through `LazyLottie` (or a loader in `loadLottieAnimation.js`), never a
      static `import 'lottie-react'` or animation JSON.
    - together: vendor chunk −752 KB, `main` −288 KB.
    - still in the boot bundle: chart.js (~195 KB, only Statistics and chat chart cards), Firestore and
      auth, yjs, a **second moment + moment-timezone 0.6.3** pulled from `functions/node_modules` by
      the shared calendar/recurrence helpers (an alias is not safe: the app runs moment-timezone
      0.5.34, and two versions would patch one moment), and the app code of the task board, the
      assistant and the global dialogs (the other screens left it, see below). Source-map attribution per package is approximate (unmapped spans get counted to the
      preceding module); trust the chunk file sizes.

**Screens load on demand (2027-01-01).** Everything except the task board, the login screen and the
assistant is a file of its own, loaded when it is first opened: 17 screens of `AppNavigator.js` and
the 7 other sections of `MainViewsContainer.js`, through `components/LazyScreen/`. Start files 12.5 →
10.3 MB; on a phone-size Chromium with 4x CPU throttling the main script runs ~1015 → ~795 ms and the
first content comes at ~1220 → ~980 ms (a public booking page: ~1180 → ~945 ms).

- A new screen gets a loader in `screenLoaders.js` and `createLazyScreen(name)` where it is rendered.
  **One static import of a screen anywhere puts all of it back into the start bundle**, with no
  visible sign; `LazyScreen.test.js` fails on that. Helpers a screen shares with the start belong in a
  file of their own.
- `preloadScreens()` (AppContent) gets the screens people open from the task board once its data has
  settled, one after the other while the browser is idle, so opening one does not wait. A screen that
  is loaded renders in its first pass, like a static import. The service worker precaches all of them.
- A failed load shows a message with "Try again" and retries by itself when the connection is back. A
  second failure while online means a release removed the file: the button then reloads into it.
- The note editor and the calendar are out of the start too (2027-01-02): start files 10.8 → 10.3 MB
  (gzip 2.72 → 2.59 MB), main script ~800 → ~767 ms, first content ~985 → ~946 ms in the same setup.
  The note editor was there only because small files read `exportRef` from it; that now lives in
  `EditorView/noteEditorRef.js`. What the text fields need from it stayed at the start, see
  `editor-quill-yjs.md`. Every date picker shows `AppCalendar`, which loads `CalendarGrid`
  (react-native-calendars) the same way as a screen and keeps a month's height (319 px) until then.
- **Moving an import can break modules that are not part of the change.** The app has import circles, and
  Babel turns a value read too early into `undefined` with no error (a `Set` of constants, a map of
  functions). When imports of start modules move, build unminified without module concatenation, wrap the
  exports of unfinished modules in a `Proxy` in the webpack runtime, and compare the reads that return
  `undefined` with the state before. That found a comment popup reading `watchChat` too early.
- `LazyScreen.test.js` walks the static imports from `App.js` and prints the chain that reaches a part
  which loads on demand. `createLazyScreen` is a function declaration on purpose: `Button` → store → text
  formats → `AppCalendar` is an import circle, and a `const` would be undefined in it.

**Per-item listeners and dead watcher entries.** `watchVmSessionStatus` now shares one Firestore
listener per `vmSessions` document between `TaskFiltersLine` and every row's
`TaskExecutionStatusTag` (ref-counted, answers a late subscriber from the last snapshot, drops the
entry with the last unsubscribe, replaces a failed listener for the next subscriber). A
project-scoped query cannot replace the per-document listeners: the read rule checks the task named
by `resource.data.objectId` with `get()`, which a list query cannot satisfy, and a membership-only
list rule would expose sessions of private tasks. The way to zero listeners is a server-side mirror
of the badge state onto the task (it is already read by the task listener); not built.
Module-level watcher maps must **delete** their entry on unwatch: the counters registered a fresh
`v4()` key per effect run in `globalWatcherUnsub` and only called the unsubscribe (fixed via
`utils/backends/stopGlobalWatcher.js`), and `noteUnsub` / `feedObjectsLastStates` kept one entry per
note opened / mention tag shown. A kept unsubscribe closure still reaches the component callback and
with it the unmounted fiber. `skylineStatistics` keeps only the newest past range per project.
Known and not yet fixed (from the 2026-12-13 audit): `watchChatsMessagesAmount` listens to a chat's
whole comments collection just to count it; `artifactsLocalCache` and `emailLineMessagesCache` keep
every project/label ever opened; most module caches only have a `reset*ForTests`, nothing clears
them on logout. Pinned by `vmSessionStatus.test.js`, `stopGlobalWatcher.test.js`,
`skylineStatistics.test.js`, `LazyLottie.test.js` and `GoldAnimationsContainer.test.js`.

## Client performance telemetry

Boot, page readiness, Firestore first snapshots, offline note workers and bulk task operations emit
sampled, consent-gated `performance_trace` events through `utils/performance/performanceLogger.js`.
No entity ids are accepted. For the debug console, in-memory record buffer and controlled
Firestore-persistence/note-prefetch comparison switches, see `PERFORMANCE_DIAGNOSTICS.md`.
