import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import MilestoneDateTag from '../../GoalsView/MilestoneDateTag'
import DoneStateWrapper from '../../GoalsView/DoneStateWrapper'
import TimeTagWrapper from '../../Tags/TimeTagWrapper'
import CompletedTimeTag from '../../Tags/CompletedTimeTag'
import CalendarTag from '../../Tags/CalendarTag'

/**
 * AT-3217 follow-up 3 — with `chipLineHeight`, every chip gets its own slot one title line tall,
 * marked `data-title-leading-chip`. The chips then flow with the title words as separate items of
 * the same wrapping row (`Content`): the first word follows the last chip whenever it fits, wrapped
 * lines start below the first chip, and every line - a line of chips only, on a narrow row with
 * many chips, included - is exactly one title line tall, so the three-line title box never cuts a
 * line in half and each chip stays centred on its line. A fragment of chips (the task row's
 * `leftCustomElement`) is split so each chip gets its own slot. Without it, unchanged.
 */
const chipSlots = (element, chipLineHeight, keyPrefix) => {
    if (!(chipLineHeight > 0) || !element) return element
    const chips = element.type === React.Fragment ? React.Children.toArray(element.props.children) : [element]
    return chips.map((chip, i) => (
        <View
            key={`${keyPrefix}-${chip.key ?? i}`}
            dataSet={{ titleLeadingChip: 'true' }}
            style={[localStyles.chipSlot, { minHeight: chipLineHeight }]}
        >
            {chip}
        </View>
    ))
}

export default function LeftTagsAndIcons({
    projectId,
    milestoneDate,
    milestone,
    isActiveMilestone,
    leadingStatusElement,
    leftCustomElement,
    activeCalendarStyle,
    task,
    chipLineHeight,
}) {
    return (
        <>
            {chipSlots(leadingStatusElement, chipLineHeight, 'status')}
            {/* Done calendar tasks keep their calendar tag, so they stay recognizable as calendar
                events in the Done list instead of looking like any other completed task. */}
            {!activeCalendarStyle &&
                task &&
                task.calendarData &&
                chipSlots(
                    <CalendarTag calendarData={task.calendarData} containerStyle={{ marginRight: 8 }} />,
                    chipLineHeight,
                    'calendar'
                )}
            {milestone && (isActiveMilestone || milestone.done) && (
                <DoneStateWrapper projectId={projectId} milestone={milestone} />
            )}
            {milestoneDate && <MilestoneDateTag date={milestoneDate} />}
            {chipSlots(leftCustomElement, chipLineHeight, 'custom')}
        </>
    )
}

const localStyles = StyleSheet.create({
    chipSlot: {
        flexDirection: 'row',
        alignItems: 'center',
        maxWidth: '100%',
    },
})
