import moment from 'moment'

import { translate } from '../../i18n/TranslationService'
import { getDateFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'

/**
 * AT-3448: how the flat list names a milestone: by its date, in words where that is shorter.
 * `withDate` adds the date to "today" and "overdue" (goals view); the project strip leaves it out.
 */
export const getFlatMilestoneText = (date, { withDate = false, done = false } = {}) => {
    const day = moment(date).startOf('day')
    const today = moment().startOf('day')
    const formatted = day.format(getDateFormat(day.year() === today.year()))
    if (!done && day.isBefore(today)) {
        return {
            text: translate(withDate ? 'flatList milestone overdue date' : 'flatList milestone overdue', {
                date: formatted,
            }),
            overdue: true,
        }
    }
    if (day.isSame(today)) {
        return {
            text: translate(withDate ? 'flatList milestone today date' : 'flatList milestone today', {
                date: formatted,
            }),
            overdue: false,
        }
    }
    if (!withDate && day.isSame(today.clone().add(1, 'day'))) {
        return { text: translate('flatList milestone tomorrow'), overdue: false }
    }
    return { text: translate('flatList milestone', { date: formatted }), overdue: false }
}

/** The same in one word, beside a flag, for the project strip on a phone. */
export const getShortFlatMilestoneText = date => {
    const day = moment(date).startOf('day')
    const today = moment().startOf('day')
    if (day.isBefore(today)) return { text: translate('flatList overdue'), overdue: true }
    if (day.isSame(today)) return { text: translate('Today'), overdue: false }
    if (day.isSame(today.clone().add(1, 'day'))) return { text: translate('Tomorrow'), overdue: false }
    return { text: day.format(getDateFormat(day.year() === today.year())), overdue: false }
}
