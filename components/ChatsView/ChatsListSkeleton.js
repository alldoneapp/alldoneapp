import React from 'react'
import { View } from 'react-native'

import { useGhostPulse } from '../UIComponents/Ghosts/ghostAnimation'
import { GHOST_DEFAULT_ROWS } from '../UIComponents/Ghosts/ghostRowCount'
import { FlatGhostRow } from '../TaskListView/FlatGhosts'
import { translate } from '../../i18n/TranslationService'

/** AT-2382 — chat-shaped loading ghosts for "Show more", in the size of the flat rows (AT-3448). */
export default function ChatsListSkeleton({ rowCount = GHOST_DEFAULT_ROWS, chatKeys = [] }) {
    const motion = useGhostPulse()

    return (
        <View
            testID="chats-list-loading-skeleton"
            accessibilityRole="progressbar"
            accessibilityLabel={translate('Loading chats')}
        >
            {Array.from({ length: Math.max(0, rowCount) }, (_, index) => (
                <FlatGhostRow
                    key={chatKeys[index] || index}
                    index={index}
                    picture="avatar"
                    testID="chat-loading-skeleton-row"
                    {...motion}
                />
            ))}
        </View>
    )
}
