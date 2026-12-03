import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'
import { useSelector } from 'react-redux'

import global, { colors } from '../../../styles/global'
import Icon from '../../../Icon'
import { translate } from '../../../../i18n/TranslationService'
import {
    readEmailFollowUpReminder,
    resolveEmailFollowUpReminder,
} from '../../../../utils/Gmail/emailFollowUpReminderLink'

// Lazy, like EmailTaskAction: the backend and the URL system pull in the store, the router and the
// Firebase client, which the chat renderers' tests should not need.
const loadTask = (projectId, taskId) => require('../../../../utils/backends/firestore').getTaskData(projectId, taskId)

const openTaskProperties = ({ projectId, taskId }) => {
    const URLTrigger = require('../../../../URLSystem/URLTrigger').default
    const NavigationService = require('../../../../utils/NavigationService').default
    const { getDvMainTabLink } = require('../../../../utils/LinkingHelper')
    // The task's main tab is Properties; it opens done tasks as well (TasksHelper.processURLTaskDetailsTab).
    URLTrigger.processUrl(NavigationService, getDvMainTabLink(projectId, taskId, 'tasks'))
}

/**
 * AT-3212: "Open follow-up reminder" under the "… replied" comment of an email follow-up. Renders
 * nothing until the reminder task resolved for the logged user, and nothing at all for older comments
 * without the server's reference, for a task that is gone, or for a viewer who may not open it.
 * `appearance="dark"` matches the comment popover; `onNavigate` lets that popover close first.
 */
export default function EmailFollowUpReminderLink({ comment, appearance = 'light', onNavigate, style }) {
    const reference = readEmailFollowUpReminder(comment)
    const projectId = reference?.projectId || ''
    const taskId = reference?.taskId || ''
    const viewerId = useSelector(state => state.loggedUser?.uid || '')
    const isAnonymous = useSelector(state => !!state.loggedUser?.isAnonymous)
    const isMember = useSelector(
        state =>
            !!projectId &&
            Array.isArray(state.loggedUser?.projectIds) &&
            state.loggedUser.projectIds.includes(projectId)
    )
    const [resolved, setResolved] = useState(null)

    useEffect(() => {
        setResolved(null)
        if (!projectId || !taskId) return
        let cancelled = false
        resolveEmailFollowUpReminder({
            reference: { projectId, taskId },
            viewer: { uid: viewerId, isAnonymous },
            isMember,
            loadTask,
        }).then(result => {
            if (!cancelled) setResolved(result)
        })
        return () => {
            cancelled = true
        }
    }, [projectId, taskId, viewerId, isAnonymous, isMember])

    if (!resolved) return null

    const dark = appearance === 'dark'
    const color = dark ? colors.UtilityBlue125 : colors.Text03
    const label = translate('Open follow-up reminder')

    const onPress = () => {
        if (typeof onNavigate === 'function') onNavigate()
        openTaskProperties(resolved)
    }

    return (
        <TouchableOpacity
            testID="email-follow-up-reminder-link"
            style={[localStyles.button, { borderColor: dark ? colors.Primary350 : colors.Gray300 }, style]}
            onPress={onPress}
            accessibilityRole="link"
            accessibilityLabel={label}
        >
            <Icon name="check-square" size={14} color={color} />
            <Text style={[localStyles.text, { color }]}>{label}</Text>
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    button: {
        alignSelf: 'flex-start',
        minHeight: 28,
        paddingHorizontal: 8,
        borderRadius: 4,
        borderWidth: 1,
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 6,
        marginBottom: 4,
    },
    text: {
        ...global.caption2,
        marginLeft: 6,
    },
})
