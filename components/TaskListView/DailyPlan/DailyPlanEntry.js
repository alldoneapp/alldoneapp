import React, { useCallback, useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import Icon from '../../Icon'
import AppPopover from '../../UIComponents/ModalShell/AppPopover'
import styles, { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { getLocalPlanDateKey, watchDailyPlan, watchDailyPlanUndoStatus } from '../../../utils/backends/Tasks/dailyPlan'
import { isPlanConfirmed } from '../../../utils/dailyPlan/dailyPlanModel'
import DailyPlanModal from './DailyPlanModal'
import MeetingTimeToday, {
    TIME_BUTTON_DENSITY_FULL,
    TIME_BUTTON_DENSITY_MINIMAL,
    TIME_KIND_READY,
    TIME_KIND_UNAVAILABLE,
    buildTimeTooltip,
    getTimeStatus,
    getTimeText,
} from '../Header/AllProjectsLine/MeetingTimeToday'
import { alphaColor, themed } from '../../../Themes/colorMode'
import { planStyles as s } from './dailyPlanStyles'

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
 * The action part of the button: `text` (may be empty), `arrow` ('right' or null) and `pending`. Once the day is
 * planned the free time says it all (owner 2026-12-21: no count of planned tasks). The narrow forms keep a visible
 * arrow, never only a hover or screen reader hint (AT-3315).
 */
export const getActionPart = ({ planStatus, density, timeKind, timeHasText }) => {
    const full = density === TIME_BUTTON_DENSITY_FULL
    const minimal = density === TIME_BUTTON_DENSITY_MINIMAL
    if (planStatus === PLAN_STATUS_LOADING) return { text: '…', arrow: null, pending: true }
    if (planStatus === PLAN_STATUS_ACTIVE && timeKind === TIME_KIND_READY)
        return { text: '', arrow: full ? null : 'right' }
    if (full) return { text: translate('dailyPlan plan my day'), arrow: null }
    if (minimal && timeHasText) return { text: '', arrow: 'right' }
    return { text: translate('planButton plan short'), arrow: null }
}

/**
 * AT-3315 (Variant A of AT-3313): ONE button for the remaining time and "Plan my day" in the All
 * projects line:
 *
 *     ☀ 1h 30m free · Plan my day            no plan
 *     ☀ 1h 30m free to get it all done       the day is planned (light blue tint)
 *     ☾ Done for today · Plan my day         after the working hours: moon, still clickable
 *
 * AT-3332 (owner 2026-12-21, "nicht so prominent"): the button is quiet. No blue outline: it is a
 * neutral surface without a visible border, like the ⋮ button beside it (`NEUTRAL_SURFACE`). The
 * remaining time stays the primary text (Text01, medium); icon, separator, "Plan my day" and the
 * arrow are Text02 (regular weight), never blue. The only colour left is the light blue tint of a
 * planned day. The border stays 1px but transparent, so the measured line widths
 * (TIME_BUTTON_*_MIN_LINE_WIDTH) still hold. Keyboard focus keeps the browser's focus ring.
 *
 * A click anywhere on it opens the planning dialog, also after planning (owner 2026-12-21: no menu in between; undo is
 * the app's undo bar, the priority filter is in the task list). The dialog changes nothing before Apply. The time
 * details stay the tooltip (and the end of the accessibility label). `density` (AllProjectsMeetingTime) shortens the
 * words on narrow lines ("1h 30m · Plan", "1h 30m free ›", "1h 30m ›").
 */
export default function DailyPlanEntry({ meetingView, density = TIME_BUTTON_DENSITY_FULL }) {
    const userId = useSelector(state => state.loggedUser.uid)
    const dateKey = getLocalPlanDateKey()

    const [open, setOpen] = useState(false)
    // undefined = not answered yet (see getPlanStatus), null = no plan today.
    const [plan, setPlan] = useState(undefined)
    const [undoStatus, setUndoStatus] = useState(undefined)
    const [message, setMessage] = useState('')
    // The plan record on screen when the dialog opened, and the one a confirmed choice has replaced since. Until the
    // new record arrives the choice counts as confirmed, or a quick second opening would propose tasks again.
    const [planAtOpen, setPlanAtOpen] = useState(null)
    const [replaced, setReplaced] = useState(null)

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

    const timeStatus = getTimeStatus(meetingView)
    const tooltip = buildTimeTooltip(meetingView)
    const planStatus = getPlanStatus(plan, undoStatus)
    const planActive = planStatus === PLAN_STATUS_ACTIVE
    // `localDateKey`: right after midnight the record on screen can still be yesterday's.
    const confirmedToday =
        isPlanConfirmed(plan, undoStatus, dateKey) ||
        (!!replaced && replaced.dateKey === dateKey && replaced.plan === plan)
    const timeText = getTimeText(timeStatus, density, planActive)
    const action = getActionPart({
        planStatus,
        density,
        timeKind: timeStatus?.kind,
        timeHasText: !!timeText,
    })

    const description = translate(
        planStatus === PLAN_STATUS_LOADING ? 'planButton a11y loading' : 'planButton a11y open'
    )
    const visible = [timeText, action.text].filter(Boolean).join(' · ')
    const accessibilityLabel = [visible, description, tooltip].filter(Boolean).join('. ').replace(/\.\./g, '.')
    const setTooltip = useCallback(node => node?.setAttribute?.('title', accessibilityLabel), [accessibilityLabel])

    // The assistant profile board and anonymous sessions get no view (useMeetingTimeToday).
    if (!meetingView) return null

    const full = density === TIME_BUTTON_DENSITY_FULL
    const neutral = !!timeStatus?.neutral
    const tint = neutral ? colors.Text03 : colors.Text02

    const onApplied = result => {
        setReplaced({ plan: planAtOpen, dateKey })
        setMessage(
            result?.skipped?.length ? translate('dailyPlan applied with skipped', { count: result.skipped.length }) : ''
        )
    }

    const onPress = () => {
        if (planStatus === PLAN_STATUS_LOADING) return
        setMessage('')
        setPlanAtOpen(plan)
        setOpen(true)
    }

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
                content={messageCard}
                isOpen={!full && !!message}
                onClickOutside={() => setMessage('')}
                position={['bottom', 'left', 'right', 'top']}
                align="end"
                padding={4}
            >
                <TouchableOpacity
                    testID={testID}
                    accessibilityRole="button"
                    accessibilityLabel={accessibilityLabel}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-busy={planStatus === PLAN_STATUS_LOADING}
                    onPress={onPress}
                    style={[
                        localStyles.button,
                        !full && localStyles.buttonNarrow,
                        planActive && (neutral ? localStyles.activeNeutral : localStyles.active),
                    ]}
                >
                    <View ref={setTooltip} style={localStyles.row} testID="daily-plan-button-content">
                        <MeetingTimeToday status={timeStatus} density={density} tint={tint} planned={planActive} />
                        {!!action.text && (!!timeText || timeStatus?.kind === TIME_KIND_UNAVAILABLE) && (
                            <Text style={[localStyles.separator, { color: tint }]}>·</Text>
                        )}
                        {!!action.text && (
                            <Text
                                style={[
                                    localStyles.actionText,
                                    { color: colors.Text02 },
                                    action.pending && localStyles.pending,
                                ]}
                                numberOfLines={1}
                                testID="daily-plan-action"
                            >
                                {action.text}
                            </Text>
                        )}
                        {!!action.arrow && (
                            <View style={localStyles.arrow} testID={`daily-plan-arrow-${action.arrow}`}>
                                <Icon name="chevron-right" size={14} color={tint} />
                            </View>
                        )}
                    </View>
                </TouchableOpacity>
            </AppPopover>
            {full && !!message && (
                <Text style={localStyles.message} numberOfLines={2} testID="daily-plan-message">
                    {message}
                </Text>
            )}
            <DailyPlanModal
                visible={open}
                calendarMissing={meetingView.status === 'noCalendar'}
                confirmedToday={confirmedToday}
                onClose={() => setOpen(false)}
                onApplied={onApplied}
            />
        </View>
    )
}

// AT-3332: the resting surface of the button, the same as the ⋮ button beside it (AllProjectsLine).
export const NEUTRAL_SURFACE = alphaColor(themed.Surface, 0.85)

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
        borderColor: 'transparent',
        backgroundColor: NEUTRAL_SURFACE,
        flexShrink: 1,
        minWidth: 0,
    },
    // One-row line (mobile / narrow): a little taller for touch, a little tighter on the sides.
    buttonNarrow: {
        minHeight: 32,
        borderRadius: 16,
        paddingHorizontal: 9,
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
    // AT-3332: secondary to the time — regular weight, Text02.
    actionText: {
        ...styles.caption2,
        flexShrink: 1,
        minWidth: 0,
    },
    arrow: {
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
})
