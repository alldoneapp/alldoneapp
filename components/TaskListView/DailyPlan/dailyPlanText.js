import moment from 'moment'

import { localizedMoment } from '../../../i18n/localizedMoment'
import { translate } from '../../../i18n/TranslationService'
import {
    DESTINATION_SOMEDAY,
    MILESTONE_OVERDUE,
    MILESTONE_UPCOMING,
    RULE_FOCUS,
    RULE_MILESTONE_AT_RISK,
    RULE_WORKED_ON_YESTERDAY,
    RULE_YOUR_MUST,
    getDestinationDate,
    getGoalWorkDay,
} from '../../../utils/dailyPlan/dailyPlanModel'

/** "Thu 26 Nov" (with the year when it is not this year). */
export const formatPlanDate = (date, nowMs = Date.now()) => {
    const value = localizedMoment(date)
    const dayAndMonth = value.locale() === 'de' ? 'dd D. MMM' : 'ddd D MMM'
    return value.format(value.year() === moment(nowMs).year() ? dayAndMonth : `${dayAndMonth} YYYY`)
}

/** "Milestone Thu 26 Nov" / "Milestone Thu 26 Nov overdue" for an active goal milestone, else ''. */
export const getMilestoneText = (candidate, nowMs = Date.now()) => {
    const milestone = candidate.milestone
    if (!milestone || (milestone.status !== MILESTONE_UPCOMING && milestone.status !== MILESTONE_OVERDUE)) return ''
    return translate(
        milestone.status === MILESTONE_OVERDUE ? 'dailyPlan milestone overdue' : 'dailyPlan milestone date',
        { date: formatPlanDate(milestone.date, nowMs) }
    )
}

/** "you worked on this goal yesterday"; on a Monday "… on Friday" (`getGoalWorkDay`). */
export const getGoalWorkText = (nowMs = Date.now()) =>
    translate(
        moment(nowMs).diff(getGoalWorkDay(nowMs), 'days') > 1 ? 'dailyPlan reason friday' : 'dailyPlan reason yesterday'
    )

/** Why Anna made the task a Must, in a few words behind its name. */
export const getMustReason = ({ rule, candidate }, nowMs = Date.now()) => {
    if (rule === RULE_YOUR_MUST) return translate('dailyPlan reason your must')
    if (rule === RULE_FOCUS) return translate('dailyPlan reason focus')
    if (rule === RULE_MILESTONE_AT_RISK) return getMilestoneText(candidate, nowMs)
    if (rule === RULE_WORKED_ON_YESTERDAY) return getGoalWorkText(nowMs)
    return translate('dailyPlan reason ranked')
}

/** `key` for several, `key one` for exactly one ("1 task is", "5 tasks are"). */
export const translateCount = (key, count, params = {}) =>
    translate(count === 1 ? `${key} one` : key, { ...params, count })

/** What the button of the plan step does; the Should part only when there is one. */
export const getMustApplyText = ({ mustCount, shouldCount }) => {
    if (mustCount === 0 && shouldCount === 0) return translate('dailyPlan must apply none')
    if (shouldCount === 0) return translateCount('dailyPlan must apply', mustCount)
    if (mustCount === 0) return translateCount('dailyPlan should apply', shouldCount)
    return translate('dailyPlan must should apply', { must: mustCount, should: shouldCount })
}

/** "On workdays you usually finish 30–35 tasks.", '' when that is not known. */
export const getUsualText = throughput => {
    const usual = throughput?.usual
    if (!usual) return ''
    return translate(throughput.weekend ? 'dailyPlan usual weekend' : 'dailyPlan usual workday', {
        range: usual.min === usual.max ? `${usual.min}` : `${usual.min}–${usual.max}`,
    })
}

const DESTINATION_LABEL_KEYS = {
    '1d': 'Tomorrow',
    '3d': 'dailyPlan destination 3d',
    '1w': 'dailyPlan destination 1w',
    '1m': 'dailyPlan destination 1m',
    '3m': 'dailyPlan destination 3m',
    '6m': 'dailyPlan destination 6m',
    '1y': 'dailyPlan destination 1y',
    [DESTINATION_SOMEDAY]: 'Someday',
}

/** "In 1 week"; for a date picked in the popup "In 12 days". */
export const getDestinationLabel = (key, nowMs = Date.now()) => {
    if (DESTINATION_LABEL_KEYS[key]) return translate(DESTINATION_LABEL_KEYS[key])
    const days = moment(getDestinationDate(key, nowMs)).startOf('day').diff(moment(nowMs).startOf('day'), 'days', true)
    return translate('dailyPlan destination days', { count: Math.round(days) })
}

/** "Thu 26 Nov" (with the year when it is not this year); empty for Someday. */
export const getDestinationDateText = (key, nowMs = Date.now()) => {
    if (key === DESTINATION_SOMEDAY) return ''
    return formatPlanDate(getDestinationDate(key, nowMs), nowMs)
}
