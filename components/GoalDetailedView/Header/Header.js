import React, { useState, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import BackButton from './BackButton'
import TagList from './TagList'
import TitlePresentation from './TitlePresentation'
import TitleEdition from './TitleEdition'
import CopyLinkButton from '../../UIControls/CopyLinkButton'
import DVHamburgButton from '../../UIControls/DVHamburgButton'
import OpenInNewWindowButton from '../../UIControls/OpenInNewWindowButton'
import { DV_TAB_GOAL_CHAT, DV_TAB_GOAL_NOTE } from '../../../utils/TabNavigationConstants'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import DvBotButton from '../../UIControls/DvBotButton'
import DvSearchButton from '../../UIControls/DvSearchButton'
import BotLine from '../../ChatsView/ChatDV/BotLine/BotLine'
import DetailViewStatusColumn, {
    DETAIL_COLUMN_ACTIONS,
    DETAIL_COLUMN_BACK,
    StatusColumnSlot,
} from '../../TopBar/StatusColumn/DetailViewStatusColumn'

export default function Header({ goal, projectId, navigation, accessGranted, isFullscreen, setFullscreen }) {
    const showGlobalSearchPopup = useSelector(state => state.showGlobalSearchPopup)
    const inlineBackButton = useSelector(state => state.isMiddleScreen || state.smallScreenNavigation)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const selectedTab = useSelector(state => state.selectedNavItem)
    const loggedUser = useSelector(state => state.loggedUser)
    const [editionMode, setEditionMode] = useState(false)
    const maxHeight = (selectedTab === DV_TAB_GOAL_CHAT || selectedTab === DV_TAB_GOAL_NOTE) && !editionMode ? 64 : 800

    const { completionMilestoneDate } = goal

    const openTitleEdition = () => {
        setEditionMode(true)
    }

    const closeTitleEdition = () => {
        setEditionMode(false)
    }

    useEffect(() => {
        if (showGlobalSearchPopup && editionMode) {
            closeTitleEdition()
        }
    }, [showGlobalSearchPopup])

    const loggedUserIsGoalOwner = goal.ownerId === loggedUser.uid
    const loggedUserCanUpdateObject =
        loggedUserIsGoalOwner || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)

    return (
        <DetailViewStatusColumn enabled={!isFullscreen}>
            <View style={[localStyles.container, isFullscreen && { paddingBottom: 8 }]}>
                <View style={localStyles.upperHeader}>
                    {inlineBackButton && accessGranted && (
                        <StatusColumnSlot slot={DETAIL_COLUMN_BACK}>
                            {columnButtonSize => (
                                <BackButton projectId={projectId} goal={goal} columnButtonSize={columnButtonSize} />
                            )}
                        </StatusColumnSlot>
                    )}

                    {mobile && loggedUser.isAnonymous && (
                        <View style={localStyles.backButtonMobile}>
                            <DVHamburgButton navigation={navigation} />
                        </View>
                    )}

                    <View style={[localStyles.titleContainer, { maxHeight: maxHeight }]}>
                        {editionMode ? (
                            <TitleEdition goal={goal} projectId={projectId} closeTitleEdition={closeTitleEdition} />
                        ) : (
                            <TitlePresentation
                                projectId={projectId}
                                openTitleEdition={openTitleEdition}
                                goal={goal}
                                disabled={!accessGranted || !loggedUserCanUpdateObject}
                                hideLastEdited={isFullscreen}
                                maxHeight={maxHeight}
                            />
                        )}
                    </View>
                </View>
                {!isFullscreen && (
                    <View style={localStyles.bottomHeader}>
                        <TagList
                            completionMilestoneDate={completionMilestoneDate}
                            goal={goal}
                            projectId={projectId}
                            accessGranted={accessGranted}
                            loggedUserCanUpdateObject={loggedUserCanUpdateObject}
                        />
                        <StatusColumnSlot slot={DETAIL_COLUMN_ACTIONS}>
                            <>
                                <CopyLinkButton style={{ marginRight: 8 }} />
                                {accessGranted && (
                                    <>
                                        <DvSearchButton />
                                        <DvBotButton
                                            navItem={DV_TAB_GOAL_CHAT}
                                            projectId={projectId}
                                            assistantId={goal.assistantId}
                                        />
                                    </>
                                )}
                                <OpenInNewWindowButton />
                            </>
                        </StatusColumnSlot>
                    </View>
                )}
                {isFullscreen && selectedTab === DV_TAB_GOAL_CHAT && accessGranted && (
                    <View style={localStyles.bottomHeader}>
                        <BotLine
                            setFullscreen={setFullscreen}
                            objectId={goal.id}
                            assistantId={goal.assistantId}
                            projectId={projectId}
                            objectType={'goals'}
                        />
                    </View>
                )}
            </View>
        </DetailViewStatusColumn>
    )
}

const localStyles = StyleSheet.create({
    container: {
        paddingBottom: 24,
    },
    upperHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
    },
    titleContainer: {
        marginRight: 'auto',
        flex: 1,
        maxHeight: 800,
        overflowY: 'hidden',
    },
    bottomHeader: {
        marginTop: 22,
        flexDirection: 'row',
        alignItems: 'center',
    },
    backButtonMobile: {
        left: -16,
    },
})
