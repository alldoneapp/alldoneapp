import React, { useState } from 'react'
import { ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import moment from 'moment'

import styles, { colors } from '../../styles/global'
import Icon from '../../Icon'
import SocialText from '../../UIControls/SocialText/SocialText'
import SVGGenericUser from '../../../assets/svg/SVGGenericUser'
import { translate } from '../../../i18n/TranslationService'
import useGetUserPresentationData from '../../ContactsView/Utils/useGetUserPresentationData'
import { withMcpActorLabel } from '../../../utils/mcpActorLabel'
import { getDateFormat, getTimeFormat } from '../../UIComponents/FloatModals/DateFormatPickerModal'
import { cleanTextMetaData, removeFormatTagsFromText } from '../../../functions/Utils/parseTextUtils'
import { getChatIcon, onOpenChat } from '../Utils/ChatHelper'
import { getEmailWebUrl, openEmailLink } from '../../../utils/Gmail/openEmailLink'
import { useUnreadEmailArchiveContext } from '../unreadEmailArchiveContext'
import { runWithLastUnreadRedirect } from '../lastUnreadRedirect'
import EmailTaskAction from '../../TaskListView/EmailLine/EmailTaskAction'
import {
    EMAIL_TASK_FAILED,
    EMAIL_TASK_PENDING,
    createUnreadEmailTask,
    useUnreadEmailTaskEntry,
} from './unreadEmailTaskCreation'
import {
    UNREAD_TAG_ADS,
    UNREAD_TAG_LABEL_KEYS,
    UNREAD_TAG_PEOPLE,
    getUnreadSummaryLimit,
    shortenUnreadSummary,
} from './unreadMessageTags'

const AVATAR_SIZE = 32

// The row previews at most UNREAD_SUMMARY_CHARACTER_LIMIT characters (320, 160 on a phone) and ends
// a longer message with "..." (AT-3106, decided 2026-11-18; see shortenUnreadSummary). The character
// limit is the only cap: no line clamp and no height cap. The cap before AT-3094 (maxHeight
// 3 x body2.lineHeight, overflow hidden) cut the third line in half, because SocialText's wrapped
// words carry 3px margins above and below, so a wrapped line is 28px, not 22px. Do not reintroduce a
// fixed or maximum height here. A token wider than the column (a long hash or path) breaks instead
// of pushing the actions out.
export const UNREAD_SUMMARY_WORD_STYLE = { whiteSpace: 'normal', maxWidth: '100%', overflowWrap: 'anywhere' }

// Lazy: the backend module pulls in the redux store and the Firebase client (see linkedEmailActions);
// a row test should not need either.
const markCommentRead = ref =>
    require('../../../utils/backends/Chats/markChatCommentsAsRead').markChatCommentsAsRead([ref])

// Sits under the avatar, so it has to stay short: the time today, the day and month this year,
// and a two-digit year before that - in the user's own date order (DD.MM or MM.DD).
export const formatRowTime = time => {
    if (!time) return ''
    const date = moment(time)
    const now = moment()
    if (date.isSame(now, 'day')) return date.format(getTimeFormat())
    const dateFormat = getDateFormat()
    if (date.isSame(now, 'year')) return date.format(dateFormat.replace(/[./-]?YYYY[./-]?/, ''))
    return date.format(dateFormat.replace('YYYY', 'YY'))
}

/**
 * One unread message in the unread list: who sent it, its tag, a preview of the message and its
 * actions - archive and "Create email task" (emails only), mark as read, open. Pressing the row
 * opens it too.
 *
 * "Create email task" (AT-3165) is the email line's create flow (action `createTask`) for exactly
 * this row's message: the server returns the existing task for an email that already has one, and
 * concurrent presses share one request, so it never makes a duplicate. The new task stars the email
 * in Gmail until it is Done (functions/Gmail/gmailTaskStar.js). Since AT-3187 the row leaves the
 * list on the press and the task is created in the background; a failure brings the row back with a
 * "try again" line (unreadEmailTaskCreation). An email that already has a task shows it instead
 * (`EmailTaskAction`, which opens it).
 *
 * Archive goes through the chat list's shared archive (the same call and optimistic state as the
 * preview buttons), so it takes the mail out of the inbox and clears the comment's unread state in
 * one press (AT-2298, AT-2424). "Mark as read" deletes just this comment's notification doc; the
 * delete lands in the local cache at once, so the row leaves the list immediately.
 */
export default function UnreadMessageRow({ projectId, row, accessGranted, mobile }) {
    const { message, chat, tag, isEmail, linkedEmail } = row
    const creatorData = useGetUserPresentationData(isEmail ? null : message.creatorId, {
        fromAssistant: message.fromAssistant,
    })
    const archiveContext = useUnreadEmailArchiveContext()
    const archive = archiveContext?.archive
    const [markReadFailed, setMarkReadFailed] = useState(false)

    // An MCP client's comment reads "Karsten Wysk (via Claude)", as in the thread (mcpActorLabel).
    const senderName = isEmail
        ? row.senderName || translate('Email')
        : withMcpActorLabel(creatorData?.displayName, message) || row.senderName
    const canArchive = isEmail && accessGranted && !!linkedEmail && !!archive
    const canCreateTask = isEmail && accessGranted && !!linkedEmail?.connectionProjectId && !!linkedEmail?.messageId
    const archiving = canArchive && archive.isArchivingEmail(linkedEmail.key)
    const archiveFailed = canArchive && archive.isFailedEmail(linkedEmail.key)
    const emailTask = useUnreadEmailTaskEntry(canCreateTask ? linkedEmail.key : null)
    const storedTask = message.gmailData?.taskCreated
    const existingTask = storedTask?.taskId && storedTask?.projectId ? storedTask : emailTask?.task
    const creatingTask = emailTask?.status === EMAIL_TASK_PENDING
    const createTaskFailed = !existingTask && emailTask?.status === EMAIL_TASK_FAILED
    // Email rows of a "Daily emails" or "Daily ads" topic need no context line: the tag says it all.
    // A task comment or a conversation topic says where it was written, on every screen width:
    // without the name a phone row does not tell what the message is about.
    const chatTitle = cleanTextMetaData(removeFormatTagsFromText(chat?.title || ''), true).trim()
    const showChatTitle = !!chatTitle && !(isEmail && /^daily (emails|ads)/i.test(chatTitle))

    // Pressing an email row opens the email itself in a new tab; the chat icon at the right end opens
    // the thread it was posted in (decided 2026-11-18). Any other row opens its chat. Opening the
    // email changes nothing here: once it is read or archived in Gmail, the read sync (AT-2376)
    // clears the row.
    const openChat = () => onOpenChat(projectId, chat)
    // The same link the thread's "Email" chip opens (GmailTag).
    const hasEmailLink = isEmail && !!getEmailWebUrl(message.gmailData)
    const openRow = hasEmailLink ? () => openEmailLink(message.gmailData) : openChat

    const markRead = () => {
        setMarkReadFailed(false)
        // The last unread message of the project opens its tasks once the read is written (AT-3104).
        return runWithLastUnreadRedirect([projectId], () =>
            markCommentRead({ projectId, chatId: chat.id, commentId: message.id })
        ).catch(error => {
            console.error('[unread list] Could not mark the message as read', error)
            setMarkReadFailed(true)
        })
    }

    const archiveEmail = () => {
        if (!canArchive || archiving) return
        return archive.archiveLinkedEmails([linkedEmail])
    }

    // The row leaves the list now; the task is created in the background (AT-3187).
    const createEmailTask = () => {
        if (!canCreateTask || creatingTask) return
        return createUnreadEmailTask(projectId, linkedEmail)
    }

    return (
        <TouchableOpacity
            style={localStyles.row}
            onPress={openRow}
            activeOpacity={0.7}
            accessibilityLabel={`${hasEmailLink ? `${translate('Open in Gmail')} - ` : ''}${senderName}${
                showChatTitle ? `, ${chatTitle}` : ''
            }: ${row.summary}`}
            testID={`unread-row-${message.id}`}
        >
            {/* Avatar at the top, the time under it (decided 2026-11-18). */}
            <View style={localStyles.leftColumn}>
                <View style={localStyles.avatar}>
                    {isEmail ? (
                        <View style={localStyles.emailAvatar}>
                            <Icon name="mail" size={16} color={colors.Text03} />
                        </View>
                    ) : creatorData?.photoURL ? (
                        <Image source={{ uri: creatorData.photoURL }} style={localStyles.avatarImage} />
                    ) : (
                        <SVGGenericUser width={AVATAR_SIZE} height={AVATAR_SIZE} svgid={`unread_${message.id}`} />
                    )}
                </View>
                <Text style={localStyles.time} numberOfLines={1}>
                    {formatRowTime(row.time)}
                </Text>
            </View>

            <View style={localStyles.content}>
                <View style={localStyles.headerLine}>
                    <Text style={localStyles.sender} numberOfLines={1}>
                        {senderName}
                    </Text>
                    <View
                        style={[
                            localStyles.tag,
                            mobile && localStyles.tagMobile,
                            tag === UNREAD_TAG_PEOPLE && localStyles.tagPeople,
                            tag === UNREAD_TAG_ADS && localStyles.tagAds,
                        ]}
                        testID={`unread-row-tag-${message.id}`}
                    >
                        <Text
                            style={[
                                localStyles.tagText,
                                tag === UNREAD_TAG_PEOPLE && localStyles.tagTextPeople,
                                tag === UNREAD_TAG_ADS && localStyles.tagTextAds,
                            ]}
                            numberOfLines={1}
                        >
                            {translate(UNREAD_TAG_LABEL_KEYS[tag])}
                        </Text>
                    </View>
                    {showChatTitle && !mobile && (
                        <Text style={localStyles.meta} numberOfLines={1}>
                            {chatTitle}
                        </Text>
                    )}
                </View>
                {showChatTitle && mobile && (
                    <View style={localStyles.titleLine} testID={`unread-row-title-${message.id}`}>
                        <View style={localStyles.titleIcon}>
                            <Icon name={getChatIcon(chat) || 'user'} size={14} color={colors.Text03} />
                        </View>
                        <Text style={localStyles.title} numberOfLines={2}>
                            {chatTitle}
                        </Text>
                    </View>
                )}
                <SocialText
                    style={localStyles.summary}
                    textStyle={localStyles.summaryText}
                    normalStyle={UNREAD_SUMMARY_WORD_STYLE}
                    wrapText
                    projectId={projectId}
                >
                    {shortenUnreadSummary(row.summary, getUnreadSummaryLimit(mobile))}
                </SocialText>
                {createTaskFailed && (
                    <TouchableOpacity
                        style={localStyles.failureHint}
                        onPress={event => {
                            stopRowPress(event)
                            createEmailTask()
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={translate("Task couldn't be created. Try again")}
                        testID={`unread-row-create-task-failed-${message.id}`}
                    >
                        <Text style={localStyles.failureHintText}>
                            {translate("Task couldn't be created. Try again")}
                        </Text>
                    </TouchableOpacity>
                )}
            </View>

            <View
                style={[localStyles.actions, mobile && localStyles.actionsMobile]}
                testID={`unread-row-actions-${message.id}`}
            >
                {canArchive && (
                    <RowAction
                        icon={archiveFailed ? 'x' : 'archive'}
                        label={translate(archiveFailed ? "Email couldn't be archived" : 'Archive email')}
                        onPress={archiveEmail}
                        error={archiveFailed}
                        busy={archiving}
                    />
                )}
                {canCreateTask && (
                    <View
                        style={localStyles.action}
                        onClick={stopRowPress}
                        testID={`unread-row-create-task-${message.id}`}
                    >
                        {existingTask ? (
                            <EmailTaskAction
                                compact
                                connectionId={linkedEmail.connectionProjectId}
                                messageIds={[linkedEmail.messageId]}
                                initialTask={existingTask}
                            />
                        ) : (
                            <TouchableOpacity
                                style={localStyles.action}
                                onPress={createEmailTask}
                                disabled={creatingTask}
                                accessibilityRole="button"
                                accessibilityLabel={translate(
                                    createTaskFailed ? "Task couldn't be created" : 'Create email task'
                                )}
                            >
                                {creatingTask ? (
                                    <ActivityIndicator size="small" color={colors.Text03} />
                                ) : (
                                    <Icon
                                        name="plus-square"
                                        size={16}
                                        color={createTaskFailed ? colors.UtilityRed200 : colors.Text03}
                                    />
                                )}
                            </TouchableOpacity>
                        )}
                    </View>
                )}
                <RowAction
                    icon={markReadFailed ? 'x' : 'double-check'}
                    label={translate(markReadFailed ? 'Could not mark as read. Try again' : 'mark as read')}
                    onPress={markRead}
                    error={markReadFailed}
                />
                <RowAction icon="message-circle" label={translate('Open chat')} onPress={openChat} />
            </View>
        </TouchableOpacity>
    )
}

// The row itself opens the message; a press on an action must not do that as well.
const stopRowPress = event => event?.stopPropagation?.()

function RowAction({ icon, label, onPress, error, busy }) {
    return (
        <TouchableOpacity
            style={[localStyles.action, busy && localStyles.actionBusy]}
            onPress={event => {
                // The row itself opens the message; an action must not do that as well.
                event?.stopPropagation?.()
                onPress()
            }}
            accessibilityLabel={label}
            accessibilityRole="button"
            disabled={busy}
        >
            <Icon name={icon} size={18} color={error ? colors.UtilityRed200 : colors.Text03} />
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingVertical: 8,
        paddingLeft: 8,
        paddingRight: 4,
        // Unread is the red edge, as on the Anna activity cards (AT-3075).
        borderLeftWidth: 3,
        borderLeftColor: colors.UtilityRed200,
        borderBottomWidth: 1,
        borderBottomColor: colors.Grey300,
    },
    leftColumn: {
        width: 48,
        alignItems: 'center',
        marginRight: 8,
    },
    avatar: {
        width: AVATAR_SIZE,
        height: AVATAR_SIZE,
    },
    avatarImage: {
        width: AVATAR_SIZE,
        height: AVATAR_SIZE,
        borderRadius: AVATAR_SIZE / 2,
    },
    emailAvatar: {
        width: AVATAR_SIZE,
        height: AVATAR_SIZE,
        borderRadius: AVATAR_SIZE / 2,
        backgroundColor: colors.Grey200,
        alignItems: 'center',
        justifyContent: 'center',
    },
    content: {
        flex: 1,
        minWidth: 0,
    },
    headerLine: {
        flexDirection: 'row',
        alignItems: 'center',
        minWidth: 0,
    },
    sender: {
        ...styles.subtitle1,
        color: colors.Text01,
        // The chat title next to it gives way first; the sender only shrinks past half the row.
        flexShrink: 0,
        maxWidth: '50%',
    },
    tag: {
        marginLeft: 8,
        paddingHorizontal: 8,
        borderRadius: 10,
        backgroundColor: colors.Grey200,
        flexShrink: 0,
    },
    // On a phone the chat title has its own line below, so the tag is what gives way when the sender and the tag
    // do not fit: it ends with "..." instead of running under the action icons (AT-3107). Desktop
    // keeps the tag whole and lets the chat title shrink, as before.
    tagMobile: {
        flexShrink: 1,
        minWidth: 0,
    },
    tagPeople: {
        backgroundColor: colors.UtilityBlue100,
    },
    tagAds: {
        backgroundColor: colors.UtilityYellow100,
    },
    tagText: {
        ...styles.caption2,
        color: colors.Text02,
    },
    tagTextPeople: {
        color: colors.Primary100,
    },
    tagTextAds: {
        color: colors.UtilityYellow300,
    },
    meta: {
        ...styles.caption2,
        color: colors.Text03,
        marginLeft: 8,
        flexShrink: 1,
    },
    // Phone widths: the name of the task, note, topic, ... on its own line between the sender and the
    // message. The header line has no room for it next to the sender and the tag.
    titleLine: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        marginTop: 2,
        minWidth: 0,
    },
    // As tall as one line of the title, so the icon stays centred on the first of two lines.
    titleIcon: {
        height: styles.subtitle2.lineHeight,
        justifyContent: 'center',
        marginRight: 6,
    },
    title: {
        ...styles.subtitle2,
        color: colors.Text01,
        flex: 1,
        minWidth: 0,
        overflowWrap: 'anywhere',
    },
    summary: {
        marginTop: 2,
    },
    summaryText: {
        ...styles.body2,
        color: colors.Text02,
    },
    failureHint: {
        alignSelf: 'flex-start',
        marginTop: 4,
    },
    failureHintText: {
        ...styles.caption2,
        color: colors.UtilityRed200,
        textDecorationLine: 'underline',
    },
    // Top-aligned with the sender line: a long message makes the row tall, and centred icons would
    // drift to the middle of it, a different place in every row.
    actions: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 8,
        flexShrink: 0,
    },
    // Phone widths (AT-3107): the icons stack in one column at the right edge. Side by side they
    // took 3 x 32px + 8px of a ~390px screen, which squeezed the sender, tag and message into a
    // narrow column and pushed the tag under the icons. Stacked they take one icon's width, and a
    // mobile row is usually as tall as three icons anyway (a 160-character preview wraps to several
    // lines). Each icon keeps its 32 x 32 touch area.
    actionsMobile: {
        flexDirection: 'column',
        marginLeft: 4,
    },
    time: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 4,
        textAlign: 'center',
    },
    action: {
        width: 32,
        height: 32,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 4,
    },
    actionBusy: {
        opacity: 0.4,
    },
})
