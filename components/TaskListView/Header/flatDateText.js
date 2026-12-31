import moment from 'moment'

import { translate } from '../../../i18n/TranslationService'
import { getDateFormat, getTimeFormat } from '../../UIComponents/FloatModals/DateFormatPickerModal'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** AT-3448: a day as the flat list names it in a heading: "Today", or "Thursday, 07.01." */
export const getFlatDayText = date => {
    const day = moment(date).startOf('day')
    const today = moment().startOf('day')
    const difference = Math.round(day.diff(today, 'days', true))
    if (difference === 0) return translate('Today')
    if (difference === 1) return translate('Tomorrow')
    if (difference === -1) return translate('Yesterday')
    const formatted = day.format(getDateFormat(day.year() === today.year()))
    return `${translate(WEEKDAYS[day.isoWeekday() - 1])}, ${formatted}`
}

/**
 * When something was last changed, as short as a row needs it: "13:00", "Yesterday", "21.12.".
 * `withDay` is for a line of text: "Today, 13:00".
 */
export const getFlatMomentText = (date, withDay = false) => {
    const moments = moment(date)
    const now = moment()
    const time = moments.format(getTimeFormat())
    if (moments.isSame(now, 'day')) return withDay ? `${translate('Today')}, ${time}` : time
    if (moments.isSame(moment(now).subtract(1, 'day'), 'day')) {
        return withDay ? `${translate('Yesterday')}, ${time}` : translate('Yesterday')
    }
    return moments.format(getDateFormat(moments.year() === now.year()))
}
