import React from 'react'
import { StyleSheet, View } from 'react-native'
import UserTitle from './UserTitle'
import Indicator from './Indicator'
import BackButton from './BackButton'
import TagList from './TagList'
import SharedHelper from '../../../utils/SharedHelper'
import { useSelector } from 'react-redux'
import DetailViewStatusColumn, {
    DETAIL_COLUMN_BACK,
    StatusColumnSlot,
} from '../../TopBar/StatusColumn/DetailViewStatusColumn'

export default function Header({ contact, project, isFullscreen }) {
    const inlineBackButton = useSelector(state => state.isMiddleScreen || state.smallScreenNavigation)
    const accessGranted = SharedHelper.accessGranted(null, project.id)

    return (
        <DetailViewStatusColumn enabled={!isFullscreen}>
            <View style={[localStyles.container, isFullscreen && localStyles.fullscreenChatContainer]}>
                <View style={[localStyles.upperHeader, isFullscreen && { paddingBottom: 8 }]}>
                    {inlineBackButton && accessGranted && (
                        <StatusColumnSlot slot={DETAIL_COLUMN_BACK}>
                            {columnButtonSize =>
                                columnButtonSize ? (
                                    <BackButton
                                        user={contact}
                                        projectIndex={project.index}
                                        columnButtonSize={columnButtonSize}
                                    />
                                ) : (
                                    <View style={localStyles.backButtonMobile}>
                                        <BackButton user={contact} projectIndex={project.index} />
                                    </View>
                                )
                            }
                        </StatusColumnSlot>
                    )}
                    <View style={localStyles.growFromZero}>
                        <UserTitle contact={contact} project={project} />
                    </View>
                    <View style={localStyles.indicator} dataSet={{ dvTypeIndicator: 'true' }}>
                        <Indicator />
                    </View>
                </View>

                {!isFullscreen && (
                    <View style={localStyles.bottomHeader}>
                        <TagList project={project} user={contact} />
                    </View>
                )}
            </View>
        </DetailViewStatusColumn>
    )
}

const localStyles = StyleSheet.create({
    // AT-3337: at least 140 (the desktop height), taller when the name wraps; never cut it off.
    container: {
        minHeight: 140,
        flexDirection: 'column',
        justifyContent: 'space-between',
        rowGap: 12,
        paddingBottom: 24,
        overflow: 'hidden',
    },
    // AT-3307: the fullscreen chat header is just the title; no assistant bar reserves height.
    fullscreenChatContainer: {
        minHeight: 0,
        paddingBottom: 0,
    },
    upperHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
    },
    // See ContactDetailedView/Header: grow from zero so the title never pushes the indicator out.
    growFromZero: {
        width: 0,
        flexGrow: 1,
    },
    indicator: {
        flexShrink: 0,
    },
    bottomHeader: {
        flexDirection: 'row',
    },
    backButtonMobile: {
        left: -16,
    },
})
