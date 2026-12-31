import moment from 'moment'

import { translate } from '../../i18n/TranslationService'
import { getDateFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'

/**
 * AT-3448: how the flat list names a milestone: by its date, in words where that is shorter.
 * `withDate` adds the date to "today" (goals view); the project strip leaves it out.
 * An overdue one always shows its date (in red, see `overdue`); the word follows only where there is
 * room for it (`withOverdueWord`, AT-3449).
 */
export const getFlatMilestoneText = (date, { withDate = false, done = false, withOverdueWord = true } = {}) => {
    const day = moment(date).startOf('day')
    const today = moment().startOf('day')
    const formatted = day.format(getDateFormat(day.year() === today.year()))
    if (!done && day.isBefore(today)) {
        return {
            text: translate(withOverdueWord ? 'flatList milestone overdue' : 'flatList milestone', { date: formatted }),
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

/** The same as short as possible, beside a flag, for the project strip on a phone. */
export const getShortFlatMilestoneText = date => {
    const day = moment(date).startOf('day')
    const today = moment().startOf('day')
    if (day.isSame(today)) return { text: translate('Today'), overdue: false }
    if (day.isSame(today.clone().add(1, 'day'))) return { text: translate('Tomorrow'), overdue: false }
    return { text: day.format(getDateFormat(day.year() === today.year())), overdue: day.isBefore(today) }
}
