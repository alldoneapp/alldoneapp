import React, { PureComponent } from 'react'
import { StyleSheet, TouchableOpacity, View, Animated } from 'react-native'
import Swipeable from 'react-native-gesture-handler/Swipeable'
import { createSwipeCloseGuard } from '../../hooks/useSwipeCloseGuard'
import v4 from 'uuid/v4'
import moment from 'moment'

import styles, { colors } from '../styles/global'
import { resolveColors, resolveSurfaceColor, subscribeColorMode } from '../../Themes/colorMode'
import GoalProgressWrapper from './GoalProgressWrapper'
import SocialText from '../UIControls/SocialText/SocialText'
import FlatGoalRow from './FlatGoalRow'
import GoalProgressBar from './GoalProgressBar'
import GoalDoneProgressBar from './GoalDoneProgressBar'
import GoalsSwipeBackground from './GoalsSwipeBackground'
import NavigationService from '../../utils/NavigationService'
import {
    hideFloatPopup,
    showFloatPopup,
    setGoalSwipeMilestoneModalOpen,
    showSwipeDueDatePopup,
    setSwipeDueDatePopupData,
    setSelectedNavItem,
} from '../../redux/actions'
import store from '../../redux/store'
import GoalSwipeDateRangeWrapper from './GoalSwipeDateRangeWrapper'
import Backend from '../../utils/BackendBridge'
import Icon from '../Icon'
import TaskSummarizeTags from '../Tags/TaskSummarizeTags'
import GoalItemTagsArea from './GoalItemTagsArea'
import GoalMobileTags from './GoalMobileTags'
import { getDvTabLink, LINKED_OBJECT_TYPE_GOAL } from '../../utils/LinkingHelper'
import URLTrigger from '../../URLSystem/URLTrigger'
import { BACKLOG_DATE_NUMERIC } from '../TaskListView/Utils/TasksHelper'
import { isEqual } from 'lodash'
import { FEED_PUBLIC_FOR_ALL } from '../Feeds/Utils/FeedsConstants'
import GoalItemAssigneesArea from './GoalItemAssigneesArea'
import { watchGoalLinkedOpenTasksAmount } from '../../utils/backends/firestore'
import ProjectHelper from '../SettingsView/ProjectsSettings/ProjectHelper'
import { PROJECT_COLOR_SYSTEM } from '../../Themes/Modern/ProjectColors'
import { DYNAMIC_PERCENT } from './GoalsHelper'
import { DV_TAB_GOAL_LINKED_TASKS } from '../../utils/TabNavigationConstants'
import { objectIsLockedForUser } from '../Guides/guidesHelper'
import {
    taskHierarchyStyles,
    TaskHierarchyBackgroundContext,
    ProjectSectionBorderContext,
} from '../TaskListView/TaskHierarchy'
import ProjectMoveIndicator from '../UIComponents/ProjectMoveIndicator'
import {
    GOAL_TAGS_OWN_LINE_INSET,
    measureUnwrappedRowWidth,
    shouldPutGoalTagsOnOwnLine,
    shouldPutMobileGoalTagsBesideTitle,
} from './goalHeaderTagsLayout'

export default class GoalItemPresentation extends PureComponent {
    static contextType = TaskHierarchyBackgroundContext

    constructor(props) {
        super(props)
        const storeState = store.getState()
        this.timeouts = []
        this._isUnmounted = false
        this.setStateIfMounted = (updater, callback) => {
            if (!this._isUnmounted) {
                this.setState(updater, callback)
            }
        }
        this.state = {
            blockAction: false,
            panColor: new Animated.Value(0),
            openMilestoneModal: false,
            showTagsSummarizeArea: false,
            showTagsInNextLine: false,
            mobileTagsBesideTitle: false,
            mobileTagsExpanded: false,
            backlinksTasksCount: 0,
            backlinkTaskObject: null,
            backlinksNotesCount: 0,
            backlinkNoteObject: null,
            parentMilestonesData: { milestonesAmount: 1, milestonePosition: 1 },
            isAnonymous: storeState.loggedUser.isAnonymous,
            isMiddleScreen: storeState.isMiddleScreen,
            smallScreenNavigation: storeState.smallScreenNavigation,
            loggedUserId: storeState.loggedUser.uid,
            unlockedKeysByGuides: storeState.loggedUser.unlockedKeysByGuides,
            tasksAmount: 0,
        }
        this.itemSwipe = React.createRef()
        // AT-2449 — Swipeable can deliver its close callbacks the wrong way round
        // and leave the row permanently unactionable. See the hook module.
        this.swipeCloseGuard = createSwipeCloseGuard(blockAction => this.setStateIfMounted({ blockAction }))
        this.childrenTasksWatcherKey = v4()
        this.backlinksWatcherKey = v4()
    }

    setTasksAmount = tasksAmount => {
        this.setStateIfMounted({ tasksAmount })
    }

    componentDidMount() {
        this.unsubscribe = store.subscribe(this.updateState)
        // The row's Animated colours are resolved to concrete values in render(), so a live switch
        // of the colour mode (the device going dark at sunset) has to render the row again.
        // Without this a goal row kept its dark surface on the light page.
        this.unsubscribeColorMode = subscribeColorMode(() => {
            if (!this._isUnmounted) this.forceUpdate()
        })
        const { projectId, goal, milestoneId, inParentGoal, isEmptyGoal } = this.props

        watchGoalLinkedOpenTasksAmount(projectId, goal.id, this.setTasksAmount, this.childrenTasksWatcherKey)

        Backend.watchBacklinksCount(
            projectId,
            {
                type: LINKED_OBJECT_TYPE_GOAL,
                idsField: 'linkedParentGoalsIds',
                id: goal.id,
            },
            (parentObjectType, parentsAmount, aloneParentObject) => {
                if (parentObjectType === 'tasks') {
                    this.setStateIfMounted({
                        backlinksTasksCount: parentsAmount,
                        backlinkTaskObject: aloneParentObject,
                    })
                } else if (parentObjectType === 'notes') {
                    this.setStateIfMounted({
                        backlinksNotesCount: parentsAmount,
                        backlinkNoteObject: aloneParentObject,
                    })
                }
            },
            this.backlinksWatcherKey
        )

        if (milestoneId && !inParentGoal && !isEmptyGoal) {
            const watcherKey = milestoneId + goal.id
            Backend.watchOpenMilestonesInDateRange(
                projectId,
                goal.startingMilestoneDate,
                goal.completionMilestoneDate,
                watcherKey,
                this.updateParentMilestonesData,
                goal.ownerId
            )
        }
    }

    componentDidUpdate(prevProps) {
        const { projectId, goal, milestoneId, inParentGoal, isEmptyGoal } = this.props
        const { extendedName, startingMilestoneDate, completionMilestoneDate, dateByDoneMilestone } = goal

        if (prevProps.goal.extendedName !== extendedName) {
            const timeoutId = setTimeout(() => {
                this.needRenderTagsInNextLine()
            })
            this.timeouts.push(timeoutId)
        }

        if (
            milestoneId &&
            !inParentGoal &&
            !isEmptyGoal &&
            (prevProps.goal.startingMilestoneDate !== startingMilestoneDate ||
                prevProps.goal.completionMilestoneDate !== completionMilestoneDate ||
                !isEqual(prevProps.goal.dateByDoneMilestone, dateByDoneMilestone))
        ) {
            const watcherKey = milestoneId + goal.id
            Backend.unwatch(watcherKey)
            Backend.watchOpenMilestonesInDateRange(
                projectId,
                startingMilestoneDate,
                completionMilestoneDate,
                watcherKey,
                this.updateParentMilestonesData,
                goal.ownerId
            )
        }
    }

    componentWillUnmount() {
        const { goal, milestoneId } = this.props
        const watcherKey = milestoneId + goal.id
        Backend.unwatch(watcherKey)
        Backend.unwatch(this.childrenTasksWatcherKey)
        Backend.unwatchBacklinksCount(goal.id, this.backlinksWatcherKey)
        this.unsubscribe()
        if (this.unsubscribeColorMode) this.unsubscribeColorMode()

        // Clear all timeouts to prevent state updates after unmount
        this.timeouts.forEach(timeoutId => clearTimeout(timeoutId))
        this.timeouts = []
        this._isUnmounted = true
    }

    // Every goal row keeps a raw `store.subscribe`, so this fires once per goal for *every* redux
    // action in the app. In "All projects - Goals" the board settles with hundreds of dispatches,
    // which used to mean tens of thousands of no-op `setState` calls. Bail out before touching
    // React state when none of the four values we mirror actually changed (AT-2336).
    updateState = () => {
        const storeState = store.getState()
        const { loggedUser, isMiddleScreen, smallScreenNavigation } = storeState
        const { isAnonymous, unlockedKeysByGuides } = loggedUser
        const current = this.state
        if (
            current.isAnonymous === isAnonymous &&
            current.isMiddleScreen === isMiddleScreen &&
            current.smallScreenNavigation === smallScreenNavigation &&
            current.unlockedKeysByGuides === unlockedKeysByGuides
        ) {
            return
        }
        this.setStateIfMounted({ isAnonymous, isMiddleScreen, smallScreenNavigation, unlockedKeysByGuides })
    }

    updateParentMilestonesData = parentOpenMilestones => {
        const { goal, milestoneId } = this.props
        const { dateByDoneMilestone, completionMilestoneDate, parentDoneMilestoneIds, progress, dynamicProgress } = goal

        const inBacklog =
            completionMilestoneDate === BACKLOG_DATE_NUMERIC &&
            progress !== 100 &&
            (progress !== DYNAMIC_PERCENT || dynamicProgress !== 100)

        const milestonesAmount = parentOpenMilestones.length + (inBacklog ? 1 : 0) + parentDoneMilestoneIds.length

        let milestonePosition = milestonesAmount
        if (milestonesAmount > 1) {
            const doneMilestonesData = Object.entries(dateByDoneMilestone).map(entry => {
                return { id: entry[0], date: entry[1], done: true }
            })

            const openMilestonesData = parentOpenMilestones.map(milestone => {
                return { id: milestone.id, date: milestone.date, done: false }
            })

            const milestonesData = [...openMilestonesData, ...doneMilestonesData].sort((a, b) => {
                if (a.date === b.date) return a.done ? -1 : 1
                return a.date - b.date
            })

            for (let i = 0; i < milestonesData.length; i++) {
                const parentMilestone = milestonesData[i]
                if (parentMilestone.id === milestoneId) {
                    milestonePosition = i + 1
                    break
                }
            }
        }
        this.setStateIfMounted({ parentMilestonesData: { milestonesAmount, milestonePosition } })
    }

    closeMiletsoneModal = () => {
        this.setStateIfMounted({ openMilestoneModal: false })
        store.dispatch([hideFloatPopup(), setGoalSwipeMilestoneModalOpen(false)])
    }

    renderLeftSwipe = (progress, dragX) => {
        return <View style={{ width: 150 }} />
    }

    renderRightSwipe = (progress, dragX) => {
        return <View style={{ width: 150 }} />
    }

    onLeftSwipe = () => {
        const { projectId, goal } = this.props
        this.itemSwipe.current.close()
        NavigationService.navigate('GoalDetailedView', {
            goal,
            goalId: goal.id,
            projectId: projectId,
        })
        store.dispatch(setSelectedNavItem(DV_TAB_GOAL_LINKED_TASKS))
    }

    onRightSwipe = () => {
        this.itemSwipe.current.close()
        const timeoutId = setTimeout(() => {
            const { inParentGoal, isEmptyGoal, projectId, parentGoaltasks, goal, areObservedTask } = this.props
            const { currentUser } = store.getState()
            const isInTaskList = inParentGoal || isEmptyGoal
            if (isInTaskList) {
                const firstTask = isEmptyGoal
                    ? { dueDate: goal.assigneesReminderDate[currentUser.uid] }
                    : parentGoaltasks[0]

                store.dispatch([
                    showSwipeDueDatePopup(),
                    setSwipeDueDatePopupData({
                        projectId,
                        task: firstTask,
                        parentGoaltasks: isEmptyGoal ? [] : parentGoaltasks,
                        inParentGoal,
                        multipleTasks: !isEmptyGoal,
                        isEmptyGoal,
                        goal: goal,
                        isObservedTask: areObservedTask,
                    }),
                ])
            } else {
                this.setStateIfMounted({ openMilestoneModal: true })
                store.dispatch([showFloatPopup(), setGoalSwipeMilestoneModalOpen(true)])
            }
        })
        this.timeouts.push(timeoutId)
    }

    getTagsAmount = () => {
        const { currentUser } = store.getState()
        const { parentMilestonesData, tasksAmount } = this.state
        const { goal, inParentGoal, isEmptyGoal, inCommentPopup } = this.props
        const { inDoneMilestone, assigneesIds, description, isPublicFor, noteId } = goal

        const { backlinksCount } = this.getBacklinkData()

        const isInTaskList = inParentGoal || isEmptyGoal
        const milestoneDate =
            isInTaskList &&
            (goal.completionMilestoneDate === BACKLOG_DATE_NUMERIC ? 'Someday' : moment(goal.completionMilestoneDate))

        const reminderDate = moment(goal.assigneesReminderDate[currentUser.uid])
        const reminderDateIsToday = reminderDate.isSame(moment(), 'day')
        const showReminderDateTag = isInTaskList && !reminderDateIsToday

        let tagsAmount = 0

        if (showReminderDateTag) {
            tagsAmount++
        }

        if (milestoneDate) {
            tagsAmount++
        }

        if (tasksAmount > 0) {
            tagsAmount++
        }

        if (parentMilestonesData.milestonesAmount > 1) {
            tagsAmount++
        }

        if (noteId) {
            tagsAmount++
        }

        if (backlinksCount) {
            tagsAmount++
        }

        if (description) {
            tagsAmount++
        }

        if (goal.commentsData && !inCommentPopup) {
            tagsAmount++
        }

        if (!inDoneMilestone) {
            tagsAmount += assigneesIds.length
        }

        if (inDoneMilestone && assigneesIds.length > 0) {
            tagsAmount++
        }

        if (!isPublicFor.includes(FEED_PUBLIC_FOR_ALL)) {
            tagsAmount++
        }

        return tagsAmount
    }

    toogleShowTagsSummarizeArea = () => {
        this.setStateIfMounted(state => ({ showTagsSummarizeArea: !state.showTagsSummarizeArea }))
    }

    needRenderTagsInNextLine = () => {
        // The flat row has no chips to place.
        if (this.props.flat) return
        if (this.state.smallScreenNavigation) {
            this.needRenderMobileTagsBesideTitle()
            return
        }
        const { showSummarizeTag } = this.getTagsData()
        if (showSummarizeTag) {
            this.setStateIfMounted({ showTagsInNextLine: false })
        } else {
            const { projectId, goal } = this.props

            const tags = document.getElementById(`social_tags_${projectId}_${goal.id}`)
            const element = document.getElementById(`social_text_${projectId}_${goal.id}`)
            const elemPos = element?.getBoundingClientRect()
            const container = document.getElementById(`goal_container_${projectId}_${goal.id}`)
            const containerPos = container?.getBoundingClientRect()
            // AT-3217 — the chips' width on ONE row, whether they currently wrap or not. On their
            // own line they wrap, and their wrapped box would answer "they fit beside the title"
            // and flip the row back, which then overflows again (an endless toggle).
            const tagsWidth = measureUnwrappedRowWidth(tags)

            this.setStateIfMounted({
                showTagsInNextLine: shouldPutGoalTagsOnOwnLine({ containerPos, titleEndPos: elemPos, tagsWidth }),
            })
        }
    }

    // Phones: the collapsed chips go to the end of the title's last line when they fit there
    // (goalHeaderTagsLayout.js). The expanded tags always keep their own row.
    needRenderMobileTagsBesideTitle = () => {
        const { projectId, goal } = this.props
        const row = document.getElementById(`mobile_goal_tags_${projectId}_${goal.id}`)
        const titleEnd = document.getElementById(`social_text_${projectId}_${goal.id}`)
        const container = document.getElementById(`goal_container_${projectId}_${goal.id}`)
        const mobileTagsBesideTitle = shouldPutMobileGoalTagsBesideTitle({
            containerPos: container?.getBoundingClientRect(),
            titleEndPos: titleEnd?.getBoundingClientRect(),
            tagsWidth: measureUnwrappedRowWidth(row),
        })
        if (mobileTagsBesideTitle !== this.state.mobileTagsBesideTitle)
            this.setStateIfMounted({ mobileTagsBesideTitle })
    }

    onMobileTagsExpandedChange = mobileTagsExpanded => {
        this.setStateIfMounted({ mobileTagsExpanded })
    }

    openLinkedTasks = event => {
        event?.stopPropagation?.()
        const { projectId, goal } = this.props
        URLTrigger.processUrl(NavigationService, getDvTabLink(projectId, goal.id, 'goals', 'tasks/open'))
    }

    onLayoutContainers = () => {
        this.needRenderTagsInNextLine()
    }

    getTagsData = () => {
        const { goal } = this.props
        const { assigneesIds } = goal
        const { isMiddleScreen, smallScreenNavigation } = this.state
        const tagsAmount = this.getTagsAmount()
        const showSummarizeTag = !smallScreenNavigation && isMiddleScreen && tagsAmount - assigneesIds.length > 3
        return { tagsAmount, showSummarizeTag }
    }

    getBacklinkData = () => {
        const { backlinksTasksCount, backlinkTaskObject, backlinksNotesCount, backlinkNoteObject } = this.state
        const backlinksCount = backlinksTasksCount + backlinksNotesCount
        const backlinkObject =
            backlinksCount === 1 ? (backlinksTasksCount === 1 ? backlinkTaskObject : backlinkNoteObject) : null
        return { backlinksCount, backlinkObject }
    }

    render() {
        const {
            blockAction,
            panColor,
            openMilestoneModal,
            showTagsSummarizeArea,
            showTagsInNextLine,
            mobileTagsBesideTitle,
            mobileTagsExpanded,
            isAnonymous,
            parentMilestonesData,
            tasksAmount,
            loggedUserId,
            unlockedKeysByGuides,
            smallScreenNavigation,
        } = this.state
        const {
            onPress,
            goal,
            projectId,
            activeDragGoalMode,
            isActiveOrganizeModeInTasks,
            inParentGoal,
            isEmptyGoal,
            inDoneMilestone,
            milestoneId,
            parentGoaltasks,
            areObservedTask,
            inCommentPopup,
            // AT-3448: one plain row in the flat list (FlatGoalRow). Only list rows pass it; the
            // comment popup opens from inside the list and must keep its own look.
            flat = false,
            inHierarchyCard = !inCommentPopup,
            hierarchyBackgroundColor = this.context,
        } = this.props
        const {
            extendedName,
            assigneesIds,
            progress,
            progressByDoneMilestone,
            assigneesCapacity,
            startingMilestoneDate,
            completionMilestoneDate,
            dynamicProgress,
        } = goal

        const isHighlight = goal.hasStar !== '#FFFFFF'
        const projectColor = ProjectHelper.getProjectColorById(projectId)
        const projectPalette = PROJECT_COLOR_SYSTEM[projectColor]
        const highLightColor = isHighlight ? goal.hasStar : projectPalette.PROJECT_ITEM_ACTIVE
        // The progress fill is what tells a goal row from the card around it. PROJECT_GOAL_BAR is
        // the same pastel in light mode and a tint that stays visible on the dark card.
        const progressBarColor = isHighlight ? highLightColor : projectPalette.PROJECT_GOAL_BAR

        // Match the project surface while keeping the swipe actions underneath hidden at rest.
        const restingBackgroundColor = inCommentPopup
            ? colors.Secondary200
            : flat && isHighlight
              ? goal.hasStar
              : inHierarchyCard
                ? hierarchyBackgroundColor
                : colors.Surface
        const outputColors = resolveColors([
            colors.UtilityYellow125,
            resolveSurfaceColor(restingBackgroundColor),
            colors.UtilityGreen125,
        ])
        const backColor = panColor.interpolate({
            inputRange: [-100, 0, 100],
            outputRange: outputColors,
            extrapolate: 'clamp',
        })
        const borderColor = panColor.interpolate({
            inputRange: [-100, 0, 100],
            outputRange: resolveColors([
                colors.UtilityYellow125,
                resolveSurfaceColor(highLightColor),
                colors.UtilityGreen125,
            ]),
            extrapolate: 'clamp',
        })

        const { backlinksCount, backlinkObject } = this.getBacklinkData()

        const { tagsAmount, showSummarizeTag } = this.getTagsData()
        const isInTaskList = inParentGoal || isEmptyGoal

        const progressToShow =
            inDoneMilestone && progressByDoneMilestone[milestoneId].progress >= 0
                ? progressByDoneMilestone[milestoneId].progress
                : progress

        const loggedUserIsGoalOwner = goal.ownerId === loggedUserId
        const loggedUserCanUpdateObject =
            loggedUserIsGoalOwner || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)

        const isLocked = objectIsLockedForUser(projectId, unlockedKeysByGuides, goal.lockKey, goal.ownerId)
        const amountTags = tagsAmount - assigneesIds.length
        // AT-3217 — chips that do not fit beside the title get a line of their own INSIDE the
        // header: in the layout flow (so the header, its progress fill and its outline grow with
        // them), wrapping right-aligned with 8px between rows, instead of one absolutely
        // positioned row that ran out past the header's left border at narrow widths.
        const tagsOnOwnLine = !smallScreenNavigation && !showSummarizeTag && showTagsInNextLine
        const mobileTagsBeside = smallScreenNavigation && mobileTagsBesideTitle && !mobileTagsExpanded

        return (
            <View
                style={[
                    localStyles.globalContainer,
                    inHierarchyCard && isInTaskList && { paddingTop: 0 },
                    flat && { paddingVertical: 0 },
                ]}
            >
                <View style={!flat && localStyles.container}>
                    <GoalsSwipeBackground needToShowReminderButton={isInTaskList} />
                    <Swipeable
                        useNativeAnimations={false}
                        ref={this.itemSwipe}
                        rightThreshold={80}
                        leftThreshold={80}
                        enabled={!inCommentPopup && !isLocked && !activeDragGoalMode && !isActiveOrganizeModeInTasks}
                        renderLeftActions={this.renderLeftSwipe}
                        renderRightActions={
                            !isAnonymous && loggedUserCanUpdateObject ? this.renderRightSwipe : undefined
                        }
                        onSwipeableLeftWillOpen={this.onLeftSwipe}
                        onSwipeableRightWillOpen={!isAnonymous && this.onRightSwipe}
                        overshootLeft={false}
                        overshootRight={false}
                        friction={2}
                        containerStyle={{ overflow: 'visible' }}
                        failOffsetY={[-5, 5]}
                        {...this.swipeCloseGuard}
                    >
                        {flat ? (
                            <Animated.View
                                nativeID={`goal_container_${projectId}_${goal.id}`}
                                style={{ backgroundColor: backColor }}
                                pointerEvents={
                                    isLocked || activeDragGoalMode || isActiveOrganizeModeInTasks ? 'none' : 'auto'
                                }
                            >
                                <ProjectMoveIndicator object={goal} />
                                <FlatGoalRow
                                    goal={goal}
                                    projectId={projectId}
                                    progress={progressToShow}
                                    inTaskList={isInTaskList}
                                    inDoneMilestone={inDoneMilestone}
                                    tasksAmount={tasksAmount}
                                    onPress={!blockAction ? onPress : undefined}
                                    onTasksPress={this.openLinkedTasks}
                                    progressDisabled={blockAction || isAnonymous || !loggedUserCanUpdateObject}
                                    dragMode={activeDragGoalMode}
                                />
                            </Animated.View>
                        ) : (
                            <>
                                <Animated.View
                                    onLayout={this.onLayoutContainers}
                                    nativeID={`goal_container_${projectId}_${goal.id}`}
                                    style={[
                                        localStyles.border,
                                        inHierarchyCard && localStyles.cardHeaderCorners,
                                        { backgroundColor: backColor },
                                        activeDragGoalMode && { paddingRight: 28 },
                                    ]}
                                >
                                    <ProjectMoveIndicator object={goal} />
                                    <Animated.View
                                        style={[
                                            localStyles.borderInside,
                                            inHierarchyCard && localStyles.cardHeaderCorners,
                                            { backgroundColor: backColor, borderColor: borderColor },
                                            isHighlight && localStyles.highlightBorder,
                                        ]}
                                    />
                                </Animated.View>
                                {inDoneMilestone ? (
                                    <GoalDoneProgressBar
                                        progressByDoneMilestone={progressByDoneMilestone}
                                        milestoneId={milestoneId}
                                        barColor={highLightColor}
                                        style={
                                            inHierarchyCard && [localStyles.cardHeaderCorners, { overflow: 'hidden' }]
                                        }
                                    />
                                ) : (
                                    <GoalProgressBar
                                        progress={progress}
                                        barColor={progressBarColor}
                                        dynamicProgress={dynamicProgress}
                                        style={inHierarchyCard && localStyles.cardHeaderCorners}
                                    />
                                )}

                                <View
                                    style={[
                                        localStyles.internalContainer,
                                        (smallScreenNavigation || tagsOnOwnLine) && localStyles.mobileContainer,
                                    ]}
                                    pointerEvents={
                                        isLocked || activeDragGoalMode || isActiveOrganizeModeInTasks ? 'none' : 'auto'
                                    }
                                >
                                    <GoalProgressWrapper
                                        goal={goal}
                                        progress={progressToShow}
                                        projectId={projectId}
                                        disabled={blockAction || isAnonymous || !loggedUserCanUpdateObject}
                                        inDoneMilestone={inDoneMilestone}
                                        dynamicProgress={dynamicProgress}
                                    />
                                    <TouchableOpacity
                                        onPress={!blockAction ? onPress : undefined}
                                        style={[
                                            localStyles.content,
                                            smallScreenNavigation && { minWidth: 0 },
                                            tagsOnOwnLine && localStyles.contentBesideProgress,
                                        ]}
                                        disabled={blockAction}
                                    >
                                        <View
                                            style={localStyles.descriptionContainer}
                                            pointerEvents={!loggedUserCanUpdateObject && !isLocked ? 'none' : 'auto'}
                                        >
                                            <SocialText
                                                elementId={`social_text_${projectId}_${goal.id}`}
                                                style={[
                                                    styles.body1,
                                                    localStyles.descriptionText,
                                                    { color: inCommentPopup ? colors.UtilityBlue100 : colors.Text01 },
                                                    activeDragGoalMode && { paddingRight: 28 },
                                                ]}
                                                normalStyle={{ whiteSpace: 'normal' }}
                                                numberOfLines={3}
                                                wrapText={true}
                                                projectId={projectId}
                                                bgColor={backColor}
                                            >
                                                {extendedName}
                                            </SocialText>
                                        </View>
                                    </TouchableOpacity>
                                    <View
                                        style={[
                                            localStyles.tagsArea,
                                            smallScreenNavigation && !mobileTagsBeside && localStyles.mobileTagsArea,
                                            tagsOnOwnLine && localStyles.tagsOwnLineArea,
                                            activeDragGoalMode && { paddingRight: 28 },
                                        ]}
                                    >
                                        {smallScreenNavigation ? (
                                            <GoalMobileTags
                                                besideTitle={mobileTagsBeside}
                                                rowNativeID={`mobile_goal_tags_${projectId}_${goal.id}`}
                                                onRowLayout={this.onLayoutContainers}
                                                onExpandedChange={this.onMobileTagsExpandedChange}
                                                projectId={projectId}
                                                goal={goal}
                                                assigneesIds={assigneesIds}
                                                assigneesCapacity={assigneesCapacity}
                                                commentsData={goal.commentsData}
                                                disableTagsActions={isAnonymous}
                                                backlinksCount={backlinksCount}
                                                backlinkObject={backlinkObject}
                                                parentMilestonesData={parentMilestonesData}
                                                inDoneMilestone={inDoneMilestone}
                                                tasksAmount={tasksAmount}
                                                isEmptyGoal={isEmptyGoal}
                                                parentGoaltasks={parentGoaltasks}
                                                areObservedTask={areObservedTask}
                                                inParentGoal={inParentGoal}
                                                loggedUserCanUpdateObject={loggedUserCanUpdateObject}
                                                inCommentPopup={inCommentPopup}
                                            />
                                        ) : showSummarizeTag ? (
                                            <>
                                                {amountTags > 0 && (
                                                    <TaskSummarizeTags
                                                        amountTags={amountTags}
                                                        onPress={this.toogleShowTagsSummarizeArea}
                                                    />
                                                )}
                                                <View
                                                    style={{
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        flexDirection: 'row',
                                                    }}
                                                >
                                                    <GoalItemAssigneesArea
                                                        projectId={projectId}
                                                        goal={goal}
                                                        assigneesIds={assigneesIds}
                                                        assigneesCapacity={assigneesCapacity}
                                                        disableTagsActions={isAnonymous || !loggedUserCanUpdateObject}
                                                        inDoneMilestone={inDoneMilestone}
                                                    />
                                                </View>
                                            </>
                                        ) : (
                                            <GoalItemTagsArea
                                                projectId={projectId}
                                                goal={goal}
                                                assigneesIds={assigneesIds}
                                                assigneesCapacity={assigneesCapacity}
                                                commentsData={goal.commentsData}
                                                onLayoutTagsContainer={this.onLayoutContainers}
                                                containerStyle={tagsOnOwnLine ? localStyles.tagsOwnLine : null}
                                                disableTagsActions={isAnonymous}
                                                backlinksCount={backlinksCount}
                                                backlinkObject={backlinkObject}
                                                parentMilestonesData={parentMilestonesData}
                                                inDoneMilestone={inDoneMilestone}
                                                showAssignees={true}
                                                tasksAmount={tasksAmount}
                                                isEmptyGoal={isEmptyGoal}
                                                parentGoaltasks={parentGoaltasks}
                                                areObservedTask={areObservedTask}
                                                inParentGoal={inParentGoal}
                                                loggedUserCanUpdateObject={loggedUserCanUpdateObject}
                                                inCommentPopup={inCommentPopup}
                                            />
                                        )}
                                    </View>
                                </View>
                                {showSummarizeTag && showTagsSummarizeArea && (
                                    <GoalItemTagsArea
                                        projectId={projectId}
                                        goal={goal}
                                        assigneesIds={assigneesIds}
                                        assigneesCapacity={assigneesCapacity}
                                        commentsData={goal.commentsData}
                                        containerStyle={localStyles.summrizeTagsArea}
                                        tagStyle={localStyles.summrizeTag}
                                        onLayoutTagsContainer={this.onLayoutContainers}
                                        disableTagsActions={isAnonymous}
                                        backlinksCount={backlinksCount}
                                        backlinkObject={backlinkObject}
                                        parentMilestonesData={parentMilestonesData}
                                        inDoneMilestone={inDoneMilestone}
                                        showAssignees={false}
                                        tasksAmount={tasksAmount}
                                        isEmptyGoal={isEmptyGoal}
                                        parentGoaltasks={parentGoaltasks}
                                        areObservedTask={areObservedTask}
                                        inParentGoal={inParentGoal}
                                        loggedUserCanUpdateObject={loggedUserCanUpdateObject}
                                        inCommentPopup={inCommentPopup}
                                    />
                                )}
                                {inHierarchyCard && (
                                    <ProjectSectionBorderContext.Consumer>
                                        {projectBorderColor => (
                                            <Animated.View
                                                pointerEvents="none"
                                                style={[
                                                    taskHierarchyStyles.goalRowOutline,
                                                    projectBorderColor && { borderColor: projectBorderColor },
                                                    !isInTaskList && { top: 0, left: 0, right: 0 },
                                                    isHighlight && { borderColor },
                                                ]}
                                            />
                                        )}
                                    </ProjectSectionBorderContext.Consumer>
                                )}
                            </>
                        )}
                    </Swipeable>
                    <GoalSwipeDateRangeWrapper
                        goal={goal}
                        projectId={projectId}
                        closeMiletsoneModal={this.closeMiletsoneModal}
                        startingMilestoneDate={startingMilestoneDate}
                        completionMilestoneDate={completionMilestoneDate}
                        openMilestoneModal={openMilestoneModal}
                    />
                </View>
                {activeDragGoalMode && (
                    <View style={[localStyles.sixDots, flat && { right: 12, top: 10 }]}>
                        <Icon name="six-dots-vertical" size={24} color={colors.Text03} />
                    </View>
                )}
            </View>
        )
    }
}

const localStyles = StyleSheet.create({
    globalContainer: {
        paddingVertical: 4,
    },
    cardHeaderCorners: {
        borderTopLeftRadius: 7,
        borderTopRightRadius: 7,
    },
    container: {
        minHeight: 40,
    },
    descriptionContainer: {
        paddingVertical: 1,
        flexGrow: 1,
        flex: 1,
    },
    descriptionText: {
        display: 'flex',
        alignItems: 'flex-start',
        maxHeight: 90,
        marginLeft: 7,
    },
    internalContainer: {
        minHeight: 40,
        paddingLeft: 4,
        paddingRight: 8,
        flexDirection: 'row',
        flex: 1,
    },
    content: {
        minHeight: 40,
        flexDirection: 'row',
        paddingVertical: 4,
        flex: 1,
    },
    // AT-3217 follow-up — with the chips on their own line the header row wraps, and the title
    // must keep the first line beside the progress box. `flex: 1` alone does not do that here: the
    // app template's `* { flex-basis: auto !important }` (web-bundler/index.html) makes the title's
    // base size its whole one-line width, which never fits beside the box, so the title wrapped
    // below it. With `flex-basis: auto` the base size comes from `width`, so start from 0 and grow.
    contentBesideProgress: {
        width: 0,
        minWidth: 0,
    },
    name: {
        ...styles.subtitle1,
        color: colors.Text01,
    },
    tagsArea: {
        position: 'absolute',
        right: 8,
        bottom: 8,
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 8,
    },
    mobileContainer: {
        flexWrap: 'wrap',
    },
    mobileTagsArea: {
        position: 'relative',
        right: 'auto',
        bottom: 'auto',
        width: '100%',
        marginLeft: 0,
        paddingVertical: 8,
    },
    highlightBorder: {
        borderWidth: 2,
    },
    border: {
        position: 'absolute',
        left: 0,
        top: 0,
        minHeight: 40,
        width: '100%',
        height: '100%',
    },
    borderInside: {
        height: '100%',
        minHeight: 40,
        borderRadius: 4,
        borderColor: colors.Grey300,
        borderWidth: 1,
    },
    sixDots: {
        position: 'absolute',
        right: 0,
        top: 12,
    },
    summrizeTagsArea: {
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        marginRight: 8,
    },
    summrizeTag: {
        marginBottom: 8,
    },
    tagsOwnLineArea: {
        position: 'relative',
        right: 'auto',
        bottom: 'auto',
        width: '100%',
        marginLeft: 0,
        paddingLeft: GOAL_TAGS_OWN_LINE_INSET,
        paddingBottom: 8,
        justifyContent: 'flex-end',
    },
    tagsOwnLine: {
        flex: 1,
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        rowGap: 8,
    },
})
