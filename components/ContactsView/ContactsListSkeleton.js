import React from 'react'
import { View } from 'react-native'

import { useGhostPulse } from '../UIComponents/Ghosts/ghostAnimation'
import { GHOST_DEFAULT_ROWS } from '../UIComponents/Ghosts/ghostRowCount'
import { FlatGhostRow, FlatGhostSection } from '../TaskListView/FlatGhosts'
import { translate } from '../../i18n/TranslationService'

/**
 * AT-2385 — contact-shaped loading ghosts, in the size of the flat list's rows (AT-3448): the
 * arriving contacts must not shove the page.
 */
export default function ContactsListSkeleton({
    rowCount = GHOST_DEFAULT_ROWS,
    contactKeys = [],
    showProjectHeader = false,
}) {
    const motion = useGhostPulse()
    const rows = Array.from({ length: Math.max(0, rowCount) }, (_, index) => (
        <FlatGhostRow
            key={contactKeys[index] || index}
            index={index}
            picture="avatar"
            testID="contact-loading-skeleton-row"
            {...motion}
        />
    ))

    return (
        <View
            testID="contacts-list-loading-skeleton"
            accessibilityRole="progressbar"
            accessibilityLabel={translate('Loading contacts')}
        >
            {showProjectHeader ? <FlatGhostSection {...motion}>{rows}</FlatGhostSection> : rows}
        </View>
    )
}
