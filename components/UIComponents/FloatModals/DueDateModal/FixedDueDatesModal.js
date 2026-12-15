import React, { useEffect } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import styles from '../../../styles/global'
import Backend from '../../../../utils/BackendBridge'
import moment from 'moment'
import { setLastSelectedDueDate, setSelectedTasks } from '../../../../redux/actions'
import Shortcut, { SHORTCUT_LIGHT } from '../../../UIControls/Shortcut'
import Hotkeys from 'react-hot-keys'
import DateItemSection from './DateItemSection'
import { useSelector, useDispatch } from 'react-redux'
import { BACKLOG_DATE_NUMERIC } from '../../../TaskListView/Utils/TasksHelper'
import { translate } from '../../../../i18n/TranslationService'
import { getPreviousMilestone } from '../../../../utils/backends/Goals/goalsFirestore'
import { setTaskToBacklog } from '../../../../utils/backends/Tasks/tasksFirestore'

import { themed } from '../../../../Themes/colorMode'

export default function FixedDueDatesModal({
    compact,
    columns = 1,
    children,
    task,
    inParentGoal,
    projectId,
    closePopover,
    delayClosePopover,
    saveDueDateBeforeSaveTask,
    multipleTasks,
    tasks,
    isObservedTabActive,
    setToBacklogBeforeSaveTask,
    updateParentGoalReminderDate,
    goalCompletionDate,
    setShowGoalBasedOptions,
    parentGoal,
    setPreviousMilestoneDate,
}) {
    const dispatch = useDispatch()
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)

    const sendToBacklog = event => {
        event.preventDefault()
        event.stopPropagation()

        dispatch(setLastSelectedDueDate(BACKLOG_DATE_NUMERIC))
        if (setToBacklogBeforeSaveTask) {
            delayClosePopover()
            setToBacklogBeforeSaveTask(isObservedTabActive)
        } else {
            if (multipleTasks) {
                Backend.setTaskToBacklogMultiple(tasks).catch(error =>
                    console.error('[tasks] Could not update task dates', error)
                )
                dispatch([setSelectedTasks(null, true)])
                if (updateParentGoalReminderDate) updateParentGoalReminderDate(BACKLOG_DATE_NUMERIC)
            } else if (updateParentGoalReminderDate) {
                updateParentGoalReminderDate(BACKLOG_DATE_NUMERIC)
            } else {
                setTaskToBacklog(projectId, task.id, task, isObservedTabActive, null)
            }
            closePopover()
        }
    }

    const openGoalBasedModal = event => {
        event.preventDefault()
        event.stopPropagation()
        setShowGoalBasedOptions(true)
    }

    const getNextDay = day => {
        const dateNowDay = new Date()
        const weekDay = moment().day(day)
        const nextDay = dateNowDay.getTime() >= weekDay.valueOf() ? weekDay.add(7, 'day') : weekDay
        return nextDay
    }

    const datesFirstGroup = [
        { text: 'Today', date: moment(), shortcut: '1' },
        { text: 'Tomorrow', date: moment().add(1, 'day'), shortcut: '2' },
        { text: 'This next Saturday', date: getNextDay('Saturday'), shortcut: '3' },
        { text: 'This next Monday', date: getNextDay('Monday'), shortcut: '4' },
    ]

    const showThirdGroup = goalCompletionDate && goalCompletionDate !== BACKLOG_DATE_NUMERIC

    const datesSecondGroup = [
        { text: 'In 2 days', date: moment().add(2, 'day'), shortcut: '5' },
        { text: 'In 4 days', date: moment().add(4, 'day'), shortcut: '6' },
        { text: 'In 7 days', date: moment().add(7, 'day'), shortcut: '7' },
        { text: 'In 14 days', date: moment().add(14, 'day'), shortcut: '8' },
        { text: 'In 30 days', date: moment().add(30, 'day'), shortcut: '9' },
    ]

    const getPreviousMilestoneDate = async () => {
        const milestone = await getPreviousMilestone(projectId, parentGoal.ownerId, parentGoal.completionMilestoneDate)
        setPreviousMilestoneDate(milestone ? moment(milestone.date).add(1, 'day').valueOf() : moment().valueOf())
    }

    useEffect(() => {
        if (parentGoal) getPreviousMilestoneDate()
    }, [showThirdGroup, parentGoal])

    const divider = <View style={[localStyles.sectionSeparator, compact && { marginVertical: 2 }]} />
    const groupDivider = columns === 3 ? <View style={localStyles.columnDivider} /> : divider
    const renderDate = dateData => (
        <DateItemSection
            key={dateData.text}
            compact={compact}
            dateData={dateData}
            task={task}
            delayClosePopover={delayClosePopover}
            saveDueDateBeforeSaveTask={saveDueDateBeforeSaveTask}
            isObservedTabActive={isObservedTabActive}
            multipleTasks={multipleTasks}
            tasks={tasks}
            inParentGoal={inParentGoal}
            projectId={projectId}
            closePopover={closePopover}
            updateParentGoalReminderDate={updateParentGoalReminderDate}
        />
    )

    const weekdays = datesFirstGroup.map(renderDate)
    const intervals = datesSecondGroup.map(renderDate)
    const dateGroups = (
        <>
            <View style={[localStyles.estimationSection, columns === 3 && localStyles.weekdays]}>{weekdays}</View>
            {groupDivider}
            <View style={[localStyles.estimationSection, columns === 3 && localStyles.intervals]}>{intervals}</View>
            {groupDivider}
        </>
    )
    const actions = (
        <>
            {showThirdGroup && (
                <>
                    <View style={localStyles.estimationSection}>
                        <Hotkeys keyName={'G'} onKeyDown={(sht, event) => openGoalBasedModal(event)} filter={e => true}>
                            <TouchableOpacity
                                style={localStyles.dateSectionItem}
                                onPress={openGoalBasedModal}
                                accessible={false}
                            >
                                <View style={localStyles.dateSectionItem}>
                                    <View style={localStyles.sectionItemText}>
                                        <Text style={[styles.subtitle1, { color: '#ffffff' }]}>
                                            {translate('Goal based')}
                                        </Text>
                                    </View>
                                    <View style={localStyles.sectionItemCheck}>
                                        {!compact && !smallScreenNavigation && (
                                            <Shortcut text={'G'} theme={SHORTCUT_LIGHT} />
                                        )}
                                    </View>
                                </View>
                            </TouchableOpacity>
                        </Hotkeys>
                    </View>
                    {columns === 1 && divider}
                </>
            )}

            <View style={localStyles.estimationSection}>
                <Hotkeys keyName={'0'} onKeyDown={(sht, event) => sendToBacklog(event)} filter={e => true}>
                    <TouchableOpacity style={localStyles.dateSectionItem} onPress={sendToBacklog} accessible={false}>
                        <View style={localStyles.dateSectionItem}>
                            <View style={localStyles.sectionItemText}>
                                <Text style={[styles.subtitle1, { color: '#ffffff' }]}>{translate('Someday')}</Text>
                            </View>
                            <View style={localStyles.sectionItemCheck}>
                                {!compact && !smallScreenNavigation && <Shortcut text={'0'} theme={SHORTCUT_LIGHT} />}
                            </View>
                        </View>
                    </TouchableOpacity>
                </Hotkeys>
            </View>
        </>
    )

    if (columns === 2) {
        return (
            <View style={localStyles.columns}>
                <View style={localStyles.weekdays}>
                    <View style={localStyles.estimationSection}>{weekdays}</View>
                    {divider}
                    {children}
                </View>
                <View style={localStyles.columnDivider} />
                <View style={localStyles.intervals}>
                    <View style={localStyles.estimationSection}>{intervals}</View>
                    {divider}
                    {actions}
                </View>
            </View>
        )
    }

    return columns === 3 ? (
        <View style={localStyles.columns}>
            {dateGroups}
            <View style={localStyles.actions}>
                {actions}
                {children}
            </View>
        </View>
    ) : (
        <View>
            <View>
                {dateGroups}
                {actions}
            </View>
            {divider}
            {children}
        </View>
    )
}

const localStyles = StyleSheet.create({
    columns: {
        flexDirection: 'row',
        alignItems: 'flex-start',
    },
    weekdays: { flex: 1.05 },
    intervals: { flex: 0.8 },
    actions: { flex: 1.3 },
    columnDivider: {
        width: 1,
        alignSelf: 'stretch',
        backgroundColor: themed.Surface,
        opacity: 0.2,
    },
    estimationSection: {
        flex: 1,
        justifyContent: 'space-around',
        overflow: 'visible',
        paddingLeft: 16,
        paddingRight: 16,
    },
    dateSectionItem: {
        flex: 1,
        height: 40,
        flexDirection: 'row',
        alignItems: 'center',
        overflow: 'visible',
    },
    sectionItemText: {
        flexDirection: 'row',
        flexGrow: 1,
    },
    sectionItemCheck: {
        justifyContent: 'flex-end',
    },
    sectionSeparator: {
        height: 1,
        width: '100%',
        backgroundColor: themed.Surface,
        opacity: 0.2,
        marginVertical: 8,
    },
})
