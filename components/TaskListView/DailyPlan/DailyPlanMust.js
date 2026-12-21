import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'

import Icon from '../../Icon'
import { translate } from '../../../i18n/TranslationService'
import DailyPlanProjectLine from './DailyPlanProjectLine'
import { planStyles as s } from './dailyPlanStyles'
import { getMustReason, translateCount } from './dailyPlanText'

/** How much the user usually finishes next to what is open now, and what a tap does. */
export function MustIntro({ throughput, openCount, proposedCount }) {
    const usual = throughput?.usual
    return (
        <View style={s.intro} testID="daily-plan-must-intro">
            <Text style={s.introText} testID="daily-plan-throughput">
                {!!usual &&
                    `${translate(throughput.weekend ? 'dailyPlan usual weekend' : 'dailyPlan usual workday', {
                        range: usual.min === usual.max ? `${usual.min}` : `${usual.min}–${usual.max}`,
                    })} `}
                {throughput?.doneToday > 0
                    ? translateCount('dailyPlan open after done', openCount, { done: throughput.doneToday })
                    : translateCount('dailyPlan open today', openCount)}
            </Text>
            <Text style={s.introHint}>
                {proposedCount > 0 && `${translateCount('dailyPlan must proposed', proposedCount)} `}
                {translate('dailyPlan must hint')}
            </Text>
        </View>
    )
}

/** One task. The whole row is the button: one tap makes it a Must or takes that away again. */
function MustRow({ row, onToggle, nowMs }) {
    const { candidate, must } = row
    const reason = candidate.isObservedTask
        ? translate('dailyPlan observed')
        : must && row.rule
          ? getMustReason(row, nowMs)
          : ''
    const content = (
        <>
            <View style={s.rowText}>
                <View style={s.taskNameLine}>
                    <Text style={[s.taskName, s.taskNameInLine]} numberOfLines={2}>
                        {candidate.name}
                    </Text>
                    {!!reason && (
                        <Text style={s.taskNote} testID={`daily-plan-must-reason-${row.key}`}>{`• ${reason}`}</Text>
                    )}
                </View>
            </View>
            {!candidate.isObservedTask && (
                <View style={[s.mustChip, must && s.mustChipOn]}>
                    {must && <Icon name="check" size={14} color="#ffffff" />}
                    <Text style={[s.mustChipText, must && s.mustChipTextOn]}>{translate('dailyPlan must')}</Text>
                </View>
            )}
        </>
    )
    // An observed task's priority belongs to its owner.
    if (candidate.isObservedTask) {
        return (
            <View style={s.taskRow} testID={`daily-plan-must-observed-${row.key}`}>
                {content}
            </View>
        )
    }
    return (
        <TouchableOpacity
            style={s.taskRow}
            testID={`daily-plan-must-${row.key}`}
            accessibilityRole="switch"
            accessibilityState={{ checked: must }}
            aria-checked={must}
            accessibilityLabel={`${candidate.name}, ${translate('dailyPlan must')}`}
            onPress={() => onToggle(row.key, !must)}
        >
            {content}
        </TouchableOpacity>
    )
}

/** Everything that is open today, per project, each task with its Must button. */
export function MustList({ projects, projectsById, onToggle, nowMs }) {
    return projects.map(({ projectId, rows, tickedCount }) => (
        <View key={projectId} testID={`daily-plan-must-project-${projectId}`}>
            <DailyPlanProjectLine
                project={projectsById[projectId]}
                meta={translate('dailyPlan must of open', { must: tickedCount, open: rows.length })}
            />
            {rows.map(row => (
                <MustRow key={row.key} row={row} onToggle={onToggle} nowMs={nowMs} />
            ))}
        </View>
    ))
}
