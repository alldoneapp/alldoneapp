import React from 'react'
import AssistantAvatar from '../AdminPanel/Assistants/AssistantAvatar'
import { getTimestampInMilliseconds } from '../ChatsView/Utils/messageTimestamps'
import { translate } from '../../i18n/TranslationService'
import MessageSendStatus from '../ChatsView/ChatDV/EditorView/MessageSendStatus'
import MessageProjectChip from '../ChatsView/ChatDV/EditorView/MessageProjectChip'
import AnnaTimestamp from './AnnaTimestamp'

export function getAnnaMessageChannelLabel(message) {
    if (!message || typeof message !== 'object') return null
    if (message.heartbeatMessage) return translate('annaChannelHeartbeat')
    const source = typeof message.source === 'string' ? message.source.trim().toLowerCase() : ''
    if (source === 'whatsapp') return message.isWhatsAppResultMirror ? null : translate('WhatsApp')
    if (source === 'whatsapp_call') return translate('annaChannelWhatsAppCall')
    if (source === 'phone_call') return translate('annaChannelPhoneCall')
    if (source === 'browser_call' || message.isCallTranscript === true) return translate('annaChannelVoiceCall')
    if (source === 'menubar') return translate('annaChannelMacApp')
    if (source === 'email') return translate('annaChannelEmail')
    return null
}

// Centred in the author row; a long project name leaves room for who is speaking.
const PROJECT_CHIP_STYLE = { alignSelf: 'center', maxWidth: '55%' }

// AT-2927: the queued note does not fit the author row. It sits on a line of its own under it,
// full width and outside the message's fade, so "Send now" and "Remove" are always reachable.
// AT-3395: `project` is the other project the message is about, if any; its chip follows the name.
export default function AnnaMessageAuthor({ message, creator, own, project = null, onSendNow, onRemove }) {
    const queued = message.submission?.status === 'queued'
    const channelLabel = getAnnaMessageChannelLabel(message)
    return (
        <>
            <div className="anna-message-author">
                {!own && creator?.isAssistant && (
                    <span className="anna-message-avatar" aria-hidden="true">
                        <AssistantAvatar
                            photoURL={creator.photoURL?.uri || creator.photoURL}
                            assistantId={message.creatorId}
                            size={20}
                        />
                    </span>
                )}
                <span className="anna-message-author-name">{own ? translate('You') : creator?.displayName}</span>
                <MessageProjectChip project={project} style={PROJECT_CHIP_STYLE} />
                {channelLabel && <span className="anna-message-channel">{channelLabel}</span>}
                <AnnaTimestamp timestamp={getTimestampInMilliseconds(message.created || message.lastChangeDate)} />
                {!queued && (
                    <MessageSendStatus
                        onAccent={own}
                        label={message.submission && translate('assistantLineSending')}
                        pendingSend={
                            message.submission
                                ? message.submission.status === 'sending'
                                    ? { status: 'pending' }
                                    : null
                                : message.pendingSend
                        }
                    />
                )}
            </div>
            {queued && (
                <div className="anna-message-queue-note">
                    <MessageSendStatus
                        prominent
                        pendingSend={{ status: 'queued' }}
                        onSendNow={onSendNow}
                        onRemove={onRemove}
                    />
                </div>
            )}
        </>
    )
}
