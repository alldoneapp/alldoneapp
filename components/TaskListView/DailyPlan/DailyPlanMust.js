import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'

import { translate } from '../../../i18n/TranslationService'
import { cleanTextMetaData } from '../../../functions/Utils/parseTextUtils'
import { TASK_PRIORITY_MUST_DO, TASK_PRIORITY_SHOULD_DO } from '../../../utils/TaskPriority'
import DailyPlanGoalGroups from './DailyPlanGoalGroups'
import DailyPlanProjectLine from './DailyPlanProjectLine'
import DailyPlanTaskName from './DailyPlanTaskName'
import { planStyles as s } from './dailyPlanStyles'
import { getMustReason, getUsualText, translateCount } from './dailyPlanText'

/** Under the title: what Anna proposes and what a tap does, then what a usual day looks like (when known). */
export function MustIntro({ throughput, proposedCount }) {
    const day = [
        getUsualText(throughput),
        throughput?.doneToday > 0 && translate('dailyPlan done today', { done: throughput.doneToday }),
    ].filter(Boolean)
    return (
        <View style={s.intro} testID="daily-plan-must-intro">
            <Text style={s.introText}>
                {proposedCount > 0 && `${translateCount('dailyPlan must proposed', proposedCount)} `}
                {translate('dailyPlan must hint')}
            </Text>
            {day.length > 0 && (
                <Text style={s.introHint} testID="daily-plan-throughput">
                    {day.join(' ')}
                </Text>
            )}
        </View>
    )
}

/** Takes every Must and Should away, no other priority. Stays in place when there is none, so the list does not jump. */
export function ClearPrioritiesButton({ disabled, onPress }) {
    return (
        <TouchableOpacity
            style={[s.clearAll, disabled && s.clearAllDisabled]}
            testID="daily-plan-clear-priorities"
            accessibilityRole="button"
            disabled={disabled}
            onPress={onPress}
        >
            <Text style={s.clearAllText}>{translate('dailyPlan must clear')}</Text>
        </TouchableOpacity>
    )
}

/** Sets one of the app's task priorities or takes it away. A task has one of the two at most. */
function PriorityButton({ row, priority, name, onTap }) {
    const on = row.priority === priority
    const label = translate(`dailyPlan ${name}`)
    return (
        <TouchableOpacity
            style={s.priorityTouch}
            testID={`daily-plan-${name}-${row.key}`}
            accessibilityRole="switch"
            accessibilityState={{ checked: on }}
            aria-checked={on}
            accessibilityLabel={`${cleanTextMetaData(row.candidate.name)}, ${label}`}
            onPress={() => onTap(row, priority)}
        >
            <View style={[s.priorityChip, on && (name === 'must' ? s.mustChipOn : s.shouldChipOn)]}>
                <Text style={[s.priorityChipText, on && s.priorityChipTextOn]}>{label}</Text>
            </View>
        </TouchableOpacity>
    )
}

/** One task with its Should and its Must button. An observed task has none: its priority belongs to its owner. */
function MustRow({ row, last, onTap, onLeave, nowMs }) {
    const { candidate } = row
    const isMust = row.priority === TASK_PRIORITY_MUST_DO
    const reason = candidate.isObservedTask
        ? translate('dailyPlan observed')
        : isMust && row.rule
          ? getMustReason(row, nowMs)
          : ''
    return (
        <View
            style={[s.taskRow, last && s.taskRowLast]}
            testID={`daily-plan-${candidate.isObservedTask ? 'must-observed' : 'row'}-${row.key}`}
        >
            <View style={s.rowText}>
                <View style={s.taskNameLine}>
                    <DailyPlanTaskName candidate={candidate} onLeave={onLeave} />
                    {!!reason && (
                        <Text style={s.taskNote} testID={`daily-plan-must-reason-${row.key}`}>{`• ${reason}`}</Text>
                    )}
                </View>
            </View>
            {!candidate.isObservedTask && (
                <>
                    <PriorityButton row={row} priority={TASK_PRIORITY_SHOULD_DO} name="should" onTap={onTap} />
                    <PriorityButton row={row} priority={TASK_PRIORITY_MUST_DO} name="must" onTap={onTap} />
                </>
            )}
        </View>
    )
}

/** Everything that is open today, per project and goal, each task with its Should and Must button. */
export function MustList({ projects, projectsById, onTap, onLeave, nowMs }) {
    return projects.map(({ projectId, rows, goals, mustCount, shouldCount }, index) => (
        <View key={projectId} style={index > 0 && s.projectGap} testID={`daily-plan-must-project-${projectId}`}>
            <DailyPlanProjectLine
                project={projectsById[projectId]}
                meta={translate(shouldCount > 0 ? 'dailyPlan must should of open' : 'dailyPlan must of open', {
                    must: mustCount,
                    ...(shouldCount > 0 && { should: shouldCount }),
                    open: rows.length,
                })}
            />
            <DailyPlanGoalGroups
                project={projectsById[projectId]}
                projectId={projectId}
                goals={goals}
                onLeave={onLeave}
                renderRow={(row, last) => (
                    <MustRow key={row.key} row={row} last={last} onTap={onTap} onLeave={onLeave} nowMs={nowMs} />
                )}
            />
        </View>
    ))
}
