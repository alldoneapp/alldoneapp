/**
 * AT-2436 — the Calendar section is ONE chronological list, and a goal is a heading inside it.
 *
 * The store hands this section its meetings pre-bucketed by goal (`[[goalId, tasks], …]`, one
 * entry per goal plus `NOT_PARENT_GOAL_INDEX` for the meetings with no goal), which is the shape
 * the goal-grouped MAIN list wants. AT-2377 rendered those buckets in that shape and only ordered
 * the buckets among themselves by their earliest meeting — so a bucket stayed CONTIGUOUS, and any
 * meeting the user had assigned a goal to dragged every other meeting of that goal to its position
 * (and, more visibly, pushed the goal's own meeting out of the clock order it belongs in). The
 * reported symptom: an 11:30 meeting carrying a goal rendered *below* the 17:15 one, at the bottom
 * of the section, because its goal card sorted after the whole general bucket.
 *
 * A meeting happens when it happens, so the clock is the only order this section may have. The
 * grouping is therefore rebuilt the other way round: sort ALL the meetings of the day into one
 * chronological list first, then cut that list into RUNS of consecutive meetings that share a goal.
 * A run is what gets a heading — a goal card for a goal run, the "General tasks" header for a run
 * with no goal — which is exactly the requested "General → goal → General" reading, and it falls
 * out of the ordering instead of being a second rule that can disagree with it.
 *
 * Consequences worth knowing:
 *
 *   - A goal whose meetings are separated in time by someone else's meeting is rendered TWICE, once
 *     per run. That is the point rather than a side effect: the alternative is lifting the later
 *     meeting up to the earlier card, which is the bug being fixed. `occurrence` numbers the runs of
 *     one goal so the caller can build a stable React key and a unique `refKey` for each card.
 *   - `goalIndex` stays the index of the goal's bucket in the ORIGINAL `calendarEvents` array, not
 *     the index of the run. It addresses the store bucket (the drag system resolves a drop target
 *     with it), and the buckets are untouched — only their rendering is re-cut.
 *   - Ordering is `compareTasksByCalendarPlacement`, the same AT-2351 rule My Day and the focus-task
 *     pick use, so no two views can disagree about which meeting is next. Ties fall back to bucket
 *     order and then arrival order, so the sort is stable and never swaps two meetings between
 *     renders.
 */

import { buildChronologicalCalendarRuns as buildRuns } from '../../../functions/shared/todayTasks/calendarRuns'
import { compareTasksByCalendarPlacement } from '../../../utils/CalendarTaskOrder'

/** The code is shared with the server, which lists the same runs in the iOS widget. */
export const buildChronologicalCalendarRuns = calendarEvents =>
    buildRuns(calendarEvents, compareTasksByCalendarPlacement)
