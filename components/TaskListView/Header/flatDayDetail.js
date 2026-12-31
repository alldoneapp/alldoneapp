import { translate } from '../../../i18n/TranslationService'
import { getEstimationResume } from '../../../utils/EstimationHelper'

/** What stands in grey behind the day: "3 tasks · 2 hours", or '' when there is nothing to say. */
export const getFlatDayDetail = ({ projectId, estimation = 0, amountTasks = 0 }) => {
    const parts = []
    if (amountTasks > 0) parts.push(`${amountTasks} ${translate(amountTasks > 1 ? 'Tasks' : 'Task')}`)
    if (estimation > 0) {
        const { hours, value, text } = getEstimationResume(projectId, estimation)
        parts.push(hours > 0 ? `${hours} ${translate('Hours')}` : `${value} ${translate(text)}`)
    }
    return parts.join(' · ')
}
