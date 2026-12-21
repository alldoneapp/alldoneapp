import React from 'react'
import { Image, StyleSheet, Text, View, TouchableOpacity } from 'react-native'
import styles, { colors } from '../../styles/global'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import SVGGenericUser from '../../../assets/svg/SVGGenericUser'
import ContactsHelper, { PHOTO_SIZE_50 } from '../../ContactsView/Utils/ContactsHelper'
import SocialText from '../../UIControls/SocialText/SocialText'
import store from '../../../redux/store'
import { setSelectedNavItem } from '../../../redux/actions'
import { DV_TAB_USER_PROFILE } from '../../../utils/TabNavigationConstants'

import { themed } from '../../../Themes/colorMode'

// AT-3337: the name comes first. It used to be capped at half the row on a single unwrapped line
// (`maxWidth: '50%'`, `whiteSpace: 'pre'`) while the role took the rest, so on the iPhone Duo's outer
// display the surname was cut mid-word next to a half-shown job title. Now name and role share a
// wrapping row: the name takes its full width (up to the row) and wraps; the role stays beside it
// while both fit (desktop) and otherwise drops to its own line, where it truncates with "…". A word
// wider than the row (an unbroken name) breaks instead of running out of the header.
export const USER_TITLE_ROW_HEIGHT = 32
export const USER_TITLE_ROLE_HEIGHT = 24

// SocialText adds 3px above and below each wrapped word (WordsList `wrappedText`), so a 26px line
// keeps the title4 rhythm of 32px per line, the height the single-line name always had.
const NAME_WRAPPED_LINE_HEIGHT = USER_TITLE_ROW_HEIGHT - 6

export default function UserTitle({ contact, project, isContact }) {
    const role = ProjectHelper.getUserRoleInProject(project.id, contact.uid, contact.role)
    const company = ProjectHelper.getUserCompanyInProject(project.id, contact.uid, contact.company)
    const additionalInfo = `${role} • ${company}`
    const mainInfo = `${contact.displayName}`

    const contactPhotoURL50 = ContactsHelper.getContactPhotoURL(contact, !isContact, PHOTO_SIZE_50)

    const navigateToProfile = () => {
        store.dispatch(setSelectedNavItem(DV_TAB_USER_PROFILE))
    }

    return (
        <View style={localStyles.container}>
            <View style={localStyles.upperContainer} />
            <View style={localStyles.bottomContainer}>
                <View style={[localStyles.projectMarker, { backgroundColor: project.color }]}>
                    {contact.photoURL != null && contact.photoURL !== '' ? (
                        <Image source={{ uri: contactPhotoURL50 }} style={localStyles.userImage} />
                    ) : (
                        <View style={localStyles.userImage}>
                            <SVGGenericUser width={26} height={26} svgid={`ut_p_${contact.uid}_${project.index}`} />
                        </View>
                    )}
                </View>
                <View style={localStyles.texts} dataSet={{ userTitleTexts: 'true' }}>
                    <View style={localStyles.nameBox} dataSet={{ userTitleName: 'true' }}>
                        {isContact ? (
                            <SocialText
                                hashtagStyle={styles.title6}
                                mentionStyle={styles.title6}
                                emailStyle={styles.title6}
                                linkStyle={styles.title6}
                                normalStyle={localStyles.nameWord}
                                wrapText
                                projectId={project.id}
                                inTaskDetailedView={true}
                            >
                                {mainInfo}
                            </SocialText>
                        ) : (
                            <TouchableOpacity onPress={navigateToProfile}>
                                <Text style={[localStyles.name, localStyles.breakAnywhere]}>{mainInfo}</Text>
                            </TouchableOpacity>
                        )}
                    </View>

                    <View style={localStyles.additionalInfo} dataSet={{ userTitleRole: 'true' }}>
                        <Text style={[styles.caption2, localStyles.additionalInfoText]} numberOfLines={1}>
                            {additionalInfo}
                        </Text>
                    </View>
                </View>
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        minHeight: 64,
        width: '100%',
    },
    upperContainer: {
        height: 32,
        backgroundColor: themed.Surface,
    },
    bottomContainer: {
        flexDirection: 'row',
        justifyContent: 'flex-start',
        // The avatar stays on the name's first line when the name wraps.
        alignItems: 'flex-start',
        backgroundColor: themed.Surface,
        minHeight: USER_TITLE_ROW_HEIGHT,
    },
    userImage: {
        height: 26,
        width: 26,
        borderRadius: 100,
        marginRight: 4,
        backgroundColor: colors.Gray400,
        overflow: 'hidden',
    },
    projectMarker: {
        width: 32,
        height: 32,
        borderRadius: 100,
        marginLeft: 1,
        padding: 3,
        flexShrink: 0,
    },
    // Grows from zero (the app template forces `flex-basis: auto`, so `flex: 1` would start from
    // the content's width and push the row past the header).
    texts: {
        width: 0,
        flexGrow: 1,
        marginLeft: 12,
        marginRight: 8,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'flex-end',
        columnGap: 12,
    },
    nameBox: {
        maxWidth: '100%',
        minHeight: USER_TITLE_ROW_HEIGHT,
        justifyContent: 'center',
    },
    breakAnywhere: {
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
    },
    nameWord: {
        ...styles.title4,
        color: colors.Text01,
        lineHeight: NAME_WRAPPED_LINE_HEIGHT,
        maxWidth: '100%',
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
    },
    name: {
        ...styles.title4,
        color: colors.Text01,
    },
    // Beside the name while both fit; on its own line (and cut with "…") once they do not.
    additionalInfo: {
        height: USER_TITLE_ROLE_HEIGHT,
        justifyContent: 'center',
        maxWidth: '100%',
        flexShrink: 1,
        minWidth: 0,
    },
    additionalInfoText: {
        color: colors.Text03,
        maxWidth: '100%',
    },
})
