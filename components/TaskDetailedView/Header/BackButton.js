import React from 'react'
import { StyleSheet, View, TouchableOpacity } from 'react-native'
import { useDispatch } from 'react-redux'

import Icon from '../../Icon'
import { colors } from '../../styles/global'
import NavigationService from '../../../utils/NavigationService'
import { hideFloatPopup, setSelectedSidebarTab } from '../../../redux/actions'
import store from '../../../redux/store'
import { MIN_URLS_IN_HISTORY } from '../../../URLSystem/URLTrigger'
import { DV_TAB_ROOT_TASKS } from '../../../utils/TabNavigationConstants'
import { getDvLink } from '../../../utils/LinkingHelper'
import SharedHelper from '../../../utils/SharedHelper'
import { TASK_HEADER_TITLE_ROW_HEIGHT, TASK_HEADER_TOP_SPACING } from './headerLayout'

import { themed } from '../../../Themes/colorMode'
import { StatusColumnIconButton } from '../../TopBar/StatusColumn/DetailViewStatusColumn'

export default function BackButton({ projectId, task, columnButtonSize }) {
    const dispatch = useDispatch()

    const onPress = () => {
        const { lastVisitedScreen } = store.getState()
        const commonPath = getDvLink(projectId, task.id, 'tasks')

        dispatch(hideFloatPopup())
        if (lastVisitedScreen.length >= MIN_URLS_IN_HISTORY) {
            SharedHelper.onHistoryPop(commonPath)
        } else {
            NavigationService.navigate('Root')
            dispatch([hideFloatPopup(), setSelectedSidebarTab(DV_TAB_ROOT_TASKS)])
        }
    }

    if (columnButtonSize) {
        return <StatusColumnIconButton icon="arrow-left" size={columnButtonSize} onPress={onPress} testID="dv-back" />
    }

    return (
        <TouchableOpacity style={localStyles.touchableContainer} onPress={onPress}>
            <View style={localStyles.upperContainer} />
            <View style={localStyles.bottomContainer}>
                <Icon name="arrow-left" size={24} color={colors.Text03} />
            </View>
        </TouchableOpacity>
    )
}

// The arrow row lines up with the first title row, so both read the compact header rhythm.
const localStyles = StyleSheet.create({
    upperContainer: {
        width: 57,
        height: TASK_HEADER_TOP_SPACING,
        backgroundColor: themed.Surface,
    },
    bottomContainer: {
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        width: 57,
        height: TASK_HEADER_TITLE_ROW_HEIGHT,
        backgroundColor: themed.Surface,
        borderRightWidth: 1,
        borderRightColor: colors.Gray300,
    },
    touchableContainer: {
        width: 57,
        height: TASK_HEADER_TOP_SPACING + TASK_HEADER_TITLE_ROW_HEIGHT,
    },
})
