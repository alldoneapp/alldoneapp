# Daily plan — "Plan my day" (AT-3142)

The user sees how much they usually finish and what is still open today, Anna suggests the **Must** tasks,
and one tap per task changes that. Everything else is postponed in the normal lists.

**Redesigned 2026-12-21 (owner's decision).** The first version (November) filled a time budget (80 % of the
free working time) with Must / Should / Could tasks, then asked in a last step where to move the rest. The owner did
not understand which tasks the plan step showed or what its button did. Gone since then: capacity and calendar in the
dialog, estimates, Should / Could, "Not today", overload help, search, the last step ("postpone the rest?"), and
with it the switch to a filtered Today after Apply. Without a calendar a small link under the list still
leads to the settings (it replaces the connect-calendar banner; nothing in the dialog needs a calendar).

## Flow and files

| Step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Where                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry: ONE button with the remaining time, "☀ 1h 30m frei · Tag planen" (All projects line, task boards and My Day); once the day is planned "☀ 1h 30m frei, um alles zu schaffen"; a click always opens the dialog (AT-3315, owner 2026-12-21: no menu, no task count). Quiet style (AT-3332): no blue outline, the neutral surface of the ⋮ button beside it, time in Text01 medium, icon and "Tag planen" in Text02 regular; only a planned day keeps its light blue tint; browser focus ring kept. Pinned by `DailyPlanEntry.test.js` and `browser-tests/at3315` | `components/TaskListView/DailyPlan/DailyPlanEntry.js`, mounted by `Header/AllProjectsLine/AllProjectsMeetingTime.js` (shares its `useMeetingTimeToday` view, no extra listeners) |
| 1. "Suggested to postpone": always the first step (AT-3359, see below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `DailyPlanModal.js`, `DailyPlanPostpone.js`                                                                                                                                      |
| 2. "Your open tasks for today": the two numbers, then every open task per project with its Should and Must button                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `DailyPlanModal.js`, `DailyPlanMust.js`                                                                                                                                          |
| Project line, the same in both steps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `DailyPlanProjectLine.js`                                                                                                                                                        |
| Must proposal, list, payload                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `utils/dailyPlan/dailyPlanModel.js` (pure)                                                                                                                                       |
| "On workdays you usually finish 30–35 tasks"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `utils/dailyPlan/dailyThroughput.js` (pure), read by `loadDoneTasksByDay`                                                                                                        |
| Apply (one transaction + one undo record + plan record)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `functions/Tasks/dailyPlanService.js`, callable `applyDailyPlanSecondGen`                                                                                                        |

## The Must step

- **Layout** (owner 2026-12-21): the title is the number ("You still have 66 open tasks"), below it the question
  ("Decide which ones matter most to you today."), one line on what Anna proposes and what a tap does, one grey line
  with the usual day and what is finished, then what the first step postponed. The way back
  is the button "Back to postponing" (stacked under the main button on phones), no second link. Then
  per project ("3 Must · 11 open") its tasks under their goals, no indentation. Projects in sidebar order; the focus
  task's project is not moved up as on Today. **A tap never moves a row**. The reason is
  grey text behind the name and only shown while Anna's proposal stands. One primary button per step.
- **Goals as in the task list, in both steps** (owner 2026-12-21; `DailyPlanGoalGroups.js`, `groupRowsByProject`): the
  goal order comes from the list's own `sortGoalTasksGorups` (`utils/backends/goalTaskGroupOrder.js`, pure): milestone,
  board order, the user's own goals first, general tasks last; the group of the focus task on top. Inside a group:
  focus task, priority, list order. So Anna's Must tasks stand at their goal and no longer lead the project. Goals or
  milestones not loaded: everything is a general task and no goal line is shown, as in the list. Unlike there, tasks of
  the list's extra sections (workflow, mentions, observed) stand under their goal too.
  They also look like there: a card in the project's color with progress box and progress bar in its header. The dialog is
  navy in both color modes, so the colors are mixed for navy (`tintForContrast`), not read from the project palette.
- **Two buttons per task, Should left of Must** (owner 2026-12-21, `role="switch"`): they set or take away the
  normal task priority (`togglePriority`), so a task has one of the two at most. A stored Should starts switched on;
  Anna proposes only Must. Taking away a Must that was set on a stored Should gives the Should back, a tap on Should then
  removes it. The project line and the button count the Should tasks too.
- **The numbers:** finished tasks per day from `statistics/{projectId}/{userId}` (`doneTasks`, the source of the
  statistics modal), summed over the active projects. "Usually" = 25th to 75th percentile of the last 28 days on which anything was
  finished, only days of the same kind as today (Mon–Fri or weekend), at least 4 of them, else that sentence is left
  out. Unreadable statistics: left out too, never a partial sum. Do not take the number from `inboxDays`: it lacks
  tasks created and finished on the same day (19 instead of 38 on 18 Dec 2026). "Still open" = the rows of the list (no
  meetings).
- **Apply** sends `mode: 'must'`: Must and Should are set or taken away (→ no priority), nothing else changes. Today stays
  unfiltered. Undo is the app's undo bar; to see only Must and Should there is the list's own priority filter.
- **"Reset all priorities"** (owner 2026-12-21, renamed 2026-12-27; `clearPriorities`; an outlined button on the
  right above the Should and Must column, as a text link it
  was overlooked): one tap clears the proposal and the
  stored Must and Should on screen; written with Apply like every other tap. Could do, Do later and observed tasks stay
  as they are.
- **No Must and no Should is a valid choice** (AT-3359, owner 2026-12-27): the button always works and records a planned
  day. An emptied list stays empty in the open dialog, also after going back and changing ticks (`isEmptiedByUser`).
- **The confirmed choice stands for the day** (AT-3359, owner 2026-12-27; `confirmedToday`, `keepConfirmedMust`): opened
  again, the dialog shows the stored Must and Should only. Anna fills nothing up and the focus task is not added, until
  the next day or an Undo. `DailyPlanEntry` knows it from today's plan record, and from the confirmation itself until
  that record arrives. Closing without Apply confirms nothing. `get_day_plan` and the Must card follow the same rule
  (`isPlanConfirmed`, `loadConfirmedToday`) and say `confirmedToday`.
- The step is about priorities, not a "plan" (owner 2026-12-21): its texts and the way to it say so.
- An observed task is listed without a button: its priority is the owner's.
- Nothing is written before Apply. The snapshot of Today is frozen when the dialog opens; the server re-checks
  every task. Deterministic: no model call, no Gold. Manual entry only (no morning popup).

## Which tasks Anna suggests (`proposeMust`)

The Top 3 of the Phase 2 concept (AT-3160): Anna suggests, the user confirms or swaps.

1. **Your own Must tasks** and **the focus task**: always, also when they are more than 3.
2. Up to **3** (`MUST_COUNT`) in all: tasks of **milestones at risk** first, the nearest milestone first. At risk = a
   goal whose **dated** milestone is at most **3 workdays** away (today + 2 more, Mon–Fri, today always counts) or
   **≤ 14 days overdue**. The row names the milestone.
3. Then **goals the user worked on yesterday** (AT-3152, `workedOnYesterday`), at most **2** of the 3 places
   (`CONTINUED_COUNT`), the goal with the most finished tasks first; see below.
4. Then **the project-list order** (`compareByFit`; `functions/shared/projectListOrder.js`, the sidebar's
   `sortIndexByUser`). Strict: a Should in a lower project does not beat an unprioritised task in a higher one. Inside a
   project: Should → Could → none, then an active milestone (fewest workdays left, then more goal work per remaining
   workday, then earlier date), then **fewer postpones first**, then the list order (`sortIndex`).

Never: Do later, observed tasks, and what is ticked in the first step (also after Skip). The due date is not a key (no
aging). Postponing is a signal of LOWER importance: the v1 rule that protected goal work postponed ≥ 3× covered nearly
every goal task in the owner's data and was dropped on 2026-11-24.

**Milestone data** (real model, nothing invented per task): a task's milestone is its
`parentGoalId` goal's `completionMilestoneDate` (`goals/{projectId}/items`, redux
`goalsByProjectInTasks`, loaded per project by the Today list). Goal `scheduleMode: 'fixed'` →
**dated** milestone (may override the project order); `'dynamic'` → rolling **period** milestone such as
"1 Nov – 30 Nov" (only ranks inside its project; otherwise every month end would put all projects
"at risk" at once — in the owner's data nearly all goals are dynamic monthly ones). Neutral (no
milestone effect): no goal, goal in Backlog (`completionMilestoneDate` = MAX_SAFE_INTEGER), goal
100% done, project's open milestones loaded but none on that date (closed), > 14 days overdue
(`stale`; old open milestones from 2023 exist), goal data of the project not loaded or the goal not
readable (`unknown`).

## Server rules (`dailyPlanService.js`)

- Caller = `request.auth.uid`; membership `projects/{pid}.userIds` read inside the transaction;
  task visibility via `canAccessObject`; observer tasks need the caller in `observersIds`. Same
  authority as the existing bulk auto-postpone callable — no escalation.
- Modes: `must` (the dialog: `plan` = Must or Should, `keep` = take a Must away, with `priority: 'none'` also a
  Should, everything else untouched, no Someday holds; a plain `keep` must leave a Should alone, because dialogs
  before the Should button sent it for every untouched one),
  `suggestions` (below), and no mode / `plan` = the November rules, still used by the plan card in chats
  (`chatUiActions.js`) and older clients: `plan` sets Must/Should/Could, `postpone` moves, `keep` turns a
  Must/Should/Could into Do later. Do not change those for the dialog's sake.
- Only open, top-level tasks whose effective due date is today or earlier are changed; anything else
  is returned in `skipped` (`completed`, `not-due-today`, `subtask`, `not-found`).
- Postpone dates are computed on the server: from the allowlisted `destinationKey` the user saw
  (`1d` … `1y`, `someday`, or a `YYYY-MM-DD` after the user's today), or without one (older clients, plan card in chats) from the task's ladder
  step (`getDateToMoveTaskInAutoPostpone(getPostponeStep(task))`). **Someday needs `confirmSomeday`**;
  otherwise the task is skipped and kept (`someday-not-confirmed`).
- Subtasks of a postponed task move with it (as in `autoPostponeTaskCloud`).
- **A goal goes with its last tasks on Today** (owner 2026-12-22, `readGoalsToMove`): when the plan postpones a goal's
  tasks and none of the user's other open tasks of that goal (`currentReviewerId` = user, top level) is due today or
  earlier, the goal moves to the **earliest** date those tasks got (Someday only when they all went there). Otherwise it
  would stay on Today as an empty goal. Only goals on the user's Today through the user's **own** reminder, with the
  project postpone's gates and write (`isGoalOnActorsToday`, `buildGoalOperation` from `projectPostponeService.js`):
  only `assigneesReminderDate.<user>` and the goal's `timesPostponed` change, no cascade to other tasks. The goal
  operation is in the same undo record, with `skipIfChanged`; the response has `updatedGoalCount`. The tasks query
  has equality filters only (single-field indexes).
- One undo record (`users/{uid}/undoActions/{requestId}`, max 450 operations, checked before the
  subtask reads); `requestId` makes Apply idempotent. Every operation has `skipIfChanged: true` and
  `requiredCurrentFields: { inDone: false }`.
- Every applied plan also records its own round (`priorityRounds`, see "Record of the Must/Should choices").
- `localDateKey` must equal the caller's local day (offset-based) — a dialog left open over
  midnight is refused.
- No feed entries are written (same as the project postpone with Undo); the Undo bar shows the action.

## The auto-postpone ladder follows the real move (AT-3177, owner's decision 2026-12-21)

The ladder (3 days, 1 week, 1 month, 3 months, 6 months, 1 year, Someday) used to be indexed by
`timesPostponed`, so a task the owner moved to tomorrow again and again ended at Someday. Now
`task.postponeStep` (0–6) is the option offered next, and **every postpone sets it from the
distance the task was really moved**, by hand or automatically: the first option further away than the
new date. Moved by 7 days → 1 month next; to tomorrow → 3 days next; to Someday → Someday.

- `functions/shared/postponeLadder.js` and its app copy `utils/postponeLadder.js`; the functions test
  runs the same cases on both. Days are counted in the user's time zone from today, not from the old due date.
- Without the field (last moved before it existed) `timesPostponed` decides as before, except in "Plan
  my day": there such a task gets 3 days (never postponed) or 1 week.
- `timesPostponed` still counts every postpone: it is the counter on the task and a feature of the
  prediction. Never rewrite it to steer the ladder.
- Every writer that increments `timesPostponed` also spreads `getPostponeStepUpdate(date, today)`:
  `setTaskDueDate`, `setTaskToBacklog`, `updateTask`, the goal cascades, the nightly auto-postpone, the
  project postpone and the daily plan. A new writer must too, or the ladder stands still. A date that
  is not after today, an earlier date and an observer's own date leave it alone. New occurrences and
  template copies start without it. Undo restores it.
- Goals keep their own ladder by `timesPostponed`. Due dates set by assistants or over MCP never
  counted as postpones and still do not touch the ladder.

## Goals worked on yesterday (AT-3152)

One signal for both steps: how many tasks the user finished yesterday per goal (`countGoalWork`, read by
`loadYesterdaysGoalWork` when the dialog opens).

- **On a Monday "yesterday" is Friday** (owner 2026-12-21, `getGoalWorkDay`); weekend work does not count then. The reason
  says "on Friday". Any other day looks at the day before.
- **Only goals, not projects.** Replayed on the owner's 3–20 Dec 2026, sure postpones (≥ 80 %) that were done after
  all: 5 of 54 (9.3 %) in a goal worked on the workday before, 18 of 562 (3.2 %) for other tasks of the same projects.
  A project alone separates too little, and the project order covers it. Few cases, and Mondays alone (two of them)
  showed no effect: measure again with more days.
- **What counts:** the user's own finished tasks with a goal; no meetings, emails, recurring tasks or subtasks.
- **Must step:** rule 3 above, with the reason "you worked on this goal yesterday".
- **Postpone step:** such a task stays in the list with that reason but starts **unticked** (`continued`), so it can be
  proposed as a Must. A tick by the user wins. The dataset's `preselected` is false for it. The nightly prediction is unchanged.
- Read from the tasks themselves, not `inboxDays` (lacks tasks created and finished on the same day): one query per
  project that has a goal task on Today, on the index of the My Day done list. An unreadable project is left out.
- The first step waits for it up to `SUGGESTIONS_WAIT_MS` (4 s); what arrives later, or after a Skip, is dropped, so no tick or Must changes by itself.

## Suggested to postpone (AT-3177)

The first step of the dialog: the tasks the user would probably postpone anyway (nightly `pTriage` at or above
the slider's value, no hard limit). One button postpones the ticked ones, then the user chooses
the Must tasks; Skip goes on without postponing. Nothing is ever moved without that click.

- **The dialog always opens here and only a click leads to the priorities** (AT-3359, owner 2026-12-27): also while the
  prediction loads, when there is nothing to suggest, when the read failed and when too few days are measured. No timer
  and no arriving data changes the step. Until then it opened on the Must step in those cases, and after 4 s by itself.

- **Layout (owner's feedback 2026-12-21):** one primary button per step, and one flat list: project line, then its tasks, each with how
  far it moves and the date (grey "• In 1 week" behind the name, as in the postpone popup; the date chip on the right opens that popup), no indentation, nothing to expand, no
  destination groups (`PostponeList` in `DailyPlanPostpone.js`). Someday is never proposed, only picked by the user
  (v1 sent everything postponed 6 times or more there: 486 of 768 rows in the owner's week of 14–20 Dec, while the
  owner moves such tasks 1–8 days). A task of a milestone at risk shows "postponing may miss it".
- **The date chip opens the app's postpone popup** (`DailyPlanDateButton.js` → `DueDateModal`, owner 2026-12-21). It
  only reports the choice; the button of the step writes. Its task is a draft **without an id**, otherwise "Auto
  postpone" writes the stored task directly. The date becomes a `destinationKey` (`toDestinationKey`): `1d` … `1y`,
  `someday`, or `YYYY-MM-DD` for any other day. Picking today unticks the task, any later date ticks it. Escape or a
  click beside the popup closes only the popup.
- **How sure Anna has to be is the user's choice** (owner 2026-12-21, two sliders since 2026-12-22): two sliders in
  one row, each from 50 to 95 % in steps of 5 (`DailyPlanCertainty.js`, `CERTAINTY_LEVELS`). **Ticked from** (80 % at
  first, `TRIAGE_THRESHOLD`): a task from this certainty starts ticked (where the project's predictions are reliable
  and no goal was worked on yesterday). **Shown from** (60 % at first since 2026-12-22, owner; was 50 %; `DEFAULT_SHOW_FROM`): a task between the two
  values is listed unticked, a candidate the user can add. One slider pushes the other instead of crossing it
  (`changeThreshold`); both are kept per device (localStorage `dailyPlanCertainty`, `dailyPlanShowFrom`). The step
  stays while any task reaches 50 %, also when none reaches "shown from". The night stores `pTriage` for every task,
  so the sliders need nothing from the server; `offered[].preselected` records how each row started. Owner's days
  15–20 Dec, same-day hits / done misses: 50 % 94.2 / 5.8, 70 % 96.7 / 3.3, 80 % 96.4 / 3.6, 95 % 98.5 / 1.5.
- **What would be left for today** (`DailyPlanDayLoad.js`): open for today − postponed = would be left. Below it the
  **whole day**, finished + left ("81 tasks today: 15 finished + 66 left"), on a bar with the owner's zones
  (2026-12-21; `getDayLoad`, usually 44–55): **green** up to the most the user usually finishes (55), **yellow** up to
  20 % more (66, at least one task), **red** beyond. The limits are these numbers as they are; an earlier version
  subtracted the finished tasks from them ("green up to 40") and was not understood. The badge ("fits", "11 more than
  usual", "26 too many") counts the open tasks beyond green. The bar's width is the day with nothing postponed, so the
  zones stand still under the slider. No bar and no badge when "usually" is unknown.
- **More later the same day**: the button in the All projects line opens this step again, also after a
  plan was applied. Every round is its own request, undo record and `suggestions/{requestId}`.
- **Names** in both steps are rendered like in the task lists (`DailyPlanTaskName`: `extendedName` through
  `WordsList`; plain names stay one `Text`). A tag opens its target and never ticks the row; one that opens inside
  the app closes the dialog, which would cover it.
- The hint (`dailyPlan suggestion hint`) names the basis: the day's `predictionDays` (at most `HISTORY_DAYS` = 28).
- **At least 7 measured days** (`MIN_MEASURED_DAYS`, `readMeasuredDays`; owner 2026-12-21). Without the
  bar two morning postpones on one day were enough for a suggestion. Until then this step shows
  "3 of 7 days measured" and what comes then (`MeasuringCard`); its text names the 11:00 cutoff
  (`MORNING_CUTOFF_HOUR`) and the 4 weeks. A missing record today (new user, or the first hour of the
  day) takes the number from yesterday's record; unreadable or failed predictions show no card. The nightly
  prediction itself still runs from day 1, so its scores (and preselection) build up meanwhile.
- Learning curve, replayed on the owner's 11–20 Dec 2026 with only the last k days as history: same-day hits
  94.5 % (k=1), 95.3 % (3), 97.0 % (7), 95.6 % (10), 96.2 % (14). It gets better in the first week and
  then stays level, so the text does not promise more than that.
- Ticked tasks are never proposed as a Must (`getHeldKeys`), unticked ones can be. A task the user makes a Must or a Should is
  not offered when they go back.
- `utils/dailyPlan/dailyPlanSuggestions.js` (pure). The dialog reads today's
  `inboxDays/{date}` when it opens (`loadTodayInboxDay`). **The step never disappears silently** (2026-12-21: the
  read was given up after 4 s and the owner landed on the plan without a hint; right after a reload it took
  2.2 s in Chrome). `SuggestionsStatus` says that the suggestions are loading, offers another try when the read
  failed, or says that there is nothing to suggest, here and above the list of the second step. While they load, Skip
  stands on the left, so that no tap meant for it hits the postpone button that appears on the right. After a Skip the
  back button leads to them once they arrive. A late arrival never changes the shown Must proposal; it is taken over
  when the user opens the step. A day recorded without
  `preselect` (before schema 4) starts ticked. Requiring it hid the whole step on the day of the update (2026-12-21):
  the night before had been recorded by the old version.
- The list is from midnight, so Must, Should, focus and milestone at risk are checked again.
- **Ticked by default** = `prediction.preselect`, set at the snapshot (`buildReliability`,
  `isPreselected`): the project's share of sure postpones that were done after all over 28 days,
  shrunk towards the user's overall share (20 pseudo-cases), is ≤ 5 %, with ≥ 20 cases overall.
  A project without a sure task follows the others: ticked when any project is reliable.
  Other projects are listed unticked with "prediction less reliable here, please check". No project is
  hardcoded.
- Callable `mode: 'suggestions'`: only postpones, its own undo record, **no** `dailyPlans` record (so
  the button and the Someday holds are unaffected). It writes
  `inboxDays/{date}/suggestions/{requestId}` with every offered row and what the user made of it.
- Closing the day adds `suggestion` to those tasks and `suggestionCounts` (offered, accepted,
  declined, redirected, declinedDone). Confirmed moves are not unprompted moves: keep them apart when
  judging the prediction.

## Record of the Must/Should choices (`priorityRounds`)

`users/{uid}/inboxDays/{YYYY-MM-DD}/priorityRounds/{requestId}` (`functions/Tasks/priorityRounds.js`), so that the Must
proposals can learn from the user's choices later. **Nothing learns from it yet.** One document per Apply, written in
the same transaction as the plan. `dailyPlans/{date}` stays the latest plan only (Someday holds, the "Plan my day" button).

- Fields: `schemaVersion`, `localDateKey`, `requestId`, `actionId` (null when no task changed), `appliedAt`,
  `timezoneOffset`, `mode` (`must` = the dialog, `plan` = plan card in a chat or an older client, without a
  proposal), `undoneAt`, `tasks`.
- Per task: `key` (joins `inboxDays/{date}.tasks`), `proposedTier` / `proposedRule` (Anna; `must` with a rule, or
  `later`), `priorityBefore` (stored when Apply ran) and `priorityChosen`: `must_do`, `should_do` or `none` = neither
  of the two, also when a Could do or Do later stays on the task (`could_do` only from a chat card). A rejected
  proposal is `proposedTier: 'must'` with another `priorityChosen` than `must_do`.
- Not in it: skipped tasks, observed tasks, postpones (they are `events` of the day).
- **`yourMust` is not always the user's own choice.** A Must accepted in one round is a stored Must in the next and
  comes back as `yourMust`, on the same day or, when it stays open, on a later one. Look for the earlier round with the
  same key and another rule before counting it as the user's.
- **Undo** sets `undoneAt`, Redo sets it back to null; the choices stay. Leave undone rounds out when learning. The
  undo record itself expires after 7 days, so the round has to know. It names only the day (`priorityRoundDate`);
  `reverseAction` builds the path below the caller, because the owner can write undo records.
- **A retry** is recognized by the undo record or, when no task changed, by the round. Before, a late retry of such an
  Apply replaced a newer plan.
- Known gaps: rounds before this change are lost except the last one of each day in `dailyPlans`. Must and Should set
  in the normal task list are recorded only since then, see below.

**Must and Should outside the dialog: `inboxDays/{date}/priorityChanges/{eventId}`** (`recordInboxPriorityChange` in
`inboxDayDataset.js`, from `onUpdateTaskSecondGen`; owner's decision 2026-12-21). One document per Must or Should set or
taken away on an open top-level task that is due today or earlier, for the user who has it on their Today.

- Fields: `at`, `key`, `from`, `to`, `editorId`, `editionDate`, `viaUndo`, and `task` = its features before the change.
- `editorId` tells the user's own choice from an assistant's or a colleague's. `viaUndo` = an Undo or Redo (it stamps
  no edit, so `editorId` is the editor before it).
- **Changes from the dialog or a chat card are left out**: Apply stamps its tasks with the round's `appliedAt`, and
  the trigger looks for a round with the task's `lastEditionDate`. The Undo of a round is left out the same way.
- A postpone clears the priority too, but it takes the task off Today and is already in `events`.
- Kept apart from `events`, because closing the day counts every document there as a postpone.
- Cost: 2 reads and 1 write per such change, nothing for any other task update.
- Known gaps: a task created with a Must or Should (no update), a Must set on a task due later, a change made while
  the trigger fails (no retry).

## Undo: `skipIfChanged`

`functions/shared/UndoActionService.js` accepts an opt-in `skipIfChanged` per operation: when the
object no longer matches `after`, that operation is skipped (recorded in `skippedOperationIndexes`)
instead of failing the whole action. Membership and visibility checks still apply. Operations
without the flag keep the all-or-nothing behaviour. Used only by the daily plan.

## Nightly auto-postpone interaction

`users/{uid}/dailyPlans/{YYYY-MM-DD}` (server-written; owner-readable, client writes refused in
`firestore.rules` via `isServerOwnedUserCollection`) stores `somedayHoldTaskKeys`: tasks whose next
ladder step was Someday and that the user kept. `processUserAutoPostpone` reads the **latest**
plan's holds and does not send those tasks to Someday (`isHeldFromSomeday`); earlier ladder steps
run unchanged. If the record cannot be read the run **fails closed** (no automatic Someday for that
user that night). A new applied plan replaces the holds; Undo does not clear them (conservative).

## Tests

- `utils/dailyPlan/dailyPlanModel.test.js` — Must proposal (own Must, focus, milestones, project order, never Do
  later / observed / held), list and payload, destinations, milestone resolution from goal data (dated/period/
  backlog/done/closed/overdue/stale/unknown), workdays. `dailyThroughput.test.js` — the usual range.
- `components/TaskListView/DailyPlan/DailyPlanModal.test.js` — the dialog end to end with a stubbed callable (Must
  step, numbers, apply, offline, observed tasks, suggestions step, measuring card); `DailyPlanEntry.test.js`.
- `utils/backends/Tasks/dailyPlan.test.js` — today's prediction record, statistics per day, yesterday's goals (Monday → Friday), request mode.
- `functions/Tasks/dailyPlanService.test.js` — validation, permissions, Someday confirmation,
  observed tasks, subtasks, idempotency, day check, focus refresh, limits, Apply → edit → Undo, `must` mode, the record of each round (two rounds, rejected proposal, retry, Undo).
- `functions/Tasks/inboxDayDataset.test.js` — the day record, postpone events, Must/Should changes outside the dialog.
- `functions/Tasks/autoPostponeTasksCloud.test.js` (holds), `functions/shared/UndoActionService.test.js`
  (`skipIfChanged`), `__tests__/Firestore/firestoreRules.emulator.test.js` (dailyPlans server-owned).
- `utils/dailyPlan/dailyPlanSuggestions.test.js`, `functions/shared/postponeLadder.test.js` (app and
  functions copy), `utils/backends/Tasks/recurrenceOriginalDueDateWrites.test.js` (a postpone by hand).
- `browser-tests/at3142/run.js` — real Chromium, synthetic data, network blocked: Must step with one tap, apply, plan
  filter and undo, the sentences for a new user and after finished tasks, the suggested-to-postpone step (desktop and
  390 px), the order of the steps with a slow, empty or failed read, reset and confirm without Must and Should and
  opening again (AT-3359), goals worked on yesterday in both steps, milestone at risk with its reason, 390 px without horizontal overflow.

## Known limits / follow-ups

- Workdays are Mon–Fri; holidays and personal days off are not known.
- Goal/milestone data comes from what the Today list has loaded; a project whose goals are not
  loaded yet is ranked without milestones (never with a guessed date).
- Assistants and MCP clients: see "Assistant and MCP tools" at the end of this file.
- "n left" counts planned tasks still open and due today; a planned task postponed by hand later
  counts as no longer left.
- Firestore rules change is live only after `deploy:firestore:rules:production`.

## Daily inbox dataset (`inboxDays`, AT-3167)

Goal: learn how the owner cleans up 100+ due tasks every morning (most of them postponed by
swiping left) so it can be automated. Before this nothing stored the Today list at the start of a
day, and project-line, goal and "Plan my day" postpones wrote no history (their undo records expire
after 7 days). Everything lives in `functions/Tasks/inboxDayDataset.js` (`inboxDayDataset.test.js`);
it only records, never changes a task.

- **`users/{uid}/inboxDays/{YYYY-MM-DD}`** — written by the hourly `autoPostponeOverdueTasksSecondGen`
  run, right after `processUserAutoPostpone`, for every active user (auto-postpone on or off), once
  per local day (the record itself is the marker). `tasks` is the Today list the user wakes up to:
  the same queries as the nightly auto-postpone (`collectEligibleTasksForProject` with
  `thresholdDays: 0`: open, top level, visible, due today or earlier, observed tasks by the observer's
  date). Each entry: key, name (≤ 200 chars), due date, overdue days, created, timesPostponed,
  priority, estimate, goal, recurrence, focus, subtask count, origin (`calendar` / `email` / `other`
  creator / `self`), creatorId, and from schema 2 (AT-3185, 2026-12-01) the features below. Capped
  at 500 (`truncated`). The day also stores `projectCount`, the scale of `projectRank`.
    - **People** (`getPeopleFeatures`): `waitingForOther` = the next step is another person's or
      team's (an observed task someone else is on; a task of the user's own `ws@` workstream does not
      count). Schema 1 computed it only for non-observed tasks whose reviewer was someone else, which
      the Today queries never return, so it was always false: ignore it in schema-1 days.
      `reviewForOther` = the user reviews a task owned by another person. `observerCount` /
      `hasOtherObservers` = people other than the user following it. `othersWaiting` = other observers
      or a review for its owner: the "someone is waiting" hard limit of the planned automation.
    - **Last edit**: `lastEditionDate`, `lastEditorId` (as stored; a postpone is an edit too).
    - **Project order**: `projectRank`, 0 = top of the user's sidebar (`sortIndexByUser[uid]`
      descending, then name, as `getOpenTasksForAllProjects`).
    - **Milestone** of the task's goal, by the rules of "Plan my day" (`resolveTaskMilestone`,
      counted in the user's time zone): `milestoneStatus` (`none` / `unknown` / `upcoming` / `overdue`
      / `stale`), `milestoneKind` (`dated` = fixed, `period` = dynamic), `milestoneDate`,
      `milestoneWorkdaysLeft`, `milestoneAtRisk` (dated and ≤ 3 workdays left or ≤ 14 days overdue).
      The snapshot reads the goals of each project's Today tasks and the project's open milestones
      (`goalsMilestones/{pid}/milestonesItems`, `done == false`); if that read fails the status is
      `unknown` and the snapshot still completes.
    - An event's task (below) has no project or goal reads: `projectRank: null` and
      `milestoneStatus: 'unknown'` for a goal-linked task. Events carry `schemaVersion` from 2 on.
- **`…/events/{eventId}`** — one per move off Today, from any path, written by
  `onUpdateTaskSecondGen` (`recordInboxPostponesIfChanged`): the primary due date (for
  `currentReviewerId`, else `userId`) or an observer's date moved later, from today-or-earlier to a
  later day in that user's time zone. Carries from/to, `toSomeday`, `editorId`, `editionDate` (bulk
  paths stamp one action's tasks with the same value) and the task's features from _before_ the move.
  Only a due date moved later costs anything (one `users/{uid}` read for the time zone); assistants
  and workstreams have no user doc and are skipped. Done tasks and subtasks never count.
- **Closing a day** — the next day's run adds `outcome` to every listed task: `done` (with
  `completedAt`), `postponed` (a move was recorded that day), `left` (still due, or later-dated with
  no move that day: `movedAfterDay`, i.e. the nightly auto-postpone moved it after the day ended),
  `gone` (deleted, became a subtask, no longer on this user's Today). `addedTasks` are the tasks that
  came onto Today after the snapshot and were postponed or left open; added tasks that were also
  finished the same day are not captured. Events before the snapshot (the nightly auto-postpone) are
  counted in `postponeEventsBeforeSnapshot` and never treated as decisions about the day
  (`snapshotAt` is the moment the list was read, after that run's auto-postpone writes, not the
  run's start time).
- **Anna's proposal** — "Plan my day" sends `proposedTier` / `proposedRule` per row (the proposal as
  it stood at Apply; since 2026-12-21 only `must` or `later`) and until then `budgetMinutes`; the server keeps only known values
  and stores `proposal: [{ key, tier, rule, decision }]` and `budgetMinutes` in the
  `dailyPlans/{date}` record. Descriptive only: it never decides what Apply writes. Keys are
  `${projectId}:${taskId}` in both collections, so a day's plan joins its inbox day. Every round of the day with the
  priority before and the user's choice: `priorityRounds` above.
- Both collections are server-owned and owner-readable (`isServerOwnedUserCollection`), pinned in the
  rules emulator suite. Live only after `deploy:firestore:rules:production`; until then the owner
  could also write them (nothing reads them for authority).
- Known gaps: a move made while the trigger fails is lost (no retry); history before 2026-11-26 is
  only in the per-task feed archive (`oldFeeds/{projectId}/{DDMMYYYY}/…`, server-only, never
  trimmed), which has every swipe and auto-postpone but no project-line, goal or plan postpone.
  Capacity cannot come from `inboxDays` alone: tasks created and finished on the same day never
  appear in it, so count real completions for that.
- **Silent prediction and hit rate (Phase 1, AT-3168/AT-3169, schema 3, 2026-12-01)** —
  `functions/Tasks/inboxDayPrediction.js`. At the snapshot, after yesterday is closed, the last 28
  closed days (`loadHistoryDays`, 28 doc reads per user and day) feed weighted counts (half-life 14
  days) per task key, per `project|origin|postpone bucket`, per `origin|postpone bucket` and overall.
  Each level is shrunk towards the next broader one (20 pseudo-cases; a task's own history 3), so a
  small group leans on the broad rate. Every entry gets `prediction`: `rec` (`keep` / `postpone` /
  `someday`), `conf`, `pDone`, `pTriage` (moved off Today by the user before 11:00 local time),
  `pSomeday`, `basis` (`task` / `segment` / `group` / `all` / `none`), `n` and `hardLimits` (Must,
  focus, calendar, milestone at risk, someone waiting, new: < 48 h and never postponed). A hard
  limit always gives `keep`, the probabilities stay for analysis. `postpone`/`someday` only from
  `pTriage` ≥ `TRIAGE_THRESHOLD` (0.8 since 2026-12-07, before 0.5). No closed day yet: `basis:
'none'`, nothing predicted. The day stores `predictionDays`. Closing the day adds
  `predictionScore` (`scorePredictions`): triage precision/recall (a predicted postpone vs a move
  off Today by the user that day at any time, `hitRule: 'sameDay'` since 2026-12-07; the
  morning-only share stays as `morningHits`/`morningPrecision`), done misses (predicted postpone but done:
  the automation risk, per prediction and per done task), Brier score of `pDone`, someday hits,
  calibration by confidence decile, and the same tallies by origin and by postpone bucket.
  Predictions only use earlier days, so every score is out of sample; nothing is shown or changed
  for the user. Stage 2 (learned rules) and stage 3 (model call for unclear cases) build on this.
- **Revision 2026-12-07 (owner's decision after the first five scored days).** Scores of 2–6 Dec
  used the 0.5 bar and a morning-only hit: weekdays 85–95 %, weekends 0 % because the owner clears
  Today around noon on Saturday and Sunday. Replayed with the same code on the owner's data: same-day
  hit and 0.8 bar give 97.6 % hits and 2.4 % done misses over 2–6 Dec (weekdays 98.5 % / 1.5 %),
  covering about 60 % of the user's moves. Learning `pTriage` from same-day moves instead was worse at
  every bar tried (0.8: 94.6 % / 5.4 %), so the model still learns from morning moves. The Go
  criterion "under 2 % done misses" is read per predicted move (`doneMissRate`); per done task
  (`doneMissShareOfDone`) it stays around 7 %: the misses are tasks postponed 7–18 times that were
  then done after all. Scores stored before the change have no `hitRule`.
- **Reading it: `get_inbox_days`** (AT-3170, assistants and MCP on the same code,
  `functions/Tasks/inboxDayReader.js`, Tools Access key `get_inbox_days`, allowed by default as a
  read of the user's own data). Always `users/{creatorId}/inboxDays`, never another user's. Range
  `startDate`/`endDate` (YYYY-MM-DD, user time zone, default the last 7 days through today, newest
  first). `detail`: `summary` (default, one line per day with counts, ≤ 62 days), `tasks` (every
  entry with its features and outcome, ≤ 7 days: a day has 100+ entries), `all` (also the events,
  ≤ 7 days). A day document without a `tasks` array (only events, before its snapshot) is reported
  in `missingDates`; today has no outcomes until the next run closes it.

## Assistant and MCP tools (AT-3354)

Two tools, the same code for assistants and MCP (`functions/Tasks/dayPlanTools.js`), each with its own Tools Access
and MCP key, allowed by default. An assistant with a stored `allowedTools` list gets them only when they are ticked.

- **`get_day_plan`** reads both steps of the dialog for the requesting user and writes nothing. The server builds the
  proposal (`dayPlanProposal.js`) with the dialog's rules: these moved to `functions/shared/dailyPlan/`, and
  `utils/dailyPlan/*` only binds `moment` and keeps the sliders. Change a rule there, never in one place alone.
- **`show_day_plan_card`** posts one step on a chat card and changes no task. **There is no tool that applies a plan**
  (owner's decision): an agent's "the user confirmed" is only its own statement. The press of the card's owner in
  Alldone applies it (`dayPlanCard.js`, host action `applyDayPlan`), through `executeApplyDailyPlan` with `suggestions`
  or `must`, so undo, idempotency and the dataset records are the dialog's.
- `applyDayPlan` is in `SERVER_ACTION_NAMES` (`chatUiCatalog.js`): no tool schema lists it, and preparing it needs
  `runtime.dayPlanSelection`, which only this tool sets. A card a model or an MCP client writes with it is refused.
- **The card stores ids, dates, priorities and counts, never task names**: every member of the chat can read the
  comment. The app reads the names with the viewer's access and draws the rows for the owner only
  (`ChatUiDayPlanRows.js`).
- A card can lie in the chat for hours, so the press refuses another day (`planOtherDay`) and leaves alone what is now
  the focus task or has another priority than when the card was made; the service skips done and moved tasks.
- `mapTaskData` in Functions drops `priority`. `collectEligibleTasksForProject` therefore returns `storedPriority`.
  The nightly snapshot reads the mapped task, so its entries say `none` for a stored Must or Should (found here, not
  changed).
- Differences to the dialog: default thresholds (60 / 80 %) instead of the sliders kept per device, no guide projects,
  no throughput numbers. A goal the user cannot read counts as unknown.
- Tests: `functions/MCP/mcpDayPlanFlow.test.js` (real MCP server, assistant call, press and undo), `ChatUiCard.test.js`.
