import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector, useDispatch } from 'react-redux'

import BackButton from './BackButton'
import TagList from './TagList'
import CopyLinkButton from '../../UIControls/CopyLinkButton'
import DVHamburgButton from '../../UIControls/DVHamburgButton'
import OpenInNewWindowButton from '../../UIControls/OpenInNewWindowButton'
import { DV_TAB_SKILL_CHAT } from '../../../utils/TabNavigationConstants'
import styles, { colors } from '../../styles/global'
import Title from './Title'
import DvBotButton from '../../UIControls/DvBotButton'
import BotLine from '../../ChatsView/ChatDV/BotLine/BotLine'
import { setDvIsFullScreen } from '../../../redux/actions'

import { themed } from '../../../Themes/colorMode'
import DetailViewStatusColumn, {
    DETAIL_COLUMN_ACTIONS,
    DETAIL_COLUMN_BACK,
    StatusColumnSlot,
} from '../../TopBar/StatusColumn/DetailViewStatusColumn'

export default function Header({ projectId, userHasAccessToProject }) {
    const dispatch = useDispatch()
    const inlineBackButton = useSelector(state => state.isMiddleScreen || state.smallScreenNavigation)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const skillId = useSelector(state => state.skillInDv.id)
    const isFullScreen = useSelector(state => state.dvIsFullScreen)
    const assistantId = useSelector(state => state.skillInDv.assistantId)
    const selectedNavItem = useSelector(state => state.selectedNavItem)

    const setFullscreen = isFullScreen => {
        dispatch(setDvIsFullScreen(isFullScreen))
    }

    return (
        <DetailViewStatusColumn enabled={!isFullScreen}>
            <View style={[localStyles.container, isFullScreen && { paddingBottom: 8 }]}>
                <View style={localStyles.upperHeader}>
                    {inlineBackButton && userHasAccessToProject && (
                        <StatusColumnSlot slot={DETAIL_COLUMN_BACK}>
                            {columnButtonSize => (
                                <BackButton projectId={projectId} columnButtonSize={columnButtonSize} />
                            )}
                        </StatusColumnSlot>
                    )}

                    {smallScreenNavigation && isAnonymous && (
                        <View style={localStyles.backButtonMobile}>
                            <DVHamburgButton />
                        </View>
                    )}
                    <Title projectId={projectId} />
                </View>
                {!isFullScreen && (
                    <View style={localStyles.bottomHeader}>
                        <TagList projectId={projectId} />
                        <StatusColumnSlot slot={DETAIL_COLUMN_ACTIONS}>
                            <>
                                <CopyLinkButton style={{ marginRight: 8 }} />
                                {userHasAccessToProject && (
                                    <DvBotButton
                                        navItem={DV_TAB_SKILL_CHAT}
                                        projectId={projectId}
                                        assistantId={assistantId}
                                    />
                                )}
                                <OpenInNewWindowButton />
                            </>
                        </StatusColumnSlot>
                    </View>
                )}
                {isFullScreen && selectedNavItem === DV_TAB_SKILL_CHAT && userHasAccessToProject && (
                    <View style={localStyles.bottomHeader}>
                        <BotLine
                            setFullscreen={setFullscreen}
                            objectId={skillId}
                            assistantId={assistantId}
                            projectId={projectId}
                            objectType={'skills'}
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
    ellipsis: {
        ...styles.title4,
        color: colors.Text01,
        backgroundColor: themed.Surface,
        paddingHorizontal: 8,
        position: 'absolute',
        bottom: 0,
        right: 0,
    },
})
