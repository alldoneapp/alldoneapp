import React, { useEffect, useMemo, useRef, useState } from 'react'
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
import {
    buildMustRequest,
    buildMustView,
    clearPriorities,
    isEmptiedByUser,
    isForToday,
    buildPlanCandidates,
    keepConfirmedMust,
    proposeMust,
    toDestinationKey,
    togglePriority,
    toggleTicks,
} from '../../../utils/dailyPlan/dailyPlanModel'
import {
    buildSuggestionRequest,
    buildSuggestionView,
    getHeldKeys,
    getSuggestedCandidates,
    isSuggestionTicked,
    CERTAINTY_LEVELS,
    changeThreshold,
    loadThresholds,
    MIN_MEASURED_DAYS,
    readMeasuredDays,
    readPredictions,
} from '../../../utils/dailyPlan/dailyPlanSuggestions'
import { getThroughput } from '../../../utils/dailyPlan/dailyThroughput'
import {
    applyDailyPlan,
    applyPostponeSuggestions,
    loadDoneTasksByDay,
    loadTodayInboxDay,
    loadYesterdaysGoalWork,
} from '../../../utils/backends/Tasks/dailyPlan'
import { planStyles as s } from './dailyPlanStyles'
import { getMustApplyText, translateCount } from './dailyPlanText'
import { ClearPrioritiesButton, MustIntro, MustList } from './DailyPlanMust'
import DailyPlanCertainty from './DailyPlanCertainty'
import { PostponeList } from './DailyPlanPostpone'

// Two steps with one main button each: what Anna is sure the user would postpone, then today's Must tasks. The dialog
// always opens on the first one, also while it loads and when there is nothing to suggest, and only a click leads on
// (owner 2026-12-27, AT-3359). Everything else is postponed in the normal lists.
const STEP_SUGGESTIONS = 'suggestions'
const STEP_MUST = 'must'

// Reading the nightly prediction. Right after the app has loaded it can take several seconds; the user can wait in the
// first step or skip it. `SUGGESTIONS_WAIT_MS` is how long the step waits for yesterday's goals.
const LOADING = 'loading'
const LOADED = 'loaded'
const FAILED = 'failed'
export const SUGGESTIONS_WAIT_MS = 4000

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

/** Why there is no list of suggestions, in both steps. Never silent (owner 2026-12-21). */
function SuggestionsStatus({ load, onRetry }) {
    if (load === FAILED) {
        return (
            <TouchableOpacity
                testID="daily-plan-suggestions-retry"
                accessibilityRole="button"
                onPress={onRetry}
                style={{ flexShrink: 1 }}
            >
                <Text style={s.infoText}>
                    {`${translate('dailyPlan suggestion failed')} `}
                    <Text style={s.linkText}>{translate('dailyPlan suggestion retry')}</Text>
                </Text>
            </TouchableOpacity>
        )
    }
    return (
        <Text style={s.infoText} testID="daily-plan-suggestions-status">
            {translate(load === LOADING ? 'dailyPlan suggestion loading' : 'dailyPlan suggestion nothing')}
        </Text>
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
        doneMilestonesByProject: state.doneMilestonesByProjectInTasks || {},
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
    confirmedToday = false,
    onClose,
    onApplied,
    applyPlan = applyDailyPlan,
    applySuggestions = applyPostponeSuggestions,
    loadInboxDay = loadTodayInboxDay,
    loadDoneTasks = loadDoneTasksByDay,
    loadGoalWork = loadYesterdaysGoalWork,
    onConnectCalendar = defaultConnectCalendar,
    onOpenTimeStatistics = defaultOpenTimeStatistics,
}) {
    const store = useStore()
    const [snapshot] = useState(() => takePlanSnapshot(store.getState()))
    // Frozen like the snapshot: the choice confirmed earlier today stands, Anna proposes nothing on top of it.
    const [confirmed] = useState(confirmedToday)
    const { projectIds, projectsById, nowMs } = snapshot
    // Shrinks when the first step is applied: those tasks are off Today, the rest is planned on.
    const [candidates, setCandidates] = useState(snapshot.candidates)
    const { width, maxHeight, isSheet } = useModalSizing({ size: 'WIDE' })

    const [ticks, setTicks] = useState({})
    const [destinations, setDestinations] = useState({})
    const [thresholds, setThresholds] = useState(loadThresholds)
    const [priorities, setPriorities] = useState({})
    // Anna's nightly prediction. `lateDay`: it arrived after the user went on to the second step and is taken over
    // when they open the first one again, so the proposed Must tasks do not change under their finger.
    const [inboxDay, setInboxDay] = useState(null)
    const [lateDay, setLateDay] = useState(null)
    const [load, setLoad] = useState(LOADING)
    const mounted = useRef(true)
    const wentOn = useRef(false)
    // What the user finished yesterday per goal; undefined until it is settled. Both steps start from it, so they
    // wait for it like for the prediction, and what arrives later is dropped: no tick or Must changes by itself.
    const [goalWork, setGoalWork] = useState(undefined)
    const [throughput, setThroughput] = useState(null)
    const [suggestionResult, setSuggestionResult] = useState(null)
    const [step, setStep] = useState(STEP_SUGGESTIONS)
    const [applying, setApplying] = useState(false)
    const [error, setError] = useState('')

    const loadSuggestions = () => {
        setLoad(LOADING)
        openSuggestions()
        Promise.resolve()
            .then(() => loadInboxDay(snapshot.userId, nowMs))
            .then(
                day => {
                    if (!mounted.current) return
                    if (wentOn.current) setLateDay(day || null)
                    else setInboxDay(day || null)
                    setLoad(LOADED)
                },
                loadError => {
                    console.warn('[dailyPlan] predictions could not be read', loadError?.message)
                    if (mounted.current) setLoad(FAILED)
                }
            )
    }
    const openSuggestions = () => {
        wentOn.current = false
        if (lateDay) setInboxDay(lateDay)
        setLateDay(null)
        // An emptied choice stays empty, whatever Anna would propose after other ticks.
        if (isEmptiedByUser(mustView)) setPriorities(previous => clearPriorities(mustView, previous))
        setStep(STEP_SUGGESTIONS)
    }

    useEffect(() => {
        if (snapshot.candidates.length === 0) return undefined
        mounted.current = true
        const goalProjectIds = projectIds.filter(projectId =>
            snapshot.candidates.some(candidate => candidate.projectId === projectId && candidate.goalId)
        )
        const settleGoalWork = value =>
            mounted.current && setGoalWork(previous => (previous === undefined ? value || null : previous))
        const goalWorkTimer = setTimeout(() => settleGoalWork(null), SUGGESTIONS_WAIT_MS)
        Promise.resolve()
            .then(() => loadGoalWork(snapshot.userId, goalProjectIds, nowMs))
            .catch(() => null)
            .then(settleGoalWork)
        loadSuggestions()
        Promise.resolve(loadDoneTasks(snapshot.userId, snapshot.activeProjectIds, nowMs))
            .catch(() => null)
            .then(doneByDay => mounted.current && setThroughput(getThroughput(doneByDay, nowMs)))
        return () => {
            mounted.current = false
            clearTimeout(goalWorkTimer)
        }
        // Once per opened dialog: the prediction is made at night and does not change during the day.
    }, [])

    const ready = load !== LOADING && goalWork !== undefined
    const predictions = useMemo(() => readPredictions(inboxDay), [inboxDay])
    const measuredDays = readMeasuredDays(lateDay || inboxDay)
    const latePredictions = useMemo(() => readPredictions(lateDay), [lateDay])
    const suggested = useMemo(
        () => getSuggestedCandidates(candidates, predictions, thresholds.showFrom, goalWork, thresholds.tickFrom),
        [candidates, predictions, thresholds, goalWork]
    )
    // The step stays while the slider offers something at any level, also when nothing is left at this one.
    const hasSuggestions = useMemo(
        () =>
            [...getSuggestedCandidates(candidates, predictions, CERTAINTY_LEVELS[0]).keys()].some(
                key => !isForToday(priorities[key])
            ),
        [candidates, predictions, priorities]
    )
    const hasLateSuggestions = useMemo(
        () => getSuggestedCandidates(candidates, latePredictions, CERTAINTY_LEVELS[0]).size > 0,
        [candidates, latePredictions]
    )
    const suggestionView = useMemo(
        () => buildSuggestionView(candidates, projectIds, suggested, { ticks, destinations, priorities }),
        [candidates, projectIds, suggested, ticks, destinations, priorities]
    )
    // `ticks` and `thresholds` only change in the first step, so the proposal stays as it is while the user reviews it.
    const proposal = useMemo(
        () =>
            confirmed
                ? keepConfirmedMust(candidates)
                : proposeMust(candidates, getHeldKeys(suggested, ticks), goalWork),
        [confirmed, candidates, suggested, ticks, goalWork]
    )
    const mustView = useMemo(
        () => buildMustView(candidates, projectIds, proposal, priorities),
        [candidates, projectIds, proposal, priorities]
    )

    const setTicked = (rows, value) => setTicks(previous => toggleTicks(previous, rows, value))
    // Picking a date is choosing to postpone the task; picking today is choosing not to.
    const pickDate = (row, dueDate) => {
        const destinationKey = toDestinationKey(dueDate, nowMs)
        setTicked([row], destinationKey !== null)
        if (destinationKey) setDestinations(previous => ({ ...previous, [row.key]: destinationKey }))
    }
    const changeThresholds = (name, value) => setThresholds(previous => changeThreshold(previous, name, value))
    const tapPriority = (row, priority) =>
        setPriorities(previous => ({ ...previous, [row.key]: togglePriority(row, priority) }))

    const showError = applyError => {
        setApplying(false)
        setError(
            applyError?.code === 'offline'
                ? translate('dailyPlan offline')
                : (applyError?.message || translate('dailyPlan apply failed')).replace(/^.*?:\s*/, '')
        )
    }
    const continueToMust = () => {
        wentOn.current = true
        // Not known yet: the proposal is shown now and does not change by itself any more.
        setGoalWork(previous => (previous === undefined ? null : previous))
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
        const request = buildMustRequest(mustView)
        // Only observed tasks: there is nothing to decide, and the server refuses an empty request.
        if (request.length === 0) {
            onClose()
            return
        }
        setApplying(true)
        setError('')
        applyPlan(request)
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
        <Text style={[s.infoText, s.ok]} testID="daily-plan-suggestions-result">
            {translateCount('dailyPlan suggestion result', suggestionResult.count)}
            {suggestionResult.skippedCount > 0
                ? ` ${translate('dailyPlan applied with skipped', { count: suggestionResult.skippedCount })}`
                : ''}
        </Text>
    )

    const measuring = measuredDays !== null && measuredDays < MIN_MEASURED_DAYS

    let title = translate('dailyPlan title')
    let subtitle = ''
    let body
    let footer
    let stackFooter = false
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
    } else if (step === STEP_SUGGESTIONS && !(ready && hasSuggestions)) {
        title = translate('dailyPlan postpone title')
        body = (
            <View testID="daily-plan-postpone-empty" style={{ paddingVertical: 16 }}>
                {!!suggestionResultText && <View style={{ marginBottom: 12 }}>{suggestionResultText}</View>}
                {ready && measuring ? (
                    <MeasuringCard measuredDays={measuredDays} />
                ) : (
                    <SuggestionsStatus load={ready ? load : LOADING} onRetry={loadSuggestions} />
                )}
            </View>
        )
        // While it loads, Skip stands on the left: on the right the button that postpones may appear any moment.
        footer = ready ? (
            <>
                <View style={s.footerSpacer} />
                <Button
                    type="primary"
                    testID="daily-plan-suggestions-apply"
                    title={translate('dailyPlan suggestion continue')}
                    onPress={continueToMust}
                />
            </>
        ) : (
            <>
                <Button
                    type="secondary"
                    testID="daily-plan-suggestions-skip"
                    title={translate('Skip')}
                    onPress={continueToMust}
                />
                <View style={s.footerSpacer} />
            </>
        )
    } else if (step === STEP_SUGGESTIONS) {
        const tickedCount = suggestionView.ticked.length
        title = translate('dailyPlan suggestion title', { count: suggestionView.rows.length })
        subtitle = translate('dailyPlan suggestion hint', { days: measuredDays })
        body = (
            <View testID="daily-plan-suggestions">
                {!!suggestionResultText && <View style={{ marginBottom: 12 }}>{suggestionResultText}</View>}
                <DailyPlanCertainty
                    tickFrom={thresholds.tickFrom}
                    showFrom={thresholds.showFrom}
                    onChange={changeThresholds}
                    leftCount={candidates.length - tickedCount}
                    openCount={candidates.length}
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
                    isContinued={row => suggested.get(row.key).continued}
                    onTick={setTicked}
                    onPickDate={pickDate}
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
        const openCount = mustView.rows.length
        const canGoBack = hasSuggestions || (hasLateSuggestions && !measuring)
        // Back, both counts or "without Must or Should": these texts do not fit next to Cancel on a phone.
        stackFooter = isSheet && (canGoBack || !!mustView.mustCount === !!mustView.shouldCount)
        title = translateCount('dailyPlan must title', openCount)
        if (openCount > 1) subtitle = translate('dailyPlan must subtitle')
        body = (
            <View testID="daily-plan-must">
                <MustIntro throughput={throughput} proposedCount={confirmed ? 0 : proposal.size} />
                {/* Otherwise the first step has already shown it. */}
                {measuring && !!lateDay && <MeasuringCard measuredDays={measuredDays} />}
                <View style={s.listActions}>
                    <View style={s.postponedLine}>
                        {suggestionResultText}
                        {!measuring && !canGoBack && <SuggestionsStatus load={load} onRetry={loadSuggestions} />}
                    </View>
                    {openCount > 0 && (
                        <ClearPrioritiesButton
                            disabled={applying || mustView.mustCount + mustView.shouldCount === 0}
                            onPress={() => setPriorities(previous => clearPriorities(mustView, previous))}
                        />
                    )}
                </View>
                <MustList
                    projects={mustView.projects}
                    projectsById={projectsById}
                    onTap={tapPriority}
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
                {!stackFooter && <View style={s.footerSpacer} />}
                <Button
                    type="secondary"
                    testID={canGoBack ? 'daily-plan-back-to-suggestions' : 'daily-plan-cancel'}
                    title={translate(canGoBack ? 'dailyPlan back to postpone' : 'Cancel')}
                    onPress={canGoBack ? openSuggestions : close}
                    disabled={applying}
                    buttonStyle={stackFooter ? s.footerButtonStacked : { marginRight: 8 }}
                />
                <Button
                    type="primary"
                    testID="daily-plan-apply"
                    title={applying ? translate('dailyPlan applying') : getMustApplyText(mustView)}
                    onPress={applyMust}
                    disabled={applying}
                    buttonStyle={stackFooter && s.footerButtonStacked}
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
                    <Text style={s.title} testID="daily-plan-title">
                        {title}
                    </Text>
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
                <View style={[s.footer, stackFooter && s.footerStacked]}>{footer}</View>
                <TouchableOpacity testID="daily-plan-close" style={s.closeButton} onPress={close} disabled={applying}>
                    <Icon name="x" size={22} color={colors.Text03} />
                </TouchableOpacity>
            </View>
        </View>
    )
}

export default function DailyPlanModal({ visible, calendarMissing, confirmedToday, onClose, onApplied }) {
    return (
        <WorkspaceModal visible={visible} onRequestClose={onClose}>
            {visible && (
                <DailyPlanDialog
                    calendarMissing={calendarMissing}
                    confirmedToday={confirmedToday}
                    onClose={onClose}
                    onApplied={onApplied}
                />
            )}
        </WorkspaceModal>
    )
}
