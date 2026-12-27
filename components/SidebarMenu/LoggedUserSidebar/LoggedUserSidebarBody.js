import React from 'react'
import { useSelector } from 'react-redux'

import CustomScrollView from '../../UIControls/CustomScrollView'
import AllProjects from '../AllProjects/AllProjects'
import AddProject from '../../AddNewProject/AddProject'
import { getTheme } from '../../../Themes/Themes'
import { Themes } from '../Themes/index'
import ActiveProjectsList from '../ActiveProjectsList'
import GuideProjects from '../GuideProjects'
import SharedProjectsList from '../SharedProjectsList'
import FooterArea from '../FooterArea'
import ArchivedProjects from '../ArchivedProjects'
import TemplateProjects from '../TemplateProjects'
import SettingsItem from '../SettingsItem'
import AdminItem from '../AdminItem'
import SidebarAnnaButton from '../SectionsTop/SidebarAnnaButton'
import { isSectionsTopSidebarNavigation } from '../../../utils/SidebarNavigationModes'

export default function LoggedUserSidebarBody({ navigation, expanded, scrollView }) {
    const sectionsTop = useSelector(state => isSectionsTopSidebarNavigation(state.loggedUser.sidebarNavigationMode))
    const administratorUserId = useSelector(state => state.administratorUser.uid)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const templateProjectIdsAmount = useSelector(state => state.loggedUser.realTemplateProjectIds.length)
    const themeName = useSelector(state => state.loggedUser.themeName)

    const theme = getTheme(Themes, themeName, 'CustomSideMenu')

    const scrollToBottom = () => {
        scrollView.current.scrollTo({ x: 10000, y: 10000, animated: true })
    }

    const loggedUserIsAdminUser = loggedUserId === administratorUserId
    const showTemplatesArea = loggedUserId === administratorUserId || templateProjectIdsAmount > 0

    return (
        <CustomScrollView
            ref={scrollView}
            showsVerticalScrollIndicator={false}
            indicatorStyle={[theme.scroll, !expanded && { opacity: 0 }]}
        >
            {/* AT-3356: back into assistant mode; the top bar only has Home. */}
            {sectionsTop && <SidebarAnnaButton />}
            <AllProjects navigation={navigation} />
            <ActiveProjectsList navigation={navigation} />
            <AddProject scrollToBottom={scrollToBottom} />
            <GuideProjects navigation={navigation} />
            {loggedUserIsAdminUser && <AdminItem />}
            <ArchivedProjects navigation={navigation} />
            {showTemplatesArea && <TemplateProjects navigation={navigation} scrollToBottom={scrollToBottom} />}
            <SharedProjectsList navigation={navigation} />
            {/* AT-3121: the "Anna on top" sidebar has the settings as the last row under All projects. */}
            {!sectionsTop && <SettingsItem />}
            <FooterArea expanded={expanded} />
        </CustomScrollView>
    )
}
