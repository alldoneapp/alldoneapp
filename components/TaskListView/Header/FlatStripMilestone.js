import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import Icon from '../../Icon'
import { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { setSelectedSidebarTab, switchProject } from '../../../redux/actions'
import { DV_TAB_ROOT_GOALS } from '../../../utils/TabNavigationConstants'
import { getFlatMilestoneText, getShortFlatMilestoneText } from '../../GoalsView/flatMilestoneText'
import useConnectionChipStatus from '../../TopBar/useConnectionChipStatus'
import { checkIfSelectedProject } from '../../SettingsView/ProjectsSettings/ProjectHelper'
import useMilestoneTaskStatistics from '../../GoalsView/useMilestoneTaskStatistics'
import { FLAT_OVERDUE_COLOR, flatListStyles } from '../flatList'

/**
 * AT-3448: the project's next milestone as text in its strip, in place of the row the other layouts
 * have (UpcomingMilestoneRow). A press opens the project's goals. The number of open tasks needs an
 * extra query and is only asked for where there is room to show it.
 */
export default function FlatStripMilestone({ projectId }) {
    const milestone = useSelector(state => state.openMilestonesByProjectInTasks[projectId]?.[0])
    return milestone ? <MilestoneText projectId={projectId} milestone={milestone} /> : null
}

// On a phone the strip of an open project is full, and the connection pill floats on it (AT-3449,
// useConnectionOverlayPlacement). The date makes room for it, being the only part that is no control of the
// list. It keeps its place, so nothing moves.
const useYieldsToConnectionPill = () => {
    const status = useConnectionChipStatus()
    const isPageHeader = useSelector(state => checkIfSelectedProject(state.selectedProjectIndex))
    const mobile = useSelector(state => state.smallScreenNavigation)
    return mobile && isPageHeader && !!status
}

function MilestoneText({ projectId, milestone }) {
    const dispatch = useDispatch()
    const projectIndex = useSelector(state => state.loggedUserProjectsMap[projectId]?.index)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const middleScreen = useSelector(state => state.isMiddleScreen)
    const showTasks = !mobile && !middleScreen
    const { tasksAmount } = useMilestoneTaskStatistics({
        projectId,
        previousMilestoneTimestamp: 0,
        milestoneTimestamp: milestone.date,
        enabled: showTasks,
    })
    const { text, overdue } = mobile
        ? getShortFlatMilestoneText(milestone.date)
        : getFlatMilestoneText(milestone.date, { withOverdueWord: showTasks })
    const tasksText =
        showTasks && tasksAmount > 0
            ? ` · ${translate(tasksAmount === 1 ? 'flatList open tasks one' : 'flatList open tasks', {
                  count: tasksAmount,
              })}`
            : ''

    const yields = useYieldsToConnectionPill()

    const goToGoalsTab = () => {
        dispatch(
            typeof projectIndex === 'number'
                ? [switchProject(projectIndex), setSelectedSidebarTab(DV_TAB_ROOT_GOALS)]
                : setSelectedSidebarTab(DV_TAB_ROOT_GOALS)
        )
    }

    return (
        <TouchableOpacity
            style={[localStyles.container, yields && localStyles.yielding]}
            onPress={goToGoalsTab}
            accessibilityRole="button"
            accessibilityLabel={getFlatMilestoneText(milestone.date).text}
            testID="flat-strip-milestone"
        >
            {mobile && (
                <View style={localStyles.icon}>
                    <Icon name="flag" size={14} color={overdue ? FLAT_OVERDUE_COLOR : colors.Text02} />
                </View>
            )}
            <Text style={[flatListStyles.info, localStyles.text, overdue && localStyles.overdue]} numberOfLines={1}>
                {text}
                {tasksText}
            </Text>
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexShrink: 0,
        height: 36,
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 12,
        marginRight: 8,
    },
    yielding: {
        visibility: 'hidden',
    },
    icon: {
        marginRight: 4,
    },
    text: {
        color: colors.Text02,
    },
    overdue: {
        color: FLAT_OVERDUE_COLOR,
    },
})
