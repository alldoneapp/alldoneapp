import React from 'react'
import { StyleSheet, Text, View } from 'react-native'

import styles, { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import FlatObjectRow from '../TaskListView/FlatObjectRow'
import { FlatGhostRow } from '../TaskListView/FlatGhosts'
import { FLAT_ROW_INSET, flatListStyles } from '../TaskListView/flatList'
import { getFlatMomentText } from '../TaskListView/Header/flatDateText'

/**
 * A wiki's pages as rows of the flat list (AT-3448): title, summary and when each page was last
 * updated. The project wiki lists them all; the All projects wiki (AT-3121) the newest few of each
 * project.
 */
export default function WikiIndex({ pages, onSelect, testIdPrefix = 'wiki-index' }) {
    if (pages.length === 0) {
        return (
            <Text testID="wiki-search-empty" style={localStyles.searchEmpty}>
                {translate('No wiki pages match your search')}
            </Text>
        )
    }
    return (
        <View testID={testIdPrefix} style={flatListStyles.group}>
            {pages.map(page => (
                <FlatObjectRow
                    key={page.slug}
                    testID={`${testIdPrefix}-${page.slug}`}
                    leading="book-open"
                    title={page.title}
                    info={page.summary || null}
                    right={page.updatedAt ? getFlatMomentText(page.updatedAt) : null}
                    onPress={() => onSelect(page.slug)}
                />
            ))}
        </View>
    )
}

const GHOST_ROWS = [0, 1, 2, 3]

/** The index while its pages load. */
export function WikiIndexSkeleton() {
    return (
        <View style={flatListStyles.group} accessibilityLabel={translate('Loading wiki')} testID="wiki-loading">
            {GHOST_ROWS.map(index => (
                <FlatGhostRow key={index} index={index} />
            ))}
        </View>
    )
}

const localStyles = StyleSheet.create({
    searchEmpty: {
        ...styles.body2,
        color: colors.Text02,
        paddingVertical: 16,
        paddingHorizontal: FLAT_ROW_INSET,
    },
})
