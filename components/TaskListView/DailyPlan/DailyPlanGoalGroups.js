import React from 'react'
import { Text, View } from 'react-native'

import { DYNAMIC_PERCENT, progressMap } from '../../GoalsView/GoalsHelper'
import { translate } from '../../../i18n/TranslationService'
import { tintForContrast } from '../../../Themes/colorMode'
import DailyPlanTaskName from './DailyPlanTaskName'
import { planStyles as s } from './dailyPlanStyles'

// The dialog is navy in both color modes, so the goal cards take the task list's dark-mode rule: outline and
// progress bar are mixed from the project color to a fixed contrast against the card (ProjectColors.js).
const CARD = '#091540'
const OUTLINE_CONTRAST = 2
const BAR_CONTRAST = 1.5
const HEX = /^#[0-9a-f]{6}$/i
const getProjectTint = (project, contrast) =>
    HEX.test(project?.color) ? tintForContrast(project.color, CARD, contrast) : undefined

function GoalLine({ goal, project, projectId, outline, onLeave }) {
    const { progress, dynamic } = goal
    const colorsOfProgress = progressMap[dynamic ? DYNAMIC_PERCENT : progress] || progressMap[DYNAMIC_PERCENT]
    // The number has the border's color; the list's darker one is hard to read on navy.
    // As in the task list: the box of a goal set to 0% takes the project's color.
    const notStarted = !dynamic && progress === 0
    const border = notStarted ? project?.color : colorsOfProgress.progressBorderColorInMentionModal
    const bar = getProjectTint(project, BAR_CONTRAST)
    return (
        <View style={[s.goalLine, !!outline && { borderBottomColor: outline }]}>
            <View
                testID="daily-plan-progress-bar"
                style={[s.goalBar, { width: progress ? `${progress}%` : 61 }, !!bar && { backgroundColor: bar }]}
            />
            <View style={[s.goalProgress, !!border && { borderColor: border }]}>
                <Text style={[s.goalProgressText, !!border && { color: border }]}>{`${progress}%`}</Text>
            </View>
            <View style={s.rowText}>
                <DailyPlanTaskName
                    candidate={{ name: goal.name, projectId }}
                    onLeave={onLeave}
                    textStyle={s.goalName}
                />
            </View>
        </View>
    )
}

/**
 * A project's tasks under their goals, looking like the goal cards of the task list: outline in the project's color,
 * header with progress box and bar, the tasks inside; the general tasks last. Like there, "General tasks" only has
 * a header next to goals. Every row of every card starts at the same edge.
 */
export default function DailyPlanGoalGroups({ project, projectId, goals, onLeave, renderRow }) {
    const hasGoals = goals.some(({ goal }) => goal)
    const outline = getProjectTint(project, OUTLINE_CONTRAST)
    return goals.map(({ goal, rows }) => (
        <View
            key={goal?.id || 'general'}
            testID={`daily-plan-goal-${projectId}-${goal?.id || 'general'}`}
            style={[s.goalGroup, !!outline && { borderColor: outline }]}
        >
            {!!goal && (
                <GoalLine goal={goal} project={project} projectId={projectId} outline={outline} onLeave={onLeave} />
            )}
            {!goal && hasGoals && (
                <View style={[s.generalLine, !!outline && { borderBottomColor: outline }]}>
                    <Text style={s.generalName}>{translate('General tasks')}</Text>
                </View>
            )}
            <View style={s.goalRows}>{rows.map((row, index) => renderRow(row, index === rows.length - 1))}</View>
        </View>
    ))
}
