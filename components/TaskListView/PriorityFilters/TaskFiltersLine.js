import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import AppPopover from '../../UIComponents/ModalShell/AppPopover'
import { shallowEqual, useDispatch, useSelector } from 'react-redux'

import styles, { colors, windowTagStyle } from '../../styles/global'
import Icon from '../../Icon'
import { translate } from '../../../i18n/TranslationService'
import {
    TASK_PRIORITY_COULD_DO,
    TASK_PRIORITY_DO_LATER,
    TASK_PRIORITY_MUST_DO,
    TASK_PRIORITY_NONE,
    TASK_PRIORITY_SHOULD_DO,
    getTaskPriorityLabel,
} from '../../../utils/TaskPriority'
import { getTaskPriorityColors } from '../Utils/TaskPriorityPresentation'
import {
    getVmSessionBadgeState,
    VM_BADGE_STATE_FAILED,
    VM_BADGE_STATE_IN_PROGRESS,
    VM_BADGE_STATE_PAUSED,
    watchVmSessionStatus,
} from '../../../utils/backends/Assistants/vmSessionStatus'
import {
    clearTaskPriorityFilters,
    clearTaskTypeFilters,
    clearTaskVmStateFilters,
    setTaskPriorityFilters,
    setTaskTypeFilters,
    setTaskVmStateFilters,
    updateTaskVmState,
} from '../../../redux/actions'
import {
    collectTaskPriorityCounts,
    collectTaskTypeCounts,
    collectTaskVmSessionRefs,
    collectTaskVmStateCounts,
    TASK_TYPE_FILTER_CALENDAR,
    TASK_TYPE_FILTER_MESSAGES,
    TASK_TYPE_FILTER_REGULAR,
} from './taskPriorityFilterHelper'
import AutoPostponeTasksModal from '../AutoPostpone/AutoPostponeTasksModal'
import { AUTO_POSTPONE_TASKS_MODAL_ID, removeModal, storeModal } from '../../ModalsManager/modalsManager'
import useFloatPopupLock from '../../../hooks/useFloatPopupLock'

import { themed } from '../../../Themes/colorMode'

const FILTER_PRIORITY_KEYS = [
    TASK_PRIORITY_MUST_DO,
    TASK_PRIORITY_SHOULD_DO,
    TASK_PRIORITY_COULD_DO,
    TASK_PRIORITY_DO_LATER,
    TASK_PRIORITY_NONE,
]
const NO_TASK_TYPE_FILTERS = []
// AT-3208: icons and labels of the Calendar section and of email (message) tasks, plus "Regular
// tasks" for every other row. Since AT-3301 message tasks are rows of the normal list, not a section.
const FILTER_TASK_TYPES = [TASK_TYPE_FILTER_CALENDAR, TASK_TYPE_FILTER_MESSAGES, TASK_TYPE_FILTER_REGULAR]
const TASK_TYPE_PRESENTATION = {
    [TASK_TYPE_FILTER_CALENDAR]: { label: 'Calendar task filter', icon: 'calendar' },
    [TASK_TYPE_FILTER_MESSAGES]: { label: 'Messages', icon: 'message-circle' },
    [TASK_TYPE_FILTER_REGULAR]: { label: 'Regular tasks', icon: 'check-square' },
}
const FILTER_VM_STATES = [VM_BADGE_STATE_IN_PROGRESS, VM_BADGE_STATE_PAUSED, VM_BADGE_STATE_FAILED]
const VM_STATE_PRESENTATION = {
    [VM_BADGE_STATE_IN_PROGRESS]: { label: 'In progress', color: colors.Yellow400 },
    [VM_BADGE_STATE_PAUSED]: { label: 'Paused', color: colors.Text03 },
    [VM_BADGE_STATE_FAILED]: { label: 'Failed', color: colors.UtilityRed300 },
}

export default function TaskFiltersLine({ projectId }) {
    const dispatch = useDispatch()
    const currentUserId = useSelector(state => state.currentUser.uid)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const loggedUserProjectIds = useSelector(state => state.loggedUser.projectIds, shallowEqual)
    const openTasksStore = useSelector(state => state.openTasksStore)
    const subtaskByTaskStore = useSelector(state => state.subtaskByTaskStore)
    const taskPriorityFilters = useSelector(state => state.taskPriorityFilters, shallowEqual)
    const taskVmStateFilters = useSelector(state => state.taskVmStateFilters, shallowEqual)
    const taskTypeFilters = useSelector(state => state.taskTypeFilters || NO_TASK_TYPE_FILTERS, shallowEqual)
    const taskVmStatesByTask = useSelector(state => state.taskVmStatesByTask, shallowEqual)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const [showAutoPostpone, setShowAutoPostpone] = useState(false)
    const closeTimeoutRef = useRef()
    const subscriptionsRef = useRef(new Map())
    const ownsAutoPostponeModalRef = useRef(false)
    const popupLock = useFloatPopupLock()

    const instances = useMemo(() => {
        const buildInstance = pid => ({
            projectId: pid,
            sections: openTasksStore[pid + currentUserId],
            subtasksByParentId: subtaskByTaskStore[pid + currentUserId],
        })
        return projectId ? [buildInstance(projectId)] : (loggedUserProjectIds || []).map(buildInstance)
    }, [openTasksStore, subtaskByTaskStore, projectId, currentUserId, loggedUserProjectIds])

    const priorityData = useMemo(() => collectTaskPriorityCounts(instances), [instances])
    // AT-3208: counted on the unfiltered sections, so a type chip survives its own and other filters.
    const taskTypeData = useMemo(() => collectTaskTypeCounts(instances), [instances])
    const taskRefs = useMemo(() => collectTaskVmSessionRefs(instances), [instances])
    const vmStateData = useMemo(
        () => collectTaskVmStateCounts(instances, taskVmStatesByTask),
        [instances, taskVmStatesByTask]
    )

    useEffect(() => {
        const wantedRefs = new Map(taskRefs.map(taskRef => [taskRef.key, taskRef]))
        subscriptionsRef.current.forEach((unsubscribe, taskKey) => {
            if (!wantedRefs.has(taskKey)) {
                unsubscribe()
                subscriptionsRef.current.delete(taskKey)
                dispatch(updateTaskVmState(taskKey, null))
            }
        })
        wantedRefs.forEach(taskRef => {
            if (subscriptionsRef.current.has(taskRef.key)) return
            const unsubscribe = watchVmSessionStatus(taskRef.projectId, taskRef.taskId, session => {
                dispatch(updateTaskVmState(taskRef.key, getVmSessionBadgeState(session)))
            })
            subscriptionsRef.current.set(taskRef.key, unsubscribe)
        })
    }, [taskRefs])

    const clearAllFilters = () => {
        dispatch(clearTaskPriorityFilters())
        dispatch(clearTaskVmStateFilters())
        dispatch(clearTaskTypeFilters())
    }

    const openAutoPostpone = () => {
        if (popupLock.isAcquired()) return

        storeModal(AUTO_POSTPONE_TASKS_MODAL_ID)
        ownsAutoPostponeModalRef.current = true
        popupLock.acquire()
        setShowAutoPostpone(true)
    }

    const closeAutoPostpone = () => {
        if (closeTimeoutRef.current) {
            clearTimeout(closeTimeoutRef.current)
            closeTimeoutRef.current = null
        }
        if (ownsAutoPostponeModalRef.current) {
            ownsAutoPostponeModalRef.current = false
            removeModal(AUTO_POSTPONE_TASKS_MODAL_ID)
        }
        popupLock.release()
        setShowAutoPostpone(false)
    }

    const delayCloseAutoPostpone = e => {
        e?.preventDefault?.()
        e?.stopPropagation?.()
        if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current)
        closeTimeoutRef.current = setTimeout(closeAutoPostpone)
    }

    useEffect(() => {
        clearAllFilters()
        closeAutoPostpone()
    }, [currentUserId, selectedProjectIndex])

    useEffect(() => {
        if (priorityData.prioritized === 0) dispatch(clearTaskPriorityFilters())
    }, [priorityData.prioritized])

    useEffect(() => {
        if (vmStateData.available === 0) dispatch(clearTaskVmStateFilters())
    }, [vmStateData.available])

    // AT-3208: a type chip only exists while the displayed (unfiltered) list has tasks of that type.
    // When the last one leaves (completed, postponed, a new day) its selection is dropped with it, so
    // the list never stays narrowed to a type whose chip can no longer be switched off.
    // The whole type group (and with it the Regular chip) only shows while calendar or message tasks
    // exist, so without them every type counts as unavailable.
    const getVisibleTypeCount = typeKey => (taskTypeData.available > 0 ? taskTypeData.counts[typeKey] || 0 : 0)
    const calendarTypeCount = getVisibleTypeCount(TASK_TYPE_FILTER_CALENDAR)
    const messagesTypeCount = getVisibleTypeCount(TASK_TYPE_FILTER_MESSAGES)
    const regularTypeCount = getVisibleTypeCount(TASK_TYPE_FILTER_REGULAR)
    useEffect(() => {
        if (taskTypeFilters.length === 0) return
        const next = taskTypeFilters.filter(typeKey => getVisibleTypeCount(typeKey) > 0)
        if (next.length === taskTypeFilters.length) return
        dispatch(next.length > 0 ? setTaskTypeFilters(next) : clearTaskTypeFilters())
    }, [calendarTypeCount, messagesTypeCount, regularTypeCount])

    useEffect(() => {
        return () => {
            if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current)
            subscriptionsRef.current.forEach((unsubscribe, taskKey) => {
                unsubscribe()
                dispatch(updateTaskVmState(taskKey, null))
            })
            subscriptionsRef.current.clear()
            if (ownsAutoPostponeModalRef.current) {
                ownsAutoPostponeModalRef.current = false
                removeModal(AUTO_POSTPONE_TASKS_MODAL_ID)
            }
            clearAllFilters()
        }
    }, [])

    const hasAvailableFilters = priorityData.prioritized > 0 || vmStateData.available > 0 || taskTypeData.available > 0

    useEffect(() => {
        if (!hasAvailableFilters && popupLock.isAcquired()) closeAutoPostpone()
    }, [hasAvailableFilters])

    if (!hasAvailableFilters) return null

    const togglePriority = priorityKey => {
        const next = taskPriorityFilters.includes(priorityKey)
            ? taskPriorityFilters.filter(key => key !== priorityKey)
            : [...taskPriorityFilters, priorityKey]
        dispatch(setTaskPriorityFilters(next))
    }
    const toggleVmState = vmState => {
        const next = taskVmStateFilters.includes(vmState)
            ? taskVmStateFilters.filter(state => state !== vmState)
            : [...taskVmStateFilters, vmState]
        dispatch(setTaskVmStateFilters(next))
    }
    const toggleTaskType = typeKey => {
        const next = taskTypeFilters.includes(typeKey)
            ? taskTypeFilters.filter(key => key !== typeKey)
            : [...taskTypeFilters, typeKey]
        dispatch(setTaskTypeFilters(next))
    }
    const activeFilterCount = taskPriorityFilters.length + taskVmStateFilters.length + taskTypeFilters.length
    const total = Math.max(priorityData.total, vmStateData.total)

    return (
        <View style={localStyles.container} testID="task-filters">
            <View style={localStyles.header}>
                <Icon name="filter" size={14} color={colors.Text03} style={localStyles.headerIcon} />
                <Text style={[styles.caption1, localStyles.headerText]}>{translate('Task Filters')}</Text>
                {priorityData.prioritized > 0 &&
                    (showAutoPostpone ? (
                        <AppPopover
                            content={
                                <AutoPostponeTasksModal
                                    projectId={projectId}
                                    closePopover={closeAutoPostpone}
                                    initialSelectedPriorities={taskPriorityFilters}
                                />
                            }
                            align={'start'}
                            position={['bottom', 'right', 'left', 'top']}
                            isOpen={true}
                            contentLocation={smallScreenNavigation ? null : undefined}
                            padding={0}
                            onClickOutside={delayCloseAutoPostpone}
                        >
                            <AutoPostponeButton onPress={delayCloseAutoPostpone} mobile={smallScreenNavigation} />
                        </AppPopover>
                    ) : (
                        <AutoPostponeButton onPress={openAutoPostpone} mobile={smallScreenNavigation} />
                    ))}
            </View>

            <ScrollView
                horizontal={true}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={localStyles.filtersRow}
                style={localStyles.filtersScroll}
                testID="task-filters-horizontal-scroll"
            >
                <FilterChip
                    selected={activeFilterCount === 0}
                    onPress={clearAllFilters}
                    testID="task-filter-all"
                    label={translate('All')}
                    count={total}
                />

                {priorityData.prioritized > 0 && (
                    <FilterGroup testID="task-filter-priority-group">
                        {FILTER_PRIORITY_KEYS.map(priorityKey => {
                            const count = priorityData.counts[priorityKey] || 0
                            const selected = taskPriorityFilters.includes(priorityKey)
                            if (count === 0 && !selected) return null
                            return (
                                <FilterChip
                                    key={priorityKey}
                                    selected={selected}
                                    onPress={() => togglePriority(priorityKey)}
                                    testID={`task-priority-filter-${priorityKey}`}
                                    label={translate(getTaskPriorityLabel(priorityKey))}
                                    count={count}
                                    color={getTaskPriorityColors(priorityKey).foregroundColor}
                                />
                            )
                        })}
                    </FilterGroup>
                )}

                {taskTypeData.available > 0 && (
                    <FilterGroup testID="task-filter-type-group">
                        {FILTER_TASK_TYPES.map(typeKey => {
                            const count = getVisibleTypeCount(typeKey)
                            if (count === 0) return null
                            return (
                                <FilterChip
                                    key={typeKey}
                                    selected={taskTypeFilters.includes(typeKey)}
                                    onPress={() => toggleTaskType(typeKey)}
                                    testID={`task-type-filter-${typeKey}`}
                                    label={translate(TASK_TYPE_PRESENTATION[typeKey].label)}
                                    count={count}
                                    icon={TASK_TYPE_PRESENTATION[typeKey].icon}
                                />
                            )
                        })}
                    </FilterGroup>
                )}

                {vmStateData.available > 0 && (
                    <FilterGroup testID="task-filter-vm-state-group">
                        {FILTER_VM_STATES.map(vmState => {
                            const count = vmStateData.counts[vmState] || 0
                            const selected = taskVmStateFilters.includes(vmState)
                            if (count === 0 && !selected) return null
                            return (
                                <FilterChip
                                    key={vmState}
                                    selected={selected}
                                    onPress={() => toggleVmState(vmState)}
                                    testID={`task-vm-state-filter-${vmState}`}
                                    label={translate(VM_STATE_PRESENTATION[vmState].label)}
                                    count={count}
                                    color={VM_STATE_PRESENTATION[vmState].color}
                                />
                            )
                        })}
                    </FilterGroup>
                )}
            </ScrollView>
        </View>
    )
}

function FilterGroup({ testID, children }) {
    return (
        <View style={localStyles.group} testID={testID}>
            {children}
        </View>
    )
}

function FilterChip({ selected, onPress, testID, label, count, color, icon }) {
    return (
        <TouchableOpacity
            style={[localStyles.filterItem, selected && localStyles.filterItemSelected]}
            onPress={onPress}
            testID={testID}
        >
            {color && (
                <View
                    style={[localStyles.colorDot, { backgroundColor: color }, selected && localStyles.colorDotSelected]}
                />
            )}
            {icon && (
                <Icon name={icon} size={12} color={selected ? 'white' : colors.Text03} style={localStyles.chipIcon} />
            )}
            <Text style={[localStyles.filterName, selected && localStyles.filterNameSelected]}>{label}</Text>
            <Text style={[localStyles.filterCount, selected && localStyles.filterCountSelected]}>{count}</Text>
        </TouchableOpacity>
    )
}

function AutoPostponeButton({ onPress, mobile }) {
    return (
        <TouchableOpacity
            style={[localStyles.autoPostponeButton, mobile && localStyles.autoPostponeButtonMobile]}
            onPress={onPress}
            testID="task-filter-auto-postpone"
            accessibilityLabel={translate('Auto-postpone based on priorities')}
        >
            {mobile ? (
                <Icon name="coffee" size={12} color={colors.Text03} />
            ) : (
                <>
                    <Icon name="coffee" size={12} color={colors.Text03} style={localStyles.autoPostponeIcon} />
                    <Text style={[styles.caption1, localStyles.autoPostponeText, windowTagStyle()]}>
                        {translate('Auto-postpone based on priorities')}
                    </Text>
                </>
            )}
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    container: { marginTop: 8, marginBottom: 8 },
    header: { minHeight: 24, flexDirection: 'row', alignItems: 'center' },
    headerIcon: { marginRight: 6 },
    headerText: { flex: 1, color: colors.Text03, marginRight: 8 },
    filtersScroll: { marginTop: 8 },
    filtersRow: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center' },
    group: { flexDirection: 'row', alignItems: 'center' },
    filterItem: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: colors.Grey200,
        borderRadius: 12,
        paddingHorizontal: 10,
        paddingVertical: 4,
        marginRight: 8,
        marginBottom: 8,
    },
    filterItemSelected: { backgroundColor: colors.Primary200 },
    colorDot: { width: 10, height: 10, borderRadius: 5, marginRight: 6 },
    colorDotSelected: { borderWidth: 1, borderColor: themed.Surface },
    chipIcon: { marginRight: 6 },
    filterName: { ...styles.caption1, color: colors.Text03, marginRight: 6 },
    filterNameSelected: { color: 'white' },
    filterCount: { ...styles.caption2, color: colors.Text03 },
    filterCountSelected: { color: 'white' },
    autoPostponeButton: {
        height: 22,
        paddingHorizontal: 2,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
    },
    autoPostponeButtonMobile: { width: 24, paddingHorizontal: 0 },
    autoPostponeText: { color: colors.Text03 },
    autoPostponeIcon: { marginRight: 4 },
})
