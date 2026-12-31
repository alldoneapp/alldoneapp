import React from 'react'
import { upperFirst } from 'lodash'
import { FLAT_GROUP_GAP, FLAT_ROW_INSET, useFlatList } from '../TaskListView/flatList'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import styles, { colors } from '../styles/global'
import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'

/** Left and right of a link that shares its row with others (`inRow`). */
export const LINK_ROW_PADDING = 12

export default function ShowMoreButton({
    expanded,
    contract,
    expand,
    style,
    expandText: ownExpandText,
    contractText: ownContractText,
    loading,
    // One of several links in a LaterTasksRow, with a line between them.
    inRow = false,
}) {
    // AT-3448: in the flat list this is a link where the rows start, never a chevron.
    const flatLink = useFlatList()
    const hasText = !!(ownExpandText || ownContractText)
    const expandText = flatLink && !hasText ? 'flatList show more' : ownExpandText
    const contractText = flatLink && !hasText ? 'flatList show less' : ownContractText
    const text = translate(expanded ? contractText : expandText)
    // AT-2382 - while the ghosts are up the request is already in flight, so a second press
    // could only tear the listener down and restart the wait. Dimming rather than hiding
    // keeps the row height stable, which is the same no-layout-shift rule the ghosts follow.
    return (
        <View
            dataSet={flatLink ? { flatLink: 'true' } : undefined}
            style={inRow ? localStyles.rowLink : [localStyles.moreButton, style, flatLink && localStyles.flatLink]}
        >
            {inRow && <View testID="link-divider" style={localStyles.divider} />}
            <TouchableOpacity
                style={[localStyles.container, loading && localStyles.containerLoading]}
                onPress={expanded ? contract : expand}
                disabled={!!loading}
                accessibilityState={{ busy: !!loading, disabled: !!loading }}
            >
                {expandText || contractText ? (
                    <Text style={[localStyles.text, flatLink && localStyles.flatLinkText]}>
                        {flatLink ? upperFirst(text) : text}
                    </Text>
                ) : (
                    <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={24} color={colors.Text04} />
                )}
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        justifyContent: 'center',
    },
    containerLoading: {
        opacity: 0.5,
    },
    moreButton: {
        flex: 1,
        height: 24,
        flexDirection: 'row',
        justifyContent: 'center',
    },
    // Belongs to the rows above it, so it takes back the gap every group ends with.
    flatLink: {
        height: 44,
        justifyContent: 'flex-start',
        paddingLeft: FLAT_ROW_INSET,
        marginTop: -FLAT_GROUP_GAP,
        marginBottom: FLAT_GROUP_GAP,
    },
    rowLink: {
        height: 44,
        flexDirection: 'row',
        maxWidth: '100%',
        paddingHorizontal: LINK_ROW_PADDING,
    },
    divider: {
        position: 'absolute',
        left: 0,
        top: 15,
        width: 1,
        height: 14,
        backgroundColor: colors.Grey400,
    },
    flatLinkText: {
        fontSize: 14,
        letterSpacing: 0,
    },
    text: {
        ...styles.buttonLabel,
        fontFamily: 'Roboto-Regular',
        color: colors.Text03,
    },
})
