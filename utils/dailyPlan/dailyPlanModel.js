/**
 * AT-3142 — "Plan my day" in the app. The rules live in functions/shared/dailyPlan/dailyPlanModel.js, so that the
 * dialog and the assistant and MCP tools (AT-3354) propose the same; here they get the browser's time zone.
 */

import moment from 'moment'

import * as model from '../../functions/shared/dailyPlan/dailyPlanModel'
import { DESTINATIONS, DESTINATION_SOMEDAY } from '../../functions/shared/dailyPlan/dailyPlanModel'

export {
    MUST_COUNT,
    CONTINUED_COUNT,
    UNKNOWN_ESTIMATE_MINUTES,
    MILESTONE_AT_RISK_WORKDAYS,
    MILESTONE_OVERDUE_GRACE_DAYS,
    RULE_YOUR_MUST,
    RULE_FOCUS,
    RULE_MILESTONE_AT_RISK,
    RULE_WORKED_ON_YESTERDAY,
    RULE_RANKED,
    MILESTONE_NONE,
    MILESTONE_UNKNOWN,
    MILESTONE_UPCOMING,
    MILESTONE_OVERDUE,
    MILESTONE_STALE,
    MILESTONE_KIND_DATED,
    MILESTONE_KIND_PERIOD,
    DESTINATIONS,
    DESTINATION_SOMEDAY,
    getDefaultDestinationKey,
    isPlanTodayTask,
    getStoredEstimateMinutes,
    isMilestoneImminent,
    computeGoalEffort,
    compareByFit,
    countGoalWork,
    getGoalWork,
    proposeMust,
    keepConfirmedMust,
    isPlanConfirmed,
    groupRowsByProject,
    isForToday,
    togglePriority,
    clearPriorities,
    isEmptiedByUser,
    buildMustView,
    buildMustRequest,
    toggleTicks,
} from '../../functions/shared/dailyPlan/dailyPlanModel'

/** The date a destination resolves to from `nowMs` (local time), or BACKLOG for Someday. */
export const getDestinationDate = (key, nowMs = Date.now()) => model.getDestinationDate(key, nowMs, moment)

/**
 * A date picked in the postpone popup as a destination: one of DESTINATIONS when it is that day, else 'YYYY-MM-DD'.
 * Null for today or earlier: that is no postpone.
 */
export const toDestinationKey = (dueDate, nowMs = Date.now()) => {
    if (dueDate >= Number.MAX_SAFE_INTEGER) return DESTINATION_SOMEDAY
    const day = moment(dueDate)
    if (!day.isAfter(nowMs, 'day')) return null
    const known = DESTINATIONS.find(({ key, unit }) => unit && day.isSame(getDestinationDate(key, nowMs), 'day'))
    return known ? known.key : day.format('YYYY-MM-DD')
}

/** Workdays (Mon–Fri) from today through the milestone's day; today always counts as 1. */
export const countWorkdaysLeft = (milestoneDate, nowMs) => model.countWorkdaysLeft(milestoneDate, nowMs, moment)

export const resolveTaskMilestone = options => model.resolveTaskMilestone({ ...options, toLocal: moment })

/** The Today tasks of all projects, frozen into plan candidates (see the shared model). */
export const buildPlanCandidates = ({ nowMs = Date.now(), ...options }) =>
    model.buildPlanCandidates({ ...options, nowMs, toLocal: moment })

/** The day that counts as "yesterday" for `countGoalWork`: on a Monday the Friday before (owner 2026-12-21). */
export const getGoalWorkDay = (nowMs = Date.now()) => model.getGoalWorkDay(nowMs, moment)
