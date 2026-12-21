import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'

import Icon from '../../Icon'
import { translate } from '../../../i18n/TranslationService'
import { getNextDestinationKey, isMilestoneImminent } from '../../../utils/dailyPlan/dailyPlanModel'
import DailyPlanProjectLine from './DailyPlanProjectLine'
import DailyPlanTaskName from './DailyPlanTaskName'
import { planStyles as s } from './dailyPlanStyles'
import { getDestinationDateText, getDestinationLabel, getMilestoneText } from './dailyPlanText'

function Checkbox({ checked }) {
    return (
        <View
            accessibilityRole="checkbox"
            accessibilityState={{ checked: !!checked }}
            style={[s.checkbox, checked && s.checkboxChecked]}
        >
            {checked ? <Icon name="check" size={14} color="#ffffff" /> : null}
        </View>
    )
}

/**
 * One task with how far it moves (grey "• In 1 week" behind the name, as in the postpone popup) and the date.
 * A tap on the date steps to the next one (tomorrow … Someday).
 */
function PostponeRow({ row, ticked, onTick, onSetDestination, onLeave, nowMs }) {
    const { candidate, destinationKey } = row
    const dateText = getDestinationDateText(destinationKey, nowMs)
    return (
        <View style={s.taskRow}>
            <TouchableOpacity
                testID={`daily-plan-postpone-${row.key}`}
                style={s.tickArea}
                onPress={() => onTick([row], !ticked)}
            >
                <Checkbox checked={ticked} />
                <View style={s.rowText}>
                    <View style={s.taskNameLine}>
                        <DailyPlanTaskName candidate={candidate} onLeave={onLeave} />
                        {!!dateText && (
                            <Text style={s.taskNote} testID={`daily-plan-postpone-distance-${row.key}`}>
                                {`• ${getDestinationLabel(destinationKey)}`}
                            </Text>
                        )}
                    </View>
                    {isMilestoneImminent(candidate.milestone) && (
                        <Text style={[s.reason, s.warning]} testID={`daily-plan-postpone-risk-${row.key}`}>
                            {translate('dailyPlan postpone milestone warning', {
                                milestone: getMilestoneText(candidate, nowMs),
                            })}
                        </Text>
                    )}
                </View>
            </TouchableOpacity>
            <TouchableOpacity
                testID={`daily-plan-postpone-date-${row.key}`}
                style={s.smallChip}
                onPress={() =>
                    onSetDestination(row.key, getNextDestinationKey(destinationKey, candidate.isObservedTask))
                }
                accessibilityLabel={translate('dailyPlan change date')}
            >
                <Text style={s.smallChipText}>{dateText || getDestinationLabel(destinationKey)}</Text>
            </TouchableOpacity>
        </View>
    )
}

/** The tasks Anna is sure about as one flat list: the project line, then its tasks, each with its date. */
export function PostponeList({ projects, projectsById, isTicked, onTick, onSetDestination, onLeave, getNote, nowMs }) {
    return projects.map(project => {
        const { projectId, rows, tickedCount } = project
        const allTicked = tickedCount === rows.length
        const note = getNote?.(project)
        return (
            <View key={projectId} testID={`daily-plan-postpone-project-${projectId}`}>
                <DailyPlanProjectLine
                    project={projectsById[projectId]}
                    meta={translate('dailyPlan ticked of', { ticked: tickedCount, total: rows.length })}
                    note={note}
                >
                    <TouchableOpacity
                        testID={`daily-plan-postpone-all-${projectId}`}
                        onPress={() => onTick(rows, !allTicked)}
                    >
                        <Text style={s.linkText}>
                            {translate(allTicked ? 'dailyPlan tick none' : 'dailyPlan tick all')}
                        </Text>
                    </TouchableOpacity>
                </DailyPlanProjectLine>
                {rows.map(row => (
                    <PostponeRow
                        key={row.key}
                        row={row}
                        ticked={isTicked(row)}
                        onTick={onTick}
                        onSetDestination={onSetDestination}
                        onLeave={onLeave}
                        nowMs={nowMs}
                    />
                ))}
            </View>
        )
    })
}
