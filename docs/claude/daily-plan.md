# Daily plan — "Plan my day" (AT-3142)

Capacity-aware **positive** daily selection: instead of deselecting dozens of due tasks, the user
reviews Anna's proposal of what fits today, confirms what gets postponed, and works on a focused
Today with one Undo. Approved design: mockup artifact `TzP8PBCGg1d4gB8pmMhF` v2 (project-grouped).

## Flow and files

| Step                                                                                                                                                                                                                                                                     | Where                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry: ONE button with the remaining time, "☀ 1h 30m frei · Tag planen" (All projects line, task boards and My Day); after Apply "… · Plan n/N offen ▾" opens the plan popover (AT-3315)                                                                                 | `components/TaskListView/DailyPlan/DailyPlanEntry.js`, mounted by `Header/AllProjectsLine/AllProjectsMeetingTime.js` (shares its `useMeetingTimeToday` view, no extra listeners) |
| Review (after "Suggested to postpone", if any): one cross-project capacity card, project groups (sidebar order) with selected count + duration subtotal, rows Must → Should → Could, collapsed Not today per project, search, overload help, missing-calendar assumption | `DailyPlanModal.js`, `DailyPlanReview.js`                                                                                                                                        |
| Postpone check: one flat list per project, each task with distance and date (tomorrow … 1 year, Someday), tick per project / task, reconciliation                                                                                                                        | `DailyPlanPostpone.js`                                                                                                                                                           |
| All numbers                                                                                                                                                                                                                                                              | `utils/dailyPlan/dailyPlanModel.js` (pure, `dailyPlanModel.test.js`)                                                                                                             |
| Apply (one transaction + one undo record + plan record)                                                                                                                                                                                                                  | `functions/Tasks/dailyPlanService.js`, callable `applyDailyPlanSecondGen`                                                                                                        |
| Focused Today                                                                                                                                                                                                                                                            | the existing priority filter set to Must/Should/Could (`PLAN_FILTER`); the list stays the normal project-grouped Today                                                           |

## Decisions (agreed with the product owner 2026-11-23)

- **Apply writes real priorities** (shared task fields): planned tasks get must/should/could; a kept
  task's Must/Should/Could becomes Do later so the plan leads the list. Observed tasks: only the
  observer's own due date is ever moved, never the owner's priority.
- **Capacity = 80% of "Time to work"** (AT-3136: working hours minus merged meetings), 20% buffer.
  Note: since 2026-11-23 the header's "Time to work" is the time still available from now; the plan
  still computes the whole working day (`windowMinutes − meetingMinutes`), see
  `calendar-reminders-whatsapp.md`.
  AT-3315: the header button shows the remaining time, the dialog's big figure is labelled
  "frei am ganzen Tag" (`dailyPlan free all day`) and one line (`getHeaderNote` in
  `dailyPlanText.js`) says which is which, also after hours ("Feierabend" in the header, the plan
  still uses the whole day). `computePlanCapacity` was not changed. The dialog has a
  "Zeitstatistik" link under the calculation line (which keeps the meeting time).
  No core/stretch split, no aging quota.
- **Proposal is deterministic** (no model call, no Gold). Ranking revised 2026-11-24 (follow-up to
  !942, see "Ranking" below): your Must tasks, the focus task, milestones at risk, then the project
  list order; filled while it fits. Do later tasks are never proposed.
- Defaults the product owner did not object to: unknown estimates count as **30 min** and are flagged
  (estimate edits in the review are plan-local, not written to the task); **manual entry only** (no
  morning popup, so weekends/vacations need no handling); **Undo skips tasks edited since**.
- Meetings (calendar tasks) are already subtracted as meeting time: never counted, never postponed.
  Tasks waiting for an assistant are not on the user's Today at all, so agent runtime is excluded.
- Nothing is written before Apply. The snapshot of Today is frozen when the dialog opens; the server
  re-checks every task.

## Ranking (revised 2026-11-24, product owner's decisions)

The v1 rule "goal work postponed ≥ 3× is protected and ranked higher" (plus "most postponed" and
"oldest due date" as tie-breakers) was wrong: in the owner's real data almost every goal task had
been postponed ≥ 3×, so it protected nearly everything, and postponing is a signal of LOWER
importance. All in `utils/dailyPlan/dailyPlanModel.js` (`proposePlan`, `compareByFit`):

1. **Your Must tasks**: always in, never dropped (Overload state when they alone exceed the budget).
2. **The focus task**: always in.
3. **Milestones at risk** (may override the project order, with a visible reason): a goal whose
   **dated** milestone is at most **3 workdays** away (today + 2 more, Mon–Fri, today always counts)
   or **≤ 14 days overdue** (counts as due today, 1 workday left). It gets **today's share** of its
   due work = goal work ÷ workdays left, rounded up (goal work = the estimates of the goal's tasks in
   this plan, Do later excluded, review edits included). Tasks of the goal are pulled in, best first,
   until the share is covered (Must/focus/kept tasks of the goal count towards it) and while they fit
   the budget. Nearest milestone first, then project order. Row reason: "Milestone Thu 26 Nov at
   risk · workdays left: 3 · 30m of 1h 30m goal work needed today · ahead of project order"; the
   capacity card counts them ("Planned ahead of the project order …: n").
4. **Everything else in the project-list order** (`functions/shared/projectListOrder.js`, the
   sidebar's `sortIndexByUser` order; NOT the Today display order, which puts the focus project on
   top). Strict: a Should in a lower project does not beat an unprioritised task in a higher one.
   Inside a project: Should → Could → none, then an active milestone (fewest workdays left, then
   more goal work per remaining workday, then earlier date), then **fewer postpones first**, then the
   list order (`sortIndex`). The due date is not a key (no aging).

Fill: walk that order and take each task that still fits the 80% budget (a big task that does not
fit is skipped, a smaller later one may still fit).

**Milestone data** (real model, nothing invented per task): a task's milestone is its
`parentGoalId` goal's `completionMilestoneDate` (`goals/{projectId}/items`, redux
`goalsByProjectInTasks`, loaded per project by the Today list). Goal `scheduleMode: 'fixed'` →
**dated** milestone (may override); `'dynamic'` → rolling **period** milestone such as
"1 Nov – 30 Nov" (only ranks inside its project; otherwise every month end would put all projects
"at risk" at once — in the owner's data nearly all goals are dynamic monthly ones). Neutral (no
milestone effect): no goal, goal in Backlog (`completionMilestoneDate` = MAX_SAFE_INTEGER), goal
100% done, project's open milestones loaded but none on that date (closed), > 14 days overdue
(`stale`; old open milestones from 2023 exist), goal data of the project not loaded or the goal not
readable (`unknown`). Real estimates were 0 on every task due today in the owner's data, so effort
is mostly the 30 min default per task until estimates are maintained.

**Postpone check**: every row is ticked, with the date it moves to (a tap changes it). Someday is
never proposed, only picked by the user (AT-3177; v1 sent everything postponed 6 times or more there,
unticked, which was 486 of 768 rows in the owner's week of 14–20 Dec, while the owner moves such tasks
1–8 days).
A task of a milestone at risk stays ticked but shows "Milestone … at risk: postponing may miss it".
Overload suggestions: weakest first (lowest project first), Could before Should, milestone-at-risk
rows last; Must and focus never.

## Server rules (`dailyPlanService.js`)

- Caller = `request.auth.uid`; membership `projects/{pid}.userIds` read inside the transaction;
  task visibility via `canAccessObject`; observer tasks need the caller in `observersIds`. Same
  authority as the existing bulk auto-postpone callable — no escalation.
- Only open, top-level tasks whose effective due date is today or earlier are changed; anything else
  is returned in `skipped` (`completed`, `not-due-today`, `subtask`, `not-found`).
- Postpone dates are computed on the server: from the allowlisted `destinationKey` the user saw
  (`1d` … `1y`, `someday`), or without one (older clients, plan card in chats) from the task's ladder
  step (`getDateToMoveTaskInAutoPostpone(getPostponeStep(task))`). **Someday needs `confirmSomeday`**;
  otherwise the task is skipped and kept (`someday-not-confirmed`).
- Subtasks of a postponed task move with it (as in `autoPostponeTaskCloud`).
- One undo record (`users/{uid}/undoActions/{requestId}`, max 450 operations, checked before the
  subtask reads); `requestId` makes Apply idempotent. Every operation has `skipIfChanged: true` and
  `requiredCurrentFields: { inDone: false }`.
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

## Suggested to postpone (AT-3177)

The first step of the dialog: the tasks the nightly prediction is sure about (`rec` postpone or
someday, `pTriage` ≥ 0.8, no hard limit). One button postpones the ticked ones, then the user plans
the rest; Skip goes on without postponing. Without such tasks the dialog opens on the plan. Nothing is
ever moved without that click.

- **Layout (owner's feedback 2026-12-21):** one primary button per step (also the connect-calendar
  banner is secondary), and one flat list: project line, then its tasks, each with how
  far it moves and the date (grey "• In 1 week" behind the name, as in the postpone popup; the date chip on the right changes it), no indentation, nothing to expand, no
  destination groups. The first and the last step share it
  (`PostponeList` in `DailyPlanPostpone.js`). Projects are in **sidebar order** in every step; the
  focus task's project is not moved up as on Today.
- The hint (`dailyPlan suggestion hint`) says what "sure" means instead of "Anna is sure": ≥ 80 % and
  4 weeks are `TRIAGE_THRESHOLD` and `HISTORY_DAYS` in `inboxDayPrediction.js`; change the text with them.
- The plan is made when the step is left: ticked tasks are held back from it (`getHeldKeys`),
  unticked ones compete for the day like any other.
- `utils/dailyPlan/dailyPlanSuggestions.js` (pure). The dialog reads today's
  `inboxDays/{date}` once (`loadTodayInboxDay`, never rejects, 4 s limit) and the proposal waits for
  it. No document, offline, or a day before schema 4: no block, everything else works.
- The list is from midnight, so Must, Should, focus and milestone at risk are checked again.
- **Ticked by default** = `prediction.preselect`, set at the snapshot (`buildReliability`,
  `isPreselected`): the project's share of sure postpones that were done after all over 28 days,
  shrunk towards the user's overall share (20 pseudo-cases), is ≤ 5 %, with ≥ 20 cases overall.
  Other projects are listed unticked with "prediction less reliable here, please check". No project is
  hardcoded. Ticked rows take no room in the proposal (rule `suggested`).
- Callable `mode: 'suggestions'`: only postpones, its own undo record, **no** `dailyPlans` record (so
  the pill and the Someday holds are unaffected). It writes
  `inboxDays/{date}/suggestions/{requestId}` with every offered row and what the user made of it.
- Closing the day adds `suggestion` to those tasks and `suggestionCounts` (offered, accepted,
  declined, redirected, declinedDone). Confirmed moves are not unprompted moves: keep them apart when
  judging the prediction.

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

- `utils/dailyPlan/dailyPlanModel.test.js` — capacity, proposal, edits, overload, grouping/sorting,
  destinations, reconciliation, payload; ranking: project order, no postpone
  promotion/protection/aging, milestone resolution from goal data (dated/period/backlog/done/closed/
  overdue/stale/unknown), workdays, share and estimate edits, imminent override, Must/focus first.
- `components/TaskListView/DailyPlan/DailyPlanModal.test.js` — the dialog end to end with a stubbed
  callable (normal, edits, search, overload, missing calendar, postpone, apply, offline, responsive,
  milestone reason + order note, postpone warning, missing goal data, focus project display vs rank).
- `functions/Tasks/dailyPlanService.test.js` — validation, permissions, Someday confirmation,
  observed tasks, subtasks, idempotency, day check, focus refresh, limits, Apply → edit → Undo.
- `functions/Tasks/autoPostponeTasksCloud.test.js` (holds), `functions/shared/UndoActionService.test.js`
  (`skipIfChanged`), `__tests__/Firestore/firestoreRules.emulator.test.js` (dailyPlans server-owned).
- `utils/dailyPlan/dailyPlanSuggestions.test.js`, `functions/shared/postponeLadder.test.js` (app and
  functions copy), `utils/backends/Tasks/recurrenceOriginalDueDateWrites.test.js` (a postpone by hand).
- `browser-tests/at3142/run.js` — real Chromium, synthetic data, network blocked: desktop flow,
  the suggested-to-postpone step (desktop and 390 px), overload, missing calendar, milestone at risk with its reason, 390 px without horizontal overflow.

## Known limits / follow-ups

- Goal work for the milestone share counts only the goal's tasks due today (the plan's snapshot);
  tasks of the goal due later are not loaded on Today and are not counted.
- Workdays are Mon–Fri; holidays and personal days off are not known.
- Goal/milestone data comes from what the Today list has loaded; a project whose goals are not
  loaded yet is ranked without milestones (never with a guessed date).

- Not exposed over MCP / assistant tools yet (parity rule in `mcp.md` applies when it is).
- Estimate edits in the review are not saved to the task.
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
  it stood at Apply, `summarizePlan` rows) and `budgetMinutes`; the server keeps only known values
  and stores `proposal: [{ key, tier, rule, decision }]` and `budgetMinutes` in the
  `dailyPlans/{date}` record. Descriptive only: it never decides what Apply writes. Keys are
  `${projectId}:${taskId}` in both collections, so a day's plan joins its inbox day.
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
