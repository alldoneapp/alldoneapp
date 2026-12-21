import React from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'
import { useSelector, useDispatch } from 'react-redux'

import styles, { colors, windowTagStyle } from '../styles/global'
import Icon from '../Icon'
import { getDateFormat, getTimeFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'
import { hideFloatPopup, showFloatPopup } from '../../redux/actions'
import { getCalendarTagText } from './calendarTagHelper'
import { getSafeNavigationUrl } from '../../utils/safeUrl'

export default function CalendarTag({ calendarData, containerStyle }) {
    const dispatch = useDispatch()
    const reallySmallScreenNavigation = useSelector(state => state.reallySmallScreenNavigation)
    const timeFormat = getTimeFormat()
    // AT-3331: a meeting carried over from another day names its date, so it cannot be mistaken
    // for today's meeting of the same series.
    const text = getCalendarTagText(calendarData, timeFormat, reallySmallScreenNavigation, {
        dateFormat: getDateFormat(true),
    })

    const openLink = () => {
        dispatch(showFloatPopup())
        const separator = calendarData.link && calendarData.link.includes('?') ? '&' : '?'
        const url =
            calendarData.provider === 'microsoft'
                ? calendarData.link
                : calendarData.link + `${separator}authuser=${calendarData.email}`
        // calendarData.link is member-writable; never open a script URL (security audit 2026-11).
        const safeUrl = getSafeNavigationUrl(url)
        if (safeUrl) window.open(safeUrl, '_blank')
        setTimeout(() => {
            dispatch(hideFloatPopup())
        })
    }

    return (
        <TouchableOpacity onPress={openLink} style={[localStyles.container, containerStyle]}>
            <Icon name={'calendar'} size={16} color={colors.Gray300} style={localStyles.icon} />
            <Text style={[localStyles.text, windowTagStyle()]}>{text}</Text>
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        backgroundColor: colors.Text03,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        height: 24,
    },
    icon: {
        marginHorizontal: 4,
    },
    text: {
        ...styles.subtitle2,
        color: colors.Gray300,
        marginVertical: 1,
        marginRight: 10,
        marginLeft: 2,
    },
})
