import React from 'react'
import moment from 'moment'
import { useSelector } from 'react-redux'
import { DATE_FORMAT_EUROPE, getTimeFormatForDateFormat } from '../../utils/dateTimeFormats'

export default function AnnaTimestamp({ timestamp, dateKey = '' }) {
    const format = useSelector(state => getTimeFormatForDateFormat(state.dateFormat))
    const dateFormat = useSelector(state => state.dateFormat) || DATE_FORMAT_EUROPE
    const date = new Date(timestamp)
    if (!Number.isFinite(date.getTime())) return null
    // `dateKey` (YYYYMMDD) is the day the reader sees above the row; any other day is named (AT-3442).
    const otherDay = !!dateKey && moment(date).format('YYYYMMDD') !== dateKey
    return (
        <time dateTime={date.toISOString()}>{moment(date).format(otherDay ? `${dateFormat} ${format}` : format)}</time>
    )
}
