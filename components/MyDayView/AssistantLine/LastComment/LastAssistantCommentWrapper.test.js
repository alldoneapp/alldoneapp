/**
 * @jest-environment jsdom
 */

// AT-3309 follow-up: clicking the "Last comment" card opens the chat popup for exactly the chat
// whose unread state the card shows. The popup reads `projectChatNotifications[projectId][objectId]`
// to open at the first unread message (useOpeningUnreadBoundary), so the card has to hand it the
// same project, chat and type it watches. The whole click path is covered in the browser by
// browser-tests/at3309-last-comment.
import React from 'react'
import { TouchableOpacity } from 'react-native'
import renderer, { act } from 'react-test-renderer'

import LastAssistantCommentWrapper from './LastAssistantCommentWrapper'

const mockDispatch = jest.fn()
const mockState = { openModals: {}, assistantEnabled: false, isQuillTagEditorOpen: false }

jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
    useDispatch: () => mockDispatch,
}))
jest.mock('../../../../redux/actions', () => ({
    showFloatPopup: () => ({ type: 'show float popup' }),
    hideFloatPopup: () => ({ type: 'hide float popup' }),
}))
jest.mock('../../../../utils/backends/Chats/chatsComments', () => ({ createObjectMessage: jest.fn() }))
jest.mock('../../../../utils/HelperFunctions', () => ({ popoverToTop: jest.fn(), popoverToTopContainerStyle: {} }))
jest.mock('../../../Feeds/Utils/HelperFunctions', () => ({ STAYWARD_COMMENT: 'STAYWARD' }))
jest.mock('../../../Feeds/CommentsTextInput/textInputHelper', () => ({
    RECORD_SCREEN_MODAL_ID: 'record-screen',
    RECORD_VIDEO_MODAL_ID: 'record-video',
}))
jest.mock('../../../ModalsManager/modalsManager', () => ({
    BOT_OPTION_MODAL_ID: 'bot-option',
    BOT_WARNING_MODAL_ID: 'bot-warning',
    MENTION_MODAL_ID: 'mention',
    RUN_OUT_OF_GOLD_MODAL_ID: 'gold',
}))
jest.mock('../../../../functions/Utils/parseTextUtils', () => ({
    cleanTextMetaData: text => text,
    removeFormatTagsFromText: text => text,
    stripMarkdownForPreview: text => text,
}))
jest.mock('./LastAssistantComment', () => {
    const React = require('react')
    const { TouchableOpacity } = require('react-native')
    return ({ onPress }) => <TouchableOpacity testID="last-comment-card" onPress={onPress} />
})
jest.mock('../../../UIComponents/ModalShell/AppPopover', () => {
    const React = require('react')
    return ({ content, children, isOpen }) => (
        <>
            {children}
            {isOpen ? content : null}
        </>
    )
})
jest.mock('../../../UIComponents/FloatModals/RichCommentModal/RichCommentModal', () => {
    const React = require('react')
    const { View } = require('react-native')
    return props => <View testID="rich-comment-modal" {...props} />
})

const renderCard = props =>
    renderer.create(
        <LastAssistantCommentWrapper
            projectId="project-1"
            objectId="task-1"
            objectType="tasks"
            objectName="Task"
            assistantId="assistant-1"
            commentText="Newest unread comment"
            isNew={true}
            unreadComments={4}
            isFollowedNotification={true}
            setAModalIsOpen={jest.fn()}
            {...props}
        />
    )

const popupOf = tree => tree.root.findAll(node => node.props.testID === 'rich-comment-modal' && node.type !== 'View')

describe('LastAssistantCommentWrapper (Last comment card → chat popup)', () => {
    beforeEach(() => jest.clearAllMocks())

    it('opens the popup on click for the chat the unread card shows', () => {
        const setAModalIsOpen = jest.fn()
        let tree
        act(() => {
            tree = renderCard({ setAModalIsOpen })
        })
        expect(popupOf(tree)).toHaveLength(0)

        act(() => {
            tree.root.findByType(TouchableOpacity).props.onPress()
        })

        const [popup] = popupOf(tree)
        expect(popup.props).toEqual(
            expect.objectContaining({
                projectId: 'project-1',
                objectId: 'task-1',
                objectType: 'tasks',
                openedFromUnreadComment: true,
            })
        )
        // Freezes the card's pointers while the popup clears the unread state.
        expect(setAModalIsOpen).toHaveBeenCalledWith(true)
        expect(mockDispatch).toHaveBeenCalledWith({ type: 'show float popup' })
    })

    it('opens the read card the same way, without the unread flag', () => {
        let tree
        act(() => {
            tree = renderCard({ isNew: false, unreadComments: 0 })
        })
        act(() => {
            tree.root.findByType(TouchableOpacity).props.onPress()
        })
        const [popup] = popupOf(tree)
        expect(popup.props).toEqual(
            expect.objectContaining({ projectId: 'project-1', objectId: 'task-1', openedFromUnreadComment: false })
        )
    })
})
