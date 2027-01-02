import { useSelector } from 'react-redux'

import { DV_TAB_ROOT_GOALS, DV_TAB_ROOT_TASKS } from '../../../../utils/TabNavigationConstants'
import { isPeopleSidebarNavigation } from '../../../../utils/SidebarNavigationModes'

const SETTINGS_ROUTES = ['ProjectDetailedView', 'SettingsView']
const BOARD_ROUTES = ['TaskDetailedView', 'GoalDetailedView']

/**
 * Whether a person's or assistant's row in the sidebar is marked: theirs is the board on screen. In the
 * people variant the list stays while another section or the settings are open. Those show nobody's board,
 * so nobody is marked there (and the settings row is the only marked one on its screen).
 */
export default function useBoardHighlight(userId) {
    return useSelector(state => {
        if (state.currentUser.uid !== userId) return false
        if (!isPeopleSidebarNavigation(state.loggedUser.sidebarNavigationMode)) return true
        if (SETTINGS_ROUTES.includes(state.route)) return false
        return (
            BOARD_ROUTES.includes(state.route) ||
            [DV_TAB_ROOT_TASKS, DV_TAB_ROOT_GOALS].includes(state.selectedSidebarTab)
        )
    })
}
