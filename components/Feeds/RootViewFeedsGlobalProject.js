import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import HeaderGlobalProject from './HeaderGlobalProject'
import GlobalProject from './GlobalProject'
import { useDispatch, useSelector } from 'react-redux'
import ProjectHelper, {
    ALL_PROJECTS_INDEX,
    checkIfSelectedProject,
} from '../SettingsView/ProjectsSettings/ProjectHelper'
import URLSystem from '../../URLSystem/URLSystem'
import { getURLConstantByFollowedState } from './Utils/HelperFunctions'
import { setNavigationRoute, setReloadGlobalFeeds, updateFeedActiveTab } from '../../redux/actions'
import { DV_TAB_ROOT_UPDATES } from '../../utils/TabNavigationConstants'
import { FOLLOWED_TAB, ALL_TAB } from './Utils/FeedsConstants'

import { HISTORICAL_MODE, LOADING_MODE, NEW_FEEDS_MODE } from './Utils/FeedsHelper'
import HashtagFiltersView from '../HashtagFilters/HashtagFiltersView'
import useRateLimitedProjectReveal from '../../hooks/useRateLimitedProjectReveal'
import useNearViewportMount from '../../hooks/useNearViewportMount'
import FeedsListSkeleton from './FeedsListSkeleton'
import { CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../styles/global'

export const UPDATES_PROJECT_REVEAL_ROOT_MARGIN = '300px 0px'
export const UPDATES_PROJECT_GHOST_MIN_VISIBLE_MS = 150
export const UPDATES_NEW_FEEDS_WAVE_SIZE = 6
export const UPDATES_NEW_FEEDS_WAVE_INTERVAL_MS = 50

const resolveGlobalActiveMode = (loadedNewFeeds, feedActiveTab, followedAmount, allAmount, pendingReloadTabSwitch) => {
    if (!loadedNewFeeds || pendingReloadTabSwitch) return LOADING_MODE
    const amountNewFeeds = feedActiveTab === FOLLOWED_TAB ? followedAmount : allAmount
    return amountNewFeeds > 0 ? NEW_FEEDS_MODE : HISTORICAL_MODE
}

function DeferredProjectReveal({ projectId, revealed, loading, observe, onNearViewport, children }) {
    const { placeholderRef, isNearViewport } = useNearViewportMount({
        eager: revealed,
        enabled: observe,
        rootMargin: UPDATES_PROJECT_REVEAL_ROOT_MARGIN,
        trackVisibility: true,
    })

    useEffect(() => {
        if (observe) onNearViewport(projectId, isNearViewport)
    }, [isNearViewport, observe, onNearViewport, projectId])

    return (
        <View ref={placeholderRef} style={!revealed && localStyles.deferredProjectReveal}>
            {(revealed || loading) && <View style={!revealed && localStyles.preloadedProject}>{children}</View>}
            {!revealed && observe && <FeedsListSkeleton rowCount={3} />}
        </View>
    )
}

export default function RootViewFeedsGlobalProject() {
    const dispatch = useDispatch()
    const followedAmount = useSelector(state => state.followedFeedsAmount)
    const allAmount = useSelector(state => state.allFeedsAmount)
    const feedActiveTab = useSelector(state => state.feedActiveTab)
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const loggedUserProjects = useSelector(state => state.loggedUserProjects)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const loggedUser = useSelector(state => state.loggedUser)
    const processedInitialURL = useSelector(state => state.processedInitialURL)
    const needReloadGlobalFeeds = useSelector(state => state.needReloadGlobalFeeds)
    const loadedNewFeeds = useSelector(state => state.loadedNewFeeds)
    // Select a primitive key of unread project ids rather than the whole feedsData map (AT-2336),
    // so unrelated counter churn never re-renders the all-projects Updates page.
    const unreadProjectIdsKey = useSelector(state => {
        const feedsData = state.feedActiveTab === FOLLOWED_TAB ? state.followedFeedsData : state.allFeedsData
        if (!feedsData) return ''
        const ids = []
        for (const projectId of Object.keys(feedsData)) {
            const items = feedsData[projectId]
            if (items && items.length > 0) ids.push(projectId)
        }
        ids.sort()
        return ids.join('\u001f')
    })

    const [amountFollowedFeeds, setAmountFollowedFeeds] = useState(0)
    const [amountAllFeeds, setAmountAllFeeds] = useState(0)

    const [amountNewFeedsProjects, setAmountNewFeedsProjects] = useState({})
    const [isFirstRender, setIsFirstRender] = useState(true)

    const isProjectSelected = checkIfSelectedProject(selectedProjectIndex)
    const project = isProjectSelected ? loggedUserProjects[selectedProjectIndex] : ALL_PROJECTS_INDEX

    const sortedProjects = useMemo(() => {
        const projects = ProjectHelper.getGlobalFeedProjects(loggedUserProjects, loggedUser)
        // Preserve active-before-community ordering and newest activity first within each group.
        const normalProjects = projects.filter(project => !loggedUser.guideProjectIds.includes(project.id))
        const guideProjects = projects.filter(project => loggedUser.guideProjectIds.includes(project.id))
        const byLastAction = (a, b) => (b.lastActionDate || 0) - (a.lastActionDate || 0)
        return [...normalProjects.sort(byLastAction), ...guideProjects.sort(byLastAction)]
    }, [loggedUserProjects, loggedUser])

    const activeFeedTab = followedAmount === 0 && allAmount > 0 ? ALL_TAB : FOLLOWED_TAB
    const isPendingReloadTabSwitch = processedInitialURL && needReloadGlobalFeeds && feedActiveTab !== activeFeedTab

    const [globalActiveMode, setGlobalActiveMode] = useState(() =>
        resolveGlobalActiveMode(loadedNewFeeds, feedActiveTab, followedAmount, allAmount, isPendingReloadTabSwitch)
    )

    const onChangeActiveFeedTab = () => {
        let projectId = isProjectSelected ? loggedUserProjects[selectedProjectIndex].id : ALL_PROJECTS_INDEX
        const constant = getURLConstantByFollowedState(feedActiveTab, !isProjectSelected)
        URLSystem.push(constant, { projectId }, projectId, loggedUser.uid)
    }

    const calculateTotalNewFeedAmount = () => {
        let newTotalAmount = 0
        for (let i = 0; i < sortedProjects.length; i++) {
            if (amountNewFeedsProjects[sortedProjects[i].id]) {
                newTotalAmount += amountNewFeedsProjects[sortedProjects[i].id]
            }
        }
        feedActiveTab === FOLLOWED_TAB ? setAmountFollowedFeeds(newTotalAmount) : setAmountAllFeeds(newTotalAmount)
    }

    // Like every other root view: a return from a detail view remounts Root
    // without going through navigateToUpdates, and the top bar's selected bell
    // (AT-2979) reads this route.
    useEffect(() => {
        dispatch(setNavigationRoute(DV_TAB_ROOT_UPDATES))
    }, [])

    useEffect(() => {
        calculateTotalNewFeedAmount()
    }, [amountNewFeedsProjects, sortedProjects])

    // Functional update: every mounted project reports its amount independently and the previous
    // version captured a stale `amountNewFeedsProjects`, so concurrent reports overwrote each other.
    // Bailing out when the value is unchanged also stops the render-phase call in GlobalProject from
    // re-rendering the whole page once per project while it loads.
    const updateProjectNewFeedAmount = useCallback((projectId, newAmount) => {
        setAmountNewFeedsProjects(currentAmounts =>
            currentAmounts[projectId] === newAmount ? currentAmounts : { ...currentAmounts, [projectId]: newAmount }
        )
    }, [])

    useEffect(() => {
        onChangeActiveFeedTab()
    }, [feedActiveTab, selectedProjectIndex])

    useEffect(() => {
        feedActiveTab === FOLLOWED_TAB ? setAmountAllFeeds(allAmount) : setAmountFollowedFeeds(followedAmount)
    }, [followedAmount, allAmount])

    const sortedProjectIds = useMemo(() => sortedProjects.map(project => project.id), [sortedProjects])
    const sortedProjectIdsSet = useMemo(() => new Set(sortedProjectIds), [sortedProjectIds])
    const unreadProjectIdsSet = useMemo(
        () => new Set(unreadProjectIdsKey ? unreadProjectIdsKey.split('\u001f') : []),
        [unreadProjectIdsKey]
    )
    const projectMembershipKey = useMemo(() => [...sortedProjectIds].sort().join('\u001f'), [sortedProjectIds])
    const selectedProjectId = isProjectSelected ? loggedUserProjects[selectedProjectIndex]?.id : null

    // In NEW_FEEDS_MODE, only projects that actually have unread entries render anything; the rest
    // returned an empty <View /> while still opening unused feedsStore listeners and blocking the
    // 500ms-per-project reveal queue. Keep unread project ids sticky for the active tab session so
    // `resetAllNewFeeds` clearing a project's counter never unmounts its rendered cards.
    const unreadSessionKey = `${isProjectSelected ? selectedProjectId : 'all'}:${loggedUser.uid}:${feedActiveTab}:${globalActiveMode}`
    const [stickyUnreadState, setStickyUnreadState] = useState(() => ({
        key: unreadSessionKey,
        projectIds:
            !isProjectSelected && globalActiveMode === NEW_FEEDS_MODE
                ? sortedProjectIds.filter(id => unreadProjectIdsSet.has(id))
                : [],
    }))
    const currentStickyUnreadIds = stickyUnreadState.key === unreadSessionKey ? stickyUnreadState.projectIds : []
    const stickyUnreadProjectIds = useMemo(() => {
        if (isProjectSelected || globalActiveMode !== NEW_FEEDS_MODE) return []
        const merged = new Set(currentStickyUnreadIds.filter(id => sortedProjectIdsSet.has(id)))
        sortedProjectIds.forEach(id => {
            if (unreadProjectIdsSet.has(id)) merged.add(id)
        })
        return sortedProjectIds.filter(id => merged.has(id))
    }, [
        currentStickyUnreadIds,
        globalActiveMode,
        isProjectSelected,
        sortedProjectIds,
        sortedProjectIdsSet,
        unreadProjectIdsSet,
    ])

    useEffect(() => {
        if (
            stickyUnreadState.key === unreadSessionKey &&
            stickyUnreadState.projectIds.length === stickyUnreadProjectIds.length &&
            stickyUnreadState.projectIds.every((id, index) => id === stickyUnreadProjectIds[index])
        ) {
            return
        }
        setStickyUnreadState({ key: unreadSessionKey, projectIds: stickyUnreadProjectIds })
    }, [stickyUnreadProjectIds, stickyUnreadState, unreadSessionKey])

    const [newFeedsAdmittedState, setNewFeedsAdmittedState] = useState(() => ({
        key: unreadSessionKey,
        count: UPDATES_NEW_FEEDS_WAVE_SIZE,
    }))
    const admittedNewFeedsCount =
        newFeedsAdmittedState.key === unreadSessionKey ? newFeedsAdmittedState.count : UPDATES_NEW_FEEDS_WAVE_SIZE

    useEffect(() => {
        if (isProjectSelected || globalActiveMode !== NEW_FEEDS_MODE) return undefined
        if (admittedNewFeedsCount >= stickyUnreadProjectIds.length) return undefined
        const timer = setTimeout(() => {
            setNewFeedsAdmittedState(current => {
                const currentCount = current.key === unreadSessionKey ? current.count : UPDATES_NEW_FEEDS_WAVE_SIZE
                return {
                    key: unreadSessionKey,
                    count: Math.min(stickyUnreadProjectIds.length, currentCount + UPDATES_NEW_FEEDS_WAVE_SIZE),
                }
            })
        }, UPDATES_NEW_FEEDS_WAVE_INTERVAL_MS)
        return () => clearTimeout(timer)
    }, [admittedNewFeedsCount, globalActiveMode, isProjectSelected, stickyUnreadProjectIds.length, unreadSessionKey])

    const projectRevealKey = `${isProjectSelected ? selectedProjectId : 'all'}:${loggedUser.uid}:${globalActiveMode}:${projectMembershipKey}`
    const projectRevealKeyRef = useRef(projectRevealKey)
    projectRevealKeyRef.current = projectRevealKey
    const [projectReadiness, setProjectReadiness] = useState({ key: projectRevealKey, projectIds: [] })
    const readyProjectIds = projectReadiness.key === projectRevealKey ? projectReadiness.projectIds : []
    const markProjectReady = useCallback(projectId => {
        setProjectReadiness(current => {
            const key = projectRevealKeyRef.current
            const projectIds = current.key === key ? current.projectIds : []
            if (projectIds.includes(projectId)) return current
            return { key, projectIds: [...projectIds, projectId] }
        })
    }, [])
    const isHistoricalAllProjects = !isProjectSelected && globalActiveMode === HISTORICAL_MODE
    const { revealedProjectIds, primaryProjectId, nextProjectId, loadingProjectId, markProjectNearViewport } =
        useRateLimitedProjectReveal({
            projectIds: isHistoricalAllProjects ? sortedProjectIds : [],
            readyProjectIds,
            resetKey: projectRevealKey,
            requireNearViewport: isHistoricalAllProjects,
            minIntervalMs: UPDATES_PROJECT_GHOST_MIN_VISIBLE_MS,
        })
    const revealedProjectIdsSet = useMemo(() => new Set(revealedProjectIds), [revealedProjectIds])
    const admittedUnreadProjectIdsSet = useMemo(
        () => new Set(stickyUnreadProjectIds.slice(0, admittedNewFeedsCount)),
        [admittedNewFeedsCount, stickyUnreadProjectIds]
    )
    const unreadProjectsToRender = useMemo(
        () => sortedProjects.filter(project => admittedUnreadProjectIdsSet.has(project.id)),
        [admittedUnreadProjectIdsSet, sortedProjects]
    )
    const trackedProjectId = isProjectSelected
        ? selectedProjectId
        : globalActiveMode === NEW_FEEDS_MODE
          ? stickyUnreadProjectIds[0] || null
          : primaryProjectId

    useEffect(() => {
        if (processedInitialURL && needReloadGlobalFeeds) {
            if (isFirstRender) {
                setIsFirstRender(false)
            } else {
                activeFeedTab === FOLLOWED_TAB ? setAmountAllFeeds(0) : setAmountFollowedFeeds(0)
            }
            if (loadedNewFeeds && feedActiveTab === activeFeedTab) {
                const amountNewFeeds = activeFeedTab === FOLLOWED_TAB ? followedAmount : allAmount
                setGlobalActiveMode(amountNewFeeds > 0 ? NEW_FEEDS_MODE : HISTORICAL_MODE)
            }
            dispatch([updateFeedActiveTab(activeFeedTab), setReloadGlobalFeeds(false)])
        }
    }, [needReloadGlobalFeeds])

    useEffect(() => {
        if (loadedNewFeeds && !isPendingReloadTabSwitch) {
            const amountNewFeeds = feedActiveTab === FOLLOWED_TAB ? followedAmount : allAmount
            setGlobalActiveMode(amountNewFeeds > 0 ? NEW_FEEDS_MODE : HISTORICAL_MODE)
        }
    }, [loadedNewFeeds, feedActiveTab, selectedProjectIndex])

    const renderGlobalProject = projectItem => (
        <GlobalProject
            key={projectItem.id}
            project={projectItem}
            feedActiveTab={feedActiveTab}
            updateProjectNewFeedAmount={updateProjectNewFeedAmount}
            amountNewFeeds={amountNewFeedsProjects[projectItem.id]}
            globalActiveMode={globalActiveMode}
            feedsUserId={loggedUser.uid}
            projectId={projectItem.id}
            trackInitialLoad={projectItem.id === trackedProjectId}
            onInitialSnapshot={markProjectReady}
        />
    )

    return (
        <View
            style={[
                localStyles.container,
                smallScreenNavigation ? localStyles.containerMobile : isMiddleScreen && localStyles.containerTablet,
            ]}
        >
            <HeaderGlobalProject
                smallScreenNavigation={smallScreenNavigation}
                setAmountFollowedFeeds={setAmountFollowedFeeds}
                setAmountAllFeeds={setAmountAllFeeds}
                amountFollowedFeeds={amountFollowedFeeds}
                amountAllFeeds={amountAllFeeds}
                projectId={project?.id}
                selectedUser={loggedUser}
            />

            <HashtagFiltersView />

            {selectedProjectIndex < 0 ? (
                globalActiveMode === LOADING_MODE ? (
                    <FeedsListSkeleton rowCount={3} />
                ) : globalActiveMode === NEW_FEEDS_MODE ? (
                    unreadProjectsToRender.map(renderGlobalProject)
                ) : (
                    sortedProjects.map(projectItem => {
                        const revealed = revealedProjectIdsSet.has(projectItem.id)
                        const loading = projectItem.id === loadingProjectId
                        const observe = projectItem.id === nextProjectId
                        if (!revealed && !observe) return null

                        return (
                            <DeferredProjectReveal
                                key={projectItem.id}
                                projectId={projectItem.id}
                                revealed={revealed}
                                loading={loading}
                                observe={observe}
                                onNearViewport={markProjectNearViewport}
                            >
                                {renderGlobalProject(projectItem)}
                            </DeferredProjectReveal>
                        )
                    })
                )
            ) : (
                <GlobalProject
                    project={loggedUserProjects[selectedProjectIndex]}
                    feedActiveTab={feedActiveTab}
                    updateProjectNewFeedAmount={updateProjectNewFeedAmount}
                    amountNewFeeds={amountNewFeedsProjects[loggedUserProjects[selectedProjectIndex].id]}
                    globalActiveMode={HISTORICAL_MODE}
                    feedsUserId={loggedUser.uid}
                    projectId={loggedUserProjects[selectedProjectIndex].id}
                    trackInitialLoad
                    onInitialSnapshot={markProjectReady}
                />
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        paddingHorizontal: CONTENT_MARGIN,
        marginBottom: 8,
    },
    containerMobile: {
        paddingHorizontal: 16,
    },
    containerTablet: {
        paddingHorizontal: CONTENT_MARGIN_TABLET,
    },
    deferredProjectReveal: {
        marginBottom: 24,
    },
    preloadedProject: {
        display: 'none',
    },
})
