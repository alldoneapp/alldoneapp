/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import RichCommentModal, { COMMENT_POPUP_COMMENTS_LIMIT } from './RichCommentModal'
import useGetMessages from '../../../../hooks/Chats/useGetMessages'

// AT-3248: the comment popup reads like every chat. The thread runs oldest first with the newest
// comment right above the composer, the composer and the footer links stay at the bottom, and the
// thread is the part that scrolls, anchored at its bottom with the chat's own rule.

let mockMessages
const mockAutoScroll = {
    handleScrollPosition: jest.fn(),
    handleContentSizeChange: jest.fn(),
    handleViewportLayout: jest.fn(),
    pinToBottom: jest.fn(),
}
const mockState = {
    isMiddleScreen: false,
    smallScreenNavigation: false,
    loggedUser: { uid: 'karsten', gold: 100, isAnonymous: false },
    projectChatNotifications: { p1: {} },
    openModals: {},
    isQuillTagEditorOpen: false,
    assistantEnabled: false,
    showNotificationAboutTheBotBehavior: false,
    selectedNavItem: '',
}

jest.mock('../../../../hooks/useMarkObjectUpdatesRead', () => ({ __esModule: true, default: jest.fn() }))
jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
    useDispatch: () => jest.fn(),
}))
jest.mock('../../../../hooks/Chats/useGetMessages', () => jest.fn(() => mockMessages))
jest.mock('../../../../hooks/Chats/useChatAutoScroll', () => jest.fn(() => mockAutoScroll))
jest.mock('../../../UIControls/CustomScrollView', () => {
    const React = require('react')
    return React.forwardRef((props, ref) => <thread-scroll {...props} />)
})
jest.mock('./EditForm', () => {
    const React = require('react')
    return React.forwardRef((props, ref) => <edit-form {...props} />)
})
jest.mock('./CommentsList', () => 'CommentsList')
jest.mock('./CloseButton', () => 'CloseButton')
jest.mock('./CommentPopupObjectHeader', () => 'CommentPopupObjectHeader')
jest.mock('./CommentPopupFooter', () => 'CommentPopupFooter')
jest.mock('./BotMessagePlaceholder', () => 'BotMessagePlaceholder')
jest.mock(
    './RichCommentDismissSurface',
    () =>
        ({ children }) =>
            children
)
jest.mock(
    './DeferredCommentComposer',
    () =>
        ({ children }) =>
            children
)
jest.mock(
    '../../../Feeds/CommentsTextInput/AttachmentDropZone',
    () =>
        ({ children }) =>
            children
)
jest.mock('../AttachmentsSelectorModal', () => 'AttachmentsSelectorModal')
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../../utils/HelperFunctions', () => ({ applyPopoverWidthV2: () => ({}) }))
let mockWindowSize = [1280, 800]
jest.mock('../../../../utils/useWindowSize', () => () => mockWindowSize)
jest.mock('../../../Feeds/CommentsTextInput/textInputHelper', () => ({
    insertAttachmentInsideEditor: jest.fn(),
    RECORD_SCREEN_MODAL_ID: 'record-screen',
    RECORD_VIDEO_MODAL_ID: 'record-video',
}))
jest.mock('../../../Feeds/Utils/HelperFunctions', () => ({
    updateNewAttachmentsData: jest.fn(async (projectId, text) => text),
}))
jest.mock('../../../NotesView/NotesDV/EditorView/NotesEditorView', () => ({ exportRef: null }))
jest.mock('../../../ModalsManager/modalsManager', () => ({
    BOT_OPTION_MODAL_ID: 'bot-option',
    BOT_WARNING_MODAL_ID: 'bot-warning',
    COMMENT_MODAL_ID: 'comment',
    MENTION_MODAL_ID: 'mention',
    RUN_OUT_OF_GOLD_MODAL_ID: 'run-out-of-gold',
    removeModal: jest.fn(),
    storeModal: jest.fn(),
}))
jest.mock('../../../../utils/TabNavigationConstants', () => ({ DV_TAB_NOTE_EDITOR: 'note-editor' }))
jest.mock('../../../../URLSystem/URLTrigger', () => ({ processUrl: jest.fn() }))
jest.mock('../../../../utils/NavigationService', () => ({}))
jest.mock('../../../Premium/PremiumHelper', () => ({ checkIsLimitedByTraffic: () => false }))
jest.mock('../../../../redux/actions', () => ({
    setActiveChatData: () => ({ type: 'x' }),
    setAssistantEnabled: () => ({ type: 'x' }),
}))
jest.mock('../../../../utils/assistantHelper', () => ({ CHAT_INPUT_LIMIT_IN_CHARACTERS: 1000 }))
jest.mock('../../../AdminPanel/Assistants/assistantsHelper', () => ({
    getAssistant: id => (id === 'anna' ? { uid: 'anna' } : null),
}))
jest.mock('../../../../utils/LinkingHelper', () => ({ getDvChatTabLink: () => '/chat' }))
jest.mock('../../../../utils/backends/Chats/chatsComments', () => ({
    getChatCommentsWithLinkedEmails: jest.fn(async () => []),
    markChatMessagesAsRead: jest.fn(),
    getParentObjectData: jest.fn(async () => ({ object: { isAssistantEnabled: true } })),
}))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../../ChatsView/ChatDV/linkedEmailActions', () => ({
    archiveAndMarkReadLinkedEmails: jest.fn(),
    getLinkedEmailsFromMessages: () => [],
}))
jest.mock('../../../../utils/SharedHelper', () => ({ accessGranted: () => true }))
jest.mock('../../../ChatsView/ChatDV/useNewEmailCommentIds', () => () => new Set())
jest.mock('../../../../utils/commentDraftStore', () => ({
    readCommentDraft: () => null,
    saveCommentDraft: () => true,
    clearCommentDraft: jest.fn(),
}))
jest.mock('../../../MyDayView/AssistantLine/assistantLinePendingSend', () => ({
    useAssistantLinePendingSendForChat: () => null,
}))
jest.mock('../../../ChatsView/Utils/botSpinnerTrigger', () => ({ subscribeBotSpinnerWaitEnd: () => () => {} }))
jest.mock('../../../../utils/modalSafeArea', () => ({ getSafeAreaModalMaxHeight: () => 700 }))
jest.mock('../../../ChatsView/Utils/ChatHelper', () => ({ getTimestampInMilliseconds: value => value }))

const message = (id, created, creatorId = 'karsten', commentText = `comment ${id}`) => ({
    id,
    created,
    lastChangeDate: created,
    creatorId,
    commentText,
})

const setMessages = list => {
    mockMessages = list
    mockMessages.loaded = true
}

const renderModal = async (props = {}) => {
    let tree
    await act(async () => {
        tree = renderer.create(
            <RichCommentModal
                projectId="p1"
                objectType="tasks"
                objectId="t1"
                closeModal={jest.fn()}
                processDone={jest.fn(async () => {})}
                showBotButton={true}
                {...props}
            />
        )
    })
    return tree
}

// The popup's three stacked parts, in the order they appear on screen.
const sectionsOf = tree => {
    const popup = tree.root.find(node => node.props?.testID === 'comment-popup' && typeof node.type !== 'string')
    const ids = []
    const visit = node => {
        if (typeof node === 'string' || !node) return
        if (node.props?.testID === 'comment-popup-header') ids.push('header')
        else if (node.type === 'thread-scroll') ids.push('thread')
        else if (node.props?.testID === 'comment-popup-composer') ids.push('composer')
        else node.children.forEach(visit)
    }
    popup.children.forEach(visit)
    return ids
}

describe('RichCommentModal chat order (AT-3248)', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        setMessages([message('older', 1000), message('middle', 2000), message('newest', 3000)])
    })

    it('loads the newest five comments', async () => {
        await renderModal()
        expect(COMMENT_POPUP_COMMENTS_LIMIT).toBe(5)
        expect(useGetMessages).toHaveBeenCalledWith(true, true, 'p1', 't1', 'tasks', 5)
    })

    it('shows the header on top, then the thread, then the composer at the bottom', async () => {
        const tree = await renderModal()
        expect(sectionsOf(tree)).toEqual(['header', 'thread', 'composer'])
    })

    it('lists the comments oldest first, so the newest sits right above the composer', async () => {
        const tree = await renderModal()
        const list = tree.root.findByType('CommentsList')
        expect(list.props.comments.map(comment => comment.id)).toEqual(['older', 'middle', 'newest'])
        // The list lives inside the scrolling thread, not above the header or below the input.
        expect(tree.root.findByType('thread-scroll').findByType('CommentsList')).toBe(list)
    })

    it('keeps the composer and the footer links together below the thread', async () => {
        const tree = await renderModal({ onOpenAllChats: jest.fn() })
        const composer = tree.root.find(
            node => node.props?.testID === 'comment-popup-composer' && typeof node.type !== 'string'
        )
        const parts = composer.findAll(node => node.type === 'edit-form' || node.type === 'CommentPopupFooter')
        expect(parts.map(node => node.type)).toEqual(['edit-form', 'CommentPopupFooter'])
        expect(composer.findByType('CommentPopupFooter').props.onOpenAllChats).toEqual(expect.any(Function))
    })

    it('wires the thread to the chat auto-scroll so it opens on and follows the newest comment', async () => {
        const tree = await renderModal()
        const thread = tree.root.findByType('thread-scroll')
        const useChatAutoScroll = require('../../../../hooks/Chats/useChatAutoScroll')
        expect(useChatAutoScroll).toHaveBeenCalledWith(
            expect.objectContaining({ newestMessageSignal: expect.stringContaining('newest:') })
        )
        expect(thread.props.scrollOnLayout).toBe(mockAutoScroll.handleViewportLayout)

        act(() => thread.props.onContentSizeChange(300, 420))
        expect(mockAutoScroll.handleContentSizeChange).toHaveBeenCalledWith(300, 420)

        act(() =>
            thread.props.onScroll({
                nativeEvent: {
                    contentOffset: { y: 10 },
                    contentSize: { height: 420 },
                    layoutMeasurement: { height: 200 },
                },
            })
        )
        expect(mockAutoScroll.handleScrollPosition).toHaveBeenCalledWith({
            scrollY: 10,
            contentHeight: 420,
            viewportHeight: 200,
        })
    })

    it('jumps back to the newest comment when the user sends', async () => {
        const processDone = jest.fn(async () => {})
        const tree = await renderModal({ processDone })
        await act(async () => {
            await tree.root.findByType('edit-form').props.onSuccess({
                comment: 'Hallo',
                mentions: [],
                privacy: [0],
                hasKarma: false,
            })
        })
        expect(mockAutoScroll.pinToBottom).toHaveBeenCalledWith({ animated: true })
        expect(processDone).toHaveBeenCalledWith('Hallo', [], [0], false, true)
    })

    it("shows the assistant's waiting placeholder after the newest comment, inside the thread", async () => {
        const tree = await renderModal()
        await act(async () => {
            await tree.root
                .findByType('edit-form')
                .props.onSuccess({ comment: 'Frage', mentions: [], privacy: [0], hasKarma: false })
        })
        const thread = tree.root.findByType('thread-scroll')
        const order = thread.findAll(node => node.type === 'CommentsList' || node.type === 'BotMessagePlaceholder')
        expect(order.map(node => node.type)).toEqual(['CommentsList', 'BotMessagePlaceholder'])
    })

    it('shows the empty state inside the thread when there are no comments yet', async () => {
        setMessages([])
        const tree = await renderModal()
        const thread = tree.root.findByType('thread-scroll')
        expect(thread.findAll(node => node.props?.children === 'No comments yet').length).toBeGreaterThan(0)
        expect(sectionsOf(tree)).toEqual(['header', 'thread', 'composer'])
    })
})

// AT-3309: opened from an unread comment, the popup opens at the first unread comment.
describe('RichCommentModal opening at the first unread comment (AT-3309)', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        setMessages([
            message('read', 1000),
            message('first-unread', 2000),
            message('second-unread', 3000),
            message('third-unread', 4000),
        ])
    })
    afterEach(() => {
        mockState.projectChatNotifications = { p1: {} }
    })

    const unread = ids => ({
        p1: {
            t1: { followedCommentIds: ids, unfollowedCommentIds: [], totalFollowed: ids.length, totalUnfollowed: 0 },
        },
    })

    it('anchors the thread at the first unread comment and puts the divider above it', async () => {
        mockState.projectChatNotifications = unread(['third-unread', 'first-unread', 'second-unread'])
        const tree = await renderModal()
        const useChatAutoScroll = require('../../../../hooks/Chats/useChatAutoScroll')
        const { unreadAnchor } = useChatAutoScroll.mock.calls[useChatAutoScroll.mock.calls.length - 1][0]
        expect(unreadAnchor).toEqual(expect.objectContaining({ id: 'first-unread', pending: false }))
        const list = tree.root.findByType('CommentsList')
        expect(list.props.firstUnreadId).toBe('first-unread')
        expect(list.props.unreadDividerRef).toBe(unreadAnchor.ref)
    })

    it('loads every unread comment and the one before instead of only the newest five', async () => {
        const ids = Array.from({ length: 8 }, (_, index) => `u${index}`)
        mockState.projectChatNotifications = unread(ids)
        await renderModal()
        expect(useGetMessages).toHaveBeenCalledWith(true, true, 'p1', 't1', 'tasks', 9)
    })

    it('keeps the first unread comment after opening has marked the chat read', async () => {
        mockState.projectChatNotifications = unread(['first-unread', 'second-unread'])
        const tree = await renderModal()
        mockState.projectChatNotifications = { p1: {} }
        await act(async () => {
            tree.update(
                <RichCommentModal
                    projectId="p1"
                    objectType="tasks"
                    objectId="t1"
                    closeModal={jest.fn()}
                    processDone={jest.fn(async () => {})}
                    showBotButton={true}
                />
            )
        })
        expect(tree.root.findByType('CommentsList').props.firstUnreadId).toBe('first-unread')
    })

    it('opens without an anchor when nothing is unread, as before', async () => {
        const tree = await renderModal()
        const useChatAutoScroll = require('../../../../hooks/Chats/useChatAutoScroll')
        const { unreadAnchor } = useChatAutoScroll.mock.calls[useChatAutoScroll.mock.calls.length - 1][0]
        expect(unreadAnchor).toEqual(expect.objectContaining({ id: null, pending: false }))
        expect(tree.root.findByType('CommentsList').props.firstUnreadId).toBeNull()
        expect(useGetMessages).toHaveBeenCalledWith(true, true, 'p1', 't1', 'tasks', 5)
    })
})

describe('RichCommentModal project row (AT-3352)', () => {
    const { ModalShellContext } = require('../../ModalShell/ModalShellContext')
    afterEach(() => {
        mockWindowSize = [1280, 800]
    })

    const renderInSheet = async ([width, height], props = {}) => {
        mockWindowSize = [width, height]
        let tree
        await act(async () => {
            tree = renderer.create(
                <ModalShellContext.Provider
                    value={{ presentation: 'sheet', contentMaxHeight: height - 60, sheetWidth: width }}
                >
                    <RichCommentModal
                        projectId="p1"
                        objectType="tasks"
                        objectId="t1"
                        closeModal={jest.fn()}
                        processDone={jest.fn(async () => {})}
                        {...props}
                    />
                </ModalShellContext.Provider>
            )
        })
        return tree
    }
    const isInline = tree => tree.root.findByType('CommentPopupObjectHeader').props.inline

    it.each([
        ['a phone', [390, 844]],
        ["the Duo's inner display upright", [669, 951]],
        // The keyboard makes the window wider than high; the header must not jump back.
        ["the Duo's inner display upright, keyboard up", [669, 585]],
    ])('puts the project on its own row on %s, with close and maximize on it', async (_, size) => {
        for (const objectType of ['tasks', 'topics']) {
            const tree = await renderInSheet(size, { objectType })
            expect(isInline(tree)).toBe(false)
            expect(tree.root.findByType('CloseButton').props.top).toBe(0)
        }
    })

    it('keeps the project beside the object on a wide sheet', async () => {
        const tree = await renderInSheet([951, 669])
        expect(isInline(tree)).toBe(true)
        expect(tree.root.findByType('CloseButton').props.top).toBe(6)
    })
})
