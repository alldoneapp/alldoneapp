import React, { useEffect } from 'react'
import { flatListStyles, useFlatHeadingText, useFlatList } from '../TaskListView/flatList'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import styles, { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import TasksHelper from '../TaskListView/Utils/TasksHelper'
import { DEFAULT_WORKSTREAM_ID, getWorkstreamInProject } from '../Workstreams/WorkstreamHelper'
import Avatar from '../Avatar'
import { ensureProjectDataLoaded } from '../../utils/InitialLoad/projectDataLoader'

export default function GoalsUserGroupHeader({ navigateToSection, userId, projectId }) {
    const flat = useFlatList()
    const flatHeadingText = useFlatHeadingText()
    // Loaded on demand (AT-2386), so all of them can still be missing when a project's goals open. The row
    // keeps its place without a name until the one it needs is there.
    useSelector(state => state.projectUsers[projectId])
    useSelector(state => state.projectContacts[projectId])
    useSelector(state => state.projectWorkstreams[projectId])
    const user = TasksHelper.getPeopleById(userId, projectId) || getWorkstreamInProject(projectId, userId)
    const isLoaded = !!user
    useEffect(() => {
        if (!isLoaded) ensureProjectDataLoaded(projectId)
    }, [isLoaded, projectId])
    const { recorderUserId, photoURL, displayName } = user || {}

    const isContact = !!recorderUserId
    const text = `${translate('Goals assigned to')} ${
        userId === DEFAULT_WORKSTREAM_ID ? translate(displayName) : displayName
    }`

    return (
        <View style={[localStyles.container, flat && flatListStyles.sectionHeading]}>
            <TouchableOpacity
                onPress={navigateToSection}
                style={localStyles.centeredRow}
                disabled={isContact || !isLoaded}
                accessible={false}
            >
                {isLoaded && (
                    <>
                        <Avatar avatarId={userId} reviewerPhotoURL={photoURL} borderSize={0} />
                        <Text style={[localStyles.text, flatHeadingText]} numberOfLines={1}>
                            {text}
                        </Text>
                    </>
                )}
            </TouchableOpacity>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 48,
        marginTop: 52,
        paddingBottom: 2,
        paddingLeft: 2,
    },
    centeredRow: {
        flex: 1,
        maxHeight: 28,
        flexDirection: 'row',
        alignItems: 'center',
    },
    text: {
        ...styles.caption1,
        color: colors.Text03,
        marginLeft: 8,
    },
})
