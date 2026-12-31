import React, { createContext, useContext } from 'react'
import { StyleSheet, View } from 'react-native'
import { colors } from '../styles/global'
import { flatListStyles, useFlatList } from './flatList'

import { adaptiveColor, alphaColor, DARK_PALETTE, modeColor, themed } from '../../Themes/colorMode'

// The frame around a goal and its tasks where no project section supplies its own colour. The
// light grey would be a glaring line on the dark surface.
export const GROUP_OUTLINE_COLOR = modeColor('#DDE4EB', DARK_PALETTE.Grey400)

// Shared board presentation. Project sections supply their surface color; standalone
// rows retain a white surface without changing their interactions.
export const TaskHierarchyContext = createContext(true)
export const ProjectSectionContext = createContext(false)
export const HeaderActionsContext = createContext(false)
export const TaskHierarchyBackgroundContext = createContext('#FFFFFF')
export const ProjectSectionAccentContext = createContext(undefined)
export const ProjectSectionLastCommentTintContext = createContext(undefined)
export const ProjectSectionBorderContext = createContext(undefined)
export const useProjectSectionAccent = () => useContext(ProjectSectionAccentContext)
export const useProjectSectionLastCommentTint = () => useContext(ProjectSectionLastCommentTintContext)
export const useProjectSectionBorder = () => useContext(ProjectSectionBorderContext)
export const useTaskHierarchyBackground = () => useContext(TaskHierarchyBackgroundContext)
export const useTaskHierarchy = () => useContext(TaskHierarchyContext)
// AT-3448: whether a goal and its tasks get a frame. The flat list keeps the grouping without it.
export const useTaskHierarchyFrame = () => {
    const taskHierarchy = useTaskHierarchy()
    const flat = useFlatList()
    return taskHierarchy && !flat
}

export function TaskHierarchyGroup({ children, style, pointerEvents, borderColor, bottomSpacing = 8 }) {
    const enabled = useTaskHierarchyFrame()
    const flat = useFlatList()
    const projectBorderColor = useProjectSectionBorder()
    const outlineColor = borderColor || projectBorderColor
    return (
        <View
            style={[
                style,
                flat && flatListStyles.group,
                enabled && taskHierarchyStyles.group,
                enabled && taskHierarchyStyles.goalGroup,
                enabled && { paddingBottom: bottomSpacing },
                enabled && outlineColor && { borderColor: outlineColor },
            ]}
            pointerEvents={pointerEvents}
        >
            {children}
            <TaskHierarchyGoalOutline borderColor={outlineColor} />
        </View>
    )
}

// Draw the edge above row backgrounds without clipping swipe actions or popovers.
export function TaskHierarchyGoalOutline({ borderColor } = {}) {
    const enabled = useTaskHierarchyFrame()
    const projectBorderColor = useProjectSectionBorder()
    const outlineColor = borderColor || projectBorderColor
    return enabled ? (
        <View
            pointerEvents="none"
            style={[taskHierarchyStyles.goalOutline, outlineColor && { borderColor: outlineColor }]}
        />
    ) : null
}

export const taskHierarchyStyles = StyleSheet.create({
    project: {
        borderRadius: 12,
    },
    projectHeader: {
        borderBottomWidth: 0,
        borderRadius: 12,
    },
    projectHeaderContent: {
        paddingTop: 0,
        paddingBottom: 0,
        paddingHorizontal: 12,
        alignItems: 'center',
    },
    headerAddButton: {
        height: 32,
        borderRadius: 8,
        borderWidth: 0,
        backgroundColor: colors.UtilityBlue200,
        paddingHorizontal: 10,
        alignSelf: 'center',
    },
    headerAddButtonMobile: {
        width: 36,
        height: 36,
        paddingHorizontal: 0,
    },
    // AT-3448: the plus and the menu in the flat list's project strip.
    plainHeaderButton: {
        width: 32,
        minWidth: 32,
        height: 32,
        minHeight: 32,
        paddingHorizontal: 0,
        borderWidth: 0,
        backgroundColor: 'transparent',
    },
    headerAddText: {
        color: '#FFFFFF',
        marginRight: 0,
    },
    headerSecondaryButton: {
        height: 32,
        borderRadius: 8,
        borderWidth: 0,
        backgroundColor: alphaColor(themed.Surface, 0.85),
        paddingHorizontal: 10,
        alignSelf: 'center',
    },
    headerMoreButton: {
        width: 32,
        height: 32,
        minWidth: 32,
        minHeight: 32,
        borderRadius: 8,
        backgroundColor: alphaColor(themed.Surface, 0.85),
    },
    headerMoreButtonMobile: {
        width: 36,
        height: 36,
        minWidth: 36,
        minHeight: 36,
    },
    headerMoreWrapper: {
        marginLeft: 6,
        marginTop: 0,
        alignSelf: 'center',
    },
    projectBody: {
        paddingHorizontal: 8,
        paddingBottom: 12,
    },
    group: {
        backgroundColor: adaptiveColor('#F6F7F9'),
        borderRadius: 8,
        paddingHorizontal: 0,
        paddingBottom: 8,
        paddingTop: 4,
    },
    goalGroup: {
        backgroundColor: 'transparent',
        borderWidth: 1,
        borderColor: GROUP_OUTLINE_COLOR,
        paddingTop: 0,
        paddingBottom: 0,
    },
    goalRowOutline: {
        position: 'absolute',
        top: -1,
        bottom: 0,
        left: -1,
        right: -1,
        borderWidth: 1,
        borderColor: GROUP_OUTLINE_COLOR,
        borderRadius: 8,
        zIndex: 1,
    },
    goalOutline: {
        position: 'absolute',
        top: -1,
        bottom: -1,
        left: -1,
        right: -1,
        borderWidth: 1,
        borderColor: GROUP_OUTLINE_COLOR,
        borderRadius: 8,
        zIndex: 1,
    },
    taskFamily: {
        backgroundColor: 'transparent',
        borderRadius: 6,
        marginVertical: 4,
        paddingBottom: 6,
    },
    subtasks: {
        marginLeft: 0,
    },
})
