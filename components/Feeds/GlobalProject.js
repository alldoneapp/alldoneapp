import ProjectSection, { ProjectSectionBody } from '../TaskListView/ProjectSection'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import moment from 'moment'
import { useDispatch, useSelector } from 'react-redux'

import { setAllFeeds, setFollowedFeeds, setInPartnerFeeds } from '../../redux/actions'
import ProjectLabelFeed from './Commons/ProjectLabelFeed'
import FeedsGlobalList from './FeedsGlobalList'
import Backend from '../../utils/BackendBridge'
import { checkIfSelectedAllProjects } from '../SettingsView/ProjectsSettings/ProjectHelper'
import { FOLLOWED_TAB } from './Utils/FeedsConstants'
import {
    ALL_PROJECTS_FEEDS_AMOUNT_TO_DISPLAY,
    HISTORICAL_MODE,
    LOADING_MODE,
    MAX_FEEDS_AMOUNT_TO_DISPLAY,
    STANDARD_FEEDS_AMOUNT_TO_DISPLAY,
} from './Utils/FeedsHelper'

// Hoisted out of the component: it is threaded down to every feed card, so a new object literal per
// render would defeat memoization all the way down the tree.
const FEED_VIEW_DATA = { type: 'globalProject' }

function GlobalProject({
    project,
    feedActiveTab,
    updateProjectNewFeedAmount,
    amountNewFeeds,
    globalActiveMode,
    feedsUserId,
    projectId,
    trackInitialLoad = true,
    onInitialSnapshot,
}) {
    const dispatch = useDispatch()

    const showNewDayNotification = useSelector(state => state.showNewDayNotification)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const allFeeds = useSelector(state => state.allFeeds[projectId])
    const followedFeeds = useSelector(state => state.followedFeeds[projectId])
    const activeTabFeeds = feedActiveTab === FOLLOWED_TAB ? followedFeeds : allFeeds
    // Select the per-project counter so a global badge update only re-renders the project
    // whose unread entries changed.
    const counterNewFeedsData = useSelector(
        state => (feedActiveTab === FOLLOWED_TAB ? state.followedFeedsData : state.allFeedsData)[projectId]
    )
    const followedCounterFeedsData = useSelector(state => state.followedFeedsData[projectId])

    const [switchingBetweenUsers, setSwitchingBetweenUsers] = useState(false)
    const [loadedForTab, setLoadedForTab] = useState(null)
    const [currentDate, setCurrentDate] = useState(moment())
    const currentDateFormated = currentDate.format('DDMMYYYY')
    const [activeUser, setActiveUser] = useState(feedsUserId)
    const [activeProjectId, setActiveProjectId] = useState(projectId)

    // How many feeds this project's list can display right now. The listeners are capped at this
    // instead of always pulling 200 documents per project per tab (AT-2192). `feedsExpanded` is
    // raised by "show more" in FeedsGlobalList and never lowered again, so collapsing the list does
    // not cost another round trip.
    const [feedsExpanded, setFeedsExpanded] = useState(false)
    const baseFeedsAmount = checkIfSelectedAllProjects(selectedProjectIndex)
        ? ALL_PROJECTS_FEEDS_AMOUNT_TO_DISPLAY
        : STANDARD_FEEDS_AMOUNT_TO_DISPLAY
    const feedsLimit = feedsExpanded ? MAX_FEEDS_AMOUNT_TO_DISPLAY : baseFeedsAmount
    const activeTabKey = feedActiveTab === FOLLOWED_TAB ? 'followed' : 'all'
    // In NEW_FEEDS_MODE, unread items already live in `counterNewFeedsData` from the global
    // unread summary, so don't open historical `feedsStore` listeners until the user expands
    // ("show more") or enters HISTORICAL_MODE.
    const needsStoreFeeds = globalActiveMode === HISTORICAL_MODE || feedsExpanded
    const subscriptionRef = useRef(null)
    const latestProjectIdRef = useRef(projectId)
    latestProjectIdRef.current = projectId
    const isFirstTargetEffectRef = useRef(true)

    const requestAllFeeds = useCallback(() => {
        setFeedsExpanded(true)
    }, [])

    useEffect(() => {
        if (activeTabFeeds && switchingBetweenUsers) {
            setSwitchingBetweenUsers(false)
        }
    }, [activeTabFeeds, switchingBetweenUsers])

    useEffect(() => {
        if (isFirstTargetEffectRef.current) {
            isFirstTargetEffectRef.current = false
            return
        }
        setSwitchingBetweenUsers(true)
        if (projectId !== activeProjectId || feedsUserId !== activeUser) {
            updateProjectNewFeedAmount(activeProjectId, 0)
        }
        setActiveUser(feedsUserId)
        setActiveProjectId(projectId)
    }, [feedsUserId, projectId])

    // Subscribe only to the active tab and only when historical feeds are actually needed.
    // Widening `feedsLimit` ("show more") keeps the loaded rows on screen until the larger
    // snapshot arrives; switching project/user clears only this project's slices.
    useEffect(() => {
        if (!needsStoreFeeds) return

        const prev = subscriptionRef.current
        const targetChanged = !prev || prev.projectId !== projectId || prev.userId !== feedsUserId
        const limitChanged = !!prev && !targetChanged && prev.feedsLimit !== feedsLimit
        const tabChanged = !!prev && !targetChanged && prev.tab !== activeTabKey

        if (!targetChanged && !limitChanged && !tabChanged) return

        if (prev && prev.projectId !== projectId) {
            Backend.unsubStoreFeedsTab(prev.projectId)
        }

        if (targetChanged) {
            // Scoped to this project: `setFollowedFeeds()` / `setAllFeeds()` without a project id reset
            // the whole map, so with one GlobalProject mounted per project every mount used to throw
            // away every other project's already-loaded feeds.
            dispatch([setFollowedFeeds(projectId, undefined), setAllFeeds(projectId, undefined)])
        }

        const trackLoad = feedsExpanded ? true : trackInitialLoad
        subscriptionRef.current = { projectId, userId: feedsUserId, feedsLimit, tab: activeTabKey }
        Backend.unsubStoreFeedsTab(projectId)
        Backend.watchNewFeedsAllTabsRedux(projectId, feedsUserId, feedsLimit, {
            tab: activeTabKey,
            manageLoading: trackLoad,
            trackConnectionHealth: trackLoad,
            onInitialSnapshot,
        })
    }, [needsStoreFeeds, projectId, feedsUserId, feedsLimit, activeTabKey, feedsExpanded])

    useEffect(() => {
        setCurrentDate(moment())
    }, [showNewDayNotification])

    useEffect(() => {
        return () => {
            const currentProjectId = latestProjectIdRef.current
            subscriptionRef.current = null
            dispatch([
                setFollowedFeeds(currentProjectId, undefined),
                setAllFeeds(currentProjectId, undefined),
                setInPartnerFeeds(false),
            ])
            Backend.unsubStoreFeedsTab(currentProjectId)
        }
    }, [])

    const hasUnread = !!(counterNewFeedsData && counterNewFeedsData.length > 0)
    const canShowProject =
        globalActiveMode !== LOADING_MODE &&
        (globalActiveMode === HISTORICAL_MODE || loadedForTab === feedActiveTab || hasUnread)

    useEffect(() => {
        if (canShowProject && loadedForTab !== feedActiveTab) {
            setLoadedForTab(feedActiveTab)
        }
    }, [canShowProject, feedActiveTab, loadedForTab])

    useEffect(() => {
        if (!canShowProject && amountNewFeeds !== 0) {
            updateProjectNewFeedAmount(projectId, 0)
        }
    }, [amountNewFeeds, canShowProject, projectId, updateProjectNewFeedAmount])

    if (!canShowProject) {
        return <View />
    }

    return (
        <ProjectSection projectId={projectId} projectColor={project.color} style={{ marginBottom: 24 }}>
            <ProjectLabelFeed project={project} amountNewFeeds={amountNewFeeds} feedActiveTab={feedActiveTab} />
            {!switchingBetweenUsers && feedsUserId === activeUser && activeProjectId === projectId && (
                <ProjectSectionBody>
                    <FeedsGlobalList
                        projectId={projectId}
                        currentDateFormated={currentDateFormated}
                        feedViewData={FEED_VIEW_DATA}
                        feedActiveTab={feedActiveTab}
                        updateProjectNewFeedAmount={updateProjectNewFeedAmount}
                        counterNewFeedsData={counterNewFeedsData}
                        followedFeedsData={followedCounterFeedsData}
                        allFeeds={allFeeds}
                        followedFeeds={followedFeeds}
                        onRequestAllFeeds={requestAllFeeds}
                    />
                </ProjectSectionBody>
            )}
        </ProjectSection>
    )
}

// The Updates page mounts one GlobalProject per project (140 for a large dogfooding account).
// Without memoization every re-render of RootViewFeedsGlobalProject - and `loggedUser`,
// `loggedUserProjects` and the new-feed counters all cause those constantly - re-rendered all of
// those feed subtrees. Every remaining prop is referentially stable: `project` keeps its identity
// through the parent's sort, `updateProjectNewFeedAmount` is a useCallback, and everything else is
// a primitive. The feeds data is no longer passed down at all; it is selected from the store above,
// so a counter update still reaches the one project it belongs to.
export default React.memo(GlobalProject)
