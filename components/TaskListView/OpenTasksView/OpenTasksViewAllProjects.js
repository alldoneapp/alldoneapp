import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { shallowEqual, useDispatch, useSelector } from 'react-redux'

import OpenTasksByProject from './OpenTasksByProject'
import { setLaterTasksExpandState, setTaskShownInList } from '../../../redux/actions'
import { getProjectIdsForAllProjectsTasks } from './openTasksViewProjectScope'
import AllProjectsAssistantLine from '../../MyDayView/AssistantLine/AllProjectsAssistantLine'
import AllProjectsEmptyInbox from './AllProjectsEmptyInbox'
import useEmptyInboxCelebrationRun from './useEmptyInboxCelebrationRun'
import AllProjectsShowMoreButtonContainer from './AllProjectsShowMoreButtonContainer'
import AllProjectsShowMoreAvailability from './AllProjectsShowMoreAvailability'
import { createLaterTasksRows, LaterTasksRowContext } from './laterTasksRow'
import AllProjectsLine from '../Header/AllProjectsLine/AllProjectsLine'
import TaskFiltersLine from '../PriorityFilters/TaskFiltersLine'
import EmailLine from '../EmailLine/EmailLine'
import { EMAIL_LINE_ENABLED } from '../EmailLine/emailLineFeature'
import useNearViewportMount from '../../../hooks/useNearViewportMount'
import useRateLimitedProjectMountQueue from '../../../hooks/useRateLimitedProjectMountQueue'
import TaskListSkeleton from '../TaskListSkeleton'
import { getTaskBearingProjectIndexes, getTaskColdStartDayKey } from '../../../utils/InitialLoad/taskColdStartCache'
import { markNamedPerformanceTrace } from '../../../utils/performance/performanceLogger'

import { themed } from '../../../Themes/colorMode'
import { CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../../styles/global'

// Task rows are spread across the active projects, and live Pixel traces showed that shrinking this
// wave serialized even the first three task-bearing projects. Keep the user's assigned-task queries
// in one foreground discovery wave; their observed/workstream/decorative streams remain deferred,
// and the task-board readiness gate now prevents unrelated startup listeners from competing with it.
export const ALL_PROJECTS_TASK_PRELOAD_ROOT_MARGIN = '720px 0px'
export const ALL_PROJECTS_TASK_PRELOAD_CONCURRENCY = 20
export const ALL_PROJECTS_CACHED_TASK_PRELOAD_CONCURRENCY = 3
export const ALL_PROJECTS_TASK_GHOST_MIN_VISIBLE_MS = 200
export const SKIPPED_PROJECT_GHOST_HIDE_DELAY_MS = 120

export const getProjectTaskStreamReadyState = (state, projectId, currentUserId) => {
    const instanceKey = `${projectId}${currentUserId}`
    // The two task streams are independent. Once either has produced its first snapshot the
    // project can render whatever is already known and the mount queue can continue. Waiting for
    // both made one slow observed-task query hold every following project behind a ghost (or the
    // five-second queue fallback), even when assigned tasks were already in Redux.
    return !!state.initialLoadingEndOpenTasks?.[instanceKey] || !!state.initialLoadingEndObservedTasks?.[instanceKey]
}

export const isTaskColdStartEmptyToday = ({
    emptyToday,
    loggedUserId,
    currentUserId,
    projectIds,
    now = Date.now(),
}) => {
    if (
        !emptyToday ||
        emptyToday.userId !== loggedUserId ||
        currentUserId !== loggedUserId ||
        emptyToday.dayKey !== getTaskColdStartDayKey(now)
    )
        return false

    const cachedProjectIds = Array.isArray(emptyToday.projectIds) ? emptyToday.projectIds : []
    const currentProjectIds = Array.isArray(projectIds) ? projectIds : []
    if (cachedProjectIds.length !== currentProjectIds.length) return false
    const cachedProjectIdsSet = new Set(cachedProjectIds)
    return currentProjectIds.every(projectId => cachedProjectIdsSet.has(projectId))
}

const uniqueProjectIndexes = indexes => [...new Set(indexes.filter(index => index !== null))]

export const getViewportPriorityProjectState = ({
    projectNodes,
    mountedProjectIndexes,
    projectCount,
    viewportTop = 56,
    viewportBottom,
}) => {
    const mountedSet = new Set(mountedProjectIndexes)
    const measuredProjects = [...projectNodes.entries()]
        .filter(([index]) => index < projectCount)
        .map(([index, node]) => ({ index, bounds: node?.getBoundingClientRect?.() }))
        .filter(({ bounds }) => bounds)
        .sort((first, second) => first.bounds.top - second.bounds.top)
    const visibleProjects = measuredProjects.filter(
        ({ bounds }) => bounds.bottom > viewportTop && bounds.top < viewportBottom
    )
    const visibleUnloadedIndexes = visibleProjects.map(({ index }) => index).filter(index => !mountedSet.has(index))

    if (visibleProjects.length === 0) {
        return { projectIndexes: [], hasVisibleProject: false }
    }

    const lastVisibleIndex = visibleProjects[visibleProjects.length - 1].index
    let nextUnloadedIndex = lastVisibleIndex + 1
    while (nextUnloadedIndex < projectCount && mountedSet.has(nextUnloadedIndex)) nextUnloadedIndex += 1

    return {
        projectIndexes: uniqueProjectIndexes([
            ...visibleUnloadedIndexes,
            nextUnloadedIndex < projectCount ? nextUnloadedIndex : null,
        ]),
        hasVisibleProject: true,
    }
}

function DeferredProjectBlock({
    projectIndex,
    mounted,
    preloading,
    observe,
    showGhost,
    onNearViewport,
    onPlaceholderRef,
    children,
}) {
    const { placeholderRef, isNearViewport, hasPassedViewport } = useNearViewportMount({
        eager: mounted,
        enabled: observe,
        rootMargin: ALL_PROJECTS_TASK_PRELOAD_ROOT_MARGIN,
        trackVisibility: true,
        activateWhenPassed: true,
    })

    useEffect(() => {
        if (observe) onNearViewport(projectIndex, isNearViewport, hasPassedViewport)
    }, [hasPassedViewport, isNearViewport, observe, onNearViewport, projectIndex])

    const setPlaceholderRef = useCallback(
        node => {
            placeholderRef.current = node
            onPlaceholderRef(projectIndex, node)
        },
        [onPlaceholderRef, placeholderRef, projectIndex]
    )

    return (
        <View ref={setPlaceholderRef} style={!mounted && localStyles.deferredProjectPlaceholder}>
            {(mounted || preloading) && <View style={!mounted && localStyles.preloadedProject}>{children}</View>}
            {!mounted && showGhost && <TaskListSkeleton rowCount={6} showDateHeader showProjectHeader />}
        </View>
    )
}

function SkippedProjectCatchUpSkeleton({ visible, style }) {
    const [rendered, setRendered] = useState(visible)

    useEffect(() => {
        if (visible) {
            setRendered(true)
            return undefined
        }

        const timer = setTimeout(() => setRendered(false), SKIPPED_PROJECT_GHOST_HIDE_DELAY_MS)
        return () => clearTimeout(timer)
    }, [visible])

    if (!rendered) return null

    return (
        <View testID="task-list-skipped-project-skeleton" style={style}>
            <TaskListSkeleton rowCount={6} showDateHeader showProjectHeader />
        </View>
    )
}

export default function OpenTasksViewAllProjects() {
    const dispatch = useDispatch()
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const templateProjectIds = useSelector(state => state.loggedUser.templateProjectIds)
    const archivedProjectIds = useSelector(state => state.loggedUser.archivedProjectIds)
    const guideProjectIds = useSelector(state => state.loggedUser.guideProjectIds)
    const projectIds = useSelector(state => state.loggedUser.projectIds)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const openTasksAmount = useSelector(state => state.openTasksAmount)
    const openTasksAmountLoaded = useSelector(state => state.openTasksAmountLoaded)
    const taskColdStartEmptyToday = useSelector(state => state.taskColdStartEmptyToday)
    const todayEmptyGoalsTotal = useSelector(state => state.todayEmptyGoalsTotalAmountInOpenTasksView.total)
    const inFocusTaskProjectId = useSelector(state => state.loggedUser.inFocusTaskProjectId)
    const loggedUserProjectsMap = useSelector(state => state.loggedUserProjectsMap)
    const currentUserId = useSelector(state => state.currentUser.uid)
    // AT-3440: a tapped task's project is loaded at once, wherever it is in the list: the queue would only
    // reach it by scrolling, and the list cannot scroll to a row that is not there.
    const shownTaskProjectId = useSelector(state => state.taskShownInList?.projectId)
    const [projectsHaveTasksInFirstDay, setProjectsHaveTasksInFirstDay] = useState({})
    const [viewportGhostProjectIndexes, setViewportGhostProjectIndexes] = useState([])
    const projectNodesRef = useRef(new Map())
    const [laterTasksRows] = useState(createLaterTasksRows)

    // AT-2337: this list is recomputed on every render of the all-projects board
    // (two lodash `orderBy` passes with a `name.toLowerCase()` key, over a filter
    // that scans the archived/template/guide arrays per project), and it is handed
    // to every `OpenTasksByProject` as a prop. Without memoisation each render
    // produced a NEW array identity, which defeats `React.memo` on the ~78 project
    // blocks below and re-rendered all of them for any unrelated store change.
    //
    // The scope itself is ACTIVE projects only (archived, template and guide projects
    // excluded) — see `openTasksViewProjectScope.js`.
    const sortedLoggedUserProjectIds = useMemo(
        () =>
            getProjectIdsForAllProjectsTasks({
                projectIds,
                guideProjectIds,
                archivedProjectIds,
                templateProjectIds,
                loggedUserProjectsMap,
                loggedUserId,
                inFocusTaskProjectId,
            }),
        [
            projectIds,
            guideProjectIds,
            archivedProjectIds,
            templateProjectIds,
            loggedUserProjectsMap,
            loggedUserId,
            inFocusTaskProjectId,
        ]
    )
    const projectReadyStates = useSelector(
        state =>
            sortedLoggedUserProjectIds.map(projectId =>
                getProjectTaskStreamReadyState(state, projectId, currentUserId)
            ),
        shallowEqual
    )
    const retainedProjectSnapshotStates = useSelector(
        state =>
            sortedLoggedUserProjectIds.map(projectId =>
                Object.prototype.hasOwnProperty.call(state.openTasksStore || {}, `${projectId}${currentUserId}`)
            ),
        shallowEqual
    )
    const taskBearingProjectIndexes = useSelector(
        state => getTaskBearingProjectIndexes(sortedLoggedUserProjectIds, state.openTasksStore, currentUserId),
        shallowEqual
    )
    const hasVisibleTaskContent = useSelector(
        state =>
            getTaskBearingProjectIndexes(sortedLoggedUserProjectIds, state.filteredOpenTasksStore, currentUserId)
                .length > 0
    )
    const hasRetainedProjectSnapshots = retainedProjectSnapshotStates.some(Boolean)
    const hasRetainedTaskBearingProjects = taskBearingProjectIndexes.length > 0
    const hasCachedEmptyToday =
        !openTasksAmountLoaded &&
        isTaskColdStartEmptyToday({
            emptyToday: taskColdStartEmptyToday,
            loggedUserId,
            currentUserId,
            projectIds: sortedLoggedUserProjectIds,
        })
    useEffect(() => {
        if (!hasRetainedProjectSnapshots) return
        markNamedPerformanceTrace('app_boot', 'task_cache_render_ready', {
            project_count: retainedProjectSnapshotStates.filter(Boolean).length,
            task_count: taskBearingProjectIndexes.length,
        })
    }, [hasRetainedProjectSnapshots, retainedProjectSnapshotStates, taskBearingProjectIndexes])
    const {
        mountedProjectIndexes,
        preloadingProjectIndexes,
        preloadingProjectSkipped,
        nextProjectIndex,
        markProjectNearViewport,
    } = useRateLimitedProjectMountQueue({
        projectIds: sortedLoggedUserProjectIds,
        projectReadyStates,
        preloadPriorityProjectIndexes: taskBearingProjectIndexes,
        minIntervalMs: ALL_PROJECTS_TASK_GHOST_MIN_VISIBLE_MS,
        // A previous projection tells us where rows are likely to be. Reconnect those projects
        // first and keep the remaining Firestore/IndexedDB work bounded. A truly first-ever load
        // has no such hint, so it retains the existing broad discovery wave rather than making a
        // task in the last project wait through several five-second readiness fallbacks.
        preloadConcurrency: hasRetainedTaskBearingProjects
            ? ALL_PROJECTS_CACHED_TASK_PRELOAD_CONCURRENCY
            : ALL_PROJECTS_TASK_PRELOAD_CONCURRENCY,
    })
    const mountedProjectIndexesSet = useMemo(() => new Set(mountedProjectIndexes), [mountedProjectIndexes])
    const viewportGhostProjectIndexesSet = useMemo(
        () => new Set(viewportGhostProjectIndexes),
        [viewportGhostProjectIndexes]
    )

    const registerProjectPlaceholder = useCallback((projectIndex, node) => {
        if (node) projectNodesRef.current.set(projectIndex, node)
        else projectNodesRef.current.delete(projectIndex)
    }, [])

    const handleProjectNearViewport = useCallback(
        (projectIndex, isNearViewport, hasPassedViewport) => {
            const viewportPriority = hasPassedViewport
                ? getViewportPriorityProjectState({
                      projectNodes: projectNodesRef.current,
                      mountedProjectIndexes,
                      projectCount: sortedLoggedUserProjectIds.length,
                      viewportBottom: typeof window === 'undefined' ? Number.MAX_SAFE_INTEGER : window.innerHeight,
                  })
                : { projectIndexes: [], hasVisibleProject: false }
            const viewportProjectIndexes = viewportPriority.projectIndexes
            if (hasPassedViewport && viewportProjectIndexes.length > 0) {
                setViewportGhostProjectIndexes(current =>
                    current.length === viewportProjectIndexes.length &&
                    current.every((index, position) => index === viewportProjectIndexes[position])
                        ? current
                        : viewportProjectIndexes
                )
            }
            markProjectNearViewport(
                projectIndex,
                isNearViewport,
                hasPassedViewport,
                viewportProjectIndexes,
                viewportPriority.hasVisibleProject
            )
        },
        [markProjectNearViewport, mountedProjectIndexes, sortedLoggedUserProjectIds.length]
    )

    useEffect(() => {
        return () => {
            dispatch(setLaterTasksExpandState(0))
            dispatch(setTaskShownInList(null))
        }
    }, [])

    // Render retained rows independently from listener admission. The project stays in its normal
    // sorted position, while `taskWatchersEnabled` below controls the much more expensive Firestore work.
    const loadedProjects = useMemo(
        () =>
            sortedLoggedUserProjectIds.map(
                (projectId, index) =>
                    mountedProjectIndexesSet.has(index) ||
                    projectId === shownTaskProjectId ||
                    !!retainedProjectSnapshotStates[index]
            ),
        [sortedLoggedUserProjectIds, mountedProjectIndexesSet, shownTaskProjectId, retainedProjectSnapshotStates]
    )

    let areFirstProject = false

    // AT-2445: `openTasksAmount` is a running total accumulated across one Firestore listener per
    // project, and `unwatchOpenTasksAmount` forces it back to 0 every time those listeners are
    // rebuilt — which happens on every mount of this board (`TasksAmountContainers` registers an
    // empty project list for one pass first), and again on every Later/Someday toggle. So `!amount`
    // is true for the whole loading window and CANNOT mean "empty inbox" on its own.
    //
    // The cost of getting this wrong was not only the congrats flashing during load: that flash
    // mounted `EmptyInboxOverview celebrateNewDay`, whose `useLayoutEffect` spends the once-per-day
    // celebration marker. The day's celebration was therefore routinely consumed by a frame nobody
    // saw, and the real empty-inbox moment later that day showed no animation at all.
    //
    // My Day has always gated this the same way (`tasksLoaded && …` in `MyDayOpenTasks`); the
    // all-projects board was the outlier.
    // The numeric counter is rebuilt by an independent Firestore listener wave. Its eight-second
    // fail-open timeout can therefore announce "ready, 0" while the cold-start projection is
    // already painting real rows and the live count is still on the way. The filtered task store is
    // the data those rows actually render from, so it is positive evidence that the board cannot be
    // empty. Keep the genuinely-empty timeout, but never place the empty-inbox block above visible
    // task content.
    const needToShowEmptyBoardPicture =
        (openTasksAmountLoaded || hasCachedEmptyToday) &&
        !openTasksAmount &&
        !todayEmptyGoalsTotal &&
        !hasVisibleTaskContent

    /**
     * AT-2506 — the celebration is decided HERE, not inside the block it plays over.
     *
     * This board stays mounted while `AllProjectsEmptyInbox` comes and goes, so it is the only
     * component on this screen that can see the count fall to zero. The block cannot: it mounts
     * BECAUSE the count reached zero, so its first render already is the empty state and every
     * mount looks exactly like a clearing. That distinction is the whole task — a clearing always
     * animates, an arrival at an already-empty board never replays.
     *
     * `enabled` carries both halves of the existing rule and nothing new. The block being shown is
     * what proves the inbox is empty (this hook runs on every render of a full board too, and the
     * achievement day stays true for the rest of the day once earned — so without it, arriving at a
     * board with fifty tasks would congratulate you). `openTasksAmountLoaded` is the AT-2445 rule,
     * unchanged: a same-day cached zero may paint the useful empty state, but only the live count
     * may spend the day.
     *
     * The amount handed over is `openTasksAmount` itself — the board's own number, already
     * selected, so this costs no new store subscription on a board that renders ~78 project blocks.
     * A watcher rebuild writes `null` there rather than `0` (`unwatchOpenTasksAmount`), and
     * `didReachEmptyInbox` refuses `null` as "cleared", so a Later/Someday toggle cannot fake a
     * clearing.
     */
    const emptyInboxCelebrationRunId = useEmptyInboxCelebrationRun({
        enabled: needToShowEmptyBoardPicture && openTasksAmountLoaded,
        todayInboxAmount: openTasksAmount,
    })

    return (
        <View
            style={[
                localStyles.container,
                smallScreenNavigation
                    ? localStyles.containerForMobile
                    : isMiddleScreen && localStyles.containerForTablet,
            ]}
        >
            {/* The assistant below supplies the remaining 8 px of the shared 16 px gap. */}
            <AllProjectsLine bottomSpacing={8} showMeetingTime />
            <AllProjectsAssistantLine />
            {/* AT-2262: the empty-inbox congrats sits directly UNDER the assistant line
                (which also renders the latest comment) and above the email line and the
                task filters. The assistant composer + last comment must keep the top of
                the page — the congrats is a reward, not the primary control — but it is
                still high enough to be visible without scrolling when the inbox is empty. */}
            {needToShowEmptyBoardPicture && (
                <AllProjectsEmptyInbox
                    showEmptyInboxOverview
                    // AT-2506: the run is decided above, by the component that outlives this block
                    // and therefore saw the inbox empty. A same-day cached zero is still enough to
                    // paint the useful empty state, but only the live count may spend the day —
                    // that rule now lives in the hook's `enabled`.
                    celebrationRunId={emptyInboxCelebrationRunId}
                />
            )}
            {EMAIL_LINE_ENABLED && <EmailLine />}
            <TaskFiltersLine projectId={null} />
            <SkippedProjectCatchUpSkeleton
                visible={preloadingProjectSkipped}
                style={[
                    localStyles.skippedProjectCatchUpSkeleton,
                    smallScreenNavigation
                        ? localStyles.skippedProjectCatchUpSkeletonMobile
                        : isMiddleScreen && localStyles.skippedProjectCatchUpSkeletonTablet,
                ]}
            />
            <LaterTasksRowContext.Provider value={laterTasksRows}>
                {sortedLoggedUserProjectIds.map((projectId, index) => {
                    const queueMounted = mountedProjectIndexesSet.has(index) || projectId === shownTaskProjectId
                    const queuePreloading = preloadingProjectIndexes.includes(index)
                    let thisProjectIsTheFirstProject = false
                    if (projectsHaveTasksInFirstDay[projectId] && !areFirstProject) {
                        areFirstProject = true
                        thisProjectIsTheFirstProject = true
                    }

                    return (
                        <DeferredProjectBlock
                            key={projectId}
                            projectIndex={index}
                            mounted={loadedProjects[index]}
                            preloading={queuePreloading}
                            observe={index === nextProjectIndex}
                            showGhost={
                                index === nextProjectIndex ||
                                preloadingProjectIndexes.includes(index) ||
                                viewportGhostProjectIndexesSet.has(index)
                            }
                            onNearViewport={handleProjectNearViewport}
                            onPlaceholderRef={registerProjectPlaceholder}
                        >
                            <OpenTasksByProject
                                projectId={projectId}
                                firstProject={thisProjectIsTheFirstProject}
                                sortedLoggedUserProjectIds={sortedLoggedUserProjectIds}
                                setProjectsHaveTasksInFirstDay={setProjectsHaveTasksInFirstDay}
                                taskWatchersEnabled={queueMounted || queuePreloading}
                            />
                        </DeferredProjectBlock>
                    )
                })}

                <AllProjectsShowMoreAvailability projectIds={sortedLoggedUserProjectIds} />
                <AllProjectsShowMoreButtonContainer
                    projectIds={sortedLoggedUserProjectIds}
                    loadedProjects={loadedProjects}
                    setProjectsHaveTasksInFirstDay={setProjectsHaveTasksInFirstDay}
                />
            </LaterTasksRowContext.Provider>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        paddingHorizontal: CONTENT_MARGIN,
        backgroundColor: themed.Surface,
        marginBottom: 32,
    },
    containerForMobile: {
        paddingHorizontal: 16,
    },
    containerForTablet: {
        paddingHorizontal: CONTENT_MARGIN_TABLET,
    },
    deferredProjectPlaceholder: {
        minHeight: 360,
    },
    preloadedProject: {
        display: 'none',
    },
    skippedProjectCatchUpSkeleton: {
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: 10,
        top: 56,
        left: CONTENT_MARGIN,
        right: CONTENT_MARGIN,
        minHeight: 360,
        paddingTop: 16,
        backgroundColor: themed.Surface,
    },
    skippedProjectCatchUpSkeletonMobile: {
        left: 16,
        right: 16,
    },
    skippedProjectCatchUpSkeletonTablet: {
        left: CONTENT_MARGIN_TABLET,
        right: CONTENT_MARGIN_TABLET,
    },
})
