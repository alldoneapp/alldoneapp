import React from 'react'

import { getTimeButtonDensity } from './MeetingTimeToday'
import useMeetingTimeToday from './useMeetingTimeToday'
import { isAfterWorkView } from '../../../../utils/meetingTimeToday'
import DailyPlanEntry from '../../DailyPlan/DailyPlanEntry'

// AT-3136: the data hook and its presentation, mounted by AllProjectsLine only on the task boards
// and My Day (`showMeetingTime`). `lineWidth` is the measured width of the line on mobile sizes.
// AT-3315 (Variant A of AT-3313): the remaining time and "Plan my day" are ONE button
// (DailyPlanEntry), planned against the same figures (one hook, no second set of listeners). On
// mobile and narrow lines the line is one fixed-height row (AT-3136), so the measured width picks
// the full, compact or minimal form of the button.
export default function AllProjectsMeetingTime({ mobile = false, lineWidth = 0 }) {
    const view = useMeetingTimeToday()
    return (
        <DailyPlanEntry meetingView={view} density={getTimeButtonDensity(mobile, lineWidth, isAfterWorkView(view))} />
    )
}
