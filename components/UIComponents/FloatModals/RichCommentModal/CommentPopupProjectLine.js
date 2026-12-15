import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSelector } from 'react-redux'

import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import ColoredCircleSmall from '../../../SidebarMenu/ProjectFolding/ProjectItem/ColoredCircleSmall'
import ProjectHelper from '../../../SettingsView/ProjectsSettings/ProjectHelper'

// Width the popup's fixed expand + close buttons (CloseButton: 28 + 8 + 28, anchored to the
// popup's outer corner) reach into the content area, which starts 16px in from that corner.
// The ⤢ and × buttons (28 + 8 + 28) stand on this line, at the card's right padding.
const CLOSE_BUTTONS_CLEARANCE = 72

/**
 * The owning project's name, shown above the object row at the top of a comment popup (AT-2867).
 * It reads the project by the popup's own projectId — the project the object and its comments
 * live in — and subscribes to that one entry only, so a rename shows up without re-rendering
 * the popup for unrelated project writes. Renders nothing when the project is not one of the
 * user's projects (e.g. a global assistant), rather than an empty line.
 */
export default function CommentPopupProjectLine({ projectId, detail = null, inline = false, buttonsInColumn = false }) {
    const project = useSelector(state => (projectId ? state.loggedUserProjectsMap?.[projectId] : undefined))

    // Without a project the line stays as the row the close buttons stand on.
    if ((inline || buttonsInColumn) && !project?.name) return null
    if (!project || !project.name) return <View testID="comment-popup-project-line" style={localStyles.container} />

    const color = ProjectHelper.getProjectColorById(projectId)

    return (
        <View
            testID="comment-popup-project-line"
            style={
                inline
                    ? [localStyles.container, localStyles.inline]
                    : buttonsInColumn
                      ? [localStyles.container, { paddingRight: 0 }]
                      : localStyles.container
            }
            accessibilityLabel={`${translate('Project')}: ${project.name}`}
        >
            <ColoredCircleSmall
                size={12}
                color={color}
                isGuide={!!project.parentTemplateId}
                lineHeight={12}
                projectId={projectId}
                containerStyle={localStyles.dot}
            />
            <Text style={localStyles.name} numberOfLines={1} ellipsizeMode="tail">
                {detail ? (
                    <>
                        {project.name}
                        <Text style={localStyles.detail}>{` › ${detail}`}</Text>
                    </>
                ) : (
                    project.name
                )}
            </Text>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 28,
        marginBottom: 8,
        paddingRight: CLOSE_BUTTONS_CLEARANCE,
        width: '100%',
    },
    inline: {
        minHeight: 40,
        width: 'auto',
        maxWidth: '24%',
        paddingRight: 0,
        marginBottom: 0,
    },
    dot: {
        flexShrink: 0,
        marginRight: 8,
    },
    // The current workflow step while its buttons stand in the status column.
    detail: {
        color: colors.Text02,
    },
    name: {
        ...styles.caption1,
        color: colors.Text03,
        flexShrink: 1,
        minWidth: 0,
    },
})
