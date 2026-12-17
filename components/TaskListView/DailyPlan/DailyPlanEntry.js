import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { shallowEqual, useDispatch, useSelector } from 'react-redux'
import moment from 'moment'

import Icon from '../../Icon'
import AppPopover from '../../UIComponents/ModalShell/AppPopover'
import styles, { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { clearTaskPriorityFilters, setTaskPriorityFilters } from '../../../redux/actions'
import { TASK_PRIORITY_COULD_DO, TASK_PRIORITY_MUST_DO, TASK_PRIORITY_SHOULD_DO } from '../../../utils/TaskPriority'
import { formatPlanDuration, isPlanTodayTask } from '../../../utils/dailyPlan/dailyPlanModel'
import {
    getLocalPlanDateKey,
    undoDailyPlan,
    watchDailyPlan,
    watchDailyPlanUndoStatus,
} from '../../../utils/backends/Tasks/dailyPlan'
import DailyPlanModal from './DailyPlanModal'
import MeetingTimeToday, {
    TIME_BUTTON_DENSITY_FULL,
    TIME_BUTTON_DENSITY_MINIMAL,
    TIME_KIND_UNAVAILABLE,
    buildTimeTooltip,
    getTimeStatus,
    getTimeText,
} from '../Header/AllProjectsLine/MeetingTimeToday'
import useEscapeKey from '../../../hooks/useEscapeKey'
import { alphaColor, themed } from '../../../Themes/colorMode'
import { planStyles as s } from './dailyPlanStyles'

// "Focused Today" is the existing priority filter: after Apply the planned tasks are exactly the
// Must/Should/Could ones (the rest was postponed, or set to Do later when it stays). The list stays
// the normal project-grouped Today, with its own filter chips to switch back.
export const PLAN_FILTER = [TASK_PRIORITY_MUST_DO, TASK_PRIORITY_SHOULD_DO, TASK_PRIORITY_COULD_DO]

/**
 * Planned tasks still open on Today, per project, as a stable string so the selector only
 * re-renders this pill when a count changes (never subscribe to the whole openTasksMap).
 */
export const getOpenPlannedKey = (openTasksMap, planned, userId, endOfDay) => {
    if (!Array.isArray(planned) || planned.length === 0) return ''
    const left = {}
    planned.forEach(item => {
        const [projectId, taskId] = item.key.split(':')
        const task = openTasksMap?.[projectId]?.[taskId]
        left[projectId] = (left[projectId] || 0) + (task && isPlanTodayTask(task, userId, endOfDay) ? 1 : 0)
    })
    return Object.keys(left)
        .sort()
        .map(projectId => `${projectId}=${left[projectId]}`)
        .join('|')
}

const parseOpenPlannedKey = key =>
    Object.fromEntries(
        (key ? key.split('|') : []).map(part => {
            const [projectId, count] = part.split('=')
            return [projectId, Number(count) || 0]
        })
    )

export const summarizeAppliedPlan = (plan, leftByProject, projectOrder = []) => {
    const rank = new Map(projectOrder.map((projectId, index) => [projectId, index]))
    const byProject = {}
    ;(plan?.planned || []).forEach(item => {
        const entry = byProject[item.projectId] || { projectId: item.projectId, count: 0, minutes: 0 }
        entry.count++
        entry.minutes += Number(item.minutes) || 0
        byProject[item.projectId] = entry
    })
    const projects = Object.values(byProject)
        .map(entry => ({ ...entry, left: leftByProject[entry.projectId] || 0 }))
        .sort(
            (a, b) =>
                (rank.get(a.projectId) ?? Number.MAX_SAFE_INTEGER) -
                    (rank.get(b.projectId) ?? Number.MAX_SAFE_INTEGER) || a.projectId.localeCompare(b.projectId)
        )
    return {
        projects,
        count: projects.reduce((total, project) => total + project.count, 0),
        minutes: projects.reduce((total, project) => total + project.minutes, 0),
        left: projects.reduce((total, project) => total + project.left, 0),
    }
}

/**
 * Plan status: `undefined` while the plan record (or its undo record) has not answered yet, so the
 * button never shows "Plan my day" for a moment and then jumps to the active plan (AT-3315).
 */
export const PLAN_STATUS_LOADING = 'loading'
export const PLAN_STATUS_NONE = 'none'
export const PLAN_STATUS_ACTIVE = 'active'

export const getPlanStatus = (plan, undoStatus) => {
    if (plan === undefined) return PLAN_STATUS_LOADING
    if (!plan) return PLAN_STATUS_NONE
    if (!plan.actionId) return PLAN_STATUS_ACTIVE
    if (undoStatus === undefined) return PLAN_STATUS_LOADING
    return undoStatus === 'applied' ? PLAN_STATUS_ACTIVE : PLAN_STATUS_NONE
}

/**
 * The action part of the button: `text` (may be empty), `arrow` ('right' = opens the dialog,
 * 'down' = opens the plan menu, null) and `pending`. The smallest form keeps the time and a
 * visible arrow, never only a hover or screen reader hint (AT-3315).
 */
export const getActionPart = ({ planStatus, applied, density, timeHasText }) => {
    const full = density === TIME_BUTTON_DENSITY_FULL
    const minimal = density === TIME_BUTTON_DENSITY_MINIMAL
    if (planStatus === PLAN_STATUS_LOADING) return { text: '…', arrow: null, pending: true }
    if (planStatus === PLAN_STATUS_ACTIVE && applied) {
        const counts = { left: applied.left, count: applied.count }
        if (full) return { text: translate('planButton plan active', counts), arrow: 'down' }
        if (minimal && timeHasText) return { text: '', arrow: 'down' }
        return { text: `${applied.left}/${applied.count}`, arrow: 'down' }
    }
    if (full) return { text: translate('dailyPlan plan my day'), arrow: null }
    if (minimal && timeHasText) return { text: '', arrow: 'right' }
    return { text: translate('planButton plan short'), arrow: null }
}

const openTimeStatistics = () => {
    const NavigationService = require('../../../utils/NavigationService').default
    const SettingsHelper = require('../../SettingsView/SettingsHelper').default
    const { DV_TAB_SETTINGS_MEETING_TIME } = require('../../../utils/TabNavigationConstants')
    SettingsHelper.processURLSettingsTab(NavigationService, DV_TAB_SETTINGS_MEETING_TIME)
}

// Mounted only while the plan menu is open, so its Escape handler is the newest on the stack.
function EscapeCloses({ onClose }) {
    useEscapeKey(onClose)
    return null
}

/**
 * AT-3315 (Variant A of AT-3313): ONE button for the remaining time and "Plan my day" in the All
 * projects line, styled like the former blue-outlined "Plan my day" button:
 *
 *     ☀ 1h 30m free · Plan my day            no plan: opens the planning dialog
 *     ☀ 1h 30m free · Plan 2/5 left ▾        active plan: opens the plan menu (unchanged actions)
 *     ☾ Done for today · Plan my day         after the working hours: neutral grey, still clickable
 *
 * A click anywhere on it does the one thing; the dialog changes nothing before Apply. The time
 * details stay the tooltip (and the end of the accessibility label); the meeting total is shown in
 * the tooltip and the dialog's calculation line, not in the header. `density` (AllProjectsMeetingTime)
 * shortens the words on narrow lines ("1h 30m · Plan", "1h 30m · 2/5 ▾") and in the smallest form
 * keeps the time with an arrow (› or ▾) as the visible action signal.
 */
export default function DailyPlanEntry({ meetingView, density = TIME_BUTTON_DENSITY_FULL }) {
    const dispatch = useDispatch()
    const userId = useSelector(state => state.loggedUser.uid)
    const projectOrder = useSelector(state => state.loggedUser.projectIds, shallowEqual)
    const loggedUserProjectsMap = useSelector(state => state.loggedUserProjectsMap)
    const filters = useSelector(state => state.taskPriorityFilters, shallowEqual)
    const dateKey = getLocalPlanDateKey()

    const [open, setOpen] = useState(false)
    const [popoverOpen, setPopoverOpen] = useState(false)
    // undefined = not answered yet (see getPlanStatus), null = no plan today.
    const [plan, setPlan] = useState(undefined)
    const [undoStatus, setUndoStatus] = useState(undefined)
    const [message, setMessage] = useState('')
    const [undoing, setUndoing] = useState(false)

    useEffect(() => {
        if (!userId || !meetingView) return undefined
        setPlan(undefined)
        return watchDailyPlan(userId, dateKey, setPlan)
    }, [userId, dateKey, !!meetingView])

    const actionId = plan?.actionId || null
    useEffect(() => {
        setUndoStatus(undefined)
        if (!userId || !actionId) return undefined
        return watchDailyPlanUndoStatus(userId, actionId, setUndoStatus)
    }, [userId, actionId])

    const openPlannedKey = useSelector(state =>
        plan ? getOpenPlannedKey(state.openTasksMap, plan.planned, userId, moment().endOf('day').valueOf()) : ''
    )
    const applied = useMemo(
        () => (plan ? summarizeAppliedPlan(plan, parseOpenPlannedKey(openPlannedKey), projectOrder || []) : null),
        [plan, openPlannedKey, projectOrder]
    )

    const timeStatus = getTimeStatus(meetingView)
    const tooltip = buildTimeTooltip(meetingView)
    const planStatus = getPlanStatus(plan, undoStatus)
    // `applied` exists whenever a plan record does, so an active status always has its counts.
    const planActive = planStatus === PLAN_STATUS_ACTIVE
    const timeText = getTimeText(timeStatus, density)
    const action = getActionPart({
        planStatus,
        applied,
        density,
        timeHasText: !!timeText,
    })

    const description =
        planStatus === PLAN_STATUS_LOADING
            ? translate('planButton a11y loading')
            : planActive
              ? `${translate('dailyPlan pill', { left: applied.left, count: applied.count })}. ${translate(
                    'planButton a11y menu'
                )}`
              : translate('planButton a11y open')
    const visible = [timeText, action.text].filter(Boolean).join(' · ')
    const accessibilityLabel = [visible, description, tooltip].filter(Boolean).join('. ').replace(/\.\./g, '.')
    const setTooltip = useCallback(node => node?.setAttribute?.('title', accessibilityLabel), [accessibilityLabel])

    // The assistant profile board and anonymous sessions get no view (useMeetingTimeToday).
    if (!meetingView) return null

    const full = density === TIME_BUTTON_DENSITY_FULL
    const showingPlan = PLAN_FILTER.every(key => filters.includes(key)) && filters.length === PLAN_FILTER.length
    const neutral = !!timeStatus?.neutral
    const tint = neutral ? colors.Text03 : colors.Primary100

    const onApplied = result => {
        setMessage(
            result?.skipped?.length ? translate('dailyPlan applied with skipped', { count: result.skipped.length }) : ''
        )
        dispatch(setTaskPriorityFilters(PLAN_FILTER))
        // Narrow: the skipped-tasks note has no line of its own, the summary (which shows it) opens.
        if (!full && result?.skipped?.length) setPopoverOpen(true)
    }

    const onPress = () => {
        if (planStatus === PLAN_STATUS_LOADING) return
        if (planActive) {
            setPopoverOpen(value => !value)
            return
        }
        setMessage('')
        setOpen(true)
    }

    const undo = () => {
        if (!actionId || undoing) return
        setUndoing(true)
        undoDailyPlan(actionId)
            .then(result => {
                dispatch(clearTaskPriorityFilters())
                setPopoverOpen(false)
                setMessage(
                    result?.skippedOperationCount
                        ? translate('dailyPlan undo kept edited', { count: result.skippedOperationCount })
                        : ''
                )
            })
            .catch(error =>
                setMessage(
                    error?.code === 'offline' ? translate('dailyPlan offline') : translate('Could not reverse action')
                )
            )
            .finally(() => setUndoing(false))
    }

    const popoverContent = planActive && (
        <View dataSet={{ adPopup: 'true' }} style={[s.card, { width: 320, padding: 16 }]} testID="daily-plan-summary">
            {popoverOpen && <EscapeCloses onClose={() => setPopoverOpen(false)} />}
            <Text style={s.title}>{translate('dailyPlan todays plan')}</Text>
            <Text style={[s.subtitle, { marginBottom: 8 }]}>
                {translate('dailyPlan applied summary', {
                    count: applied.count,
                    duration: formatPlanDuration(applied.minutes),
                    left: applied.left,
                })}
            </Text>
            {applied.projects.map(project => (
                <View key={project.projectId} style={s.tableRow} testID={`daily-plan-summary-${project.projectId}`}>
                    <View
                        style={[
                            s.projectDot,
                            !!loggedUserProjectsMap?.[project.projectId]?.color && {
                                backgroundColor: loggedUserProjectsMap[project.projectId].color,
                            },
                        ]}
                    />
                    <Text style={s.tableName} numberOfLines={1}>
                        {loggedUserProjectsMap?.[project.projectId]?.name || ''}
                    </Text>
                    <Text style={[s.tableCell, { width: 96 }]}>
                        {translate('dailyPlan project left', { left: project.left, count: project.count })}
                    </Text>
                    <Text style={s.tableCell}>{formatPlanDuration(project.minutes)}</Text>
                </View>
            ))}
            <View style={s.chipRow}>
                <TouchableOpacity
                    testID="daily-plan-toggle-filter"
                    style={s.chip}
                    onPress={() =>
                        dispatch(showingPlan ? clearTaskPriorityFilters() : setTaskPriorityFilters(PLAN_FILTER))
                    }
                >
                    <Text style={s.chipText}>
                        {showingPlan ? translate('dailyPlan show all tasks') : translate('dailyPlan show only plan')}
                    </Text>
                </TouchableOpacity>
                {!!actionId && (
                    <TouchableOpacity testID="daily-plan-undo" style={s.chip} onPress={undo} disabled={undoing}>
                        <Text style={s.chipText}>{undoing ? '…' : translate('dailyPlan undo plan')}</Text>
                    </TouchableOpacity>
                )}
                <TouchableOpacity
                    testID="daily-plan-replan"
                    style={s.chip}
                    onPress={() => {
                        setPopoverOpen(false)
                        setOpen(true)
                    }}
                >
                    <Text style={s.chipText}>{translate('dailyPlan plan again')}</Text>
                </TouchableOpacity>
            </View>
            <TouchableOpacity
                testID="daily-plan-summary-time-statistics"
                accessibilityRole="link"
                style={localStyles.statisticsLink}
                onPress={() => {
                    setPopoverOpen(false)
                    openTimeStatistics()
                }}
            >
                <Text style={localStyles.statisticsLinkText}>{`${translate('Meeting time statistics')} →`}</Text>
            </TouchableOpacity>
            {!!message && <Text style={[s.mutedText, { marginTop: 8 }]}>{message}</Text>}
        </View>
    )

    const messageCard = (
        <View
            dataSet={{ adPopup: 'true' }}
            style={[s.card, { maxWidth: 280, padding: 12 }]}
            testID="daily-plan-message-popover"
        >
            <Text style={s.mutedText}>{message}</Text>
        </View>
    )

    const testID =
        planStatus === PLAN_STATUS_LOADING
            ? 'daily-plan-status-loading'
            : planActive
              ? 'daily-plan-pill'
              : 'daily-plan-open'

    return (
        <View style={[localStyles.container, !full && localStyles.containerNarrow]}>
            <AppPopover
                content={planActive ? popoverContent : messageCard}
                isOpen={planActive ? popoverOpen : !full && !!message}
                onClickOutside={() => (planActive ? setPopoverOpen(false) : setMessage(''))}
                position={['bottom', 'left', 'right', 'top']}
                align="end"
                padding={4}
            >
                <TouchableOpacity
                    testID={testID}
                    accessibilityRole="button"
                    accessibilityLabel={accessibilityLabel}
                    aria-haspopup="dialog"
                    aria-expanded={planActive ? popoverOpen : open}
                    aria-busy={planStatus === PLAN_STATUS_LOADING}
                    onPress={onPress}
                    style={[
                        localStyles.button,
                        !full && localStyles.buttonNarrow,
                        neutral && localStyles.buttonNeutral,
                        planActive && (neutral ? localStyles.activeNeutral : localStyles.active),
                    ]}
                >
                    <View ref={setTooltip} style={localStyles.row} testID="daily-plan-button-content">
                        <MeetingTimeToday status={timeStatus} density={density} tint={tint} />
                        {!!action.text && (!!timeText || timeStatus?.kind === TIME_KIND_UNAVAILABLE) && (
                            <Text style={[localStyles.separator, { color: tint }]}>·</Text>
                        )}
                        {!!action.text && (
                            <Text
                                style={[
                                    localStyles.actionText,
                                    { color: neutral ? colors.Text02 : colors.Primary100 },
                                    planActive && localStyles.actionActive,
                                    action.pending && localStyles.pending,
                                ]}
                                numberOfLines={1}
                                testID="daily-plan-action"
                            >
                                {action.text}
                            </Text>
                        )}
                        {!!action.arrow && (
                            <View
                                style={action.text ? localStyles.arrowAfterText : localStyles.arrowAlone}
                                testID={`daily-plan-arrow-${action.arrow}`}
                            >
                                <Icon
                                    name={action.arrow === 'down' ? 'chevron-down' : 'chevron-right'}
                                    size={14}
                                    color={tint}
                                />
                            </View>
                        )}
                    </View>
                </TouchableOpacity>
            </AppPopover>
            {full && !!message && !popoverOpen && (
                <Text style={localStyles.message} numberOfLines={2} testID="daily-plan-message">
                    {message}
                </Text>
            )}
            <DailyPlanModal
                visible={open}
                onClose={() => setOpen(false)}
                meetingView={meetingView}
                onApplied={onApplied}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        marginRight: 4,
        flexShrink: 1,
        minWidth: 0,
    },
    containerNarrow: {
        marginRight: 0,
    },
    button: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 28,
        paddingHorizontal: 10,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.Primary100,
        flexShrink: 1,
        minWidth: 0,
    },
    // One-row line (mobile / narrow): a little taller for touch, a little tighter on the sides.
    buttonNarrow: {
        minHeight: 32,
        borderRadius: 16,
        paddingHorizontal: 9,
    },
    buttonNeutral: {
        borderColor: colors.Grey400,
    },
    active: {
        backgroundColor: alphaColor(colors.Primary100, 0.1),
    },
    activeNeutral: {
        backgroundColor: alphaColor(themed.Text03, 0.12),
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 1,
        minWidth: 0,
    },
    separator: {
        ...styles.caption1,
        marginHorizontal: 5,
        flexShrink: 0,
    },
    actionText: {
        ...styles.caption1,
        flexShrink: 1,
        minWidth: 0,
    },
    actionActive: {
        color: colors.Text01,
    },
    arrowAfterText: {
        marginLeft: 2,
    },
    arrowAlone: {
        marginLeft: 4,
    },
    pending: {
        opacity: 0.6,
    },
    message: {
        ...styles.caption2,
        color: colors.Text03,
        marginLeft: 8,
        maxWidth: 240,
    },
    statisticsLink: {
        alignSelf: 'flex-start',
        marginTop: 10,
    },
    statisticsLinkText: {
        ...styles.caption1,
        color: colors.Primary100,
    },
})
