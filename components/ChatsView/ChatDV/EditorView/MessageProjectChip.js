import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { colors } from '../../../styles/global'
import { PROJECT_COLOR_SYSTEM } from '../../../../Themes/Modern/ProjectColors'

// AT-3395: which project a message from another project is about, so the colour is never the only
// sign. The same chip as on the activity cards (AT-3367, `.anna-activity-project` in anna.css), with
// a surface of its own, so it reads on every bubble and in the popup. `project` comes from
// useForeignMessageProject.
export default function MessageProjectChip({ project, style }) {
    if (!project?.name) return null
    const system = PROJECT_COLOR_SYSTEM[project.color]
    return (
        <View
            testID="message-project-chip"
            style={[
                localStyles.chip,
                { borderColor: system.MARKER, backgroundColor: system.PROJECT_ITEM_SECTION_ACTIVE },
                style,
            ]}
        >
            <View style={[localStyles.dot, { backgroundColor: system.MARKER }]} />
            <Text style={localStyles.name} numberOfLines={1}>
                {project.name}
            </Text>
        </View>
    )
}

const localStyles = StyleSheet.create({
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        flexShrink: 1,
        minWidth: 0,
        maxWidth: '100%',
        height: 20,
        paddingLeft: 6,
        paddingRight: 8,
        borderWidth: 1,
        borderRadius: 10,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        marginRight: 5,
        flexShrink: 0,
    },
    name: {
        fontFamily: 'Roboto-Medium',
        fontSize: 11,
        lineHeight: 18,
        fontWeight: '500',
        color: colors.Text01,
        flexShrink: 1,
        minWidth: 0,
    },
})
