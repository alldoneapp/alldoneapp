import React from 'react'
import { Text, View } from 'react-native'

import { translate } from '../../../i18n/TranslationService'
import DailyPlanTaskName from './DailyPlanTaskName'
import { planStyles as s } from './dailyPlanStyles'

/**
 * A project's tasks under their goals, as in the task list: goal line (progress, name), its tasks, the general
 * tasks last. Like there, "General tasks" only has a line next to goals. No indentation.
 */
export default function DailyPlanGoalGroups({ projectId, goals, onLeave, renderRow }) {
    const hasGoals = goals.some(({ goal }) => goal)
    return goals.map(({ goal, rows }) => (
        <View key={goal?.id || 'general'} testID={`daily-plan-goal-${projectId}-${goal?.id || 'general'}`}>
            {!!goal && (
                <View style={s.goalLine}>
                    <Text style={s.goalProgress}>{`${goal.progress}%`}</Text>
                    <DailyPlanTaskName
                        candidate={{ name: goal.name, projectId }}
                        onLeave={onLeave}
                        textStyle={s.goalName}
                    />
                </View>
            )}
            {!goal && hasGoals && (
                <View style={s.goalLine}>
                    <Text style={s.goalName}>{translate('General tasks')}</Text>
                </View>
            )}
            {rows.map(renderRow)}
        </View>
    ))
}
