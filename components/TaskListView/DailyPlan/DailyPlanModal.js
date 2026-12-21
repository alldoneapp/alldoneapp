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
import {
    buildApplyTasks,
    buildPlanCandidates,
    buildPostponeView,
    computePlanCapacity,
    groupPlanByProject,
    isRowTicked,
    proposePlan,
    suggestOverloadMoves,
    summarizePlan,
    toggleTicks,
    TIER_LATER,
} from '../../../utils/dailyPlan/dailyPlanModel'
import {
    buildSuggestionRequest,
    buildSuggestionView,
    getHeldKeys,
    getSuggestedCandidates,
    isSuggestionTicked,
    readPredictions,
} from '../../../utils/dailyPlan/dailyPlanSuggestions'
import { applyDailyPlan, applyPostponeSuggestions, loadTodayInboxDay } from '../../../utils/backends/Tasks/dailyPlan'
import { planStyles as s } from './dailyPlanStyles'
import { CapacityCard, OverloadCard, ProjectGroup, SearchField } from './DailyPlanReview'
import { PostponeList, Reconciliation, ReconciliationTable } from './DailyPlanPostpone'

// At most three steps with one main button each: what Anna is sure about (only when there is something),
// the plan, the rest.
const STEP_SUGGESTIONS = 'suggestions'
const STEP_REVIEW = 'review'
const STEP_POSTPONE = 'postpone'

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

function ConnectCalendarBanner({ onConnect }) {
    return (
        <View style={s.connectCalendarBanner} testID="daily-plan-connect-calendar-banner">
            <View style={s.connectCalendarLeft}>
                <View style={s.connectCalendarIconWrap}>
                    <Icon name="calendar" size={20} color="#ffffff" />
                </View>
                <View style={s.connectCalendarCopy}>
                    <Text style={s.connectCalendarTitle}>{translate('meetingTime connect calendar')}</Text>
                    <Text style={s.connectCalendarText}>{translate('meetingTime no calendar hint')}</Text>
                </View>
            </View>
            <Button
                type="secondary"
                icon="calendar"
                title={translate('meetingTime connect calendar')}
                testID="daily-plan-connect-calendar"
                onPress={onConnect}
            />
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
    const { candidates, projectIds, meetingCount } = buildPlanCandidates({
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
        meetingCount,
        projectsById: state.loggedUserProjectsMap || {},
        nowMs,
        userId: loggedUser.uid,
    }
}

export function DailyPlanDialog({
    meetingView,
    onClose,
    onApplied,
    applyPlan = applyDailyPlan,
    applySuggestions = applyPostponeSuggestions,
    loadInboxDay = loadTodayInboxDay,
    onConnectCalendar = defaultConnectCalendar,
    onOpenTimeStatistics = defaultOpenTimeStatistics,
}) {
    const store = useStore()
    const [snapshot] = useState(() => takePlanSnapshot(store.getState()))
    const { projectIds, meetingCount, projectsById, nowMs } = snapshot
    // Shrinks when the first step is applied: those tasks are off Today, the rest is planned on.
    const [candidates, setCandidates] = useState(snapshot.candidates)
    const { width, maxHeight, isSheet } = useModalSizing({ size: 'WIDE' })

    const [assumedMeetings, setAssumedMeetings] = useState(0)
    const [skipCalendar, setSkipCalendar] = useState(false)
    const capacity = useMemo(
        () =>
            computePlanCapacity(
                skipCalendar && meetingView?.workingHours ? { ...meetingView, status: 'noCalendar' } : meetingView,
                assumedMeetings
            ),
        [meetingView, assumedMeetings, skipCalendar]
    )

    // Anna's proposal is made once (and again only on "Re-propose"); edits are overrides on top.
    const [proposal, setProposal] = useState(null)
    const [proposalBudget, setProposalBudget] = useState(null)
    const [tierOverrides, setTierOverrides] = useState({})
    const [estimateOverrides, setEstimateOverrides] = useState({})
    const [ticks, setTicks] = useState({})
    const [query, setQuery] = useState('')
    const [laterOpen, setLaterOpen] = useState({})
    const [overloadAccepted, setOverloadAccepted] = useState(false)
    const [destinationOverrides, setDestinationOverrides] = useState({})
    // Anna's nightly prediction: undefined while it is read, null when there is none.
    const [predictions, setPredictions] = useState(undefined)
    const [suggestionResult, setSuggestionResult] = useState(null)
    const [step, setStep] = useState(STEP_SUGGESTIONS)
    const [applying, setApplying] = useState(false)
    const [error, setError] = useState('')

    useEffect(() => {
        const inboxDay = snapshot.candidates.length > 0 ? loadInboxDay(snapshot.userId, nowMs) : null
        if (!inboxDay?.then) {
            setPredictions(readPredictions(inboxDay))
            return
        }
        let active = true
        inboxDay.then(day => active && setPredictions(readPredictions(day))).catch(() => active && setPredictions(null))
        return () => {
            active = false
        }
        // Once per opened dialog: the prediction is made at night and does not change during the day.
    }, [])

    const suggested = useMemo(() => getSuggestedCandidates(candidates, predictions), [candidates, predictions])

    // The proposal waits for the prediction, so it is not re-flowed when that arrives.
    useEffect(() => {
        if (proposal || capacity.status !== 'ready' || predictions === undefined) return
        setProposal(proposePlan(candidates, capacity.budgetMinutes, { suggestedKeys: getHeldKeys(suggested) }))
        setProposalBudget(capacity.budgetMinutes)
    }, [capacity, proposal, candidates, predictions, suggested])

    const ready = capacity.status === 'ready' && !!proposal
    const summary = useMemo(
        () =>
            ready
                ? summarizePlan({
                      candidates,
                      proposal,
                      tierOverrides,
                      estimateOverrides,
                      destinationOverrides,
                      capacity,
                  })
                : null,
        [ready, candidates, proposal, tierOverrides, estimateOverrides, destinationOverrides, capacity]
    )
    const grouped = useMemo(
        () => (summary ? groupPlanByProject(summary, projectIds, query) : null),
        [summary, projectIds, query]
    )
    const suggestions = useMemo(() => (summary ? suggestOverloadMoves(summary) : null), [summary])
    const postponeView = useMemo(
        () => (summary ? buildPostponeView(summary, projectIds, ticks) : null),
        [summary, projectIds, ticks]
    )
    const suggestionView = useMemo(
        () => (summary ? buildSuggestionView(summary, projectIds, suggested, ticks) : null),
        [summary, projectIds, suggested, ticks]
    )

    const hasSuggestions = !!suggestionView && suggestionView.rows.length > 0
    const currentStep = step === STEP_SUGGESTIONS && !hasSuggestions ? STEP_REVIEW : step

    const setTier = (key, tier) => {
        setTierOverrides(previous => {
            const next = { ...previous }
            if (proposal[key]?.tier === tier) delete next[key]
            else next[key] = tier
            return next
        })
        // The default tick depends on who moved the task out; let it follow the new decision.
        setTicks(previous => {
            if (!(key in previous)) return previous
            const next = { ...previous }
            delete next[key]
            return next
        })
        setOverloadAccepted(false)
    }
    const setEstimate = (key, minutes) => setEstimateOverrides(previous => ({ ...previous, [key]: minutes }))
    const setTicked = (rows, value) => setTicks(previous => toggleTicks(previous, rows, value))
    const setDestination = (key, destinationKey) =>
        setDestinationOverrides(previous => ({ ...previous, [key]: destinationKey }))
    const reset = () => {
        setDestinationOverrides({})
        setTierOverrides({})
        setEstimateOverrides({})
        setTicks({})
        setOverloadAccepted(false)
    }
    const repropose = (planCandidates = candidates) => {
        setProposal(
            proposePlan(planCandidates, capacity.budgetMinutes, {
                estimateOverrides,
                keepTiers: tierOverrides,
                suggestedKeys: getHeldKeys(suggested, ticks),
            })
        )
        setProposalBudget(capacity.budgetMinutes)
    }
    const moveOut = keys => keys.forEach(key => setTier(key, TIER_LATER))

    const showError = applyError => {
        setApplying(false)
        setError(
            applyError?.code === 'offline'
                ? translate('dailyPlan offline')
                : (applyError?.message || translate('dailyPlan apply failed')).replace(/^.*?:\s*/, '')
        )
    }
    // The plan is made from what the first step leaves: what the user unticked there may be planned.
    const continueToPlan = planCandidates => {
        repropose(planCandidates)
        setError('')
        setStep(STEP_REVIEW)
    }
    const postponeSuggestions = () => {
        if (applying) return
        if (suggestionView.ticked.length === 0) {
            continueToPlan(candidates)
            return
        }
        setApplying(true)
        setError('')
        applySuggestions(buildSuggestionRequest(suggestionView, suggested))
            .then(result => {
                const sent = new Set(suggestionView.ticked.map(row => row.key))
                const skippedCount = result?.skipped?.length || 0
                // Skipped tasks changed meanwhile (done, moved): they are not plannable either.
                const remaining = candidates.filter(candidate => !sent.has(candidate.key))
                setCandidates(remaining)
                continueToPlan(remaining)
                setSuggestionResult(previous => ({
                    count: (previous?.count || 0) + sent.size - skippedCount,
                    skippedCount: (previous?.skippedCount || 0) + skippedCount,
                }))
                setApplying(false)
            })
            .catch(showError)
    }

    const apply = () => {
        if (applying || !summary) return
        setApplying(true)
        setError('')
        applyPlan(buildApplyTasks(summary, postponeView), { budgetMinutes: summary.budgetMinutes })
            .then(result => {
                onApplied?.(result, { plannedCount: summary.selectedCount, plannedMinutes: summary.selectedMinutes })
                onClose()
            })
            .catch(showError)
    }

    const close = () => {
        if (!applying) onClose()
    }
    const connectCalendar = () => {
        if (applying) return
        onClose()
        onConnectCalendar()
    }
    const openTimeStatistics = () => {
        if (applying) return
        onClose()
        onOpenTimeStatistics()
    }
    const calendarDisconnected = meetingView?.status === 'noCalendar'

    const suggestionResultText = suggestionResult && (
        <Text style={[s.capacityDetail, s.ok, { marginBottom: 12 }]} testID="daily-plan-suggestions-result">
            {translate('dailyPlan suggestion result', { count: suggestionResult.count })}
            {suggestionResult.skippedCount > 0
                ? ` ${translate('dailyPlan applied with skipped', { count: suggestionResult.skippedCount })}`
                : ''}
        </Text>
    )

    let title = translate('dailyPlan title')
    let subtitle = translate('dailyPlan subtitle')
    if (ready && currentStep === STEP_SUGGESTIONS) {
        title = translate('dailyPlan suggestion title', { count: suggestionView.rows.length })
        subtitle = translate('dailyPlan suggestion hint')
    } else if (ready && currentStep === STEP_POSTPONE) {
        title = translate('dailyPlan postpone title')
        subtitle = translate('dailyPlan postpone subtitle')
    }

    let body
    let footer
    if (candidates.length === 0) {
        body = (
            <View>
                {calendarDisconnected && <ConnectCalendarBanner onConnect={connectCalendar} />}
                {suggestionResultText}
                <Text style={[s.bodyText, { paddingVertical: 16 }]} testID="daily-plan-empty">
                    {translate('dailyPlan nothing due')}
                </Text>
            </View>
        )
        footer = <Button type="primary" title={translate('Close')} onPress={close} />
    } else if (!ready) {
        body = (
            <View style={{ paddingVertical: 16 }} testID="daily-plan-loading">
                <Text style={s.bodyText}>{translate('dailyPlan reading calendar')}</Text>
                {meetingView?.workingHours && (
                    <TouchableOpacity
                        testID="daily-plan-skip-calendar"
                        style={[s.chip, { alignSelf: 'flex-start', marginTop: 8 }]}
                        onPress={() => setSkipCalendar(true)}
                    >
                        <Text style={s.chipText}>{translate('dailyPlan continue without calendar')}</Text>
                    </TouchableOpacity>
                )}
            </View>
        )
        footer = <Button type="secondary" title={translate('Cancel')} onPress={close} />
    } else if (currentStep === STEP_SUGGESTIONS) {
        const tickedCount = suggestionView.ticked.length
        body = (
            <View testID="daily-plan-suggestions">
                {suggestionResultText}
                <PostponeList
                    projects={suggestionView.projects}
                    projectsById={projectsById}
                    isTicked={row => isSuggestionTicked(row, suggested, ticks)}
                    onTick={setTicked}
                    onSetDestination={setDestination}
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
                        onPress={() => continueToPlan(candidates)}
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
    } else if (currentStep === STEP_REVIEW) {
        const edited = Object.keys(tierOverrides).length > 0 || Object.keys(estimateOverrides).length > 0
        body = (
            <View testID="daily-plan-review">
                {calendarDisconnected && <ConnectCalendarBanner onConnect={connectCalendar} />}
                {suggestionResultText}
                <CapacityCard
                    capacity={capacity}
                    meetingView={meetingView}
                    onOpenTimeStatistics={openTimeStatistics}
                    nowMs={nowMs}
                    summary={summary}
                    grouped={grouped}
                    projectsById={projectsById}
                    meetingCount={meetingCount}
                    assumedMeetings={assumedMeetings}
                    onAssume={setAssumedMeetings}
                    onRepropose={() => repropose()}
                    proposalStale={proposalBudget !== capacity.budgetMinutes}
                />
                {summary.isOverBudget && !overloadAccepted && (
                    <OverloadCard
                        summary={summary}
                        suggestions={suggestions}
                        onMove={key => moveOut([key])}
                        onMoveAll={() => moveOut(suggestions.moves.map(row => row.key))}
                        onKeepAll={() => setOverloadAccepted(true)}
                    />
                )}
                <SearchField value={query} onChange={setQuery} />
                {grouped.projects.map(project => (
                    <ProjectGroup
                        key={project.projectId}
                        project={project}
                        projectData={projectsById[project.projectId]}
                        laterOpen={!!laterOpen[project.projectId]}
                        onToggleLater={projectId =>
                            setLaterOpen(previous => ({ ...previous, [projectId]: !previous[projectId] }))
                        }
                        onSetTier={setTier}
                        onSetEstimate={setEstimate}
                        searching={!!query.trim()}
                        compact={isSheet}
                    />
                ))}
                {edited && (
                    <TouchableOpacity
                        testID="daily-plan-reset"
                        style={[s.chip, { alignSelf: 'flex-start', marginTop: 12 }]}
                        onPress={reset}
                    >
                        <Text style={s.chipText}>{translate('dailyPlan reset')}</Text>
                    </TouchableOpacity>
                )}
                <View style={{ height: 12 }} />
            </View>
        )
        footer = (
            <>
                <Text style={s.footerNote}>{translate('dailyPlan nothing changes yet')}</Text>
                <View style={s.footerSpacer} />
                {hasSuggestions ? (
                    <Button
                        type="secondary"
                        testID="daily-plan-back-to-suggestions"
                        title={translate('Back')}
                        onPress={() => setStep(STEP_SUGGESTIONS)}
                        buttonStyle={{ marginRight: 8 }}
                    />
                ) : (
                    <Button
                        type="secondary"
                        title={translate('Cancel')}
                        onPress={close}
                        buttonStyle={{ marginRight: 8 }}
                    />
                )}
                <Button
                    type="primary"
                    testID="daily-plan-next"
                    title={translate('dailyPlan next postpone', { count: summary.laterCount })}
                    onPress={() => setStep(STEP_POSTPONE)}
                />
            </>
        )
    } else {
        body = (
            <View testID="daily-plan-postpone">
                <Reconciliation totals={postponeView.totals} />
                {postponeView.projects.length === 0 && (
                    <Text style={s.mutedText}>{translate('dailyPlan nothing to postpone')}</Text>
                )}
                <PostponeList
                    projects={postponeView.projects}
                    projectsById={projectsById}
                    isTicked={row => isRowTicked(row, ticks)}
                    onTick={setTicked}
                    onSetDestination={setDestination}
                    nowMs={nowMs}
                />
                <ReconciliationTable view={postponeView} projectsById={projectsById} />
                <Text style={[s.mutedText, { marginBottom: 12 }]}>{translate('dailyPlan stays note')}</Text>
            </View>
        )
        footer = (
            <>
                <Button
                    type="secondary"
                    title={translate('Back')}
                    onPress={() => setStep(STEP_REVIEW)}
                    disabled={applying}
                    buttonStyle={{ marginRight: 8 }}
                />
                <View style={s.footerSpacer} />
                <Button
                    type="primary"
                    testID="daily-plan-apply"
                    title={applying ? translate('dailyPlan applying') : translate('dailyPlan apply')}
                    onPress={apply}
                    disabled={applying}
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
                    <Text style={s.subtitle}>{subtitle}</Text>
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

export default function DailyPlanModal({ visible, onClose, meetingView, onApplied }) {
    return (
        <WorkspaceModal visible={visible} onRequestClose={onClose}>
            {visible && <DailyPlanDialog meetingView={meetingView} onClose={onClose} onApplied={onApplied} />}
        </WorkspaceModal>
    )
}
