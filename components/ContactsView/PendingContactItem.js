import React from 'react'
import { View } from 'react-native'

import Spinner from '../UIComponents/Spinner'
import { colors } from '../styles/global'
import FlatObjectRow from '../TaskListView/FlatObjectRow'
import { FLAT_AVATAR_SIZE } from '../TaskListView/flatList'
import { translate } from '../../i18n/TranslationService'

/**
 * AT-2508 - the row of a contact that has been created locally and is still on its way.
 *
 * It exists because the list cannot show the real thing yet: `watchProjectContacts` filters on
 * the server-written `readerIds` projection, so a contact the user just added matches no query
 * for several seconds (7.35s measured in production - see `optimisticContactCreate.js`). Rather
 * than leave the list unchanged for that whole time, the name the user typed goes on screen
 * immediately, in the row's own shape, saying what is happening to it.
 *
 * Deliberately NOT the real `ContactItem`. That component opens a backlinks watcher and a store
 * subscription per row, renders a `Swipeable` and navigates to a detailed view on press - all
 * against a document that does not exist yet, so the swipe actions would write to nothing and
 * the press would open an empty view. This row is inert on purpose: there is nothing to open,
 * nothing to swipe and nothing to edit until the contact is real, which is a second away.
 *
 * It is drawn by the same FlatObjectRow as the real one, so nothing on the page moves when the
 * contact arrives.
 */
export default function PendingContactItem({ contact }) {
    const name = (contact && contact.displayName) || ''

    return (
        <View
            testID="pending-contact-row"
            accessibilityRole="progressbar"
            accessibilityLabel={`${translate('Adding person')}: ${name}`}
        >
            <FlatObjectRow
                wide
                leading={<Spinner containerSize={FLAT_AVATAR_SIZE} spinnerSize={20} containerColor={colors.Grey200} />}
                title={name}
                info={`${translate('Adding person')}...`}
                disabled
            />
        </View>
    )
}
