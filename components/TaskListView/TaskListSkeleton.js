import React from 'react'
import { FlatGhostSection } from './FlatGhosts'
import {
    FLAT_HEADING_PADDING_BOTTOM,
    FLAT_LEADING_GAP,
    FLAT_LEADING_WIDTH,
    FLAT_ROW_PADDING,
    flatListStyles,
    useFlatList,
} from './flatList'
import { StyleSheet, View } from 'react-native'

import { translate } from '../../i18n/TranslationService'
import GhostBlock from '../UIComponents/Ghosts/GhostBlock'
import { useGhostPulse } from '../UIComponents/Ghosts/ghostAnimation'
import { GHOST_DEFAULT_ROWS } from '../UIComponents/Ghosts/ghostRowCount'

const TITLE_WIDTHS = ['58%', '74%', '46%', '66%']

/**
 * Loading rows shaped like the normal 34px task presentation. Keeping the
 * checkbox, title and trailing tag footprints aligned with a real task makes
 * the final replacement visually quiet instead of inserting a generic spinner.
 *
 * AT-2382 moved the animation onto the shared ghost primitive
 * (`components/UIComponents/Ghosts/`), so this now shimmers like every other loading
 * placeholder in the app; the row geometry below is unchanged and still mirrors
 * `TaskPresentationLayout` + `TitleContainer`'s derived 34px row.
 */
export default function TaskListSkeleton({
    rowCount = GHOST_DEFAULT_ROWS,
    showDateHeader = false,
    showProjectHeader = false,
    taskKeys = [],
    embedded = false,
}) {
    const { pulse, reducedMotion } = useGhostPulse()
    // AT-3448: the ghosts stand where the flat list's rows will.
    const inFlatList = useFlatList()
    const flat = inFlatList || showProjectHeader
    const rows = Array.from({ length: Math.max(0, rowCount) })

    const skeleton = (
        <View
            testID="task-list-loading-skeleton"
            accessibilityLabel={translate('Loading tasks')}
            accessibilityRole="progressbar"
            style={!embedded && !flat && localStyles.container}
        >
            {showDateHeader && (
                <View style={[localStyles.dateHeaderContainer, flat && localStyles.flatDateHeaderContainer]}>
                    <GhostBlock
                        style={[localStyles.dateHeader, flat && localStyles.flatDateHeader]}
                        pulse={pulse}
                        reducedMotion={reducedMotion}
                        soft
                    />
                </View>
            )}
            {rows.map((_, index) => (
                <View
                    key={taskKeys[index] || index}
                    testID="task-loading-skeleton-row"
                    style={[localStyles.taskContainer, flat && localStyles.flatTaskContainer]}
                >
                    <View
                        style={[localStyles.taskRow, flat && flatListStyles.taskRow, flat && localStyles.flatTaskRow]}
                    >
                        <GhostBlock
                            style={[localStyles.checkbox, flat && localStyles.flatCheckbox]}
                            pulse={pulse}
                            reducedMotion={reducedMotion}
                        />
                        <View style={[localStyles.titleContainer, flat && localStyles.flatTitleContainer]}>
                            <GhostBlock
                                style={[
                                    localStyles.title,
                                    flat && localStyles.flatTitle,
                                    { width: TITLE_WIDTHS[index % TITLE_WIDTHS.length] },
                                ]}
                                pulse={pulse}
                                reducedMotion={reducedMotion}
                            />
                        </View>
                        {!flat && (
                            <GhostBlock style={localStyles.tag} pulse={pulse} reducedMotion={reducedMotion} soft />
                        )}
                    </View>
                </View>
            ))}
        </View>
    )
    if (!showProjectHeader) return skeleton
    return (
        <FlatGhostSection pulse={pulse} reducedMotion={reducedMotion} testID="task-project-loading-skeleton">
            {skeleton}
        </FlatGhostSection>
    )
}

const localStyles = StyleSheet.create({
    container: {
        paddingHorizontal: 8,
    },
    dateHeaderContainer: {
        paddingTop: 8,
        paddingBottom: 8,
    },
    dateHeader: {
        height: 24,
        borderRadius: 4,
    },
    taskContainer: {
        justifyContent: 'center',
        marginLeft: -16,
        marginRight: -16,
    },
    taskRow: {
        height: 34,
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingHorizontal: 8,
        marginHorizontal: 8,
        borderRadius: 4,
    },
    flatTaskContainer: {
        marginLeft: 0,
        marginRight: 0,
    },
    flatTaskRow: {
        height: 'auto',
    },
    flatCheckbox: {
        width: FLAT_LEADING_WIDTH,
        height: FLAT_LEADING_WIDTH,
        marginTop: 0,
        borderRadius: 6,
    },
    flatTitleContainer: {
        paddingLeft: FLAT_LEADING_GAP,
    },
    flatTitle: {
        marginTop: 5,
    },
    flatDateHeaderContainer: {
        ...flatListStyles.inset,
        paddingTop: FLAT_ROW_PADDING + 4,
        paddingBottom: FLAT_HEADING_PADDING_BOTTOM + 4,
    },
    flatDateHeader: {
        width: 120,
        height: 12,
        borderRadius: 6,
    },
    checkbox: {
        width: 24,
        height: 24,
        marginTop: 8,
        borderRadius: 4,
    },
    titleContainer: {
        flex: 1,
        paddingLeft: 12,
    },
    title: {
        height: 12,
        marginTop: 11,
        borderRadius: 6,
    },
    tag: {
        width: 48,
        height: 16,
        marginTop: 9,
        marginRight: 8,
        borderRadius: 8,
    },
})
