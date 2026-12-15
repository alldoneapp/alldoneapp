import React, { useState, useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import v4 from 'uuid/v4'
import moment from 'moment'

import { useShortSheetStyle } from '../../ModalShell/ModalShellContext'
import { MODAL_SHEET_BREAKPOINT } from '../../../styles/modals'
import { colors } from '../../../styles/global'
import DueDateCalendarModal from './../DueDateCalendarModal/DueDateCalendarModal'
import { applyPopoverWidth } from '../../../../utils/HelperFunctions'
import { DUE_DATE_MODAL_ID, removeModal, storeModal } from '../../../ModalsManager/modalsManager'
import { withWindowSizeHook } from '../../../../utils/useWindowSize'
import CustomScrollView from '../../../UIControls/CustomScrollView'
import { OBSERVERS_TAB, ASSIGNEE_TAB } from './TabsList'
import Header from './Header'
import FixedDueDatesModal from './FixedDueDatesModal'
import FixedDueDatesModalFooter from './FixedDueDatesModalFooter'
import DueDateCalendarModalFooter from './DueDateCalendarModalFooter'
import { useSelector } from 'react-redux'
import { translate } from '../../../../i18n/TranslationService'
import Backend from '../../../../utils/BackendBridge'
import { watchGoal } from '../../../../utils/backends/Goals/goalsFirestore'
import GoalBasedModal from './GoalBasedModal'
import { BACKLOG_DATE_NUMERIC } from '../../../TaskListView/Utils/TasksHelper'
import { applyPostponeToGoalTaskList } from './applyPostponeToGoalTaskList'
import { postponeGoalWithMotion } from '../../../TaskListView/OpenTasksView/goalPostponeMotion'
import { getSafeAreaModalMaxHeight } from '../../../../utils/modalSafeArea'
import EmailArchiveOption from './EmailArchiveOption'
import {
    getPostponeEmailArchiveData,
    useEmailPostponeArchiveOption,
    wrapPostponeWithEmailArchive,
} from './emailPostponeArchive'

import { themed } from '../../../../Themes/colorMode'

function DueDateModal({
    task,
    projectId,
    closePopover,
    delayClosePopover,
    inEditTask,
    saveDueDateBeforeSaveTask,
    multipleTasks,
    tasks,
    windowSize,
    isObservedTask,
    setToBacklogBeforeSaveTask,
    inParentGoal,
    updateParentGoalReminderDate,
    goalCompletionDate,
    goalStartingDate,
    goal,
    animateGoalPostpone = false,
    postponeProject,
}) {
    const currentUser = useSelector(state => state.currentUser)
    const sheetStyle = useShortSheetStyle()
    // On the unfolded Duo the dates fit in two columns in portrait and three in landscape.
    const columns = !sheetStyle || windowSize[0] < MODAL_SHEET_BREAKPOINT ? 1 : windowSize[0] >= 900 ? 3 : 2
    const projectApplying = useRef(false)
    const [parentGoal, setParentGoal] = useState(null)
    const [visibleCalendar, setVisibleCalendar] = useState(false)
    const [showGoalBasedOptions, setShowGoalBasedOptions] = useState(false)
    const [activeTab, setActiveTab] = useState(isObservedTask ? OBSERVERS_TAB : ASSIGNEE_TAB)
    const [previousMilestoneDate, setPreviousMilestoneDate] = useState(moment().valueOf())
    const [parentGoalTaskList, setParentGoalTaskList] = useState(
        inParentGoal
            ? tasks.map(task => {
                  return { ...task, projectId, isObservedTask }
              })
            : []
    )

    const parentGoalId = task ? task.parentGoalId : ''

    // AT-3164: "Archive email in Gmail", shown only while the linked email is still in the inbox.
    const emailArchiveData = getPostponeEmailArchiveData({
        task,
        inEditTask,
        multipleTasks,
        inParentGoal,
        postponeProject,
        updateParentGoalReminderDate,
        goal,
    })
    const emailArchiveOption = useEmailPostponeArchiveOption(emailArchiveData)

    // Decided when a date is confirmed. Cancelling the dialog never reaches this.
    const withEmailArchive = write =>
        emailArchiveOption.shouldArchive()
            ? wrapPostponeWithEmailArchive(write, { archiveData: emailArchiveData })
            : write

    useEffect(() => {
        if (parentGoalId) {
            const watcherKey = v4()
            watchGoal(projectId, parentGoalId, watcherKey, setParentGoal)
            return () => {
                Backend.unwatch(watcherKey)
            }
        }
    }, [parentGoalId])

    useEffect(() => {
        storeModal(DUE_DATE_MODAL_ID)
        return () => {
            removeModal(DUE_DATE_MODAL_ID)
        }
    }, [])

    useEffect(() => {
        if (inParentGoal && isObservedTask && multipleTasks) {
            const parentGoalTaskList = tasks.map(task => {
                return { ...task, projectId, isObservedTask: activeTab === OBSERVERS_TAB }
            })
            setParentGoalTaskList(parentGoalTaskList)
        }
    }, [activeTab, tasks])

    const taskList = inParentGoal ? parentGoalTaskList : tasks
    const title = visibleCalendar
        ? translate('Pick date')
        : postponeProject
          ? translate('Project tasks reminder')
          : inParentGoal
            ? translate('Goal tasks reminder')
            : translate('Select reminder')
    const description = postponeProject
        ? translate('Postpone your open project tasks and goals due today or earlier')
        : inParentGoal
          ? translate('Select a date to postpone this goal and its tasks')
          : `${translate('Select the date to postpone the')} ${translate(updateParentGoalReminderDate ? 'goal' : 'task')}`
    const showTabs = !updateParentGoalReminderDate && isObservedTask && !visibleCalendar

    const runProjectPostpone = (date, mode = 'date') => {
        if (projectApplying.current) return Promise.resolve(null)
        projectApplying.current = true
        closePopover()
        return Promise.resolve()
            .then(() => postponeProject(date, mode))
            .catch(error => {
                console.error('[DueDateModal] Error postponing project tasks:', error)
                // The picker is already unmounted. Feedback must outlive it, as must rollback.
                alert(
                    translate(
                        error.code?.endsWith('failed-precondition')
                            ? 'Too many tasks to postpone together (maximum 450)'
                            : 'Could not postpone project tasks. Please try again.'
                    )
                )
                return null
            })
    }

    const runGoalPostpone = (targetDate, write) => {
        const operation =
            animateGoalPostpone && goal
                ? postponeGoalWithMotion({ projectId, goal, targetDate }, write)
                : Promise.resolve().then(write)
        // Date rows do not await their callback. Handle a rejected bulk write here so it cannot
        // become an unhandled promise; the motion wrapper has already restored the section.
        return operation.catch(error => {
            console.error('[DueDateModal] Error postponing goal:', error)
            return null
        })
    }

    const wrappedSaveDueDate = (date, isObserved) => {
        if (postponeProject) return runProjectPostpone(date)
        // The archive choice is read now, at the click; the write itself runs a tick later.
        const saveSingleTask = withEmailArchive(() => saveDueDateBeforeSaveTask(task, date, isObserved))
        const write = async () => {
            if (multipleTasks && tasks && tasks.length > 0) {
                if (!saveDueDateBeforeSaveTask) {
                    console.error('[DueDateModal] saveDueDateBeforeSaveTask is undefined for multiple task update.')
                }
                // AT-2160: goal row first, then all task writes together — see applyPostponeToGoalTaskList.
                return applyPostponeToGoalTaskList({
                    tasks,
                    updateGoalReminderDate:
                        inParentGoal && updateParentGoalReminderDate ? () => updateParentGoalReminderDate(date) : null,
                    applyToTask: saveDueDateBeforeSaveTask ? t => saveDueDateBeforeSaveTask(t, date, isObserved) : null,
                    onTaskError: (t, error) => console.error(`[DueDateModal] Error updating task ${t.id}:`, error),
                    rejectOnError: animateGoalPostpone,
                })
            } else if (saveDueDateBeforeSaveTask) {
                return saveSingleTask()
            } else if (updateParentGoalReminderDate) {
                return updateParentGoalReminderDate(date)
            } else {
                console.error(
                    '[DueDateModal] No valid update function found (saveDueDateBeforeSaveTask or updateParentGoalReminderDate).'
                )
            }
        }

        const operation = runGoalPostpone(date, write)
        closePopover()
        return operation
    }

    const wrappedSetToBacklog = isObserved => {
        if (postponeProject) return runProjectPostpone(BACKLOG_DATE_NUMERIC)
        const backlogSingleTask = withEmailArchive(() => setToBacklogBeforeSaveTask(task, isObserved))
        const write = async () => {
            if (multipleTasks && tasks && tasks.length > 0) {
                if (!setToBacklogBeforeSaveTask) {
                    console.error('[DueDateModal] setToBacklogBeforeSaveTask is undefined for multiple task update.')
                }
                // AT-2160: same shape as wrappedSaveDueDate above — goal first, tasks together.
                return applyPostponeToGoalTaskList({
                    tasks,
                    updateGoalReminderDate:
                        inParentGoal && updateParentGoalReminderDate
                            ? () => updateParentGoalReminderDate(BACKLOG_DATE_NUMERIC)
                            : null,
                    applyToTask: setToBacklogBeforeSaveTask ? t => setToBacklogBeforeSaveTask(t, isObserved) : null,
                    onTaskError: (t, error) =>
                        console.error(`[DueDateModal] Error setting task ${t.id} to backlog:`, error),
                    rejectOnError: animateGoalPostpone,
                })
            } else if (setToBacklogBeforeSaveTask) {
                return backlogSingleTask()
            } else if (updateParentGoalReminderDate) {
                return updateParentGoalReminderDate(BACKLOG_DATE_NUMERIC)
            } else {
                console.error(
                    '[DueDateModal] No valid backlog function found (setToBacklogBeforeSaveTask or updateParentGoalReminderDate).'
                )
            }
        }

        const operation = runGoalPostpone(BACKLOG_DATE_NUMERIC, write)
        closePopover()
        return operation
    }

    return (
        <View
            style={[
                localStyles.container,
                applyPopoverWidth(),
                { maxHeight: getSafeAreaModalMaxHeight(windowSize[1]) },
                sheetStyle,
                columns === 3 && { paddingVertical: 3 },
            ]}
        >
            <CustomScrollView showsVerticalScrollIndicator={false}>
                <Header
                    setActiveTab={setActiveTab}
                    activeTab={activeTab}
                    delayClosePopover={delayClosePopover}
                    title={title}
                    compact={!!sheetStyle}
                    description={sheetStyle && !postponeProject && !inParentGoal ? null : description}
                    showTabs={showTabs}
                />
                {emailArchiveOption.visible && (
                    <EmailArchiveOption checked={emailArchiveOption.checked} onToggle={emailArchiveOption.toggle} />
                )}
                {visibleCalendar ? (
                    <View>
                        <DueDateCalendarModal
                            inParentGoal={inParentGoal}
                            task={task}
                            projectId={projectId}
                            closePopover={postponeProject ? () => {} : delayClosePopover}
                            inEditTask={inEditTask}
                            saveDueDateBeforeSaveTask={wrappedSaveDueDate}
                            multipleTasks={multipleTasks}
                            tasks={taskList}
                            isObservedTabActive={activeTab === OBSERVERS_TAB}
                            initialDate={
                                activeTab === OBSERVERS_TAB ? task.dueDateByObserversIds[currentUser.uid] : task.dueDate
                            }
                            updateParentGoalReminderDate={updateParentGoalReminderDate}
                        />
                        <View style={localStyles.sectionSeparator} />
                        <DueDateCalendarModalFooter setVisibleCalendar={setVisibleCalendar} />
                    </View>
                ) : showGoalBasedOptions ? (
                    <GoalBasedModal
                        inParentGoal={inParentGoal}
                        task={task}
                        projectId={projectId}
                        closePopover={closePopover}
                        delayClosePopover={delayClosePopover}
                        saveDueDateBeforeSaveTask={wrappedSaveDueDate}
                        multipleTasks={multipleTasks}
                        tasks={taskList}
                        isObservedTabActive={activeTab === OBSERVERS_TAB}
                        updateParentGoalReminderDate={updateParentGoalReminderDate}
                        goalCompletionDate={parentGoal ? parentGoal.completionMilestoneDate : goalCompletionDate}
                        goalStartingDate={parentGoal ? parentGoal.startingMilestoneDate : goalStartingDate}
                        setShowGoalBasedOptions={setShowGoalBasedOptions}
                        previousMilestoneDate={previousMilestoneDate}
                    />
                ) : (
                    <FixedDueDatesModal
                        compact={!!sheetStyle}
                        columns={columns}
                        inParentGoal={inParentGoal}
                        task={task}
                        projectId={projectId}
                        closePopover={closePopover}
                        delayClosePopover={postponeProject ? () => {} : delayClosePopover}
                        saveDueDateBeforeSaveTask={wrappedSaveDueDate}
                        multipleTasks={multipleTasks}
                        tasks={taskList}
                        isObservedTabActive={activeTab === OBSERVERS_TAB}
                        setToBacklogBeforeSaveTask={wrappedSetToBacklog}
                        updateParentGoalReminderDate={updateParentGoalReminderDate}
                        goalCompletionDate={parentGoal ? parentGoal.completionMilestoneDate : goalCompletionDate}
                        setShowGoalBasedOptions={setShowGoalBasedOptions}
                        parentGoal={parentGoal || goal}
                        setPreviousMilestoneDate={setPreviousMilestoneDate}
                    >
                        <FixedDueDatesModalFooter
                            compact={!!sheetStyle}
                            inParentGoal={inParentGoal}
                            task={task}
                            projectId={projectId}
                            closePopover={closePopover}
                            delayClosePopover={postponeProject ? () => {} : delayClosePopover}
                            saveDueDateBeforeSaveTask={wrappedSaveDueDate}
                            multipleTasks={multipleTasks}
                            tasks={taskList}
                            isObservedTabActive={activeTab === OBSERVERS_TAB}
                            setVisibleCalendar={setVisibleCalendar}
                            updateParentGoalReminderDate={updateParentGoalReminderDate}
                            showAutoPostpone={true}
                            goal={goal}
                            animateGoalPostpone={animateGoalPostpone}
                            postponeProject={postponeProject ? () => runProjectPostpone(undefined, 'auto') : undefined}
                            wrapSingleTaskPostpone={withEmailArchive}
                        />
                    </FixedDueDatesModal>
                )}
            </CustomScrollView>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        backgroundColor: colors.Secondary400,
        paddingTop: 16,
        borderRadius: 4,
        overflow: 'visible',
        boxShadow: themed.PopupShadow,
        elevation: 3,
    },
    sectionSeparator: {
        height: 1,
        width: '100%',
        backgroundColor: themed.Surface,
        opacity: 0.2,
        marginVertical: 8,
    },
})

export default withWindowSizeHook(DueDateModal)
