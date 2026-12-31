import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import Swipeable from 'react-native-gesture-handler/Swipeable'
import { shallowEqual, useDispatch, useSelector } from 'react-redux'

import { colors } from '../../../styles/global'
import { resolveColors, resolveSurfaceColor, useColorMode } from '../../../../Themes/colorMode'
import store from '../../../../redux/store'
import NavigationService from '../../../../utils/NavigationService'
import { setSelectedNavItem, setSwipeDueDatePopupData, showSwipeDueDatePopup } from '../../../../redux/actions'
import MyPlatform from '../../../MyPlatform'
import TasksHelper, { TASK_ASSIGNEE_ASSISTANT_TYPE } from '../../Utils/TasksHelper'
import { dismissAllPopups } from '../../../../utils/HelperFunctions'
import SharedHelper from '../../../../utils/SharedHelper'
import SwipeAreasContainer from '../../SwipeAreasContainer'
import ShortcutsArea from './ShortcutsArea/ShortcutsArea'
import SixDotsContainer from '../../SixDotsContainer'
import ProjectHelper from '../../../SettingsView/ProjectsSettings/ProjectHelper'
import { DV_TAB_TASK_PROPERTIES } from '../../../../utils/TabNavigationConstants'
import { objectIsLockedForUser } from '../../../Guides/guidesHelper'
import LineOfTime from '../../LineOfTime'
import {
    checkIfInMyDay,
    checkIfInMyDayOpenTab,
} from '../../../MyDayView/MyDayTasks/MyDayOpenTasks/myDayOpenTasksHelper'
import useLastAddedTaskColor from '../../useLastAddedTaskColor'
import useGetTaskWorkflow from '../../../../utils/useGetTaskWorkflow'
import CheckBoxWrapper from './CheckBoxContainer/CheckBoxWrapper'
import TitleContainer from './TitleContainer/TitleContainer'
import AlertTag from '../../../Tags/AlertTag'
import TranscribeTag from '../../../Tags/TranscribeTag'
import TaskTagsContainerByTime from './TaskTagsContainerByTime'
import TaskTagsContainer from './TaskTagsContainer'
import TaskPriorityTagButton from '../../TaskPriorityTagButton'
import TaskExecutionStatusTag from '../../../Tags/TaskExecutionStatusTag'
import { doTrailingTagsCrowdTaskTitle } from '../../TagsArea/taskTagSummaryHelper'
import { getOverflowBadgeLineHeight } from './TitleContainer/titleBadgeLayout'
import { shouldShowAiStepControl } from './taskAiStepControl'
import { shouldShowWorkflowIndicator } from './taskWorkflowIndicator'
import CommentPopupWorkflowControls from '../../../UIComponents/FloatModals/RichCommentModal/CommentPopupWorkflowControls'
import { FlatListContext, flatListStyles, useFlatList } from '../../flatList'
import { translate } from '../../../../i18n/TranslationService'
import { taskPresentationLayout } from './TaskPresentationLayout'
import TaskFileDropZone from './TaskFileDropZone'
import { canDropFilesOnTaskRow } from './taskFileDropHelper'
import TaskRoutingTag from '../../../Tags/TaskRoutingTag'
import TaskRoutingActivityOverlay from './TaskRoutingActivityOverlay'
import useTaskRoutingActivity from './useTaskRoutingActivity'
import useTaskCompletionMotion, { rowRemainsAfterCompletion } from './taskCompletionMotion'
import { publishGoalTaskCompletion } from '../../OpenTasksView/goalCompletionSignal'
import { publishProjectTaskCompletion } from '../../OpenTasksView/projectTaskCompletionSignal'
import useSwipeCloseGuard from '../../../../hooks/useSwipeCloseGuard'
import { useTaskHierarchy, useTaskHierarchyBackground } from '../../TaskHierarchy'
import ProjectMoveIndicator from '../../../UIComponents/ProjectMoveIndicator'
import { isIncomingTaskProjectMovePending } from '../../../../utils/backends/Tasks/localTaskProjectMoves'

function TaskPresentation(
    {
        task,
        projectId,
        isObservedTask,
        isToReviewTask,
        toggleModal,
        toggleSubTaskList,
        subtaskList,
        isSuggested,
        isActiveOrganizeMode,
        checkOnDrag,
        inParentGoal,
        isPending,
        inCommentPopup,
        onCommentPopupWorkflowTransitionSuccess,
    },
    ref
) {
    const taskHierarchy = useTaskHierarchy()
    // AT-3448: a plain row on the page. Not in the comment popup, which opens from inside the list
    // (and so inside its context) but keeps its own header.
    const inFlatList = useFlatList()
    const mobile = useSelector(state => state.smallScreenNavigation)
    const middleScreen = useSelector(state => state.isMiddleScreen)
    const hierarchyBackgroundColor = useTaskHierarchyBackground()
    const dispatch = useDispatch()
    const showAllProjectsByTime = useSelector(state => state.loggedUser.showAllProjectsByTime)
    const route = useSelector(state => state.route)
    const selectedSidebarTab = useSelector(state => state.selectedSidebarTab)
    const taskViewToggleIndex = useSelector(state => state.taskViewToggleIndex)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const rawInFocusTaskId = useSelector(state => state.loggedUser.inFocusTaskId)
    const optimisticFocusTaskId = useSelector(state => state.optimisticFocusTaskId)
    const optimisticFocusActive = useSelector(state => state.optimisticFocusActive)
    const inFocusTaskId = optimisticFocusActive ? optimisticFocusTaskId : rawInFocusTaskId
    const activeTaskId = useSelector(state => state.loggedUser.activeTaskId)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const unlockedKeysByGuides = useSelector(state => state.loggedUser.unlockedKeysByGuides)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const userProjectIds = useSelector(state => state.loggedUser.projectIds, shallowEqual)
    const currentUserId = useSelector(state => state.currentUser.uid)
    const activeEditMode = useSelector(state => state.activeEditMode)
    const lastTaskAddedId = useSelector(state => state.lastTaskAddedId)

    const [forceTagsMobile, setForceTagsMobile] = useState(false)

    const [taskItemWidth, setTaskItemWidth] = useState(0)
    const [taskTagsWidth, setTaskTagsWidth] = useState(0)
    const [taskTitleIsMultiline, setTaskTitleIsMultiline] = useState(false)
    // AT-3206 — live width of the trailing badges as rendered (onLayout, so it follows the window
    // width, the language and the summary chip), and whether the title text alone needs more than
    // its three-line box. Together they place the badges beside or under the title, never over it.
    // `taskTagsWidth` above stays a once-per-task measurement on purpose: it feeds the summarize
    // decision, and re-measuring that on every layout would let the summary chip flip-flop.
    const [trailingTagsWidth, setTrailingTagsWidth] = useState(0)
    const [titleTextOverflows, setTitleTextOverflows] = useState(false)
    // AT-3448: the press that starts an AI step, and the AI (or its VM) at work afterwards.
    const [aiStepStarting, setAiStepStarting] = useState(false)
    const [aiWorking, setAiWorking] = useState(false)
    const aiStepRunning = aiStepStarting || aiWorking
    // AT-2449 — not a plain `useState(false)` toggled by the two Swipeable
    // callbacks: `_animateRow` can deliver them the wrong way round and leave the
    // row permanently unopenable. See the hook.
    const { blockOpen, ...swipeCloseGuard } = useSwipeCloseGuard()
    const [tagsExpandedHeight, setTagsExpandedHeight] = useState(0)
    const [panColor, setPanColor] = useState(new Animated.Value(0))
    const itemSwipe = useRef()
    const taskTagsSection = useRef()
    const checkBoxRef = useRef(null)

    const workflow = useGetTaskWorkflow(projectId, task)

    const inMyDay = checkIfInMyDay(
        selectedProjectIndex,
        showAllProjectsByTime,
        route,
        selectedSidebarTab,
        taskViewToggleIndex
    )

    const inMyDayAndNotSubtask = inMyDay && !task.isSubtask
    const flat = inFlatList && !inCommentPopup && !inMyDayAndNotSubtask
    const flatInfoBelow = flat && (mobile || middleScreen)
    const inFocus = !isActiveOrganizeMode && inFocusTaskId === task.id

    const trailingTagsCrowdTitle = doTrailingTagsCrowdTaskTitle({
        taskTagsWidth,
        taskItemWidth,
        taskTitleIsMultiline,
        inMyDayAndNotSubtask,
    })

    const hasStar = task.hasStar.toUpperCase() === '#FFFFFF' && inMyDayAndNotSubtask ? colors.Grey500 : task.hasStar

    // Animated color interpolation needs concrete colors, so resolve the palette tokens and the
    // stored highlight for the active light/dark mode (and re-render when it changes).
    const { mode: colorMode } = useColorMode()
    const hasStarDisplay = resolveSurfaceColor(hasStar, colorMode)

    const lastAddedTaskBackgroundColor = useLastAddedTaskColor(task.id, lastTaskAddedId, hasStarDisplay)

    // AT-2381 — "the server is still deciding where this task belongs", and the one-shot
    // confirmation when that decision actually changed the task. Null for the overwhelming
    // majority of rows; the badge and the motion layer are mounted only when it is not, so a
    // long list pays nothing for a feature that concerns a handful of freshly created tasks.
    const { processing: routingProcessing, confirmation: routingConfirmation } = useTaskRoutingActivity(task, projectId)
    const hasRoutingActivity = !!(routingProcessing || routingConfirmation)

    /**
     * AT-2404 — the checkbox burst, title progress sweep, green wash and exit this row plays when
     * it is checked off. The state lives here because the effect is the whole row's, but it is
     * TRIGGERED from `CheckBoxWrapper` below, which is handed `beginCompletionMotion` and told how
     * long to hold its write.
     *
     * `retainRow` is the subtask guarantee, and it is resolved HERE — from the task, through the
     * shared `rowRemainsAfterCompletion` rule — rather than at the checkbox, because
     * `TaskPresentation` is the ONE row implementation behind every context that renders a task
     * line: open lists, MyDay, Goal DV, pending, done, backlinks, drag mode, the inline subtask
     * list under a row, the TDV Subtasks tab and the comment popup header. A rule expressed here
     * cannot be forgotten by one of them. See the function for why a subtask is the case that
     * matters.
     */
    const retainRow = rowRemainsAfterCompletion(task, { inCommentPopup })
    /**
     * AT-2507 / AT-2558 — tells the goal section and project card above this row that one of their
     * tasks is being completed, so each can react if the one being ticked was its last for today.
     *
     * The hook calls this only for a genuine completion of a row that is leaving the list, so the
     * The goal signal is harmless for a task without `parentGoalId`, while the project card still
     * requires its own `lineWouldLeave` verdict before it exits. The completion signal therefore
     * cannot remove a project with tasks, OKRs, or other visible content left.
     */
    const announceTaskCompletion = useCallback(() => {
        publishGoalTaskCompletion({ projectId, goalId: task.parentGoalId, taskId: task.id })
        publishProjectTaskCompletion({ projectId, taskId: task.id })
    }, [projectId, task.parentGoalId, task.id])
    const {
        onRowLayout: onCompletionRowLayout,
        rowStyle: completionRowStyle,
        beginCompletionMotion,
        cancelCompletionMotion,
        completionProgress,
        completionWash,
        completionCelebration,
        completionMotion,
        isCompleting,
    } = useTaskCompletionMotion({ retainRow, isDone: task.done, onCompletionStart: announceTaskCompletion })

    const inMyDayOpenTab = checkIfInMyDayOpenTab(
        selectedProjectIndex,
        showAllProjectsByTime,
        route,
        selectedSidebarTab,
        taskViewToggleIndex
    )

    const isActiveTask = activeTaskId === task.id

    const showWorkflowIndicator = shouldShowWorkflowIndicator({ workflow, task })

    // Task placement logic - workflow tasks assigned to others go to pending section
    const pending =
        task.userIds?.length > 1 &&
        (task.userIds?.[task.userIds?.length - 1] !== currentUserId || route === 'GoalDetailedView') &&
        task.done === false &&
        !task.parentId

    const showAiStepControl = shouldShowAiStepControl({
        workflow,
        task,
        showWorkflowIndicator,
        pending,
        isObservedTask,
        isSuggested,
    })

    useImperativeHandle(ref, () => ({
        onCheckboxPress: () => {
            checkBoxRef.current?.onCheckboxPress(pending || isSuggested || isObservedTask || isToReviewTask)
        },
    }))

    // Swipeable calls renderLeftActions during its own render, so adopting its dragX node here
    // synchronously would set state on this component while another one renders (React warns and
    // the update is not batched with the current pass). dragX is stable per Swipeable instance,
    // so deferring the swap by a microtask adopts it just as reliably, one render later.
    const renderLeftSwipe = (progress, dragX) => {
        if (panColor !== dragX) {
            Promise.resolve().then(() => setPanColor(dragX))
        }
        return <View style={{ width: 150 }} />
    }

    const renderRightSwipe = (progress, dragX) => {
        return !task.done && <View style={{ width: 150 }} />
    }

    const onLeftSwipe = () => {
        itemSwipe.current.close()
        NavigationService.navigate('TaskDetailedView', {
            task: task,
            projectId: projectId,
        })
        dispatch(setSelectedNavItem(DV_TAB_TASK_PROPERTIES))
    }

    const onRightSwipe = () => {
        itemSwipe.current.close()
        dismissAllPopups()
        store.dispatch([
            showSwipeDueDatePopup(),
            setSwipeDueDatePopupData({
                projectId: projectId,
                task: task,
                isObservedTask,
                isToReviewTask,
            }),
        ])
    }

    useEffect(() => {
        let isMounted = true

        MyPlatform.getElementWidth(taskTagsSection.current).then(taskTagsWidth => {
            if (isMounted) {
                setTaskTagsWidth(taskTagsWidth)
            }
        })

        return () => {
            isMounted = false
        }
    }, [task])

    const onLayoutChange = layout => {
        let taskItemWidth = layout.nativeEvent.layout.width
        if (taskTagsWidth >= taskItemWidth && !forceTagsMobile) {
            setForceTagsMobile(true)
        } else if (taskTagsWidth < taskItemWidth && forceTagsMobile) {
            setForceTagsMobile(false)
        }

        setTaskItemWidth(taskItemWidth)
    }

    const accessGranted = SharedHelper.checkIfUserHasAccessToProject(isAnonymous, userProjectIds, projectId, false)
    const anonymousGranted = SharedHelper.checkIfUserHasAccessToProject(isAnonymous, userProjectIds, projectId, true)

    const restingBackgroundColor = inCommentPopup
        ? colors.Secondary200
        : flat
          ? hierarchyBackgroundColor
          : task.isSubtask
            ? colors.Grey200
            : taskHierarchy
              ? hierarchyBackgroundColor
              : colors.Surface

    const backColor = panColor.interpolate({
        inputRange: [-100, 0, 100],
        outputRange: resolveColors(
            [colors.UtilityYellow125, resolveSurfaceColor(restingBackgroundColor, colorMode), colors.UtilityGreen125],
            colorMode
        ),
        extrapolate: 'clamp',
    })

    const backColorHighlight = panColor.interpolate({
        inputRange: [-100, 0, 100],
        outputRange: resolveColors([colors.UtilityYellow125, hasStarDisplay, colors.UtilityGreen125], colorMode),
        extrapolate: 'clamp',
    })

    const highlightColor = inCommentPopup
        ? backColor
        : lastTaskAddedId === task.id
          ? lastAddedTaskBackgroundColor
          : hasStar.toLowerCase() !== '#ffffff'
            ? backColorHighlight
            : backColor

    const showVerticalEllipsis = inMyDayAndNotSubtask
        ? TasksHelper.showWrappedTaskEllipsisInByTime(
              `social_text_container_${projectId}_${task.id}_${isObservedTask}`,
              taskItemWidth
          )
        : // AT-3206 — the badges reserve their own place in the title now (see
          // `titleBadgeLayout.js`), so the title can only be cut by its line limit, never by them.
          titleTextOverflows

    const loggedUserIsTaskOwner = loggedUserId === task.userId
    const loggedUserCanUpdateObject =
        loggedUserIsTaskOwner || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)

    const isLocked = objectIsLockedForUser(projectId, unlockedKeysByGuides, task.lockKey, task.userId)

    // AT-2363: dropping a file on the row appends it to the task description.
    const fileDropAllowed = canDropFilesOnTaskRow({
        accessGranted,
        loggedUserCanUpdateObject,
        isCalendarTask: !!task.calendarData,
        isAssistantTask: task.assigneeType === TASK_ASSIGNEE_ASSISTANT_TYPE,
        isLocked,
        isActiveOrganizeMode,
        isSuggested,
        inCommentPopup,
    })

    // Priority chip is now shown at the START of the task row (like a calendar task's time) instead
    // of in the trailing tags. Built once here so the regular view (in the title via leftCustomElement)
    // and the My Day by-time view (in the left time area) share the same clickable element + disabled
    // rule. Renders null for tasks without a priority.
    const priorityTagDisabled = isActiveOrganizeMode || isLocked || !accessGranted || isSuggested || isPending
    const leadingPriorityTag = (
        <TaskPriorityTagButton
            task={task}
            projectId={projectId}
            disabled={priorityTagDisabled}
            style={{ marginRight: 8 }}
        />
    )
    // AT-3099 — one execution status chip (workflow step + VM session resolved together), never
    // a second VM tag next to it. Technical VM details live in the chip's tooltip.
    // AT-3244: "Waiting for you" opens the task's comment popup, except inside that popup itself.
    const leadingVmStatusTag = (
        <TaskExecutionStatusTag
            projectId={projectId}
            task={task}
            answerInPopup={!inCommentPopup}
            onActiveChange={flat ? setAiWorking : undefined}
        />
    )
    // AT-2598 — keep the reminder in the same wrapping flow as the title. When this chip lived
    // beside `TitleContainer`, the title received only the width left after the chip, so every
    // wrapped line started after it. As a leading inline element, only the first line follows the
    // chip and subsequent lines can use the full title width.
    const leadingReminderTag =
        !inMyDayAndNotSubtask && task?.alertEnabled ? (
            task.calendarData ? (
                <TranscribeTag task={task} projectId={projectId} containerStyle={{ marginRight: 8 }} />
            ) : (
                <AlertTag task={task} containerStyle={{ marginRight: 8 }} onPress={onLeftSwipe} />
            )
        ) : null

    /**
     * AT-2453 — the routing badge belongs to the TRAILING tag area, not to the leading slot in
     * front of the title. It shipped next to the VM/workflow tags because it is the same KIND of
     * thing (a transient status the row reports about background work), but it is the only one of
     * them that fires on an ordinary freshly created task — so in practice it was pushing the
     * title of every new task sideways for the seconds the classifier took, and then again for the
     * four seconds the confirmation is up. The tag area is where a task already says which project
     * and goal it belongs to (`ProjectTag`, `GoalTag`, `SuggestedGoalTag` in `TagsArea/Tags.js`),
     * which makes it the honest home for "…and we are still working that out".
     *
     * Deliberately built as its own element rather than folded into `Tags.js`: the trailing tags
     * collapse into a single `TaskSummarizeTags` chip on crowded rows and on mobile
     * (`shouldSummarizeTaskTags`), and a status that is invisible exactly when the row is busy is
     * no status at all. Both containers therefore render it as a SIBLING of `TaskItemTags`, first
     * in the tag row, where the summary logic cannot reach it.
     *
     * `marginLeft` rather than `marginRight`: trailing tags space themselves from the left
     * (`tagAlignment` in `TagsArea/Tags.js`), the leading slot spaced itself from the right.
     */
    const trailingRoutingTag = hasRoutingActivity ? (
        <TaskRoutingTag
            processing={routingProcessing}
            confirmation={routingConfirmation}
            projectName={ProjectHelper.getProjectNameById(projectId, '')}
            style={{ marginLeft: 8 }}
        />
    ) : null

    return (
        <FlatListContext.Provider value={flat}>
            <TaskFileDropZone disabled={!fileDropAllowed} projectId={projectId} task={task}>
                {/* AT-2404 — the node that collapses on completion. It has to be the OUTERMOST row
                element so the height that animates to 0 is the whole row (swipe areas, shortcuts
                and all); collapsing anything inner would leave its wrapper holding the space open
                and the list would not close the gap. `completionRowStyle` is undefined except
                during those ~260ms, so an ordinary row is never pinned to a measured height. */}
                {/* AT-3156 — a task that is still arriving from another project is shown at once, but
                its document may not exist here yet, so the row takes no taps or swipes until the
                server has finished the move (the move spinner says so). */}
                <Animated.View
                    pointerEvents={isIncomingTaskProjectMovePending(task, projectId) ? 'none' : undefined}
                    style={[isLocked && !inParentGoal && localStyles.blurry, completionRowStyle]}
                    onLayout={onCompletionRowLayout}
                    testID="task-completion-row"
                    dataSet={{ annaObjectType: 'task', annaObjectId: task.id, annaProjectId: projectId }}
                >
                    <SwipeAreasContainer
                        leftText={'Properties'}
                        rightText={'Reminder'}
                        isActiveOrganizeMode={isActiveOrganizeMode}
                    />
                    <Swipeable
                        useNativeAnimations={false}
                        ref={itemSwipe}
                        rightThreshold={80}
                        leftThreshold={80}
                        enabled={
                            !inCommentPopup &&
                            !activeEditMode &&
                            !isActiveOrganizeMode &&
                            !isLocked &&
                            anonymousGranted &&
                            // A row that is collapsing must not also be swipeable — the gesture would
                            // fight the height animation and could open a reminder popup for a task
                            // that is already on its way out.
                            !isCompleting
                        }
                        renderLeftActions={renderLeftSwipe}
                        renderRightActions={accessGranted && renderRightSwipe}
                        onSwipeableLeftWillOpen={onLeftSwipe}
                        onSwipeableRightWillOpen={loggedUserCanUpdateObject && accessGranted && onRightSwipe}
                        overshootLeft={false}
                        overshootRight={false}
                        friction={2}
                        containerStyle={{ overflow: 'visible' }}
                        failOffsetY={[-5, 5]}
                        {...swipeCloseGuard}
                    >
                        <View style={!flat && taskPresentationLayout.container}>
                            <View style={!flat && { borderRadius: 4 }}>
                                <Animated.View
                                    style={[
                                        inFocus && !flat && { borderColor: colors.Primary100, borderWidth: 2 },
                                        taskPresentationLayout.taskRow,
                                        task.isSubtask ? subTaskStyles.taskRow : undefined,
                                        task.isSubtask ? { paddingLeft: 2 } : undefined,
                                        flat && flatListStyles.taskRow,
                                        flatInfoBelow && localStyles.infoBelow,
                                        isActiveOrganizeMode &&
                                            (task.isSubtask
                                                ? subTaskStyles.dragModeContainer
                                                : localStyles.dragModeContainer),
                                        { backgroundColor: highlightColor },
                                    ]}
                                    onLayout={onLayoutChange}
                                    nativeID={`task_body_${projectId}_${task.id}_${isObservedTask}`}
                                >
                                    {flat && inFocus && (
                                        <View
                                            pointerEvents="none"
                                            style={flatListStyles.focusOutline}
                                            testID="flat-focus-outline"
                                        />
                                    )}
                                    <ProjectMoveIndicator object={task} />
                                    {/* AT-2381 — decoration only, and deliberately a sibling rather than
                                    a wrapper: it fills the row absolutely with `pointerEvents="none"`,
                                    so it can never change the row's height or swallow a tap. The task
                                    stays completable, draggable and editable while it plays.
                                    AT-2453 follow-up — gated on the CONFIRMATION alone, not on
                                    `hasRoutingActivity`: the in-progress sweep is gone, so a row that
                                    is merely being classified has no motion layer to mount, and does
                                    not pay for the `matchMedia` listener `useReducedMotion` opens. */}
                                    {routingConfirmation && (
                                        <TaskRoutingActivityOverlay confirmation={routingConfirmation} />
                                    )}
                                    {/* AT-2404 — the green wash, and the reason it SWEEPS rather than
                                    fades: it scales on X from the same `Animated.Value` and the
                                    same left origin as the title's progress bar, so its leading
                                    edge is the bar's leading edge. One value, one gesture — the
                                    colour arrives across the row exactly as fast as the bar fills,
                                    which is what makes them read as a single event instead of two
                                    animations that happen to overlap. Rendered only when the task
                                    is genuinely completed, so a workflow step advance (which also
                                    leaves this list) does not get the colour that means "done". */}
                                    {completionWash && (
                                        <Animated.View
                                            style={[
                                                localStyles.completionTint,
                                                {
                                                    opacity: completionWash.opacity.interpolate({
                                                        inputRange: [0, 1],
                                                        outputRange: [0, COMPLETION_TINT_PEAK_OPACITY],
                                                    }),
                                                    transform: [{ scaleX: completionWash.progress }],
                                                },
                                            ]}
                                            pointerEvents="none"
                                            testID="task-completion-tint"
                                        />
                                    )}
                                    <View
                                        pointerEvents={isActiveOrganizeMode || isLocked ? 'none' : 'auto'}
                                        style={[
                                            taskPresentationLayout.leadingContent,
                                            flat && !flatInfoBelow && localStyles.growFromZero,
                                            !inMyDayAndNotSubtask &&
                                                !flat && {
                                                    paddingBottom:
                                                        tagsExpandedHeight +
                                                        getOverflowBadgeLineHeight({
                                                            // The comment popup keeps the badges on the
                                                            // title's third line (clampPopupTitleBeforeBadges).
                                                            titleTextOverflows: titleTextOverflows && !inCommentPopup,
                                                            inMyDayAndNotSubtask,
                                                            isSubtask: task.isSubtask,
                                                        }),
                                                },
                                        ]}
                                    >
                                        <CheckBoxWrapper
                                            ref={checkBoxRef}
                                            task={task}
                                            projectId={projectId}
                                            isObservedTask={isObservedTask}
                                            isToReviewTask={isToReviewTask}
                                            isSuggested={isSuggested}
                                            isActiveOrganizeMode={isActiveOrganizeMode}
                                            checkOnDrag={checkOnDrag}
                                            loggedUserCanUpdateObject={loggedUserCanUpdateObject}
                                            highlightColor={highlightColor}
                                            accessGranted={accessGranted}
                                            pending={pending}
                                            showWorkflowIndicator={showWorkflowIndicator}
                                            isNextStepAi={showAiStepControl}
                                            onAiStepRunningChange={setAiStepStarting}
                                            aiWorking={flat && aiWorking}
                                            beginCompletionMotion={beginCompletionMotion}
                                            cancelCompletionMotion={cancelCompletionMotion}
                                            completionCelebration={completionCelebration}
                                            completionMotion={completionMotion}
                                        />
                                        <TitleContainer
                                            task={task}
                                            projectId={projectId}
                                            isObservedTask={isObservedTask}
                                            toggleModal={toggleModal}
                                            backColorHighlight={backColorHighlight}
                                            backColor={backColor}
                                            hasStar={hasStar}
                                            inMyDayAndNotSubtask={inMyDayAndNotSubtask}
                                            flatMaxLines={flat ? (flatInfoBelow ? 2 : 1) : 0}
                                            blockOpen={blockOpen}
                                            tagsExpandedHeight={tagsExpandedHeight}
                                            showVerticalEllipsisInByTime={inMyDayAndNotSubtask && showVerticalEllipsis}
                                            leadingVmStatusTag={leadingVmStatusTag}
                                            leadingPriorityTag={leadingPriorityTag}
                                            leadingReminderTag={leadingReminderTag}
                                            useCommentPopupTextColor={inCommentPopup}
                                            setTaskTitleIsMultiline={setTaskTitleIsMultiline}
                                            completionProgress={completionProgress}
                                            trailingTagsWidth={trailingTagsWidth}
                                            titleTextOverflows={titleTextOverflows}
                                            setTitleTextOverflows={setTitleTextOverflows}
                                        />
                                    </View>
                                    {inMyDayAndNotSubtask && (
                                        <TaskTagsContainerByTime
                                            task={task}
                                            projectId={projectId}
                                            isObservedTask={isObservedTask}
                                            isToReviewTask={isToReviewTask}
                                            toggleSubTaskList={toggleSubTaskList}
                                            subtaskList={subtaskList}
                                            isSuggested={isSuggested}
                                            isActiveOrganizeMode={isActiveOrganizeMode}
                                            isPending={isPending}
                                            isLocked={isLocked}
                                            highlightColor={highlightColor}
                                            anonymousGranted={anonymousGranted}
                                            accessGranted={accessGranted}
                                            taskTagsSection={taskTagsSection}
                                            forceTagsMobile={forceTagsMobile}
                                            setTagsExpandedHeight={setTagsExpandedHeight}
                                            toggleModal={toggleModal}
                                            blockOpen={blockOpen}
                                            onAlertTagPress={onLeftSwipe}
                                            leadingVmStatusTag={leadingVmStatusTag}
                                            leadingPriorityTag={leadingPriorityTag}
                                            trailingRoutingTag={trailingRoutingTag}
                                            inCommentPopup={inCommentPopup}
                                        />
                                    )}
                                    {!inMyDayAndNotSubtask && (
                                        <TaskTagsContainer
                                            task={task}
                                            projectId={projectId}
                                            isObservedTask={isObservedTask}
                                            isToReviewTask={isToReviewTask}
                                            toggleSubTaskList={toggleSubTaskList}
                                            subtaskList={subtaskList}
                                            isSuggested={isSuggested}
                                            isActiveOrganizeMode={isActiveOrganizeMode}
                                            isPending={isPending}
                                            isLocked={isLocked}
                                            showVerticalEllipsis={showVerticalEllipsis}
                                            highlightColor={highlightColor}
                                            anonymousGranted={anonymousGranted}
                                            accessGranted={accessGranted}
                                            taskTagsSection={taskTagsSection}
                                            forceTagsMobile={forceTagsMobile}
                                            trailingTagsCrowdTitle={trailingTagsCrowdTitle}
                                            setTagsExpandedHeight={setTagsExpandedHeight}
                                            trailingRoutingTag={trailingRoutingTag}
                                            inCommentPopup={inCommentPopup}
                                            onTrailingTagsLayout={flat ? undefined : setTrailingTagsWidth}
                                            flatInfoBelow={flatInfoBelow}
                                            flatStepText={
                                                flat && (showAiStepControl || aiStepRunning)
                                                    ? translate(
                                                          aiStepRunning ? 'flatList AI working' : 'flatList AI step'
                                                      )
                                                    : undefined
                                            }
                                        />
                                    )}
                                </Animated.View>
                                {!isActiveOrganizeMode && inMyDayOpenTab && isActiveTask && task.time && (
                                    <LineOfTime time={task.time} tagsExpandedHeight={tagsExpandedHeight} />
                                )}
                            </View>
                            {isActiveOrganizeMode && <SixDotsContainer />}
                            {!inCommentPopup && (
                                <ShortcutsArea
                                    task={task}
                                    isActiveOrganizeMode={isActiveOrganizeMode}
                                    accessGranted={accessGranted}
                                    projectId={projectId}
                                    isLocked={isLocked}
                                />
                            )}
                            {inCommentPopup && (
                                <CommentPopupWorkflowControls
                                    projectId={projectId}
                                    task={task}
                                    workflow={workflow}
                                    disabled={!loggedUserCanUpdateObject || !accessGranted || isLocked}
                                    onDirectionalTransitionSuccess={onCommentPopupWorkflowTransitionSuccess}
                                    completionMotion={completionMotion}
                                />
                            )}
                        </View>
                    </Swipeable>
                </Animated.View>
            </TaskFileDropZone>
        </FlatListContext.Provider>
    )
}

/**
 * The row wash stays deliberately quiet even though the rest of this sequence got louder. Adding a
 * task is occasional — `useLastAddedTaskColor` can afford a 600ms `UtilityBlue125` flash for it;
 * completing one happens constantly, including in bursts when a list is cleared, so a full-row
 * colour has to sit low in the attention order or it turns into strobing. The excitement was added
 * where it is bounded instead: inside the 24px checkbox, which cannot strobe a whole list.
 * `UtilityGreen125` at this alpha composites to roughly #DEF9EF over a white row.
 */
const COMPLETION_TINT_PEAK_OPACITY = 0.55

const localStyles = StyleSheet.create({
    // AT-3448: the info line under the title instead of beside it.
    infoBelow: {
        flexDirection: 'column',
        alignItems: 'stretch',
        justifyContent: 'flex-start',
    },
    // Not `flexBasis: 0`: web-bundler/index.html resets every flex-basis to auto.
    growFromZero: {
        width: 0,
        minWidth: 0,
    },
    dragModeContainer: {
        marginRight: 44,
    },
    blurry: {
        filter: 'blur(3px)',
        userSelect: 'none',
    },
    completionTint: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: colors.UtilityGreen125,
        // Matches `taskPresentationLayout.taskRow` so the wash cannot square off the row's corners.
        borderRadius: 4,
        // Grows from the checkbox side. Passed through verbatim by react-native-web 0.21's
        // `preprocess` (it becomes CSS `transform-origin`) — without it the wash would expand from
        // the row's centre in both directions and the sweep would read backwards.
        transformOrigin: 'left center',
    },
})

const subTaskStyles = StyleSheet.create({
    taskRow: {
        backgroundColor: colors.Grey200,
        paddingHorizontal: 4,
        marginHorizontal: 16,
    },

    dragModeContainer: {
        marginRight: 44,
    },
})

export default forwardRef(TaskPresentation)
