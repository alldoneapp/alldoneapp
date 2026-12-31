import React from 'react'
import { View } from 'react-native'

import { useGhostPulse } from '../UIComponents/Ghosts/ghostAnimation'
import { GHOST_DEFAULT_ROWS } from '../UIComponents/Ghosts/ghostRowCount'
import { FlatGhostRow, FlatGhostSection } from '../TaskListView/FlatGhosts'
import { translate } from '../../i18n/TranslationService'

/**
 * AT-2382 — note-shaped loading ghosts, in the size of the flat list's rows (AT-3448), so that
 * replacing a ghost with the real note moves nothing on screen.
 */
export default function NotesListSkeleton({ rowCount = GHOST_DEFAULT_ROWS, noteKeys = [], showProjectHeader = false }) {
    const motion = useGhostPulse()
    const rows = Array.from({ length: Math.max(0, rowCount) }, (_, index) => (
        <FlatGhostRow key={noteKeys[index] || index} index={index} testID="note-loading-skeleton-row" {...motion} />
    ))

    return (
        <View
            testID="notes-list-loading-skeleton"
            accessibilityRole="progressbar"
            accessibilityLabel={translate('Loading notes')}
        >
            {showProjectHeader ? (
                <FlatGhostSection testID="notes-project-loading-skeleton" {...motion}>
                    {rows}
                </FlatGhostSection>
            ) : (
                rows
            )}
        </View>
    )
}
