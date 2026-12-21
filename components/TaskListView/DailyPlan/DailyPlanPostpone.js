import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'

import Icon from '../../Icon'
import { translate } from '../../../i18n/TranslationService'
import { getNextDestinationKey, isMilestoneImminent } from '../../../utils/dailyPlan/dailyPlanModel'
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

/** The reconciliation line: planned + postponed + stay = due today. */
export function Reconciliation({ totals }) {
    return (
        <Text style={s.reconciliation} testID="daily-plan-reconciliation">
            {translate('dailyPlan reconciliation', totals)}
        </Text>
    )
}

/** One task with how far it moves and the date (grey "• In 1 week" behind the name, as in the postpone popup). A tap on the date steps to the next one (tomorrow … Someday). */
function PostponeRow({ row, ticked, onTick, onSetDestination, nowMs }) {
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
                        <Text style={[s.taskName, s.taskNameInLine]} numberOfLines={2}>
                            {candidate.name}
                        </Text>
                        {!!dateText && (
                            <Text style={s.postponeDistance} testID={`daily-plan-postpone-distance-${row.key}`}>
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

/**
 * The tasks to postpone as one flat list: the project line, then its tasks, each with its date. Used by
 * the first step (what Anna is sure about) and the last one (the rest).
 */
export function PostponeList({ projects, projectsById, isTicked, onTick, onSetDestination, getNote, nowMs }) {
    return projects.map(project => {
        const { projectId, rows, tickedCount } = project
        const allTicked = tickedCount === rows.length
        const note = getNote?.(project)
        return (
            <View key={projectId} testID={`daily-plan-postpone-project-${projectId}`}>
                <View style={[s.projectHeader, { flexWrap: 'nowrap' }]}>
                    <View style={s.projectHeaderText}>
                        <View
                            style={[
                                s.projectDot,
                                !!projectsById[projectId]?.color && { backgroundColor: projectsById[projectId].color },
                            ]}
                        />
                        <Text style={s.projectName} numberOfLines={1}>
                            {projectsById[projectId]?.name || ''}
                        </Text>
                        <Text style={s.projectMeta}>
                            {translate('dailyPlan ticked of', { ticked: tickedCount, total: rows.length })}
                        </Text>
                        {!!note && <Text style={s.tierCounts}>{note}</Text>}
                    </View>
                    <TouchableOpacity
                        testID={`daily-plan-postpone-all-${projectId}`}
                        onPress={() => onTick(rows, !allTicked)}
                    >
                        <Text style={s.linkText}>
                            {translate(allTicked ? 'dailyPlan tick none' : 'dailyPlan tick all')}
                        </Text>
                    </TouchableOpacity>
                </View>
                {rows.map(row => (
                    <PostponeRow
                        key={row.key}
                        row={row}
                        ticked={isTicked(row)}
                        onTick={onTick}
                        onSetDestination={onSetDestination}
                        nowMs={nowMs}
                    />
                ))}
            </View>
        )
    })
}

/**
 * Per project and overall: planned + postponed + stay = due today, as one sum per line so it reads
 * the same as the sentence above and fits a phone (four labelled columns do not).
 */
export function ReconciliationTable({ view, projectsById }) {
    const Row = ({ name, values, total, testID }) => (
        <View style={[s.tableRow, total && s.tableTotal]} testID={testID}>
            <Text style={s.tableName} numberOfLines={1}>
                {name}
            </Text>
            <Text style={s.tableSum}>{`${values[0]} + ${values[1]} + ${values[2]} = ${values[3]}`}</Text>
        </View>
    )
    return (
        <View style={s.table} testID="daily-plan-reconciliation-table">
            <Text style={[s.mutedText, { textAlign: 'right' }]}>{translate('dailyPlan table legend')}</Text>
            {view.perProject.map(project => (
                <Row
                    key={project.projectId}
                    testID={`daily-plan-reconcile-${project.projectId}`}
                    name={projectsById[project.projectId]?.name || ''}
                    values={[project.planned, project.postponed, project.stays, project.all]}
                />
            ))}
            <Row
                total
                testID="daily-plan-reconcile-total"
                name={translate('dailyPlan all projects')}
                values={[view.totals.planned, view.totals.postponed, view.totals.stays, view.totals.all]}
            />
        </View>
    )
}
