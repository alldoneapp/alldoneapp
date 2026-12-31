import React, { useContext } from 'react'
import {
    GROUP_OUTLINE_COLOR,
    ProjectSectionContext,
    useTaskHierarchy,
    useTaskHierarchyBackground,
    useProjectSectionBorder,
} from '../TaskHierarchy'
import { StyleSheet, Text, View } from 'react-native'

import FlatHeading from '../FlatHeading'
import { useFlatList } from '../flatList'
import { translate } from '../../../i18n/TranslationService'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import styles, { colors } from '../../styles/global'

// AT-3235 — a section label, not a goal row.
//
// Until AT-3217 this row copied a goal header (61px tinted progress column, empty 52x32 box); AT-3217
// dropped the box because it read as "0%", but kept the goal row's frame and 71px title indent, so the
// row then read as a goal with its badge missing and crowded the add-task line below it.
// The group has no progress, owner or dates, so the header now says only what the group is:
//   - the label starts where the add-task icon and the task checkboxes start (8px inside the
//     group: TaskPresentationLayout `listContainer` paddingHorizontal 8), not at the goal inset
//   - no frame of its own; a 1px divider in the group's outline colour separates it from the rows
//   - "General tasks" alone inside a project card, whose line already names the project; where no
//     card line does (the assistant-profile timeline renders `embedded`), the project name follows
//     as secondary text
// Goal rows are untouched; their frame and inset are what now distinguish them from this label.
export const GENERAL_TASKS_LABEL_INSET = 8
export const GENERAL_TASKS_HEADER_MIN_HEIGHT = 36
// The header stays a single line and ellipsis-truncates what does not fit, rather than wrapping.
export const GENERAL_TASKS_HEADER_MAX_LINES = 1

export default function GeneralTasksHeader({ projectId, noVerticalMargin = false }) {
    const taskHierarchy = useTaskHierarchy()
    const flat = useFlatList()
    const inProjectSection = useContext(ProjectSectionContext)
    const hierarchyBackground = useTaskHierarchyBackground()
    const projectBorderColor = useProjectSectionBorder()
    const project = ProjectHelper.getProjectById(projectId)
    if (!project) return null

    // AT-3448: the same heading as a goal has, with an icon where the goal has its ring.
    if (flat) {
        return (
            <FlatHeading
                icon="list"
                detail={inProjectSection ? undefined : project.name}
                style={{ backgroundColor: hierarchyBackground }}
                testID="general-tasks-header"
            >
                {translate('General tasks')}
            </FlatHeading>
        )
    }

    return (
        <View
            testID="general-tasks-header"
            style={[
                localStyles.container,
                taskHierarchy && localStyles.hierarchyRow,
                noVerticalMargin && localStyles.noVerticalMargin,
                // The swipe actions sit behind this row. Cover them with the same surface as
                // the surrounding project card until the row actually moves.
                noVerticalMargin && { backgroundColor: hierarchyBackground },
            ]}
        >
            <Text style={localStyles.label} numberOfLines={GENERAL_TASKS_HEADER_MAX_LINES}>
                {translate('General tasks')}
                {!inProjectSection && <Text style={localStyles.projectName}>{`  ·  ${project.name}`}</Text>}
            </Text>
            <View
                testID="general-tasks-header-divider"
                style={[localStyles.divider, { backgroundColor: projectBorderColor || GROUP_OUTLINE_COLOR }]}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        marginVertical: 4,
        paddingTop: 8,
        paddingHorizontal: GENERAL_TASKS_LABEL_INSET,
        // `minHeight`, never a hard `height` (AT-2399): a larger font degrades into a taller row,
        // not into text painted across the divider.
        minHeight: GENERAL_TASKS_HEADER_MIN_HEIGHT,
        justifyContent: 'flex-end',
        width: '100%',
    },
    hierarchyRow: {
        marginTop: 0,
        borderTopLeftRadius: 7,
        borderTopRightRadius: 7,
    },
    noVerticalMargin: {
        marginVertical: 0,
    },
    label: {
        ...styles.subtitle2,
        color: colors.Text02,
        // react-native-web gives `View` a `minWidth: 0` but not `Text`; with `numberOfLines={1}`
        // (white-space: nowrap) the label would otherwise overflow sideways instead of truncating.
        minWidth: 0,
    },
    projectName: {
        ...styles.body2,
        color: colors.Text03,
    },
    divider: {
        height: 1,
        marginTop: 5,
    },
})
