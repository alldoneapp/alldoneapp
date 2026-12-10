/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import TaskChatPopup from './TaskChatPopup'
import { createObjectMessage, getParentObjectData } from '../../../../utils/backends/Chats/chatsComments'
import { pushEscapeHandler } from '../../../../utils/escapeStack'

// AT-3244: the task's comment popup opened from a notification, without a comment button.

let mockState
const mockPopupLock = { acquire: jest.fn(), release: jest.fn() }

jest.mock('../../../../redux/store', () => ({ __esModule: true, default: { getState: () => mockState } }))
jest.mock('../../ModalShell/AppPopover', () => {
    const React = require('react')
    return ({ children, content, isOpen, onClickOutside }) => (
        <React.Fragment>
            {children}
            {isOpen ? content : null}
            <outside onClickOutside={onClickOutside} />
        </React.Fragment>
    )
})
jest.mock('./RichCommentModal', () => 'RichCommentModal')
jest.mock('../../../Feeds/Utils/HelperFunctions', () => ({ STAYWARD_COMMENT: 'STAYWARD_COMMENT' }))
jest.mock('../../../../utils/HelperFunctions', () => ({ popoverToTop: jest.fn(), popoverToTopContainerStyle: {} }))
jest.mock('../../../Feeds/CommentsTextInput/textInputHelper', () => ({
    RECORD_SCREEN_MODAL_ID: 'record-screen',
    RECORD_VIDEO_MODAL_ID: 'record-video',
}))
jest.mock('../../../ModalsManager/modalsManager', () => ({
    BOT_OPTION_MODAL_ID: 'bot-option',
    BOT_WARNING_MODAL_ID: 'bot-warning',
    MENTION_MODAL_ID: 'mention',
    RUN_OUT_OF_GOLD_MODAL_ID: 'run-out-of-gold',
}))
jest.mock('../../../../hooks/useFloatPopupLock', () => ({ __esModule: true, default: () => mockPopupLock }))
jest.mock('../../../../utils/backends/Chats/chatsComments', () => ({
    createObjectMessage: jest.fn(async () => {}),
    getParentObjectData: jest.fn(),
}))
jest.mock('../../../../utils/escapeStack', () => ({ pushEscapeHandler: jest.fn(() => () => {}) }))

const TASK = { name: 'Assistant-Taskkarten', userId: 'karsten', assistantId: 'cto', isAssistantEnabled: true }

const renderPopup = (props = {}) => {
    let tree
    act(() => {
        tree = renderer.create(<TaskChatPopup projectId="p1" taskId="t1" onClose={jest.fn()} {...props} />)
    })
    return tree
}
const modalOf = tree => tree.root.findByType('RichCommentModal')

describe('TaskChatPopup', () => {
    beforeEach(() => {
        jest.useFakeTimers()
        jest.clearAllMocks()
        mockState = { openModals: {}, isQuillTagEditorOpen: false }
        getParentObjectData.mockResolvedValue({ object: TASK })
    })
    afterEach(() => jest.useRealTimers())

    it("shows the task's chat in the comment popup with its assistant once the task is loaded", async () => {
        const onOpenChat = jest.fn()
        const tree = renderPopup({ onOpenChat })
        expect(modalOf(tree).props).toMatchObject({
            projectId: 'p1',
            objectType: 'tasks',
            objectId: 't1',
            showBotButton: true,
            // On a phone the keyboard must not cover the question the user came to read.
            openedFromUnreadComment: true,
            onOpenChat,
        })
        await act(async () => {})
        expect(getParentObjectData).toHaveBeenCalledWith('p1', 't1', 'tasks')
        expect(modalOf(tree).props).toMatchObject({
            externalAssistantId: 'cto',
            userGettingKarmaId: 'karsten',
            objectName: 'Assistant-Taskkarten',
            initialObject: { ...TASK, id: 't1' },
        })
        expect(mockPopupLock.acquire).toHaveBeenCalledTimes(1)
    })

    it('posts the answer to the task chat, as the comment bubble of a task row does', async () => {
        const tree = renderPopup()
        await act(async () =>
            modalOf(tree).props.processDone('Yes, cover the mobile popup too', [], false, false, true)
        )
        expect(createObjectMessage).toHaveBeenCalledWith(
            'p1',
            't1',
            'Yes, cover the mobile popup too',
            'tasks',
            'STAYWARD_COMMENT',
            null,
            null,
            false,
            true
        )
    })

    it('closes on a click outside or Escape, once, and releases the popup lock', () => {
        const onClose = jest.fn()
        const tree = renderPopup({ onClose })
        act(() => tree.root.findByType('outside').props.onClickOutside())
        act(() => jest.runAllTimers())
        expect(onClose).toHaveBeenCalledTimes(1)

        const escape = pushEscapeHandler.mock.calls[0][0]
        act(() => escape())
        act(() => jest.runAllTimers())
        expect(onClose).toHaveBeenCalledTimes(1)

        act(() => tree.unmount())
        expect(mockPopupLock.release).toHaveBeenCalled()
    })

    it('stays open while a picker inside it (mentions, recorder, …) owns the click', () => {
        const onClose = jest.fn()
        const tree = renderPopup({ onClose })
        mockState = { openModals: { mention: true }, isQuillTagEditorOpen: false }
        act(() => modalOf(tree).props.closeModal())
        act(() => jest.runAllTimers())
        expect(onClose).not.toHaveBeenCalled()

        mockState = { openModals: {}, isQuillTagEditorOpen: false }
        const escape = pushEscapeHandler.mock.calls[0][0]
        act(() => escape())
        act(() => jest.runAllTimers())
        expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('still opens when the task cannot be read (the popup loads the chat itself)', async () => {
        getParentObjectData.mockRejectedValueOnce(new Error('offline'))
        const tree = renderPopup()
        await act(async () => {})
        expect(modalOf(tree).props.externalAssistantId).toBeUndefined()
        expect(modalOf(tree).props.objectId).toBe('t1')
    })

    // AT-3252: an Anna activity card about a chat topic (e.g. the Daily Briefing) opens this popup.
    it("shows a chat topic's chat, named by its title, and posts the answer to the topic", async () => {
        getParentObjectData.mockResolvedValue({
            object: { title: 'Daily Briefing (10. Dezember 2026)', assistantId: 'anna', creatorId: 'karsten' },
        })
        const tree = renderPopup({ taskId: undefined, objectType: 'topics', objectId: 'DailyBriefing_u1_2026-12-10' })
        await act(async () => {})
        expect(getParentObjectData).toHaveBeenCalledWith('p1', 'DailyBriefing_u1_2026-12-10', 'topics')
        expect(modalOf(tree).props).toMatchObject({
            projectId: 'p1',
            objectType: 'topics',
            objectId: 'DailyBriefing_u1_2026-12-10',
            objectName: 'Daily Briefing (10. Dezember 2026)',
            externalAssistantId: 'anna',
        })
        // A topic has no karma receiver, as in the assistant line's topic popup.
        expect(modalOf(tree).props.userGettingKarmaId).toBeUndefined()

        await act(async () => modalOf(tree).props.processDone('Mehr zu JTL bitte', [], false, false, true))
        expect(createObjectMessage).toHaveBeenCalledWith(
            'p1',
            'DailyBriefing_u1_2026-12-10',
            'Mehr zu JTL bitte',
            'topics',
            'STAYWARD_COMMENT',
            null,
            null,
            false,
            true
        )
    })
})
