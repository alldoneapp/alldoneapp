import React, { useEffect, useMemo, useState } from 'react'
import { ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { useStore } from 'react-redux'
import moment from 'moment'

import Icon from '../../Icon'
import Button from '../../UIControls/Button'
import WorkspaceModal from '../../UIComponents/ModalShell/WorkspaceModal'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import useModalSizing from '../../../hooks/useModalSizing'
import { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { TASK_PRIORITY_MUST_DO } from '../../../utils/TaskPriority'
import {
    buildMustRequest,
    buildMustView,
    buildPlanCandidates,
    proposeMust,
    toggleTicks,
} from '../../../utils/dailyPlan/dailyPlanModel'
import {
    buildSuggestionRequest,
    buildSuggestionView,
    getHeldKeys,
    getSuggestedCandidates,
    isSuggestionTicked,
    CERTAINTY_LEVELS,
    loadCertainty,
    MIN_MEASURED_DAYS,
    readMeasuredDays,
    readPredictions,
    storeCertainty,
} from '../../../utils/dailyPlan/dailyPlanSuggestions'
import { getThroughput } from '../../../utils/dailyPlan/dailyThroughput'
import {
    applyDailyPlan,
    applyPostponeSuggestions,
    loadDoneTasksByDay,
    loadTodayInboxDay,
} from '../../../utils/backends/Tasks/dailyPlan'
import { planStyles as s } from './dailyPlanStyles'
import { translateCount } from './dailyPlanText'
import { MustIntro, MustList } from './DailyPlanMust'
import DailyPlanCertainty from './DailyPlanCertainty'
import { PostponeList } from './DailyPlanPostpone'

// At most two steps with one main button each: what Anna is sure the user would postpone (only when there
// is something), then today's Must tasks. Everything else is postponed in the normal lists.
const STEP_SUGGESTIONS = 'suggestions'
const STEP_MUST = 'must'

const defaultConnectCalendar = () => {
    const NavigationService = require('../../../utils/NavigationService').default
    const SettingsHelper = require('../../SettingsView/SettingsHelper').default
    const { DV_TAB_SETTINGS_INTEGRATIONS } = require('../../../utils/TabNavigationConstants')
    SettingsHelper.processURLSettingsTab(NavigationService, DV_TAB_SETTINGS_INTEGRATIONS)
}

// AT-3315: the time statistics (formerly the click on the header's time) open from the dialog.
const defaultOpenTimeStatistics = () => {
    const NavigationService = require('../../../utils/NavigationService').default
    const SettingsHelper = require('../../SettingsView/SettingsHelper').default
    const { DV_TAB_SETTINGS_MEETING_TIME } = require('../../../utils/TabNavigationConstants')
    SettingsHelper.processURLSettingsTab(NavigationService, DV_TAB_SETTINGS_MEETING_TIME)
}

/** Until enough days are measured there is no first step: say how far it is and what comes then. */
function MeasuringCard({ measuredDays }) {
    return (
        <View style={s.infoCard} testID="daily-plan-measuring">
            <Text style={s.measuringTitle}>
                {translate('dailyPlan measuring title', { days: measuredDays, needed: MIN_MEASURED_DAYS })}
            </Text>
            <Text style={s.infoText}>{translate('dailyPlan measuring text', { needed: MIN_MEASURED_DAYS })}</Text>
        </View>
    )
}

/**
 * The Today tasks frozen when the dialog opens, so nothing re-flows under the user while they
 * review (a task completed meanwhile is simply skipped by the server). Reads the store once
 * instead of subscribing to the whole openTasksMap (state-and-performance.md).
 */
export const takePlanSnapshot = (state, nowMs = Date.now()) => {
    const loggedUser = state.loggedUser || {}
    // The order of the sidebar, for the lists and for the ranking. The focus task's project is not moved up
    // as on Today: having the focus task there does not promote its other tasks either.
    const projectOrder = ProjectHelper.getNormalAndGuideProjectsSortedBySortedAndWithProjectInFocusAtTheTop(
        loggedUser.projectIds || [],
        loggedUser.guideProjectIds || [],
        loggedUser.archivedProjectIds || [],
        loggedUser.templateProjectIds || [],
        state.loggedUserProjectsMap || {},
        loggedUser.uid,
        null
    )
    const { candidates, projectIds } = buildPlanCandidates({
        openTasksMap: state.openTasksMap || {},
        projectOrder,
        userId: loggedUser.uid,
        endOfDay: moment(nowMs).endOf('day').valueOf(),
        nowMs,
        focusTaskId: loggedUser.inFocusTaskId || null,
        focusProjectId: loggedUser.inFocusTaskProjectId || null,
        // Loaded per project by the Today list (watchAllGoals / watchAllMilestones); a project
        // without them has no milestone data and is ranked without milestones.
        goalsByProject: state.goalsByProjectInTasks || {},
        openMilestonesByProject: state.openMilestonesByProjectInTasks || {},
    })
    return {
        candidates,
        projectIds,
        // Every active project, also those with nothing open: finished tasks count wherever they were.
        activeProjectIds: projectOrder,
        projectsById: state.loggedUserProjectsMap || {},
        nowMs,
        userId: loggedUser.uid,
    }
}

export function DailyPlanDialog({
    calendarMissing = false,
    onClose,
    onApplied,
    applyPlan = applyDailyPlan,
    applySuggestions = applyPostponeSuggestions,
    loadInboxDay = loadTodayInboxDay,
    loadDoneTasks = loadDoneTasksByDay,
    onConnectCalendar = defaultConnectCalendar,
    onOpenTimeStatistics = defaultOpenTimeStatistics,
}) {
    const store = useStore()
    const [snapshot] = useState(() => takePlanSnapshot(store.getState()))
    const { projectIds, projectsById, nowMs } = snapshot
    // Shrinks when the first step is applied: those tasks are off Today, the rest is planned on.
    const [candidates, setCandidates] = useState(snapshot.candidates)
    const { width, maxHeight, isSheet } = useModalSizing({ size: 'WIDE' })

    const [ticks, setTicks] = useState({})
    const [destinations, setDestinations] = useState({})
    const [certainty, setCertainty] = useState(loadCertainty)
    const [mustOverrides, setMustOverrides] = useState({})
    // Anna's nightly prediction: undefined while it is read, null when there is none.
    const [inboxDay, setInboxDay] = useState(undefined)
    const [throughput, setThroughput] = useState(null)
    const [suggestionResult, setSuggestionResult] = useState(null)
    const [step, setStep] = useState(STEP_SUGGESTIONS)
    const [applying, setApplying] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        if (snapshot.candidates.length === 0) return undefined
        let active = true
        Promise.resolve(loadInboxDay(snapshot.userId, nowMs))
            .catch(() => null)
            .then(day => active && setInboxDay(day || null))
        Promise.resolve(loadDoneTasks(snapshot.userId, snapshot.activeProjectIds, nowMs))
            .catch(() => null)
            .then(doneByDay => active && setThroughput(getThroughput(doneByDay, nowMs)))
        return () => {
            active = false
        }
        // Once per opened dialog: the prediction is made at night and does not change during the day.
    }, [])

    const ready = inboxDay !== undefined
    const predictions = useMemo(() => (ready ? readPredictions(inboxDay) : undefined), [inboxDay])
    const measuredDays = readMeasuredDays(inboxDay)
    const suggested = useMemo(
        () => getSuggestedCandidates(candidates, predictions, certainty),
        [candidates, predictions, certainty]
    )
    // The step stays while the slider offers something at any level, also when nothing is left at this one.
    const hasSuggestions = useMemo(
        () =>
            [...getSuggestedCandidates(candidates, predictions, CERTAINTY_LEVELS[0]).keys()].some(
                key => !mustOverrides[key]
            ),
        [candidates, predictions, mustOverrides]
    )
    const suggestionView = useMemo(
        () => buildSuggestionView(candidates, projectIds, suggested, { ticks, destinations, must: mustOverrides }),
        [candidates, projectIds, suggested, ticks, destinations, mustOverrides]
    )
    // `ticks` and `certainty` only change in the first step, so the proposal stays as it is while the user reviews it.
    const proposal = useMemo(
        () => proposeMust(candidates, getHeldKeys(suggested, ticks)),
        [candidates, suggested, ticks]
    )
    const mustView = useMemo(
        () => buildMustView(candidates, projectIds, proposal, mustOverrides),
        [candidates, projectIds, proposal, mustOverrides]
    )

    const currentStep = step === STEP_SUGGESTIONS && !hasSuggestions ? STEP_MUST : step

    const setTicked = (rows, value) => setTicks(previous => toggleTicks(previous, rows, value))
    const setDestination = (key, destinationKey) =>
        setDestinations(previous => ({ ...previous, [key]: destinationKey }))
    const changeCertainty = value => {
        setCertainty(value)
        storeCertainty(value)
    }
    const setMust = (key, value) => setMustOverrides(previous => ({ ...previous, [key]: value }))

    const showError = applyError => {
        setApplying(false)
        setError(
            applyError?.code === 'offline'
                ? translate('dailyPlan offline')
                : (applyError?.message || translate('dailyPlan apply failed')).replace(/^.*?:\s*/, '')
        )
    }
    const continueToMust = () => {
        setError('')
        setStep(STEP_MUST)
    }
    const postponeSuggestions = () => {
        if (applying) return
        if (suggestionView.ticked.length === 0) {
            continueToMust()
            return
        }
        setApplying(true)
        setError('')
        applySuggestions(buildSuggestionRequest(suggestionView, suggested))
            .then(result => {
                const sent = new Set(suggestionView.ticked.map(row => row.key))
                const skippedCount = result?.skipped?.length || 0
                // Skipped tasks changed meanwhile (done, moved): they are not plannable either.
                setCandidates(candidates.filter(candidate => !sent.has(candidate.key)))
                continueToMust()
                setSuggestionResult(previous => ({
                    count: (previous?.count || 0) + sent.size - skippedCount,
                    skippedCount: (previous?.skippedCount || 0) + skippedCount,
                }))
                setApplying(false)
            })
            .catch(showError)
    }

    const applyMust = () => {
        if (applying) return
        setApplying(true)
        setError('')
        applyPlan(buildMustRequest(mustView))
            .then(result => {
                onApplied?.(result)
                onClose()
            })
            .catch(showError)
    }

    const close = () => {
        if (!applying) onClose()
    }
    const leaveTo = open => () => {
        if (applying) return
        onClose()
        open()
    }

    const suggestionResultText = suggestionResult && (
        <Text style={[s.infoText, s.ok, { marginBottom: 12 }]} testID="daily-plan-suggestions-result">
            {translate('dailyPlan suggestion result', { count: suggestionResult.count })}
            {suggestionResult.skippedCount > 0
                ? ` ${translate('dailyPlan applied with skipped', { count: suggestionResult.skippedCount })}`
                : ''}
        </Text>
    )

    let title = translate('dailyPlan title')
    let subtitle = ''
    let body
    let footer
    if (candidates.length === 0) {
        body = (
            <View>
                {suggestionResultText}
                <Text style={[s.bodyText, { paddingVertical: 16 }]} testID="daily-plan-empty">
                    {translate('dailyPlan nothing due')}
                </Text>
            </View>
        )
        footer = <Button type="primary" title={translate('Close')} onPress={close} />
    } else if (!ready) {
        body = (
            <Text style={[s.bodyText, { paddingVertical: 16 }]} testID="daily-plan-loading">
                {translate('dailyPlan loading')}
            </Text>
        )
        footer = <Button type="secondary" title={translate('Cancel')} onPress={close} />
    } else if (currentStep === STEP_SUGGESTIONS) {
        const tickedCount = suggestionView.ticked.length
        title = translate('dailyPlan suggestion title', { count: suggestionView.rows.length })
        subtitle = translate('dailyPlan suggestion hint', { days: measuredDays })
        body = (
            <View testID="daily-plan-suggestions">
                {suggestionResultText}
                <DailyPlanCertainty
                    certainty={certainty}
                    onChange={changeCertainty}
                    movedCount={tickedCount}
                    leftCount={candidates.length - tickedCount}
                    throughput={throughput}
                    disabled={applying}
                />
                {suggestionView.rows.length === 0 && (
                    <Text style={s.bodyText} testID="daily-plan-suggestions-none">
                        {translate('dailyPlan suggestion none')}
                    </Text>
                )}
                <PostponeList
                    projects={suggestionView.projects}
                    projectsById={projectsById}
                    isTicked={row => isSuggestionTicked(row, suggested, ticks)}
                    onTick={setTicked}
                    onSetDestination={setDestination}
                    onLeave={close}
                    getNote={project => (project.preselected ? '' : translate('dailyPlan suggestion check'))}
                    nowMs={nowMs}
                />
                <View style={{ height: 12 }} />
            </View>
        )
        footer = (
            <>
                <View style={s.footerSpacer} />
                {tickedCount > 0 && (
                    <Button
                        type="secondary"
                        testID="daily-plan-suggestions-skip"
                        title={translate('Skip')}
                        onPress={continueToMust}
                        disabled={applying}
                        buttonStyle={{ marginRight: 8 }}
                    />
                )}
                <Button
                    type="primary"
                    testID="daily-plan-suggestions-apply"
                    title={
                        applying
                            ? translate('dailyPlan applying')
                            : tickedCount > 0
                              ? translate('dailyPlan suggestion apply', { count: tickedCount })
                              : translate('dailyPlan suggestion continue')
                    }
                    onPress={postponeSuggestions}
                    disabled={applying}
                />
            </>
        )
    } else {
        // Without a Must there is only something to apply when one of the user's own was taken away.
        const nothingToApply =
            mustView.mustCount === 0 && !mustView.rows.some(row => row.candidate.priority === TASK_PRIORITY_MUST_DO)
        title = translate('dailyPlan must title')
        body = (
            <View testID="daily-plan-must">
                {suggestionResultText}
                <MustIntro throughput={throughput} openCount={mustView.rows.length} proposedCount={proposal.size} />
                {measuredDays !== null && measuredDays < MIN_MEASURED_DAYS && (
                    <MeasuringCard measuredDays={measuredDays} />
                )}
                <MustList
                    projects={mustView.projects}
                    projectsById={projectsById}
                    onToggle={setMust}
                    onLeave={close}
                    nowMs={nowMs}
                />
                <View style={s.links}>
                    <TouchableOpacity
                        testID="daily-plan-time-statistics"
                        accessibilityRole="link"
                        onPress={leaveTo(onOpenTimeStatistics)}
                    >
                        <Text style={s.linkText}>{`${translate('Meeting time statistics')} →`}</Text>
                    </TouchableOpacity>
                    {calendarMissing && (
                        <TouchableOpacity
                            testID="daily-plan-connect-calendar"
                            accessibilityRole="link"
                            onPress={leaveTo(onConnectCalendar)}
                        >
                            <Text style={s.linkText}>{`${translate('meetingTime connect calendar')} →`}</Text>
                        </TouchableOpacity>
                    )}
                </View>
            </View>
        )
        footer = (
            <>
                <View style={s.footerSpacer} />
                <Button
                    type="secondary"
                    testID={hasSuggestions ? 'daily-plan-back-to-suggestions' : 'daily-plan-cancel'}
                    title={translate(hasSuggestions ? 'Back' : 'Cancel')}
                    onPress={hasSuggestions ? () => setStep(STEP_SUGGESTIONS) : close}
                    disabled={applying}
                    buttonStyle={{ marginRight: 8 }}
                />
                <Button
                    type="primary"
                    testID="daily-plan-apply"
                    title={
                        applying
                            ? translate('dailyPlan applying')
                            : mustView.mustCount > 0
                              ? translateCount('dailyPlan must apply', mustView.mustCount)
                              : translate('dailyPlan must apply none')
                    }
                    onPress={applyMust}
                    disabled={applying || nothingToApply}
                />
            </>
        )
    }

    return (
        <View style={[s.scrim, isSheet && { justifyContent: 'flex-end', paddingBottom: 8 }]} testID="daily-plan-scrim">
            <TouchableOpacity
                style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
                onPress={close}
                accessibilityLabel={translate('Close')}
            />
            <View
                dataSet={{ adPopup: 'true' }}
                style={[s.card, isSheet && s.sheetCard, { width, maxHeight }]}
                testID="daily-plan-modal"
                accessibilityViewIsModal={true}
            >
                <View style={s.header}>
                    <Text style={s.title}>{title}</Text>
                    {!!subtitle && <Text style={s.subtitle}>{subtitle}</Text>}
                </View>
                <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={s.scroll}>
                    {body}
                </ScrollView>
                {!!error && (
                    <Text style={s.error} testID="daily-plan-error">
                        {error}
                    </Text>
                )}
                <View style={s.footer}>{footer}</View>
                <TouchableOpacity testID="daily-plan-close" style={s.closeButton} onPress={close} disabled={applying}>
                    <Icon name="x" size={22} color={colors.Text03} />
                </TouchableOpacity>
            </View>
        </View>
    )
}

export default function DailyPlanModal({ visible, calendarMissing, onClose, onApplied }) {
    return (
        <WorkspaceModal visible={visible} onRequestClose={onClose}>
            {visible && <DailyPlanDialog calendarMissing={calendarMissing} onClose={onClose} onApplied={onApplied} />}
        </WorkspaceModal>
    )
}
