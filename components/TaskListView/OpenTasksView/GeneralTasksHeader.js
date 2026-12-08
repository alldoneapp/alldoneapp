import React from 'react'
import {
    useTaskHierarchy,
    useTaskHierarchyBackground,
    useProjectSectionBorder,
    taskHierarchyStyles,
} from '../TaskHierarchy'
import { StyleSheet, Text, View } from 'react-native'

import { translate } from '../../../i18n/TranslationService'
import { PROJECT_COLOR_SYSTEM } from '../../../Themes/Modern/ProjectColors'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import styles, { colors } from '../../styles/global'

// The row is a stand-in for a goal header, so its title lines up with the goal titles rendered
// in the same list. A goal row's title starts 71px from the row's outer edge:
//   GoalItemPresentation `internalContainer` paddingLeft 4
//   + GoalProgress 52 wide + its marginRight 8
//   + the title's `descriptionText` marginLeft 7
//
// AT-3217 — but a "General tasks" group HAS no progress, so the row draws none: no empty
// percentage box and no tinted progress panel, which read as "0%" (a real, meaningful value on a
// goal row) or as a broken goal. Only the inset that aligns the title remains.
export const GENERAL_TASKS_TITLE_INSET = 4 + 52 + 8 + 7
export const GENERAL_TASKS_HEADER_MIN_HEIGHT = 40
// The header stays a single line and ellipsis-truncates a project name that does not fit,
// rather than wrapping and growing the row.
export const GENERAL_TASKS_HEADER_MAX_LINES = 1
const STANDALONE_BORDER_WIDTH = 1

export default function GeneralTasksHeader({ projectId, noVerticalMargin = false }) {
    const taskHierarchy = useTaskHierarchy()
    const hierarchyBackground = useTaskHierarchyBackground()
    const projectBorderColor = useProjectSectionBorder()
    const project = ProjectHelper.getProjectById(projectId)
    if (!project) return null
    // Outside a project card the row draws its own frame, in the goal-row palette entry so it
    // stays visible in dark mode. Inside a card the shared `goalRowOutline` is the frame: a border
    // of the row's own on top of it was the doubled outline of AT-3217.
    const borderWidth = taskHierarchy ? 0 : STANDALONE_BORDER_WIDTH
    const borderColor = PROJECT_COLOR_SYSTEM[project.color].PROJECT_GOAL_BAR

    return (
        <View
            style={[
                localStyles.container,
                { borderWidth, paddingLeft: GENERAL_TASKS_TITLE_INSET - borderWidth },
                !taskHierarchy && { borderColor },
                taskHierarchy && localStyles.hierarchyRow,
                noVerticalMargin && localStyles.noVerticalMargin,
                // The swipe actions sit behind this row. Cover them with the same surface as
                // the surrounding project card until the row actually moves.
                noVerticalMargin && { backgroundColor: hierarchyBackground },
            ]}
        >
            <Text style={localStyles.text} numberOfLines={GENERAL_TASKS_HEADER_MAX_LINES}>
                {translate(`General tasks`)}: {project.name}
            </Text>
            {taskHierarchy && (
                <View
                    pointerEvents="none"
                    style={[
                        taskHierarchyStyles.goalRowOutline,
                        projectBorderColor && { borderColor: projectBorderColor },
                    ]}
                />
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        marginVertical: 4,
        paddingRight: 4,
        // `minHeight`, never a hard `height` (AT-2399). The row is designed to stay one line
        // tall, and with the title clamped to a single line it always is — but a hard height
        // is what turned "the title needs more room than the row has" into text painted
        // across the card border instead of a taller card. Keeping `minHeight` means any
        // future change (a larger body1, a second element in the row) degrades safely.
        minHeight: GENERAL_TASKS_HEADER_MIN_HEIGHT,
        alignItems: 'stretch',
        borderRadius: 4,
        flexDirection: 'row',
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
    text: {
        ...styles.body1,
        color: colors.Text01,
        // Take the width the inset leaves over rather than widening the row...
        flex: 1,
        // ...and be allowed to shrink below that text's own width, which is what actually
        // produces the ellipsis. A flex item's `min-width` defaults to `auto` = its
        // min-content size, and `numberOfLines={1}` makes react-native-web set
        // `white-space: nowrap`, so min-content is the WHOLE untruncated string: without
        // this the title refuses to shrink and overflows the row sideways instead of
        // truncating. react-native-web gives `View` a `minWidth: 0` but not `Text`.
        minWidth: 0,
        alignSelf: 'center',
        marginVertical: 4,
    },
})
