import React from 'react'
import { Image, View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native'
import { useDispatch } from 'react-redux'

import global, { colors } from '../../../styles/global'
import Icon from '../../../Icon'
import { getTimestampInMilliseconds } from '../../Utils/messageTimestamps'
import ContactsHelper from '../../../ContactsView/Utils/ContactsHelper'
import NavigationService from '../../../../utils/NavigationService'
import { setSelectedNavItem } from '../../../../redux/actions'
import { DV_TAB_ASSISTANT_CUSTOMIZATIONS } from '../../../../utils/TabNavigationConstants'
import { getAssistantProjectId } from '../../../AdminPanel/Assistants/assistantsHelper'
import EmailNewBadge from '../../../Tags/EmailNewBadge'
import AssistantAvatar from '../../../AdminPanel/Assistants/AssistantAvatar'
import { CHAT_OWN_TEXT } from './chatColors'
import MessageProjectChip from './MessageProjectChip'
import MessageSendStatus from './MessageSendStatus'
import MessageTime from './MessageTime'
import { withMcpActorLabel } from '../../../../utils/mcpActorLabel'

export default function MessageItemHeader({
    projectId,
    message,
    serverClock,
    creatorData,
    highlight,
    onEditPress,
    editDisabled,
    accessGranted,
    linkedEmailNew,
    // AT-3236: drawn at the top of a chat bubble, whose inset replaces the row's top margin.
    inBubble = false,
    // On the strong blue of your own bubble: white name, time and icons.
    onAccent = false,
    // AT-3395: the other project this message is about, if any (messageProject.js).
    foreignProject = null,
}) {
    const dispatch = useDispatch()
    // The pale time and icons do not read on a project tint.
    const ink = onAccent ? localStyles.onAccent : !!foreignProject && localStyles.onProject
    const iconColor = onAccent ? CHAT_OWN_TEXT : foreignProject ? colors.Text02 : colors.Text03

    const { lastChangeDate, creatorId, isVoiceTranscription, source } = message

    const { photoURL, displayName, isProjectUser, isUnknownUser, isAssistant } = creatorData

    const accurateTime = getTimestampInMilliseconds(lastChangeDate)

    const navigateToUserDv = () => {
        if (isProjectUser) {
            ContactsHelper.navigateToUserProfile(projectId, creatorId)
        } else {
            // Get the correct project ID where the assistant actually exists
            const assistantProjectId = getAssistantProjectId(creatorId, projectId)
            NavigationService.navigate('AssistantDetailedView', {
                assistantId: creatorId,
                projectId: assistantProjectId,
            })
            dispatch(setSelectedNavItem(DV_TAB_ASSISTANT_CUSTOMIZATIONS))
        }
    }

    const handleEditPress = (source, event) => {
        console.log('[ChatEditDebug] header edit event', {
            source,
            messageId: message.id,
            creatorId,
            editDisabled,
            platform: Platform.OS,
        })
        event?.preventDefault?.()
        event?.stopPropagation?.()
        onEditPress()
    }

    const editButtonWebEvents =
        Platform.OS === 'web'
            ? {
                  onClick: event => handleEditPress('onClick', event),
                  onStartShouldSetResponder: () => {
                      console.log('[ChatEditDebug] header edit responder start', {
                          messageId: message.id,
                          creatorId,
                      })
                      return true
                  },
                  onResponderRelease: event => handleEditPress('onResponderRelease', event),
              }
            : {}

    const header = (
        <View style={[localStyles.title, inBubble && localStyles.titleInBubble]} testID="message-item-header">
            {highlight && <View style={localStyles.dotNotification} />}
            <TouchableOpacity
                style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0 }}
                disabled={isUnknownUser || !accessGranted}
                onPress={navigateToUserDv}
            >
                {isAssistant ? (
                    <AssistantAvatar
                        photoURL={photoURL?.uri || photoURL}
                        assistantId={creatorId}
                        size={24}
                        containerStyle={{ flexShrink: 0 }}
                    />
                ) : (
                    <Image source={photoURL} style={localStyles.userImage} />
                )}
                <Text style={[localStyles.userName, ink]} numberOfLines={1}>
                    {withMcpActorLabel(displayName, message)}
                </Text>
            </TouchableOpacity>
            {editDisabled ? (
                <>
                    <MessageTime clock={serverClock} timestamp={accurateTime} style={[localStyles.datetime, ink]} />
                    {isVoiceTranscription && (
                        <View style={localStyles.voiceIndicator}>
                            <Icon name="mic" size={12} color={iconColor} />
                        </View>
                    )}
                    {source === 'whatsapp' && <Text style={[localStyles.sourceLabel, ink]}> • WhatsApp</Text>}
                </>
            ) : (
                <TouchableOpacity
                    style={localStyles.editMetadata}
                    onPress={event => handleEditPress('onPress', event)}
                    {...editButtonWebEvents}
                    hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
                    accessibilityLabel="Edit message"
                >
                    <MessageTime clock={serverClock} timestamp={accurateTime} style={[localStyles.datetime, ink]} />
                    {isVoiceTranscription && (
                        <View style={localStyles.voiceIndicator}>
                            <Icon name="mic" size={12} color={iconColor} />
                        </View>
                    )}
                    {source === 'whatsapp' && <Text style={[localStyles.sourceLabel, ink]}> • WhatsApp</Text>}
                    <View style={[localStyles.editButton, onAccent && { opacity: 1 }]}>
                        <Icon name="edit-2" size={12} color={iconColor} />
                    </View>
                </TouchableOpacity>
            )}
            {linkedEmailNew && <EmailNewBadge propStyles={localStyles.linkedEmailNewBadge} />}
            {/* In a bubble MessageItem shows the queued note on its own line (AT-3236). */}
            {!(inBubble && message.pendingSend?.status === 'queued') && (
                <MessageSendStatus onAccent={onAccent} pendingSend={message.pendingSend} style={{ marginLeft: 8 }} />
            )}
        </View>
    )
    if (!foreignProject) return header
    return (
        <>
            {header}
            <MessageProjectChip project={foreignProject} style={localStyles.projectChip} />
        </>
    )
}

const localStyles = StyleSheet.create({
    onAccent: { color: CHAT_OWN_TEXT },
    onProject: { color: colors.Text02 },
    projectChip: { marginBottom: 8 },
    title: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 8,
    },
    titleInBubble: {
        marginTop: 0,
        marginBottom: 6,
    },
    userName: {
        ...global.subtitle2,
        marginLeft: 12,
        color: colors.Text02,
        flexShrink: 1,
    },
    userImage: {
        width: 24,
        height: 24,
        borderRadius: 100,
    },
    datetime: {
        ...global.caption2,
        color: colors.Text03,
    },
    editMetadata: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    dotNotification: {
        width: 6,
        height: 6,
        backgroundColor: colors.UtilityRed200,
        borderRadius: 100,
        marginRight: 7,
        marginLeft: -13,
        alignSelf: 'center',
    },
    voiceIndicator: {
        marginLeft: 6,
        alignSelf: 'center',
    },
    sourceLabel: {
        ...global.caption2,
        color: colors.Text03,
        alignSelf: 'center',
    },
    editButton: {
        marginLeft: 2,
        padding: 4,
        opacity: 0.6,
    },
    linkedEmailNewBadge: {
        marginLeft: 'auto',
        marginRight: 8,
    },
})
