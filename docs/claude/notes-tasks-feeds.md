# Note storage, task dates/recurrence, day-rate, happiness, feeds

Moved out of the root `CLAUDE.md` (2026-11-09); the index there says when to read this file.

## A note's body lives in a bucket, and two rules used to disagree about which one (AT-2498)

**A note document carries no `content` field** — the body is a Yjs binary at
`notesData/{projectId}/{noteId}` in a per-environment Storage bucket
(`notescontentprod` / `notescontentstaging` / `notescontentdev`). So every note reader and
writer has to resolve that bucket name, and until AT-2498 they did it two incompatible
ways. `NoteService.getBucketName`, `noteContextHelper` and the assistant's `create_note` /
`update_note` handlers each treat the **deployed project** as authoritative and ignore a
configured value that disagrees with it; `searchHelper.getNoteContent` and the
copy/template/delete paths took `defineString('GOOGLE_FIREBASE_WEB_NOTES_STORAGE_BUCKET')`
as written. Both rules returned the same answer right up until the production value of that
parameter became `notescontentdev` on **2026-08-29** (the same deploy that moved functions
onto the `firebase-adminsdk` SA). From then on the writers kept writing to
`notescontentprod` while the search indexer asked a bucket in **another Google Cloud
project** for the body, and the production SA cannot read it — so `getNoteContent` threw
`storage.objects.get denied` on **every** note create and update, and no note body reached
Typesense at all.

The failure had no product symptom, which is the part worth remembering: notes saved, the
assistant reported success, the Firestore trigger fired, the AT-2340 content gate correctly
passed — a production trace reads `Processing update for notes …` → `Getting content for
note …` → `Using storage bucket: notescontentdev` → permission denied. Only search went
quietly stale, and note search is exactly the thing nobody notices missing for a week.
`functions/shared/notesStorageBucket.js` is now the single authority
(`resolveNotesBucketName` / `getNotesBucketName`): deployed project identity wins, a
disagreeing configuration is warned about **once per instance** rather than per note, and a
project that is neither production nor staging still honours its configured value — which
is what makes the change provably inert for the emulator, CI and local scripts. Note it
deliberately does **not** match `NoteService.getBucketName`'s stricter rule for unknown
projects (that one forces `notescontentdev` and is pinned by `NoteService.bucket.test.js`);
the two are different questions and both are correct.

**Two smaller reliability gaps on the create path went with it, both invisible for the same
reason.** `onCreateNote` collected its work into a `promises` array and **never awaited it**
— so `createRecord`, which downloads the body and upserts it into Typesense, was
fire-and-forget: Cloud Run may freeze the container the moment the function returns, and an
indexing failure surfaced as an unhandled rejection instead of a failed invocation, which is
how a `storage.objects.get denied` on literally every note create went unreported.
(`onUpdateNote` and `onDeleteNote` have always awaited theirs.) And `persistNote` wrote the
Firestore document **before** uploading the body, merely starting the upload alongside it —
but the document write is what fires the indexing trigger, so the two raced: a trigger that
won read no file and indexed the note with an **empty** body, and nothing re-indexes a note
until its document changes again. Content is now stored first, which is also the order every
update path already used (`updateContentMetadata` saves to Storage, then stamps `preview` +
`lastEditionDate`). All assistant-created notes — `create_note`, contact notes, user memory,
menubar/meeting notes — go through that one method.

**The assistant's `update_note` was never the problem, and it is worth knowing why.** All
three of its content sub-paths (`addFormattedContentToStorage` for prepend,
`applyPatchEditsToStorage` and `replaceContentInStorage` via `updateContentMetadata`) write
`preview` + `lastEditionDate` after saving the body, and that pair is precisely the content
signal `noteUpdateNeedsIndexing` requires — so the sync fires correctly. The caveat is that
those metadata writes are wrapped in catch-and-log blocks that still report the tool call as
successful: if the document update fails, the body has changed, the note document has not,
`onUpdateNote` never fires and the new text is never indexed. Pinned by
`functions/shared/notesStorageBucket.test.js`, `functions/searchHelper.notesBucket.test.js`,
`functions/Notes/onCreateNoteFunctions.test.js` and
`functions/shared/NoteService.persistOrder.test.js`.

## A note open in the editor follows edits made by the server (AT-3341)

`update_note` (MCP, assistants) and the menubar push edit the stored Yjs file; they do not join the
collaboration room. An open editor therefore learns of the edit only from the note document, and
until AT-3341 it ignored exactly the MCP case: the refresh skipped every edition whose
`lastEditorId` was the signed-in user, and an MCP client writes **as** that user. Worse, the editor's
next autosave uploaded its own whole document over the file, so the confirmed MCP edit was erased.

- **Signal**: every server-side content write stamps `serverContentRevision` on the note, after the
  file is stored. Only `NoteService` writes it. `lastEditionDate` cannot carry this: the editor's own
  autosave stamps it too and can replace a server value before it was ever delivered. `mapNoteData`
  names fields one by one, so a new field must be added there or the editor never sees it. A new
  server path that edits an existing note's content must stamp it.
- **Live update**: `NotesEditorView` downloads the file when the revision changes
  (`noteServerRefresh.js`: one download at a time, retry with backoff, resume on `online`, stops with
  the editor) and applies it to the live `Y.Doc`. That is a CRDT union, so unsaved typing and the
  caret stay, as with a human collaborator, and there is no conflict dialog.
  Quill focuses itself when it restores its selection after a change, so the previous focus is handed
  back: the header stays for a reader and typing in the chat beside the note goes on. The received text is not
  recorded as this user's edit (AT-2340).
- **An editor's save is committed by the server**: `setNoteData` and the catch-up sweep send the
  document to the callable `saveNoteContent` (`functions/Notes/saveNoteContent.js`, client side
  `utils/Notes/noteContentUpload.js`), which merges it into the stored one and commits it. **The browser
  must not `put` a note body**: its SDK has no upload precondition, so any check beforehand is
  outdated by the time a slow upload lands. That was the last way to lose a confirmed edit: autosave
  stalls, the note is closed, MCP confirms, the old upload lands, and no editor is left to repair it.
  The callable decides access exactly like `storage.notes.rules` (`decideNoteRoomAccess`). It returns
  what the stored note had more, so an open editor shows it. Repeating a save is always safe.
- **All commits are conditional**: `functions/shared/noteContentStorage.js` commits MCP edits and
  editor saves alike with `ifGenerationMatch`, and on a conflict merges and retries. It never
  re-applies an edit (a prepend would be duplicated).
- **A failed save is not silent**: the text stays in y-indexeddb and on the pending list, and
  `NotesOfflineCatchUp` retries after 5s, then with growing pauses, also when the note is closed. If a
  retry fails while online, `ConnectionStateToast` says that a note is not synced (`noteSaveRecovery.js`).
- **A save without an editor**: a meeting recording whose note is closed writes its text through the same
  callable (`utils/meetingHeadlessNote.js`, AT-3398; rules in `voice-and-dictation.md`).
- **Direct browser writes that remain**: the empty body of a new note, a restored version (a
  replacement on purpose) and the copy written when a note moves to another project. Tabs still running
  a client from before AT-3341 also upload directly until they reload; for them
  `confirmContentStored` checks once more right before the tool reports success.
- A prepend whose file could not be read or stored now fails the tool call. It used to report success,
  and after a failed download it even stored the new text over the whole note.

Pinned by `saveNoteContent.test.js`, `noteContentStorage.test.js`, `NoteService.test.js`,
`noteContentUpload.test.js`, `NotesOfflineCatchUp.test.js`, `noteServerRefresh.test.js`,
`setNoteDataContentOnly.test.js`, `NotesEditorViewPerformance.test.js`, and end to end (real MCP server,
real callable, emulators, real editor) by `browser-tests/at3341/`. The Storage emulator ignores
`ifGenerationMatch`, so that harness enforces it in front of the emulator; with
`AT3341_NO_PRECONDITION=1` the commit-time scenario must fail.

## Never read a note with `Y.Text.toString()` where a model or an offset is involved

`toString()` concatenates string content only, so every embed (URL chip, mention, task tag,
image) vanishes, while in Y.Text coordinates each embed still occupies one position. On note
8b4wQWfKyLXpZFtqYsNC (2026-09-28) that cost both ways: the meeting-summary run wrote a calendar
link, `update_note` read the note back via `getStorageContent` (then `toString()`) and showed
`Calendar event: Re-Design Juno — ` with nothing after the dash, so the assistant re-patched the
section seven times; and patch offsets computed on that string landed one position early per
preceding embed. `functions/shared/noteTextProjection.js` is the fix: `projectYText` renders
embeds as text and `toYIndex` maps a text offset back (an offset inside an embed snaps to one
side — embeds are atomic). `getStorageContent` returns the projection, and patch mode resolves
each edit against a fresh projection and maps it into Y.Text. Previews still use `toString()`
on purpose. Pinned by `shared/noteTextProjection.test.js` and the `notes with embeds` block in
`shared/NoteService.test.js`.

Two things from the same run. **A failed tool call is returned to the model as its result**
(`Assistant/toolCallFailure.js`, via `executeToolCallBatch`'s `recoverError`) instead of ending
the run. That run had finished its work and then made a no-op `update_task`, and the user's whole
reply was `Error executing update_task: …`. Cancellation and an exhausted time budget stay fatal,
calls later in the same batch are skipped with a "not executed" result, and after
`MAX_CONSECUTIVE_FAILED_TOOL_ROUNDS` (3) rounds in which every call failed the old stop applies,
so an unattended run's `failOnToolExecutionError` still fires for a genuinely broken tool. This
covers the interactive `storeChunks` loop only; `collectAssistantTextWithToolCalls` (Gmail
labeling etc.) still fails fast. **And each `update_note` took ~50s** because
`SearchService.findNotesBySearchCriteria` listed every project the user belongs to (~190
sequential reads) and then probed each for the note (up to ~190 more). With both `noteId` and
`projectId` it now does three reads (`findNoteInProject`, same membership + visibility rules);
the fallback paths read projects at bounded concurrency and check the caller's project first.

## `get_notes`: previews in lists, complete text by id, explicit pages (AT-3159)

A list (no `noteId`) returns metadata and `contentPreview` (300 characters, whitespace collapsed,
`contentPreviewTruncated`; `contentPreviewUnavailable` when the body could not be read; the old
`preview` field is gone) plus a `hint` on how to read a note completely. A read with `noteId` +
`projectId` returns the note text as `note.content`, with no full-text switch. Before AT-3159
that read was cut afterwards: `enforceToolResultContextCeiling` (40,000 serialized characters,
`Assistant/attachmentToolHandoff.js`) shortened a large note's content to ~2,000 characters and
gave no way to read the rest, while MCP (no ceiling) returned it whole. Now
`shared/notePagination.js` pages it: at most 30,000 serialized characters of content per page
(JSON escapes count, a long title takes its room from the page, the response stays below 38,000).
A page that is not the last one has `truncated: true`, `nextCursor` and a `message`. Calling again
with `cursor` returns the next page, and `contentRange` gives the offsets. Pages end after a line
break where they can, never split a surrogate pair, and joined in order give the exact text. The
cursor carries a fingerprint of the text: if the note changes between pages, the read fails with
`code: 'note_changed'` (start again without a cursor) instead of returning a gap or a repeat. A
body that could not be loaded is `code: 'content_unavailable'`, not the old placeholder text
returned as content. MCP gets the same pages through `executeToolNatively`. Pinned by
`shared/notePagination.test.js`, `shared/NoteRetrievalService.test.js` and the `get_notes contract`
block in `Assistant/assistantHelper.test.js`. Still open: the in-run research guard compacts older
tool results once the working context passes 100 KB, so a model that reads many pages should
work through them as it goes. Its 48-call budget also caps a single run at ~1.4M characters.

## A date-only dueDate is "due on that day", not a new timestamp (AT-2891)

Codex resent `update_task` with `dueDate: "2026-10-27"` next to every progress comment to keep a
task in Today, and each call wrote the task and posted another "updated task due" feed entry
(eleven in 40 minutes on one task) although every call resolved to the same midnight timestamp.
`TaskService.updateTask` never compared the new dueDate with the stored one. Two rules now apply. An
identical timestamp is no change at all (no write, no `lastEditionDate`, no feed). In the
assistant/MCP funnel (`TaskUpdateService.performTaskUpdate`), a bare `YYYY-MM-DD` on a task that is
already due that day **in the user's timezone** keeps the stored timestamp, time of day included
(`shared/dueDateIntent.js`), and the tool result tells the model to stop resending it. Anything else
is applied as before: another day (including an overdue or Someday task), any value carrying a time,
and a request with `alertEnabled`, where dueDate is the reminder time. Pinned by
`TaskUpdateService.dueDateIntent.test.js` and `TaskService.dueDateNoop.test.js`.

## A recurring task remembers where it was planned, and asks when that matters (AT-2803)

Postponing a recurring task to a later day (or to Someday) stores the date it had before as
`recurrenceOriginalDueDate`, once: a further postponement never overwrites it, moving it earlier
stores nothing, and every new occurrence starts without it. Every writer applies that rule: the
client (`setTaskDueDate`, `updateTask`, `setTaskToBacklog`), auto-postpone, project postpone and,
for assistant/MCP `update_task`, `TaskService.updateTask` via `functions/shared/recurrenceOriginalDueDate.js`.

Completing such a task opens `RecurringTaskDateBasisModal` when the answer can matter: the task was
postponed to another day, **or** it is overdue (`shouldShowRecurringTaskDateBasisModal` in
`recurringTaskDateBasis.js`). It offers the original date, the current due date, today and a custom
date, with rows that name the same day merged. The choice travels as `recurrenceBaseDateOverride`,
normalised to local noon of the chosen day. `calculateNextRecurrenceDate` reads that day in the
assignee's timezone (`timezone` on the user doc), adds the interval and, when the result is not after
the completion, skips ahead on the series' own cadence (anchor + k intervals, so a monthly task on
the 31st stays on month ends). A completion without the popup (on the planned day, early, assistant,
MCP, status picker, bulk) keeps the legacy rule: completion time plus one interval. Pinned by
`recurringTaskDateBasis.test.js`, `RecurringTaskDateBasisModal.test.js`,
`recurrenceOriginalDueDateWrites.test.js`, `functions/shared/recurrenceOriginalDueDate.test.js` and
the AT-2803 blocks of `functions/Tasks/recurringTasksCloud.test.js`.

The popup rows read "From original date / From current due date / From today / From custom date"
("Ab …") and show, in grey, the NEXT occurrence each base produces, not the base date; the header
description ends with the rhythm ("Rhythm: Weekly", via `getRecurrenceInfo`) (AT-3049). The
preview (`getNextRecurrenceDatePreview`) and the Cloud Function run the same code,
`functions/shared/recurrenceSchedule.js` (a factory over `moment`, so the web bundle does not pull a
second moment copy from `functions/node_modules`). The client passes `moment.utc` plus the browser
offset because the function runs in UTC and puts `startTime` on the base day in UTC; a local-time
preview would name a different day near the task time. Never change one side without the other:
`functions/shared/recurrenceSchedule.test.js` pins preview == `calculateNextRecurrenceDate`.

## A recurrence copy must carry its goal's privacy, not just its goal id

`parentGoalId` and `parentGoalIsPublicFor` are one fact written as two fields: the open-task lists
(`processTaskChange` in `utils/backends/openTasks.js`) group a task under its goal only when the
array names the reader, so a task with a goal id and a null array is filed under "no goal" while
still pointing at one, and the list warns `[OpenTasks] oldTask.parentGoalIsPublicFor missing/invalid`
on its next edit. `functions/shared/TaskModelBuilder.js` used to hardcode the array to null while
passing `parentGoalId` through, and `recurringTasksCloud` clones the whole completed task into it - so
every new occurrence of a recurring task silently dropped out of its goal group (a production sweep on
2026-09-02 found 282 such tasks on one account, all recurrence copies). The builder now resolves the
array through `resolveParentGoalIsPublicFor` (caller's array, else public-for-all, matching
`mapGoalData`'s default for a goal without `isPublicFor`); `migration/backfillParentGoalIsPublicFor.js`
repairs existing documents from the goal's current privacy. Pinned by
`functions/shared/TaskModelBuilder.test.js` and the goal-privacy block in
`functions/Tasks/recurringTasksCloud.test.js`. The client-side `createRecurrentTask` in
`tasksFirestore.js` has no callers; the cloud function is the only producer.

The same two-field invariant applies to follow-ups. `createFollowUpTask` builds its copy through
`followUpTaskBuilder.js`, which carries `parentGoalId`, `parentGoalIsPublicFor`, and the goal lock
key from the source task. An unlinked task must normalize both goal fields to null rather than
leaking a stale visibility projection into the new document. A legacy linked task missing the
visibility projection resolves it from the Goal before the follow-up is written; a failed optional
read preserves the Goal id and does not block creation. Pinned by `followUpTaskBuilder.test.js`.

## Day-rate logging: the server is the only writer; the target is a ceiling as well as a floor

A project with day-rate logging on (`project.dayRateTimeLog`) bills the day, not the minutes. The
rules live in `functions/shared/dayRateTimeLogCalculation.js`; the writes in
`functions/Tasks/dayRateStatistics.js` (one day) and `dayRateCatchUp.js` (many days).

**Who writes (since December 2026).** Only the server. The app used to reconcile after
every task change and to top up past days in the new-day popup; a popup closed early aborted the
catch-up, and 1 December 2026 stayed at 6.67 h instead of 8 h. Now:

- `reconcileDayRateStatisticsSecondGen` (statistics trigger, on `doneTime` changes) reconciles that
  day at once. On a running day it applies only the cap.
- `catchUpDayRateDaysSecondGen` (hourly, `:07`) visits every member of every project with
  `dayRateTimeLog.enabled == true` and reconciles each ended day after their cursor
  (`dayRateTimeLog.backfilledUntilByUser.{uid}`, `backfillVersionByUser.{uid}` = 2). A day ends at
  midnight in the user's stored timezone (`resolveUserZone`; no stored zone: the user is skipped), so
  yesterday is topped up within the hour after their midnight. Only days with done tasks in the
  project are visited; it stops between days at its deadline and the cursor only moves forward.
- `reconcileDayRateDaysSecondGen` (callable, guard `dayRateAccess.js`, acts as `request.auth.uid` on
  their own days only) serves the new-day popup (`catchUp`), "Mark day worked" (`markWorked`, the
  day as `YYYY-MM-DD`; not a future day) and the two reset buttons (`reset`, from the project start).
  The app wrappers are in `utils/DayRateTimeLogHelper.js`.
- The settings popup writes only `enabled`, `targetMinutes`, `triggerTasks` with dotted fields, never
  the whole map, so it cannot set the server's cursors back.

A day without its statistics document is left alone (creating one could count minutes twice when
they were saved under a neighbouring day), and so is a day before the project start that has no
generated task yet.

**The rules.** The target is a cap too: a day whose real tasks add up to more than the day's ceiling
has its `statistics/{projectId}/{userId}/{DDMMYYYY}.doneTime` trimmed back to it. **The ceiling is the
target, or the hand-logged non-calendar minutes when those are higher** (`dayCeilingMinutes`).
Overlapping and long calendar events (a workshop, travel, a dinner) are what inflate a day past the
target, so calendar time can only ever fill a day up to it; time typed onto a non-calendar task is the
user's explicit record and is always kept — ten hours logged by hand stay ten hours, and a 3h event on
top of them is trimmed, not the hours. The top-up and the cap are gated differently on purpose. The
top-up waits for the task trigger or a manual "worked day", stands down when a non-calendar task
carries hand-logged time, and waits for the end of the day (`allowTopUp`) unless the day was marked
worked; the cap waits for none of these (`shouldCapDay`). Both are one mechanism: a **pinned** day
(`shouldPinDay`) ends at its ceiling through the same statistics repair delta, and the generated
"Time log for day rate" task (`dayRateTimeLog_{uid}_{YYYYMMDD}`, built by `buildDayRateTimeLogTask`)
is the anchor — it holds the top-up as its estimation (0 on a capped day) and the trimmed minutes as
`genericData.cappedMinutes`. That field is what makes the cap reversible: when a day later drops under
its ceiling, the reconcile gives exactly those minutes back. It is derived from the excess, not from
the repair delta, so re-reconciling an already-capped day (delta 0) does not forget them. The server
creates the anchor the first time a day is pinned. Pinned by `functions/Tasks/dayRateStatistics.test.js`,
`dayRateCatchUp.test.js`, `dayRateAccess.test.js` and `functions/shared/dayRateTimeLogCalculation.test.js`.

Tests: the root `__mocks__/moment.js` pins `Date.now` to April 2019 for every suite that loads
moment (functions suites too), so day-rate code takes `now` as a parameter and its tests pass it.

## Happiness ratings — what a rating popup knows before you rate

Both rating surfaces (the "new day" popup and Settings → Happiness → "Rate happiness") render
`ProjectHappinessRatingList` on `useProjectHappinessEditor`, and three things in that pair are easy
to get backwards. **`ratings` is not "already rated"**: it holds the value on screen, which a tap
sets immediately, so it cannot tell a stored rating from one made a second ago; the editor's
`storedEntries` (written ONLY by the per-day watcher: an entry object, `null` once the watcher has
answered "nothing", absent until it answered at all) is what the "Rated / Not rated yet" badge, the
"N of M projects rated on this day" line and the tests read. **"Tasks done" for a day comes from
`statistics/{projectId}/{userId}/{DDMMYYYY}`** — `useProjectDayStatistics` reads it exactly as the
new-day popup does (`getUserStatistics`), and an unanswered read is `undefined`, rendered as a dash
by the shared `ProjectDayActivity` row, never as `0`. **The date picker's dots** come from
`useHappinessRatedDays`, one range watcher per project over the VISIBLE month, attached only while
the picker is open (and keyed `settings_happiness_rated_days_*`, distinct from the editor's per-day
watchers); under `markingType="custom"` a plain `{ marked: true, dotColor }` renders the dot and the
selected day layers its `customStyles` on top. The Settings header stacks on `smallScreenNavigation`
and lets the two controls wrap (`rowGap`), because title + primary button + "Filtered by" never fit
one 72px line on a phone. Pinned by `__tests__/ProjectHappiness/*` and
`__tests__/SettingsView/UserHappiness.test.js`.

## Client feed cleanup: concurrent trims race, and a lost race reads as permission-denied

**Interacting with an object acknowledges its existing activity-feed unread entries (AT-2536).**
`queueObjectActivityFeedUnreadClear` removes that object's nested counter from both
`feedsCount/{projectId}/{userId}/followed` and `/all`, in the same batch as the interaction. It
never touches `chatNotifications`, which is independent comment/chat unread state. The central
`increaseFeedCount` path applies this only when the new feed's `creatorId` is the signed-in user;
assistant/system-authored feeds therefore leave the user's unread entries intact. `storeComment`
also applies it for a newly created user comment, but not when `editingCommentId` identifies an
edit. Root-task Done/Open feeds are server-owned and appear only after the task write, so the three
`moveTasksFrom*` transition paths queue the same clear in the authoritative task batch; the later
server feed excludes its actor and cannot make the task unread again. The decision and writes are
pinned by `utils/backends/Feeds/activityFeedReadState.test.js` and
`__tests__/Feeds/activityFeedReadCallSites.test.js`.

**Opening an object reads its Updates entries too (AT-3421, 2026-12-30).** Reported from Assistant
Mode: clicking an unread card opened the task's comment popup, which cleared only
`chatNotifications`, so the card stayed red for its unread updates. Now every view that opens an
object calls `hooks/useMarkObjectUpdatesRead.js`: the task, goal, note (also a note attached to an
object), contact, member, skill, assistant, project, chat topic and artifact views, and the comment
popup (`RichCommentModal`, `{ inPopup: true }`). A new object view must call it as well.

- It finds the entries by object id in `followedFeedsData`/`allFeedsData` and takes the type from the
  entry, because views and feeds name types differently (a member's chat is `contacts`, the updates
  are `users`). Nothing unread means no write.
- It also reads entries that load later or arrive while the object stays open, but only when the user
  can see it: not in a background page, and not while Alldone is hidden behind the assistant chat
  (`AnnaAppShownContext`). Otherwise the badge and its push would vanish unseen.
- A refused write is not retried for the same entries (the rollback would loop).
- One direction only: opening an object's properties leaves its unread chat messages unread, since
  they are not on that screen. Opening the chat or the popup reads both.

Pinned by `hooks/useMarkObjectUpdatesRead.test.js` and
`utils/backends/Feeds/objectUpdatesRead.test.js`.

Every write batch trims `feedsStore/{project}/all` and the user's `followed` store to the newest
200 readable entries (`deleteOldVisibleFeeds`, called from the `feedsCleaned` block of each
`*Updates.js`). In steady state that is 1-2 overflow documents per run, and a burst of edits used to
start one cleanup **per batch**: all of them read the same overflow and raced to delete it, and every
loser logged `[feeds cleanup] Could not trim legacy client feed data … permission-denied`. The
denial is real but not about authorization: the delete rule evaluates
`canReadObject(projectId, resource.data)`, and on a document the winner already removed that
dereferences a missing `resource.data` - a rules evaluation ERROR, which the client receives as
PERMISSION_DENIED (it shows up as `ERROR DELETE` bursts in the `rules/evaluation_count` metric, never
as DENY). Replaying the queries in the emulator with the real project document allows everything;
deleting the same document twice reproduces the error. `utils/backends/Feeds/feedCleanup.js` now
coalesces concurrent runs per collection and treats `permission-denied` / `not-found` on a delete of
a document the query just returned as "already gone"; any other delete failure still rejects and is
still reported. The other project member's browser races the shared `all` store the same way, so the
tolerance matters even with the coalescing. Pinned by `utils/backends/Feeds/feedCleanup.test.js`.

## A task you asked for is not unread for you (AT-3327, 2026-12-21)

Reported in Assistant Mode: after asking Anna for a task the Updates bell and an activity card stayed
red ("I know I made it"). Cause: `create_task` writes its feeds with the assistant as actor
(`feedUser` = assistant), and `increaseFeedCount` skips only the actor, so the requester, owner and
follower of the new task, got the created feed and both "started following" feeds
(`createTaskFollowedFeed` uses the global `feedCreator`, the assistant) as unread. A second source
on the same task: the automatic goal routing (`writeAutomaticGoalRoutingArtifacts`) files the parent
goal feed seconds later, also as the assistant. The badge counts unread **objects**
(`selectNewFeeds`), so every one of these feeds must be quiet or the task still counts as one.
Verified on production data: AT-3327's own "created task" (type 9) and parent goal (type 578)
feeds had Anna as `creatorId`. The chat badge was never involved: `addAssistantTaskComment` and the
routing comments write no `chatNotifications`, and neither badge renders at 0.

Decided with the product owner ("beides still"): `contextOverrides.acknowledgedUserIds` in
`increaseFeedCount` stores the feed for those users (Updates, history) but writes no `feedsCount`
entry for them, and it never deletes one. It is set in two places only:

- `create_task` passes `[requestUserId]` (`feedAcknowledgedUserIds` → `TaskService.persistTask` →
  the created feed and every initial follower's followed feed through `followData.feedContextOverrides`)
  when `isRequesterOwnTaskCreation` (`functions/Assistant/ownTaskCreationAcknowledgement.js`) holds:
  an Alldone assistant made it, not an `assistant_suggestion` (Gmail follow-ups), not MCP (an agent's
  change stays news, `shared/mcpActor.js`), and `isHumanTurn`: the run answers a message this user
  typed. Workflow steps, heartbeats, scheduled tasks, automatic replies, WhatsApp and voice runs
  (no `humanTurn`) keep notifying.
- The automatic goal routing passes `[userId]`, which is the task's creator (`getRoutingUserId`), for
  manually created tasks as well as for tasks asked from Anna.

Other members are notified as before, and an unread entry that already exists is left alone. Later
assistant edits of the task (update_task in the same or a later turn) still notify. Pinned by
`Feeds/globalFeedsHelper.acknowledged.test.js` (badge computed with the web's `selectNewFeeds`: no
prior unread, existing unread, other members), `Assistant/ownTaskCreationAcknowledgement.test.js`,
`shared/TaskService.acknowledgedFeeds.test.js`, `Feeds/tasksFeeds.parentGoalAcknowledged.test.js`,
the AT-3327 cases of `Followers/followerHelper.test.js` and the feed assertion in
`Tasks/taskGoalRouting.test.js`.

## A project or user feed object without `isPublicFor` is counted but never shown (2026-12-23)

Reported: the Updates bell showed 1, the page only the project's header. `projectsFeeds` documents get
their `readerIds` from `isPublicFor`; without it the list is empty and the rules refuse every member.
The browser's project and user models did not write the field, and server writers copy the stored
`feedsObjectsLastStates` document, so a calendar or email entry on such a project inherited the gap.
The list then retried for about 25s under an empty header, dropped the entry and cleared the counter.
(Derived from the code and the screenshot; the production document was not read.)

Now both browser models and the server's user fallback write `isPublicFor: [0]`, and both
`loadFeedObject` functions fill it in for member-wide types only
(`functions/Feeds/memberWideFeedObject.js`: projects, users, assistants, wiki), so the next entry
repairs a stored last state. Types that can be private are never widened. While the first pass
waits between retries, `FeedsGlobalList` shows ghost rows. Pinned by
`functions/Feeds/memberWideFeedObject.test.js`, `__tests__/Feeds/memberWideFeedObjectModels.test.js`
and the retry case in `components/Feeds/FeedsGlobalList.test.js`.

## A privacy change reaches the stored activity in two halves, and a browser owns only one

Every activity entry of an object — `feedsStore/{projectId}/all`, each member's
`feedsStore/{projectId}/{userId}/feeds/followed` store and the object's `projectsInnerFeeds`
history — carries its own `isPublicFor`, and the access projection derives each entry's
`readerIds` from THAT field. So making an object private (or public again) has to rewrite the
entries that already exist, and the pre-rollout client did all of it: rewrote every store and
deleted the entries out of the followed stores of the members that lost access. After the
`readerIds` rollout that code failed on every privacy change **and on the creation of every
private task** (an invoice task is one) with two uncaught `Missing or insufficient permissions`
rejections, for two different reasons: a feed query with only `objectId ==` cannot prove
`canReadObject` and is refused as a whole, and another member's followed store is gated on
`request.auth.uid == userId`, so no query shape reaches it. Because the rejection came before the
batch commit, the change wrote **nothing** — the unread counters, the shared store, all of it.

The split is now explicit. `utils/backends/Feeds/feedPrivacy.js` is the **browser half**: every
query carries `objectId ==` plus `readerIds array-contains <me>` (array-contains merges with
equality filters on its own, no composite index), it touches only the signed-in user's own
followed store, and a writer whose own access the change removes only deletes from that store —
the update rule evaluates `canWriteObject` on the document as written, so an entry rewritten to a
privacy that no longer names the writer would be refused. `functions/Feeds/objectFeedPrivacy.js`
is the **server half**, run from the tasks/notes/goals/contacts/skills `onUpdate*` triggers next to
`synchronizeAccessProjection` whenever the update moved `isPublicFor`: it deletes the entries and
unread counters of every member outside the new list and rewrites everybody else's, with the Admin
SDK. Both halves are idempotent merges toward the same state, so the browser's immediate pass, the
trigger, a retried trigger and the assistant's own server-side chain
(`globalFeedsHelper.addPrivacyForFeedObject`, which now delegates to the same module) can overlap
freely. Neither half may reject into a caller: the client wraps its commit and warns, the trigger
catches and logs, because the object update itself has already happened. Pinned by
`utils/backends/Feeds/feedPrivacy.test.js`, `functions/Feeds/objectFeedPrivacy.test.js` and the
`re-privatise only the activity it can see` case in `__tests__/Firestore/firestoreRules.emulator.test.js`.

## An object's last feed state is as private as the object (2026-11-09)

`feedsObjectsLastStates/{projectId}/{objectType}/{objectId}` caches the last feed object of every
object with activity, title included, and every member could read it, so the title of a private
task, note, goal, contact, skill or artifact was readable by members who cannot see the object.
`firestore.rules` now decide a read from the object's own document while it exists
(`canAccessObjectWhileProjectionIsPending` on it, so a stale stored value never matters), from the
last state's stored `isPublicFor` once the object is deleted (the deletion feed wrote it from the
object), and keep users, projects, assistants and the wiki member-wide. A last state without
`isPublicFor` (written before the field existed) stays member-readable. A missing last state still
answers a member (`canProbeMissingObject`), because every feed helper reads it before writing and
rebuilds a missing one. Writes stay open to members and read no other document, since they ride in
the batch of the object change and a batch may make at most 20 document lookups; the one write
refused is widening the stored `isPublicFor` of a last state the writer could not read, which is
what would expose a deleted object. A reader of the live object may still correct a stale value
(that branch alone reads the object). The privacy reconciler (`objectFeedPrivacy.js`) moves the
stored `isPublicFor` with the object. Never list this collection: the rule needs the object id, so
a collection query is refused (the unused `getFeedObjectsLastStateList` was removed). Artifacts no
longer skip their last state (the `skipObjectLastState` flag of AT-3002 is gone). Pinned by the
`feed object last states are as private as their object` block of the rules emulator suite (11 of
its cases fail against the old member-wide rule) and `functions/Feeds/objectFeedPrivacy.test.js`.

## Updates: the unread dot lives in a 16px slot inside the card (AT-3103)

Every feed type gives its entry `marginLeft: 16` while read and hands that margin to `NewFeedDot`
while unread (`0`, or `6` on middle screens), so read and unread times line up. The object bodies
used to wrap each entry in `marginLeft: -16` to hang that slot in a page gutter; inside an Updates
project card (body padding only 8px) that put the dot half or fully outside the card's left edge.
Entries are now wrapped in `components/Feeds/Commons/FeedRow.js`, which drops the outdent inside a
`ProjectSectionContext` (Updates cards: dot 12px desktop / 14px middle screen from the card edge)
and keeps it outside (detailed-view Updates tabs). Keep `NewFeedDot`'s margins summing to the slot
width; `Commons/FeedRow.test.js` pins both the position and the slot width.

## The focus task follows the task's holder, not just its workflow step (AT-2193, AT-3124)

A task may be a user's focus task exactly while it is on their plate (`isTaskOnUserPlate` in
`functions/shared/focusTaskEligibility.js`: they are the `currentReviewerId`, or the owner on legacy
data without one). The pickers (`FocusTaskService.findAndSetNewFocusTask`, the app's
`findAndSetNewFocusedTask`) only choose such tasks. The onUpdateTask trigger
(`functions/Tasks/workflowFocusHandoff.js`) releases a focus task from every user it left and picks
them a replacement with that same picker, or clears the focus when none is eligible (or when the pick
fails). The client also hands off the logged-in user's focus on its own workflow moves, so the swap
shows up straight away.

The trigger fires on a change of the workflow step, **the current reviewer or the owner**
(`hasFocusHolderChanged`). Before AT-3124 it fired on step changes only, which missed the VM
question hold (`vmWorkflowHold.js`). On 2026-11-21 an agent's question made Karsten the reviewer of an
AI-step task, the picker rightly chose it, and when he answered the hold gave it back to the assistant
on the same step: his focus stayed on a task his list no longer showed. Now the asked user keeps the
task while the hold starts, and loses it (with a replacement) when the hold ends. Tasks held for an
open agent question stay eligible as focus tasks (decided with Karsten). A top-level owner change also
goes through the handoff, so the old owner gets a new focus task instead of an empty one. Do not add a
parallel `clearUserTaskInFocusIfMatch` for that case: the clear wins the race and the handoff then
skips the replacement. Subtasks (skipped by the handoff) still use the plain clear. Pinned by the
AT-3124 blocks in `workflowFocusHandoff.test.js` and `onUpdateTaskFunctions.test.js`.

## A task project move shows its outcome first; the worker catches up (AT-3156)

Manual moves run through `moveObjectToProjectSecondGen` (marks the source, enqueues) and the Cloud
Tasks worker `runManualObjectProjectMove` (creates the destination, deletes the source). On
2026-11-25 a cold start took 79s for the callable's CORS preflight and 48s for the worker. The
Functions SDK's 70s default deadline fired first (`functions/deadline-exceeded`; a 504 from a proxy
maps to the same code) and the picker said "No changes were made", while the SDK, which does not
cancel the request, let the server enqueue and complete the move a minute later.

What the client does now (`utils/backends/Tasks/optimisticTaskProjectMove.js`,
`localTaskProjectMoves.js`):

- The callable gets a 5 minute timeout (`PROJECT_MOVE_CALLABLE_TIMEOUT_MS`).
- Picking a project registers a local move: the open-board, My Day and goal watchers drop the row
  (and its subtasks) from the source project at once, and the destination copy is published on the
  AT-2342 optimistic-create bus, shaped like `prepareManualTaskMove`. Keep
  `buildOptimisticMovedTaskDoc` in step with that worker function.
- The same check (`isTaskMovingOutOfProject`) hides a source document carrying the server's
  `projectMove.status === 'moving'` marker, for at most `SERVER_MOVE_MARKER_HIDE_WINDOW_MS`, so a
  second tab hides it too and a worker that died without a terminal state cannot hide a task
  forever. The destination copy carries the same `projectMove` but with the other
  `sourceProjectId`, so it is never hidden.
- The open-board watcher records rows it hid in `hiddenMovingIds` and drops Firestore's later
  `removed` for them: `deleteTask` is not idempotent, the same reason as the completion prefetch.
- An ambiguous callable failure (`deadline-exceeded`, `internal`, `unavailable`, `unknown`) is not
  reported as a failure until a server read of the source document says the move was not accepted.
  The completion wait starts only after acceptance, because a source left `failed` by an earlier
  attempt would otherwise end the new one at once.
- The arriving row shows the move spinner and takes no taps (`isIncomingTaskProjectMovePending`):
  its document may not exist in the destination yet, and the task DV would treat that as no access.

Not covered: workstream boards (`watchStreamAndUserOpenTasksInBatches`) and other lists that do not
subscribe to the optimistic bus still update when the server's documents change.

## Nothing may wait for the server before a completion is written (AT-3459)

The lists change when the write is issued locally. `moveTasksFromOpen` (and the other workflow moves)
first captures the task for undo, and a plain Firestore `get()` waits for the server even when a
listener already holds the document. The ticked-off row had collapsed by then. When it was the last
one of a goal or project, the empty block stayed for the whole round trip and only then played its
exit. At 2 s round trip that was 2 s; from the cache it is a few milliseconds.

`captureTaskUndoStates` therefore reads the local cache first, and the server only for a task the
cache does not hold. A subtask's parent is still read from the server, because undo puts its complete
`subtaskIds` back. Do not add another server read before the batch commit; postponing has the same
rule (`getTaskSnapshotCacheFirst`). Pinned by `completeTaskWithoutWaiting.test.js`.

## The project row answers like the goal row: postpone and move show their result first (AT-3188)

Karsten (2026-11-28): postponing or moving tasks through the project row must look like doing it
through the goal row. The result shows at once and the write runs in the background.

- **Postpone from the project header (All Projects).** `DueDateSinglePopup` runs the cloud postpone
  through `postponeProjectWithMotion` (`projectPostponeMotionRegistry.js`). When the preview
  (`buildProjectPostponePreview`, the same rows `postponeProjectTasks` will preview) leaves nothing on
  the card's Today list (`countTodayItemsLeftAfterProjectPostpone`), the whole card plays the
  goal-row exit (`sectionPostponeExitMotion.js`, extracted unchanged from `goalPostponeMotion.js`),
  then the write starts and the card stays `display: none` while the preview is live. A failure clears
  the preview, so the card returns and `DueDateModal` shows its alert. A task that arrives meanwhile
  also brings the card back, and the live data drops the card on success. A goal reminder the
  postpone does not move (see the follow-up below), suggestions, tasks to review, observed/workstream rows, a selected project, filters or OKRs keep the
  old row-level preview. Rows to review stay out of the row preview (AT-2635), so they also keep the
  card.
- `ParentGoalSection` returns null when the project preview hides all of its rows. A goal postpone
  already did this (AT-2160). Before, an empty goal header stayed until the callable answered.
- The saving spinner on the project header and the milestone row is gone. The goal row never had
  one, and it read as "still waiting".
- **Move through the task DV's Project row.** `ProjectPicker` shows the destination
  (`handoff.targetProject`) at once, without the "working on it" spinner. The 90s "taking longer"
  notice keeps the destination. A failed move clears the handoff, so the row names the current
  project again, and `useTaskProjectMoveHandoff` shows "Task move failed". The DV still switches
  projects only when the destination document exists (AT-3156).

The goal row's own postpone (`goalPostponeMotion`) and the DV Goal row are unchanged. The tests that
pin this: `projectPostponeMotion.test.js` (including a goal-row regression case),
`__tests__/TaskListView/ProjectPostponeGoalSectionHide.test.js`, `ProjectPickerPending.test.js`,
`DueDateSinglePopup.test.js` and `UpcomingMilestoneRow.test.js`.

### Follow-up: the project postpone also moves the user's Today goals (AT-3188, 2026-11-30)

Karsten: postponing through the project row must move the goals too. Before, a goal on Today through
its own reminder vanished with its rows and came back as an empty Today goal after the write.
Decided with him: **every** goal the actor's Today shows in that project through the actor's own
reminder moves, with or without tasks today. Auto uses the goal's own ladder.

- **Scope (cloud, `isGoalOnActorsToday` in `functions/Tasks/projectPostponeService.js`):** the actor is
  in `assigneesIds`, `assigneesReminderDate[actor]` is today or overdue (not Someday), the goal is not
  completed (100 % or dynamic 100 %), readable, and has the board's owner (`ALL_USERS`; the actor in a
  guide). The query is `assigneesIds array-contains actor`, a single-field index. Other assignees'
  reminders, `startingMilestoneDate`/`completionMilestoneDate` and goals with a later or Someday
  reminder are never written.
- **Semantics = goal row:** only `assigneesReminderDate.<actor>` is set (date, Someday or Auto via
  the goal ladder, which has the task ladder's steps, so `getDateToMoveTaskInAutoPostpone` with
  `isObservedTask=false` computes it in the user's timezone). `timesPostponed` grows when the reminder
  moves later and not to Someday. **No cascade to the goal's tasks:** the same transaction already
  moves exactly the tasks in scope. A cascade would move them twice and would also take tasks the
  project postpone leaves (other reviewers).
- **One transaction, one undo record** with `objectType: 'goal'` operations (dotted reminder field,
  `beforeMissingFields` for an absent `timesPostponed`, `skipIfMissing`). The 450 limit counts tasks
  and goals together. The response has `updatedGoalCount`. A deduplicated retry splits its stored
  operations into task and goal counts. A project with only a Today goal is not a no-op any more.
- **Client overlay:** `beginProjectPostpone` also previews the eligible goals that the project's own
  board holds (`loadedProjectGoals`: `openTasksStore[projectId + uid]`, `ACTIVE_GOALS_INDEX`, passed
  in by the caller so the light undo module never imports `openTasks.js`).
  `isGoalHiddenByProjectPostpone` hides `EmptyGoal` while the goal still has the reminder it had at
  selection time and the target leaves today. So the task echo, which lands first and turns the
  section into an empty goal, no longer shows it again. Any reminder change (the cloud echo, undo,
  another edit) or the goal leaving the board retires that goal's preview. A failure clears the
  whole overlay, so the goals return and `DueDateModal` shows its alert. The success path keeps the
  overlay for the echo window also when only goals were moved.
- `ParentGoalSection` still hides when the preview hides all its rows, unless its goal stays on Today
  through its own reminder (`goalStaysTodayThroughProjectPostpone`: out of scope, or a same-day date).
  Such a goal keeps its header instead of vanishing and coming back.
- `countTodayItemsLeftAfterProjectPostpone` counts each Today goal once (empty goals are a subset of
  the active ones) and skips goals the preview hides. So a card whose only other entry is the user's
  own Today goal now plays the whole-card exit.
- The dialog text says "tasks and goals" (new key in all three languages).

Tests: `functions/Tasks/projectPostponeService.test.js` (scope, out-of-scope goals, guide owner,
auto ladder, Someday, undo record, shared limit, retry counts, goal-only project),
`__tests__/TaskListView/ProjectPostponeGoalReminder.test.js` (real overlay + `EmptyGoal`: pending,
task echo, success without reappearance, failure rollback, Auto/Someday, same-day, out-of-scope,
undo, live edit, limit), `ProjectPostponeGoalSectionHide.test.js` and `projectPostponeMotion.test.js`.
