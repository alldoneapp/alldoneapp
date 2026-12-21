import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'

import Icon from '../../Icon'
import { translate } from '../../../i18n/TranslationService'
import { isMilestoneImminent } from '../../../utils/dailyPlan/dailyPlanModel'
import DailyPlanDateButton from './DailyPlanDateButton'
import DailyPlanGoalGroups from './DailyPlanGoalGroups'
import DailyPlanProjectLine from './DailyPlanProjectLine'
import DailyPlanTaskName from './DailyPlanTaskName'
import { planStyles as s } from './dailyPlanStyles'
import { getDestinationDateText, getDestinationLabel, getGoalWorkText, getMilestoneText } from './dailyPlanText'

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
 * A tap on the date opens the app's postpone popup. `continued`: why this one does not start ticked.
 */
function PostponeRow({ row, last, ticked, continued, onTick, onPickDate, onLeave, nowMs }) {
    const { candidate, destinationKey } = row
    const dateText = getDestinationDateText(destinationKey, nowMs)
    return (
        <View style={[s.taskRow, last && s.taskRowLast]}>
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
                                {`• ${getDestinationLabel(destinationKey, nowMs)}`}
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
                    {continued && (
                        <Text style={s.reason} testID={`daily-plan-postpone-yesterday-${row.key}`}>
                            {getGoalWorkText(nowMs)}
                        </Text>
                    )}
                </View>
            </TouchableOpacity>
            <DailyPlanDateButton row={row} onPick={onPickDate} nowMs={nowMs} />
        </View>
    )
}

/** The tasks Anna is sure about, per project and goal, each with its date. */
export function PostponeList({
    projects,
    projectsById,
    isTicked,
    isContinued,
    onTick,
    onPickDate,
    onLeave,
    getNote,
    nowMs,
}) {
    return projects.map((project, index) => {
        const { projectId, rows, goals, tickedCount } = project
        const allTicked = tickedCount === rows.length
        const note = getNote?.(project)
        return (
            <View key={projectId} style={index > 0 && s.projectGap} testID={`daily-plan-postpone-project-${projectId}`}>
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
                <DailyPlanGoalGroups
                    project={projectsById[projectId]}
                    projectId={projectId}
                    goals={goals}
                    onLeave={onLeave}
                    renderRow={(row, last) => (
                        <PostponeRow
                            key={row.key}
                            row={row}
                            last={last}
                            ticked={isTicked(row)}
                            continued={isContinued(row)}
                            onTick={onTick}
                            onPickDate={onPickDate}
                            onLeave={onLeave}
                            nowMs={nowMs}
                        />
                    )}
                />
            </View>
        )
    })
}
