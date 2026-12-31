import React, { useMemo } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'
import moment from 'moment'

import { translate } from '../../i18n/TranslationService'
import { dismissAllPopups } from '../../utils/HelperFunctions'
import useGetUserPresentationData from '../ContactsView/Utils/useGetUserPresentationData'
import { exitsOpenModals } from '../ModalsManager/modalsManager'
import FlatObjectRow, { FlatAvatarPlaceholder } from '../TaskListView/FlatObjectRow'
import FlatText from '../TaskListView/FlatText'
import { FLAT_AVATAR_SIZE, flatListStyles } from '../TaskListView/flatList'
import { getFlatDayText } from '../TaskListView/Header/flatDateText'
import { useTaskHierarchyBackground } from '../TaskListView/TaskHierarchy'
import { getTimeFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'
import ProjectMoveIndicator from '../UIComponents/ProjectMoveIndicator'
import { getChatItemBackgroundColor } from './chatItemBackground'
import ChatUnreadEmailsSource from './ChatUnreadEmailsSource'
import { onOpenChat } from './Utils/ChatHelper'
import { getUnreadCommentIds } from './Utils/unreadChatFilter'
import {
    CHAT_LAST_COMMENT_PREVIEW_CHARACTER_LIMIT,
    shrinkTagText,
    stripMarkdownForPreview,
} from '../../functions/Utils/parseTextUtils'

/** "Anna: See you at six", or "You: …" for the signed-in user's own message. */
export const getChatPreviewText = ({ comment, isOwn, ownerName }) => {
    const text = shrinkTagText(stripMarkdownForPreview(comment), CHAT_LAST_COMMENT_PREVIEW_CHARACTER_LIMIT)
    if (!text) return ''
    const name = isOwn ? translate('You') : ownerName
    return name ? `${name}: ${text}` : text
}

/**
 * AT-3448: a chat in the list. The avatar is whoever wrote last, the second line is that message,
 * and a dot after the title means unread: blue for messages the user follows, grey for the others.
 * The unread messages themselves are read and archived in Chats > Unread.
 */
export default function ChatListRow({ chat, project, openEditModal }) {
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const showFloatPopup = useSelector(state => state.showFloatPopup)
    const chatNotifications = useSelector(state => state.projectChatNotifications[project.id]?.[chat.id])
    const unreadCommentIds = useMemo(() => getUnreadCommentIds(chatNotifications), [chatNotifications])
    const unread =
        chatNotifications?.totalFollowed > 0 ? true : chatNotifications?.totalUnfollowed > 0 ? 'quiet' : false

    const { lastComment, lastCommentOwnerId } = chat.commentsData || {}
    const avatarUserId = lastCommentOwnerId || chat.members[chat.members.length - 1]
    const avatarUser = useGetUserPresentationData(avatarUserId)

    const isSticky = chat.stickyData.days > 0
    const backgroundColor = getChatItemBackgroundColor(chat.hasStar, false, useTaskHierarchyBackground())
    const preview = getChatPreviewText({
        comment: lastComment,
        isOwn: !!lastCommentOwnerId && lastCommentOwnerId === loggedUserId,
        ownerName: avatarUser?.displayName,
    })

    const onOpenEditModal = () => {
        if (showFloatPopup === 0 && openEditModal && !exitsOpenModals()) {
            openEditModal()
        } else {
            dismissAllPopups(true, true, true)
        }
    }

    return (
        <View style={{ backgroundColor }}>
            <ProjectMoveIndicator object={chat} />
            {unreadCommentIds.length > 0 && (
                <ChatUnreadEmailsSource projectId={project.id} chat={chat} unreadCommentIds={unreadCommentIds} />
            )}
            <FlatObjectRow
                testID="flat-chat-row"
                wide
                leading={
                    avatarUser?.photoURL ? (
                        <Image source={{ uri: avatarUser.photoURL }} style={localStyles.avatar} />
                    ) : (
                        <FlatAvatarPlaceholder id={`chat_${project.id}_${chat.id}`} />
                    )
                }
                title={
                    <FlatText style={flatListStyles.title} projectId={project.id} bgColor={backgroundColor}>
                        {chat.title}
                    </FlatText>
                }
                unread={unread}
                info={
                    !!preview && (
                        <FlatText
                            style={flatListStyles.secondLine}
                            projectId={project.id}
                            bgColor={backgroundColor}
                            inFeedComment
                        >
                            {preview}
                        </FlatText>
                    )
                }
                right={
                    isSticky
                        ? getFlatDayText(chat.lastEditionDate)
                        : moment(chat.lastEditionDate).format(getTimeFormat())
                }
                onPress={() => onOpenChat(project.id, chat)}
                onLeadingPress={onOpenEditModal}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    avatar: {
        width: FLAT_AVATAR_SIZE,
        height: FLAT_AVATAR_SIZE,
        borderRadius: FLAT_AVATAR_SIZE / 2,
    },
})
