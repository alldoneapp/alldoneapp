import React, { useCallback } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import { colors } from '../styles/global'
import { PROJECT_COLOR_DEFAULT, PROJECT_COLOR_SYSTEM } from '../../Themes/Modern/ProjectColors'
import ProjectCompletedSweep from './Header/ProjectCompletedSweep'
import ProjectLineDisintegration from './Header/ProjectLineDisintegration'
import useProjectCompletedSweepMotion, { useProjectLineExit } from './OpenTasksView/projectCompletedSweepMotion'
import useProjectDisintegrationMotion from './OpenTasksView/projectDisintegrationMotion'
import { FlatHeadingColorContext, FlatListContext, flatListStyles, getFlatHeadingColor, useFlatList } from './flatList'
import {
    ProjectSectionContext,
    ProjectSectionAccentContext,
    ProjectSectionLastCommentTintContext,
    ProjectSectionBorderContext,
    TaskHierarchyBackgroundContext,
    taskHierarchyStyles,
} from './TaskHierarchy'

export function getProjectPalette(color) {
    return PROJECT_COLOR_SYSTEM[color] || PROJECT_COLOR_SYSTEM[PROJECT_COLOR_DEFAULT]
}

export default function ProjectSection({
    projectId,
    projectColor,
    children,
    style,
    embedded = false,
    selected = false,
    // AT-3448: rows directly on the page under the project's strip, instead of a tinted card.
    flat = false,
    completedSweepRunId = 0,
    completedSweepLineWillLeave = false,
    completedDisintegrationRunId = 0,
    completedDisintegrationLineWillLeave = false,
    onLayout,
}) {
    const palette = getProjectPalette(projectColor)
    const backgroundColor = flat ? colors.Surface : palette.PROJECT_ITEM_SECTION
    const accentColor = palette.PROJECT_ITEM_SECTION_HEADER
    // This is the colour the user actually sees on the project line. Keep every coloured part of
    // the completion effect on this resolved palette value rather than the brighter raw marker.
    const lineColor = palette.PROJECT_ITEM_ACTIVE
    // Mirrors Grey200 -> Grey300 in All Projects: keep the assistant surface light and give its
    // last-comment card the adjacent darker project tint.
    const lastCommentTint = palette.PROJECT_ITEM_ACTIVE
    // The frame around each goal and its tasks. Its own palette entry, because in dark mode the
    // plain tint is too close to the card to draw a visible line.
    const borderColor = palette.PROJECT_ITEM_SECTION_BORDER
    const headingColor = flat ? getFlatHeadingColor(palette) : colors.Text02

    // Assistant timelines already live inside the project's outer section.
    if (embedded) return <>{children}</>

    return (
        <ProjectSectionSurface
            projectId={projectId}
            accentColor={accentColor}
            lastCommentTint={lastCommentTint}
            backgroundColor={backgroundColor}
            borderColor={borderColor}
            headingColor={headingColor}
            lineColor={lineColor}
            selected={selected}
            flat={flat}
            style={style}
            completedSweepRunId={completedSweepRunId}
            completedSweepLineWillLeave={completedSweepLineWillLeave}
            completedDisintegrationRunId={completedDisintegrationRunId}
            completedDisintegrationLineWillLeave={completedDisintegrationLineWillLeave}
            onLayout={onLayout}
        >
            {children}
        </ProjectSectionSurface>
    )
}

function ProjectSectionSurface({
    projectId,
    accentColor,
    lastCommentTint,
    backgroundColor,
    borderColor,
    headingColor,
    lineColor,
    selected,
    flat,
    style,
    children,
    completedSweepRunId,
    completedSweepLineWillLeave,
    completedDisintegrationRunId,
    completedDisintegrationLineWillLeave,
    onLayout,
}) {
    /**
     * AT-2535 — the exit belongs to the complete rounded project card. The earlier implementation
     * lived in `ProjectHeader`, which became only the top 57px after project sections gained a
     * rounded surface and padded body. Masking and collapsing this node keeps the header sweep,
     * body surface and rounded corners together. The particles remain a sibling so the mask cannot
     * erase them as they lift away.
     */
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const sweepMotion = useProjectCompletedSweepMotion(completedSweepRunId, completedSweepLineWillLeave)
    const directDisintegrationMotion = useProjectDisintegrationMotion(
        completedDisintegrationRunId,
        completedDisintegrationLineWillLeave,
        sweepMotion.animated
    )
    // The new completion path deliberately skips the coloured sweep. Keep the old motion available
    // to its focused harnesses, while using the same original exit geometry and particle renderer.
    const exitMotion = directDisintegrationMotion.exiting ? directDisintegrationMotion : sweepMotion
    const baseStyle = [
        taskHierarchyStyles.project,
        { backgroundColor, marginBottom: 24 },
        selected && { marginTop: 24 },
        flat && flatListStyles.section,
        flat && smallScreenNavigation && flatListStyles.sectionOnPhone,
        style,
    ]
    const bottomSpacing = StyleSheet.flatten(baseStyle).marginBottom || 0
    // `onLayout` excludes margins. Feed the resolved spacing to the exit explicitly so it closes
    // continuously instead of disappearing in one final jump when the held card unmounts.
    const { exitStyle, exitHeight, onLineLayout } = useProjectLineExit(exitMotion, bottomSpacing)
    const handleLayout = useCallback(
        event => {
            onLineLayout(event)
            if (onLayout) onLayout(event)
        },
        [onLayout, onLineLayout]
    )

    return (
        <FlatListContext.Provider value={flat}>
            <FlatHeadingColorContext.Provider value={headingColor}>
                <ProjectSectionContext.Provider value={true}>
                    <TaskHierarchyBackgroundContext.Provider value={backgroundColor}>
                        <ProjectSectionAccentContext.Provider value={accentColor}>
                            <ProjectSectionLastCommentTintContext.Provider value={lastCommentTint}>
                                <ProjectSectionBorderContext.Provider value={borderColor}>
                                    <View style={localStyles.exitContainer}>
                                        <Animated.View
                                            dataSet={projectId ? { taskProjectId: projectId } : undefined}
                                            style={[baseStyle, exitStyle]}
                                            onLayout={handleLayout}
                                            testID="project-section"
                                        >
                                            {children}
                                            <ProjectCompletedSweep motion={sweepMotion} tint={lineColor} />
                                        </Animated.View>
                                        {exitStyle && (
                                            <ProjectLineDisintegration
                                                progress={exitMotion.disintegrate}
                                                height={exitHeight}
                                                tint={lineColor}
                                            />
                                        )}
                                    </View>
                                </ProjectSectionBorderContext.Provider>
                            </ProjectSectionLastCommentTintContext.Provider>
                        </ProjectSectionAccentContext.Provider>
                    </TaskHierarchyBackgroundContext.Provider>
                </ProjectSectionContext.Provider>
            </FlatHeadingColorContext.Provider>
        </FlatListContext.Provider>
    )
}

export function ProjectSectionBody({ children, style }) {
    const flat = useFlatList()
    return <View style={[taskHierarchyStyles.projectBody, style, flat && flatListStyles.body]}>{children}</View>
}

/**
 * Boxes between the strip and the rows (assistant line, filters, OKRs). In the flat list the section
 * reaches the screen edges on a phone, so they need the page margin back; elsewhere this adds nothing.
 */
export function ProjectSectionInset({ children, style }) {
    const flat = useFlatList()
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    return <View style={[flat && smallScreenNavigation && flatListStyles.inset, style]}>{children}</View>
}

const localStyles = StyleSheet.create({
    exitContainer: {
        position: 'relative',
    },
})
