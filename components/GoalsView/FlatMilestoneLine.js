import React from 'react'

import { translate } from '../../i18n/TranslationService'
import TasksHelper from '../TaskListView/Utils/TasksHelper'
import FlatHeading from '../TaskListView/FlatHeading'
import { FLAT_OVERDUE_COLOR } from '../TaskListView/flatList'
import { getFlatMilestoneText } from './flatMilestoneText'
import useMilestoneTaskStatistics from './useMilestoneTaskStatistics'

// "Someday" has no date; its statistics cover everything after the last milestone.
const SOMEDAY_TIMESTAMP = Date.UTC(5000, 0, 1)

/**
 * AT-3448: a milestone, or the "Someday" goals (`milestone` is null), as the heading above its
 * goals: its date, its name if it has one, and how many tasks fall into it. `children` are the
 * controls on the right.
 */
export default function FlatMilestoneLine({
    projectId,
    milestone,
    previousMilestoneDate,
    onPress,
    disabled = false,
    children,
}) {
    const done = !!milestone?.done
    const { tasksAmount } = useMilestoneTaskStatistics({
        projectId,
        previousMilestoneTimestamp: previousMilestoneDate,
        milestoneTimestamp: milestone ? milestone.date : SOMEDAY_TIMESTAMP,
        inDone: done,
    })
    const { text, overdue } = milestone
        ? getFlatMilestoneText(milestone.date, { withDate: true, done })
        : { text: translate('Someday'), overdue: false }
    const name = milestone ? TasksHelper.getTaskNameWithoutMeta(milestone.extendedName || '', true).trim() : ''

    return (
        <FlatHeading
            icon={milestone ? 'flag' : 'layers'}
            color={overdue ? FLAT_OVERDUE_COLOR : undefined}
            detail={tasksAmount > 0 && `${tasksAmount} ${translate(tasksAmount === 1 ? 'Task' : 'Tasks')}`}
            onPress={onPress}
            disabled={disabled}
            controls={children}
            testID="flat-milestone-line"
        >
            {name ? `${text} · ${name}` : text}
        </FlatHeading>
    )
}
