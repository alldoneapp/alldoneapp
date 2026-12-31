/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import ChatBoard from './ChatBoard'
import { buildBotSpinnerTrigger, endBotSpinnerWait } from '../Utils/botSpinnerTrigger'
import { buildAssistantEnabledScope } from '../Utils/assistantEnabledScope'
import { CHAT_FULLSCREEN_COOLDOWN_MS } from '../Utils/chatScrollFullscreen'
import { markChatMessagesAsRead } from '../../../utils/backends/Chats/chatsComments'
import {
    ASSISTANT_REPLY_HANDOFF_MS,
    beginAssistantLineSend,
    markAssistantLineSendCreated,
    resetAssistantLinePendingSends,
    resolveAssistantLineSendForChat,
} from '../../MyDayView/AssistantLine/assistantLinePendingSend'

const PROJECT_ID = 'project-1'
const TASK_CHAT_ID = 'task-1'

const mockDispatch = jest.fn()
let mockState = {}
let mockMessages = []
let mockAccessGranted = false

jest.mock('react-redux', () => ({
    shallowEqual: jest.fn(),
    useDispatch: () => mockDispatch,
    useSelector: selector => selector(mockState),
}))

// `redux/actions` pulls the whole Firestore backend in, which cannot be loaded under Jest.
// The action shapes below mirror the real creators (which are covered in
// components/ChatsView/Utils/botSpinnerTrigger.test.js).
jest.mock('../../../redux/actions', () => ({
    setActiveChatData: (projectId, chatId, chatType) => ({ type: 'Set active chat data', projectId, chatId, chatType }),
    setActiveChatMessageId: activeChatMessageId => ({ type: 'Set active chat message id', activeChatMessageId }),
    setAssistantEnabled: (assistantEnabled, scope = null) => ({
        type: 'Set assistant enabled',
        assistantEnabled,
        assistantEnabledScope: assistantEnabled ? scope : null,
    }),
    setChatPagesAmount: chatPagesAmount => ({ type: 'Set chat pages amount', chatPagesAmount }),
    setTriggerBotSpinner: triggerBotSpinner => ({
        type: 'Set trigger bot spinner',
        triggerBotSpinner:
            triggerBotSpinner && typeof triggerBotSpinner === 'object' && triggerBotSpinner.chatId
                ? triggerBotSpinner
                : null,
    }),
}))
// `endBotSpinnerWait` reads the store to clear a trigger nobody has consumed yet.
jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => mockState, dispatch: action => mockDispatch(action) },
}))
jest.mock('../../../URLSystem/Tasks/URLsTasks', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../URLSystem/Chats/URLsChats', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../URLSystem/People/URLsPeople', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../URLSystem/Goals/URLsGoals', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../URLSystem/Notes/URLsNotes', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../URLSystem/Skills/URLsSkills', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../URLSystem/Assistants/URLsAssistants', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../Utils/ChatHelper', () => ({
    LIMIT_SHOW_EARLIER: 25,
    getTimestampInMilliseconds: timestamp => timestamp || null,
}))
jest.mock('../../../hooks/Chats/useGetMessages', () => () => mockMessages)
jest.mock('../../../utils/BackendBridge', () => ({
    getFirebaseTimestampDirectly: () => new Promise(() => {}),
}))
jest.mock('../../../utils/SharedHelper', () => ({ accessGranted: () => mockAccessGranted }))
jest.mock('../../AdminPanel/Assistants/assistantsHelper', () => ({
    getAssistant: creatorId => (creatorId === 'assistant-1' ? { id: creatorId } : null),
}))
jest.mock('../../../utils/backends/Chats/chatsComments', () => ({
    getChatCommentsWithLinkedEmails: jest.fn(),
    markChatMessagesAsRead: jest.fn(),
}))
jest.mock('../../../utils/backends/EmailLine/emailLineBackend', () => ({ performEmailLineAction: jest.fn() }))
jest.mock('../../../utils/backends/Chats/markChatCommentsAsRead', () => ({
    markAlldoneChatsReadForLinkedEmails: jest.fn(),
    markChatCommentsAsReadByMessageIds: jest.fn(),
}))
jest.mock('./useNewEmailCommentIds', () => () => new Set())
jest.mock('./PagesAmountSubscriptionContainer', () => () => null)
// The ghosts animate off an async AccessibilityInfo read, whose resolution lands outside act();
// they have their own coverage (AT-2382) and are not what these tests are about.
jest.mock('./MessagesSkeleton', () => () => null)
// AT-2439 - reaching the real `onMessageSent` is the point of the "sending re-arms the pin" test,
// so the mock has to surface the prop rather than render nothing.
let mockChatInputMounts = 0
jest.mock('./EditorView/ChatInput', () => {
    const React = require('react')
    const { View } = require('react-native')
    return props => {
        // AT-3328: the composer must stay mounted (focus, caret, draft) through layout switches.
        React.useEffect(() => {
            mockChatInputMounts++
        }, [])
        return React.createElement(View, { testID: 'chat-input', onMessageSent: props.onMessageSent })
    }
})
// AT-3328: the composer focus controller is real DOM (covered in noteEditingFocus.test.js); here
// its signals are fired by hand to pin what ChatBoard does with them.
let mockInputFocus = null
jest.mock('./useChatInputFocus', () => args => {
    mockInputFocus = args
})
jest.mock('./EditorView/MessageItem', () => () => null)
const mockScrollToEnd = jest.fn()
const mockScrollTo = jest.fn()
// AT-3328: the scroller's DOM node, for the focus switch's re-anchoring. Null unless a test sets it.
let mockScrollNode = null
jest.mock('../../UIControls/CustomScrollView', () => {
    const React = require('react')
    const { View } = require('react-native')
    return React.forwardRef((props, ref) => {
        React.useImperativeHandle(ref, () => ({
            scrollToEnd: mockScrollToEnd,
            scrollTo: mockScrollTo,
            getScrollableNode: () => mockScrollNode,
        }))
        return React.createElement(
            View,
            {
                testID: 'chat-scroll-view',
                showIndicator: props.showIndicator,
                onScroll: props.onScroll,
                // AT-2439 - the auto-scroll pin is driven by these two, not by onScroll, so the
                // mock has to hand them back for the tests to be about the real mechanism.
                onContentSizeChange: props.onContentSizeChange,
                scrollOnLayout: props.scrollOnLayout,
            },
            props.children,
            // The pill renders through `fixedChildren`, outside the scrolled content.
            props.fixedChildren
        )
    })
})
jest.mock('./EditorView/BotMessagePlaceholder', () => {
    const React = require('react')
    const { Text } = require('react-native')
    return () => React.createElement(Text, { testID: 'bot-message-placeholder' }, 'working')
})

const CHAT = { id: TASK_CHAT_ID, type: 'tasks' }
const renderedTrees = []

const renderChatBoard = (props = {}) => {
    let tree
    act(() => {
        tree = renderer.create(
            <ChatBoard
                projectId={PROJECT_ID}
                chat={CHAT}
                parentObject={{ id: TASK_CHAT_ID, isAssistantEnabled: false }}
                assistantId="assistant-1"
                chatTitle="Task"
                members={[]}
                objectType="tasks"
                {...props}
            />
        )
    })
    renderedTrees.push(tree)
    return tree
}

afterEach(() => {
    act(() => renderedTrees.splice(0).forEach(tree => tree.unmount()))
    resetAssistantLinePendingSends()
})

const hasPlaceholder = tree => tree.root.findAll(node => node.props?.testID === 'bot-message-placeholder').length > 0

const consumeCalls = () =>
    mockDispatch.mock.calls.filter(
        ([action]) => action?.type === 'Set trigger bot spinner' && !action.triggerBotSpinner
    )

beforeEach(() => {
    markChatMessagesAsRead.mockReset()
    markChatMessagesAsRead.mockResolvedValue(undefined)
})

describe('ChatBoard bot spinner placeholder', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        resetAssistantLinePendingSends()
        mockMessages = []
        mockState = {
            triggerBotSpinner: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    it('does not show the placeholder when no assistant run was triggered', () => {
        expect(hasPlaceholder(renderChatBoard())).toBe(false)
    })

    // AT-2084: a quick topic / pre-config task started elsewhere (skipNavigation) used to leave a
    // global `true` behind, so the next task chat opened claimed the assistant was working while
    // no run existed for it — and it never answered.
    it('ignores a trigger that targets a different chat', () => {
        mockState.triggerBotSpinner = buildBotSpinnerTrigger(PROJECT_ID, 'some-other-topic')

        const tree = renderChatBoard()

        expect(hasPlaceholder(tree)).toBe(false)
        expect(consumeCalls()).toHaveLength(0)
    })

    it('ignores a legacy unscoped boolean trigger', () => {
        mockState.triggerBotSpinner = true

        expect(hasPlaceholder(renderChatBoard())).toBe(false)
    })

    it('ignores an expired trigger for this chat', () => {
        mockState.triggerBotSpinner = buildBotSpinnerTrigger(PROJECT_ID, TASK_CHAT_ID, Date.now() - 60 * 60 * 1000)

        expect(hasPlaceholder(renderChatBoard())).toBe(false)
    })

    it('shows the placeholder for its own chat and consumes the trigger so it cannot be replayed', () => {
        mockState.triggerBotSpinner = buildBotSpinnerTrigger(PROJECT_ID, TASK_CHAT_ID)

        const tree = renderChatBoard()

        expect(hasPlaceholder(tree)).toBe(true)
        expect(consumeCalls()).toHaveLength(1)
    })

    it('does not clear the trigger of another chat when unmounting', () => {
        mockState.triggerBotSpinner = buildBotSpinnerTrigger(PROJECT_ID, 'some-other-topic')

        const tree = renderChatBoard()
        act(() => {
            tree.unmount()
        })

        expect(consumeCalls()).toHaveLength(0)
    })
})

describe('ChatBoard assistant-line reply handoff', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        resetAssistantLinePendingSends()
        mockMessages = Object.assign([], { loaded: true })
        mockState = {
            triggerBotSpinner: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    const startLineSend = (projectId = PROJECT_ID, chatId = TASK_CHAT_ID) => {
        const id = beginAssistantLineSend({ keys: [projectId], projectId, assistantId: 'assistant-1' })
        markAssistantLineSendCreated(id, chatId)
        return id
    }

    it('shows pending work immediately when opening the new thread from the assistant line', () => {
        startLineSend()
        const tree = renderChatBoard()

        expect(hasPlaceholder(tree)).toBe(true)
        expect(consumeCalls()).toHaveLength(0)
        act(() => tree.unmount())
    })

    it('never shows pending work for another thread', () => {
        startLineSend(PROJECT_ID, 'other-chat')
        const tree = renderChatBoard()
        expect(hasPlaceholder(tree)).toBe(false)
        act(() => tree.unmount())
    })

    it.each(['running', 'completed', 'failed', 'cancelled'])(
        'hands off to the assistant comment in %s state without a duplicate placeholder',
        status => {
            startLineSend()
            const tree = renderChatBoard()
            expect(hasPlaceholder(tree)).toBe(true)

            mockMessages = Object.assign(
                [
                    { id: 'user-message', creatorId: 'user-1', commentText: 'Hello' },
                    {
                        id: 'assistant-message',
                        creatorId: 'assistant-1',
                        commentText: status === 'completed' ? 'Done' : '',
                        isLoading: status === 'running',
                        assistantRun: { kind: 'chat', status },
                    },
                ],
                { loaded: true }
            )
            act(() => tree.update(<ChatBoard projectId={PROJECT_ID} chat={CHAT} assistantId="assistant-1" />))
            expect(hasPlaceholder(tree)).toBe(false)
            act(() => tree.unmount())
        }
    )

    it('bridges a preview pointer that arrives before the assistant comment, then expires', () => {
        jest.useFakeTimers()
        startLineSend()
        const tree = renderChatBoard()

        act(() => resolveAssistantLineSendForChat(TASK_CHAT_ID))
        expect(hasPlaceholder(tree)).toBe(true)

        act(() => jest.advanceTimersByTime(ASSISTANT_REPLY_HANDOFF_MS + 10))
        expect(hasPlaceholder(tree)).toBe(false)
        act(() => tree.unmount())
        jest.useRealTimers()
    })
})

// A server-hosted run (Enrich profile, a pre-configured task) arms the trigger and opens the chat
// before the thread history has arrived. The "assistant messages that already existed" snapshot
// must be taken against the LOADED history: taken against the empty pre-load list, the history's
// first snapshot counted every earlier assistant message as the answer and dropped the placeholder
// immediately — the chat then sat empty-looking through the whole cold start.
describe('ChatBoard placeholder across the history load', () => {
    const loadedMessages = messages => Object.assign([...messages], { loaded: true })
    const EARLIER_ANSWER = { id: 'earlier-answer', creatorId: 'assistant-1', commentText: 'An older answer' }

    beforeEach(() => {
        mockDispatch.mockClear()
        mockMessages = Object.assign([], { loaded: false })
        mockState = {
            triggerBotSpinner: buildBotSpinnerTrigger(PROJECT_ID, TASK_CHAT_ID),
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    const rerender = tree =>
        act(() => {
            tree.update(
                <ChatBoard
                    projectId={PROJECT_ID}
                    chat={CHAT}
                    parentObject={{ id: TASK_CHAT_ID, isAssistantEnabled: false }}
                    assistantId="assistant-1"
                    chatTitle="Task"
                    members={[]}
                    objectType="tasks"
                />
            )
        })

    it('keeps waiting when the loaded history already holds assistant messages', () => {
        const tree = renderChatBoard()
        expect(hasPlaceholder(tree)).toBe(true)

        mockMessages = loadedMessages([EARLIER_ANSWER])
        rerender(tree)
        rerender(tree)

        expect(hasPlaceholder(tree)).toBe(true)
    })

    it('ends the wait when an assistant message newer than the history arrives', () => {
        const tree = renderChatBoard()
        mockMessages = loadedMessages([EARLIER_ANSWER])
        rerender(tree)

        mockMessages = loadedMessages([
            EARLIER_ANSWER,
            { id: 'request', creatorId: 'user-1', commentText: 'Enrich the profile of Ada' },
            { id: 'new-answer', creatorId: 'assistant-1', commentText: '', isLoading: true },
        ])
        rerender(tree)

        expect(hasPlaceholder(tree)).toBe(false)
    })
})

// The code that started the run knows when its request has settled; a refused or failed run must
// not leave the placeholder up for the 5-minute safety timeout.
describe('ChatBoard placeholder wait-end signal', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        mockMessages = Object.assign([], { loaded: true })
        mockState = {
            triggerBotSpinner: buildBotSpinnerTrigger(PROJECT_ID, TASK_CHAT_ID),
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    it('drops the placeholder when the run for its chat has settled', () => {
        const tree = renderChatBoard()
        expect(hasPlaceholder(tree)).toBe(true)

        act(() => {
            endBotSpinnerWait(PROJECT_ID, TASK_CHAT_ID)
        })

        expect(hasPlaceholder(tree)).toBe(false)
    })

    it('ignores a settled run of another chat', () => {
        const tree = renderChatBoard()

        act(() => {
            endBotSpinnerWait(PROJECT_ID, 'some-other-topic')
        })

        expect(hasPlaceholder(tree)).toBe(true)
    })
})

describe('ChatBoard unread lifecycle', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        mockMessages = []
        mockState = {
            triggerBotSpinner: null,
            assistantEnabled: false,
            assistantEnabledScope: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            projectChatNotifications: {
                [PROJECT_ID]: { [TASK_CHAT_ID]: { totalFollowed: 1, totalUnfollowed: 0 } },
            },
        }
    })

    it('handles a rejected read-clear operation instead of leaking an unhandled promise', async () => {
        const error = Object.assign(new Error('denied'), { code: 'permission-denied' })
        markChatMessagesAsRead.mockRejectedValueOnce(error)
        const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

        const tree = renderChatBoard()
        await act(async () => Promise.resolve())

        expect(markChatMessagesAsRead).toHaveBeenCalledWith(PROJECT_ID, TASK_CHAT_ID)
        expect(consoleSpy).toHaveBeenCalledWith('[chat read] Could not clear unread notifications', {
            projectId: PROJECT_ID,
            chatId: TASK_CHAT_ID,
            code: 'permission-denied',
            message: 'denied',
        })

        tree.unmount()
        consoleSpy.mockRestore()
    })
})

describe('ChatBoard mobile loading scrollbar', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        mockMessages = []
        mockState = {
            triggerBotSpinner: null,
            assistantEnabled: false,
            assistantEnabledScope: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: true,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    it('hides only the custom indicator while an assistant response loads on mobile', () => {
        mockMessages = [
            {
                id: 'assistant-loading',
                creatorId: 'assistant-1',
                commentText: '',
                isLoading: true,
                assistantRun: { kind: 'chat', status: 'running' },
            },
        ]

        const tree = renderChatBoard()

        expect(tree.root.findByProps({ testID: 'chat-scroll-view' }).props.showIndicator).toBe(false)
    })

    it('restores the custom indicator after the response appears', () => {
        mockMessages = [
            {
                id: 'assistant-done',
                creatorId: 'assistant-1',
                commentText: 'Finished response',
                isLoading: false,
                assistantRun: { kind: 'chat', status: 'completed' },
            },
        ]

        const tree = renderChatBoard()

        expect(tree.root.findByProps({ testID: 'chat-scroll-view' }).props.showIndicator).toBe(true)
    })

    it('keeps the indicator on desktop while the assistant loads', () => {
        mockState.smallScreenNavigation = false
        mockMessages = [
            {
                id: 'assistant-loading',
                creatorId: 'assistant-1',
                commentText: '',
                isLoading: true,
                assistantRun: { kind: 'chat', status: 'running' },
            },
        ]

        const tree = renderChatBoard()

        expect(tree.root.findByProps({ testID: 'chat-scroll-view' }).props.showIndicator).toBe(true)
    })
})

// AT-2084 (follow-up): ChatBoard is the component that owns the chat currently on screen, so it
// clears an assistant-enabled flag armed for a different chat. That protects every reader of the
// raw `state.assistantEnabled`, such as the "keep the comment popover open" checks, without each
// of them having to understand scopes.
describe('ChatBoard assistant-enabled scope guard', () => {
    const disableCalls = () =>
        mockDispatch.mock.calls.filter(
            ([action]) => action?.type === 'Set assistant enabled' && action.assistantEnabled === false
        )

    beforeEach(() => {
        mockDispatch.mockClear()
        mockState = {
            triggerBotSpinner: null,
            assistantEnabled: false,
            assistantEnabledScope: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    it('clears a flag armed for a different chat', () => {
        mockState.assistantEnabled = true
        mockState.assistantEnabledScope = buildAssistantEnabledScope(PROJECT_ID, 'task-created-from-my-day')

        renderChatBoard()

        expect(disableCalls()).toHaveLength(1)
    })

    it('clears a flag armed for a chat of another project', () => {
        mockState.assistantEnabled = true
        mockState.assistantEnabledScope = buildAssistantEnabledScope('other-project', TASK_CHAT_ID)

        renderChatBoard()

        expect(disableCalls()).toHaveLength(1)
    })

    // Preserved behavior: the pre-config flow that DOES navigate arms the flag for exactly this
    // chat, and it must survive the mount.
    it('keeps a flag armed for its own chat', () => {
        mockState.assistantEnabled = true
        mockState.assistantEnabledScope = buildAssistantEnabledScope(PROJECT_ID, TASK_CHAT_ID)

        renderChatBoard()

        expect(disableCalls()).toHaveLength(0)
    })

    // Preserved behavior: every in-chat writer dispatches unscoped, meaning "the open chat".
    it('keeps an unscoped flag', () => {
        mockState.assistantEnabled = true
        mockState.assistantEnabledScope = null

        renderChatBoard()

        expect(disableCalls()).toHaveLength(0)
    })

    it('does nothing while the assistant is globally off', () => {
        mockState.assistantEnabled = false
        mockState.assistantEnabledScope = buildAssistantEnabledScope(PROJECT_ID, 'some-other-topic')

        renderChatBoard()

        expect(disableCalls()).toHaveLength(0)
    })
})

describe('ChatBoard placeholder safety timeout', () => {
    beforeEach(() => {
        jest.useFakeTimers()
        mockDispatch.mockClear()
        mockMessages = Object.assign([], { loaded: true })
        mockState = {
            triggerBotSpinner: buildBotSpinnerTrigger(PROJECT_ID, TASK_CHAT_ID),
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    afterEach(() => {
        jest.useRealTimers()
    })

    it('drops the placeholder when the answer never arrives', () => {
        const tree = renderChatBoard()
        expect(hasPlaceholder(tree)).toBe(true)

        act(() => {
            jest.advanceTimersByTime(5 * 60 * 1000 + 1)
        })

        expect(hasPlaceholder(tree)).toBe(false)
    })
})

// AT-2439 - "when I answer in the DV chat it should scroll down so I always see the reply without
// scrolling myself". Auto-scroll is a STATE ("is the reader parked at the newest message?") that
// every producer of height re-pins against, not an event fired when a message changes — see the
// header of components/ChatsView/Utils/chatAutoScroll.js for the four ways the event model failed.
// These tests drive the mechanism the app actually uses: the content-size and layout reports, not
// just the message-changed effect.
describe('ChatBoard auto-scroll to the newest message', () => {
    const VIEWPORT = 800
    const CONTENT = 4000
    const MAX_SCROLL = CONTENT - VIEWPORT

    const scrollView = tree => tree.root.findByProps({ testID: 'chat-scroll-view' })

    // The bottom MOVES as the thread grows, which is the whole reason the pin is derived from
    // geometry rather than remembered: a position that was the bottom one chunk ago is not.
    const bottomOf = (contentHeight = CONTENT) => contentHeight - VIEWPORT

    const scrollTo = (tree, scrollY, contentHeight = CONTENT) => {
        act(() => {
            scrollView(tree).props.onScroll({
                nativeEvent: {
                    contentOffset: { y: scrollY },
                    contentSize: { height: contentHeight },
                    layoutMeasurement: { height: VIEWPORT },
                },
            })
        })
    }

    // What a growing message actually reports: markdown/images settling, or a streamed chunk.
    const growContentTo = (tree, contentHeight) => {
        act(() => {
            scrollView(tree).props.onContentSizeChange(600, contentHeight)
        })
    }

    const relayout = tree => {
        act(() => {
            scrollView(tree).props.scrollOnLayout({ nativeEvent: { layout: { height: VIEWPORT } } })
        })
    }

    const sendMessage = tree => {
        act(() => {
            tree.root.findByProps({ testID: 'chat-input' }).props.onMessageSent()
        })
    }

    // `deep: false` matters: TouchableOpacity passes the label straight through to the host View it
    // renders, so a deep search counts one pill three times.
    const pill = tree =>
        tree.root.findAll(node => node.props?.accessibilityLabel === 'Jump to newest message', { deep: false })

    const pressPill = tree => {
        act(() => {
            pill(tree)[0].props.onPress()
        })
    }

    const lastScrollAnimated = () => {
        const call = mockScrollToEnd.mock.calls[mockScrollToEnd.mock.calls.length - 1]
        return !!(call && call[0] && call[0].animated)
    }

    const pressShowEarlier = tree => {
        act(() => {
            tree.root.findByProps({ expandText: 'show earlier' }).props.expand()
        })
    }

    beforeEach(() => {
        jest.useFakeTimers()
        mockDispatch.mockClear()
        mockScrollToEnd.mockClear()
        mockScrollTo.mockClear()
        mockAccessGranted = true
        mockMessages = [
            { id: 'm-1', creatorId: 'user-2', commentText: 'Older question' },
            { id: 'm-2', creatorId: 'assistant-1', commentText: 'Answer' },
        ]
        mockState = {
            triggerBotSpinner: null,
            assistantEnabled: false,
            assistantEnabledScope: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            isMiddleScreen: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    afterEach(() => {
        jest.useRealTimers()
        mockAccessGranted = false
    })

    it('lands on the newest message when the chat opens', () => {
        const tree = renderChatBoard()

        act(() => {
            jest.runOnlyPendingTimers()
        })

        expect(mockScrollToEnd).toHaveBeenCalled()
    })

    // The load-bearing one. A message's height is not final on the render that introduced it, so
    // the message-changed effect alone aims at the previous content height and stops short.
    it('follows content that grows after the message rendered', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL)
        mockScrollToEnd.mockClear()

        growContentTo(tree, CONTENT + 300)

        expect(mockScrollToEnd).toHaveBeenCalled()
    })

    it('keeps following a streamed answer through every growth step', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL)
        mockScrollToEnd.mockClear()

        growContentTo(tree, CONTENT + 120)
        growContentTo(tree, CONTENT + 260)
        growContentTo(tree, CONTENT + 410)

        expect(mockScrollToEnd).toHaveBeenCalledTimes(3)
    })

    it('leaves a reader who scrolled up to read older messages alone', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL / 2)
        mockScrollToEnd.mockClear()

        growContentTo(tree, CONTENT + 300)

        expect(mockScrollToEnd).not.toHaveBeenCalled()
    })

    // The one-way-flag bug: nudging the wheel once mid-answer used to stop the follow for the rest
    // of that answer, and coming back to the newest message by hand did NOT bring it back.
    it('resumes following once the reader returns to the newest message', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL / 2)
        growContentTo(tree, CONTENT + 100)
        expect(mockScrollToEnd).not.toHaveBeenCalled()

        scrollTo(tree, bottomOf(CONTENT + 100), CONTENT + 100)
        mockScrollToEnd.mockClear()
        growContentTo(tree, CONTENT + 400)

        expect(mockScrollToEnd).toHaveBeenCalled()
    })

    it('still counts as parked a few pixels short of the exact bottom', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL - 8)
        mockScrollToEnd.mockClear()

        growContentTo(tree, CONTENT + 300)

        expect(mockScrollToEnd).toHaveBeenCalled()
    })

    // React Native Web re-reports the content size on layout passes that resized nothing; acting
    // on those would fight a reader dragging at the very bottom of the thread.
    it('ignores a content-size report that changed nothing', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL)
        mockScrollToEnd.mockClear()

        growContentTo(tree, CONTENT)

        expect(mockScrollToEnd).not.toHaveBeenCalled()
    })

    // The mobile keyboard (KeyboardAvoidingView takes the height off this scroller) and a composer
    // growing to several lines push the newest message out of view without changing the content or
    // firing a scroll event.
    it('re-pins when the viewport shrinks under a parked reader', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL)
        mockScrollToEnd.mockClear()

        relayout(tree)

        expect(mockScrollToEnd).toHaveBeenCalled()
    })

    it('does not re-pin on layout while the reader is up in the thread', () => {
        const tree = renderChatBoard()
        scrollTo(tree, MAX_SCROLL / 2)
        mockScrollToEnd.mockClear()

        relayout(tree)

        expect(mockScrollToEnd).not.toHaveBeenCalled()
    })

    // A message arriving below the fold while the reader is up in the thread must not move them —
    // but it must not be invisible either, or there is no way to know there is anything to come
    // back to. Sending is the exception the user asked for explicitly: writing an answer yourself
    // always scrolls, from anywhere in the thread.
    describe('the "new message" pill', () => {
        const receiveMessage = (tree, message) => {
            mockMessages = [...mockMessages, message]
            act(() => {
                tree.update(
                    <ChatBoard
                        projectId={PROJECT_ID}
                        chat={CHAT}
                        parentObject={{ id: TASK_CHAT_ID, isAssistantEnabled: false }}
                        assistantId="assistant-1"
                        chatTitle="Task"
                        members={[]}
                        objectType="tasks"
                    />
                )
            })
            act(() => {
                jest.runOnlyPendingTimers()
            })
        }

        const ANSWER = { id: 'm-3', creatorId: 'assistant-1', commentText: 'A fresh answer' }

        it('appears when an answer arrives while the reader is up in the thread', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL / 2)
            mockScrollToEnd.mockClear()

            receiveMessage(tree, ANSWER)

            expect(pill(tree)).toHaveLength(1)
            // and the reader was left exactly where they were
            expect(mockScrollToEnd).not.toHaveBeenCalled()
        })

        it('stays away while the reader is already at the newest message', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL)

            receiveMessage(tree, ANSWER)

            expect(pill(tree)).toHaveLength(0)
            expect(mockScrollToEnd).toHaveBeenCalled()
        })

        it('goes away when the reader scrolls back to the newest message themselves', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL / 2)
            receiveMessage(tree, ANSWER)
            expect(pill(tree)).toHaveLength(1)

            scrollTo(tree, MAX_SCROLL)

            expect(pill(tree)).toHaveLength(0)
        })

        it('returns to the newest message when pressed, and resumes following', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL / 2)
            receiveMessage(tree, ANSWER)
            mockScrollToEnd.mockClear()

            pressPill(tree)

            expect(mockScrollToEnd).toHaveBeenCalled()
            expect(lastScrollAnimated()).toBe(true)
            expect(pill(tree)).toHaveLength(0)

            // the pin is armed again, so the rest of the answer is followed
            mockScrollToEnd.mockClear()
            growContentTo(tree, CONTENT + 300)
            expect(mockScrollToEnd).toHaveBeenCalled()
        })

        // AT-3438: without any news too, from the scroller's real position.
        it('is offered as an arrow when the reader is not at the end, and goes away there', () => {
            mockScrollNode = { scrollHeight: CONTENT, clientHeight: VIEWPORT, scrollTop: MAX_SCROLL }
            try {
                const tree = renderChatBoard()
                const readAt = scrollTop => {
                    mockScrollNode.scrollTop = scrollTop
                    scrollTo(tree, scrollTop)
                    act(() => jest.advanceTimersByTime(200))
                }
                readAt(MAX_SCROLL)
                expect(pill(tree)).toHaveLength(0)
                readAt(MAX_SCROLL - 30)
                expect(pill(tree)).toHaveLength(1)
                expect(JSON.stringify(tree.toJSON())).not.toContain('New message')
                readAt(MAX_SCROLL)
                expect(pill(tree)).toHaveLength(0)
            } finally {
                mockScrollNode = null
            }
        })

        // "wenn der Nutzer selber eine Antwort schreibt, sollte der Chat automatisch scrollen"
        it('never appears for a message the user sent themselves', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL / 2)

            sendMessage(tree)
            receiveMessage(tree, { id: 'm-3', creatorId: 'user-1', commentText: 'My own reply' })

            expect(pill(tree)).toHaveLength(0)
            expect(mockScrollToEnd).toHaveBeenCalled()
        })
    })

    // Smooth for the deliberate jumps the reader should be able to follow with their eyes; instant
    // for the automatic follow, because animating three to ten scrolls a second while an answer
    // streams would smear the text being read.
    describe('scroll style', () => {
        it('scrolls smoothly when the user sends a message', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL / 2)

            sendMessage(tree)

            expect(lastScrollAnimated()).toBe(true)
        })

        it('follows a streamed answer instantly', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL)
            mockScrollToEnd.mockClear()

            growContentTo(tree, CONTENT + 200)

            expect(lastScrollAnimated()).toBe(false)
        })

        // A smooth scroll reports a frame per step on the way down, none of them at the bottom yet.
        // Left unguarded they read as "the reader moved away" and switch the follow off during the
        // very scroll that was meant to arm it.
        it('does not let its own animation frames switch the follow off', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL / 2)
            sendMessage(tree)

            // mid-flight frames: heading down, not there yet
            scrollTo(tree, MAX_SCROLL - 900)
            scrollTo(tree, MAX_SCROLL - 400)
            mockScrollToEnd.mockClear()
            growContentTo(tree, CONTENT + 300)

            expect(mockScrollToEnd).toHaveBeenCalled()
        })

        // Browsers cancel a smooth scroll on wheel/touch input, so a frame that moved UP is the
        // reader taking over. Control must go back immediately, not after the grace runs out.
        it('hands control back the moment the reader scrolls up during it', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL)
            sendMessage(tree)

            scrollTo(tree, 1000)
            mockScrollToEnd.mockClear()
            growContentTo(tree, CONTENT + 300)

            expect(mockScrollToEnd).not.toHaveBeenCalled()
        })
    })

    describe('after opening older messages', () => {
        beforeEach(() => {
            mockState.chatPagesAmount = 3
        })

        // The arriving page is a round trip behind the press, so the pin has to stand down at the
        // press itself — otherwise that content re-pins to the bottom before any scroll event can
        // report where the reader went.
        it('does not yank the reader back down when the older page lands', () => {
            const tree = renderChatBoard()
            scrollTo(tree, MAX_SCROLL)
            pressShowEarlier(tree)
            mockScrollToEnd.mockClear()

            growContentTo(tree, CONTENT * 2)

            expect(mockScrollToEnd).not.toHaveBeenCalled()
        })

        // The reported bug: "show earlier" used to be a latch that killed auto-scroll for the rest
        // of the mount — so the reply the user then typed themselves never scrolled into view.
        it('follows again as soon as the user sends a message', () => {
            const tree = renderChatBoard()
            pressShowEarlier(tree)
            growContentTo(tree, CONTENT * 2)
            expect(mockScrollToEnd).not.toHaveBeenCalled()

            sendMessage(tree)
            expect(mockScrollToEnd).toHaveBeenCalled()

            mockScrollToEnd.mockClear()
            growContentTo(tree, CONTENT * 2 + 300)
            expect(mockScrollToEnd).toHaveBeenCalled()
        })

        it('follows again as soon as the reader scrolls back to the newest message', () => {
            const tree = renderChatBoard()
            pressShowEarlier(tree)
            mockScrollToEnd.mockClear()

            scrollTo(tree, MAX_SCROLL)
            growContentTo(tree, CONTENT + 300)

            expect(mockScrollToEnd).toHaveBeenCalled()
        })
    })
})

// Scrolling into the middle of a thread hands the DV chrome's space to the messages; resting at
// either edge — newest message or beginning of the thread — restores the normal layout. The
// trigger used to be `assistantEnabled` (removed in "Keep detail headers visible with
// assistants"); it is scroll position now, so the header only moves when the reader asks for it.
describe('ChatBoard scroll-driven fullscreen', () => {
    const VIEWPORT = 800
    const CONTENT = 4000
    const MAX_SCROLL = CONTENT - VIEWPORT

    let setFullscreen

    const scrollTo = (tree, scrollY) => {
        act(() => {
            tree.root.findByProps({ testID: 'chat-scroll-view' }).props.onScroll({
                nativeEvent: {
                    contentOffset: { y: scrollY },
                    contentSize: { height: CONTENT },
                    layoutMeasurement: { height: VIEWPORT },
                },
            })
        })
    }

    beforeEach(() => {
        jest.useFakeTimers()
        mockDispatch.mockClear()
        mockScrollToEnd.mockClear()
        mockScrollTo.mockClear()
        mockMessages = []
        setFullscreen = jest.fn()
        mockState = {
            triggerBotSpinner: null,
            assistantEnabled: false,
            assistantEnabledScope: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            isMiddleScreen: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    afterEach(() => {
        jest.useRealTimers()
    })

    it('expands when the reader scrolls away from both edges', () => {
        const tree = renderChatBoard({ setFullscreen })

        scrollTo(tree, MAX_SCROLL / 2)

        expect(setFullscreen).toHaveBeenCalledWith(true)
    })

    it('stays normal while the newest message is on screen', () => {
        const tree = renderChatBoard({ setFullscreen })

        scrollTo(tree, MAX_SCROLL)

        expect(setFullscreen).not.toHaveBeenCalled()
    })

    it('collapses back at the bottom and re-anchors to the newest message', () => {
        const tree = renderChatBoard({ setFullscreen, isFullscreen: true })

        scrollTo(tree, MAX_SCROLL)

        expect(setFullscreen).toHaveBeenCalledWith(false)
        act(() => {
            jest.runOnlyPendingTimers()
        })
        expect(mockScrollToEnd).toHaveBeenCalled()
    })

    it('collapses back at the top and re-anchors to the beginning of the thread', () => {
        const tree = renderChatBoard({ setFullscreen, isFullscreen: true })

        scrollTo(tree, 0)

        expect(setFullscreen).toHaveBeenCalledWith(false)
        act(() => {
            jest.runOnlyPendingTimers()
        })
        expect(mockScrollTo).toHaveBeenCalledWith({ x: 0, y: 0, animated: false })
    })

    // A layout change re-fires onScroll, so a switch must not be able to chase its own
    // consequences within the cooldown.
    it('does not switch twice in a row while the cooldown holds', () => {
        const tree = renderChatBoard({ setFullscreen })

        scrollTo(tree, MAX_SCROLL / 2)
        scrollTo(tree, MAX_SCROLL)

        expect(setFullscreen).toHaveBeenCalledTimes(1)
        expect(setFullscreen).toHaveBeenCalledWith(true)
    })

    it('leaves the layout alone in a DV that does not opt in', () => {
        const tree = renderChatBoard()

        expect(() => scrollTo(tree, MAX_SCROLL / 2)).not.toThrow()
    })

    // Pressing the exit-fullscreen X leaves the reader on the position that expanded the layout, so
    // reopening it on their next wheel tick would fight the close they just asked for.
    it('does not reopen after the DV collapses the layout until an edge is reached', () => {
        let tree
        act(() => {
            tree = renderer.create(
                <ChatBoard
                    projectId={PROJECT_ID}
                    chat={CHAT}
                    parentObject={{ id: TASK_CHAT_ID, isAssistantEnabled: false }}
                    assistantId="assistant-1"
                    chatTitle="Task"
                    members={[]}
                    objectType="tasks"
                    isFullscreen={true}
                    setFullscreen={setFullscreen}
                />
            )
        })

        // The DV collapses on its own (exit-fullscreen X), reader still mid-thread.
        act(() => {
            tree.update(
                <ChatBoard
                    projectId={PROJECT_ID}
                    chat={CHAT}
                    parentObject={{ id: TASK_CHAT_ID, isAssistantEnabled: false }}
                    assistantId="assistant-1"
                    chatTitle="Task"
                    members={[]}
                    objectType="tasks"
                    isFullscreen={false}
                    setFullscreen={setFullscreen}
                />
            )
        })
        setFullscreen.mockClear()

        scrollTo(tree, MAX_SCROLL / 2)
        expect(setFullscreen).not.toHaveBeenCalled()

        // Returning to the newest message arms it again.
        scrollTo(tree, MAX_SCROLL)
        act(() => {
            jest.advanceTimersByTime(CHAT_FULLSCREEN_COOLDOWN_MS)
        })
        scrollTo(tree, MAX_SCROLL / 2)
        expect(setFullscreen).toHaveBeenCalledWith(true)
    })

    // The expanded layout belongs to the chat tab: switching tabs must give the header and the
    // navigation bar back to whatever renders next.
    it('restores the normal layout when the chat unmounts', () => {
        const tree = renderChatBoard({ setFullscreen, isFullscreen: true })

        act(() => {
            tree.unmount()
        })

        expect(setFullscreen).toHaveBeenCalledWith(false)
    })
})

// AT-3309: the full chat opened with unread messages starts at the first of them.
describe('ChatBoard opening at the first unread message', () => {
    const scrollView = tree => tree.root.findByProps({ testID: 'chat-scroll-view' })
    const thread = (...ids) =>
        Object.assign(
            ids.map(id => ({ id, creatorId: 'user-2', commentText: `message ${id}` })),
            { loaded: true }
        )

    beforeEach(() => {
        jest.useFakeTimers()
        mockDispatch.mockClear()
        mockScrollToEnd.mockClear()
        mockScrollTo.mockClear()
        mockMessages = thread('m-1', 'm-2', 'm-3', 'm-4')
        mockState = {
            triggerBotSpinner: null,
            assistantEnabled: false,
            assistantEnabledScope: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            isMiddleScreen: false,
            projectChatNotifications: {
                [PROJECT_ID]: {
                    [TASK_CHAT_ID]: {
                        totalFollowed: 3,
                        totalUnfollowed: 0,
                        followedCommentIds: ['m-3', 'm-2', 'm-4'],
                        unfollowedCommentIds: [],
                    },
                },
            },
        }
    })

    afterEach(() => {
        jest.useRealTimers()
    })

    it('puts the anchor marker right above the first of several unread messages', () => {
        const tree = renderChatBoard()
        const marker = tree.root.findAll(node => node.props?.testID === 'chat-first-unread-marker', { deep: false })
        expect(marker).toHaveLength(1)
        const order = marker[0].parent.children.map(child =>
            child.props?.testID === 'chat-first-unread-marker' ? 'marker' : child.props?.message?.id
        )
        expect(order).toEqual(['m-1', 'marker', 'm-2', 'm-3', 'm-4'])
    })

    it('does not drop to the newest message while it loads and clears the read state', () => {
        const tree = renderChatBoard()
        act(() => jest.runOnlyPendingTimers())
        act(() => scrollView(tree).props.onContentSizeChange(600, 3000))
        // Opening marked the chat read: the store empties, the marker stays where it was.
        mockState = {
            ...mockState,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
        mockMessages = thread('m-1', 'm-2', 'm-3', 'm-4', 'm-5')
        tree.update(
            <ChatBoard
                projectId={PROJECT_ID}
                chat={CHAT}
                parentObject={{ id: TASK_CHAT_ID, isAssistantEnabled: false }}
                assistantId="assistant-1"
                chatTitle="Task"
                members={[]}
                objectType="tasks"
            />
        )
        act(() => scrollView(tree).props.onContentSizeChange(600, 3400))
        act(() => jest.runOnlyPendingTimers())
        expect(mockScrollToEnd).not.toHaveBeenCalled()
        const marker = tree.root.findAll(node => node.props?.testID === 'chat-first-unread-marker', { deep: false })
        expect(marker[0].parent.children[1].props.testID).toBe('chat-first-unread-marker')
    })

    it('does not expand the chat over the header for its own opening position', () => {
        const setFullscreen = jest.fn()
        const tree = renderChatBoard({ setFullscreen })
        act(() => {
            scrollView(tree).props.onScroll({
                nativeEvent: {
                    contentOffset: { y: 1200 },
                    contentSize: { height: 4000 },
                    layoutMeasurement: { height: 800 },
                },
            })
        })
        expect(setFullscreen).not.toHaveBeenCalledWith(true)
    })

    it('opens a chat without unread messages on the newest message, as before', () => {
        mockState.projectChatNotifications = { [PROJECT_ID]: { [TASK_CHAT_ID]: null } }
        const tree = renderChatBoard()
        act(() => jest.runOnlyPendingTimers())
        expect(mockScrollToEnd).toHaveBeenCalled()
        expect(tree.root.findAll(node => node.props?.testID === 'chat-first-unread-marker')).toHaveLength(0)
    })
})

// AT-3328: in the task chat the compact header also follows the composer's focus.
describe('ChatBoard compact layout while the composer is in use', () => {
    const VIEWPORT = 800
    const CONTENT = 4000
    const MAX_SCROLL = CONTENT - VIEWPORT

    let setFullscreen

    const element = props => (
        <ChatBoard
            projectId={PROJECT_ID}
            chat={CHAT}
            parentObject={{ id: TASK_CHAT_ID, isAssistantEnabled: false }}
            assistantId="assistant-1"
            chatTitle="Task"
            members={[]}
            objectType="tasks"
            setFullscreen={setFullscreen}
            expandOnInputFocus
            {...props}
        />
    )
    // Plays the DV: whatever ChatBoard asks for comes back as the prop.
    const renderTaskChat = (props = {}) => {
        let tree
        let fullscreen = !!props.isFullscreen
        setFullscreen = jest.fn(value => {
            fullscreen = value
            tree?.update(element({ ...props, isFullscreen: fullscreen }))
        })
        act(() => {
            tree = renderer.create(element({ ...props, isFullscreen: fullscreen }))
        })
        renderedTrees.push(tree)
        return { tree, isFullscreen: () => fullscreen }
    }
    const scrollTo = (tree, scrollY) => {
        act(() => {
            tree.root.findByProps({ testID: 'chat-scroll-view' }).props.onScroll({
                nativeEvent: {
                    contentOffset: { y: scrollY },
                    contentSize: { height: CONTENT },
                    layoutMeasurement: { height: VIEWPORT },
                },
            })
        })
        act(() => {
            jest.advanceTimersByTime(CHAT_FULLSCREEN_COOLDOWN_MS)
        })
    }
    const engage = (kind = 'pointer') => act(() => mockInputFocus.onEngage(kind))
    const leave = () => act(() => mockInputFocus.onLeave())

    beforeEach(() => {
        jest.useFakeTimers()
        mockDispatch.mockClear()
        mockScrollToEnd.mockClear()
        mockScrollTo.mockClear()
        mockMessages = []
        mockAccessGranted = true
        mockInputFocus = null
        mockChatInputMounts = 0
        mockScrollNode = null
        mockState = {
            triggerBotSpinner: null,
            assistantEnabled: false,
            assistantEnabledScope: null,
            loggedUser: { uid: 'user-1', isAnonymous: false },
            selectedNavItem: 'unrelated-tab',
            chatPagesAmount: 0,
            smallScreenNavigation: false,
            isMiddleScreen: false,
            projectChatNotifications: { [PROJECT_ID]: { [TASK_CHAT_ID]: null } },
        }
    })

    afterEach(() => {
        mockAccessGranted = false
        mockScrollNode = null
        jest.useRealTimers()
    })

    it('listens to the composer only in a DV that opts in, with a member who can write', () => {
        renderTaskChat()
        expect(mockInputFocus.enabled).toBe(true)
        expect(mockInputFocus.composerRef).toBeDefined()

        act(() => renderedTrees.splice(0).forEach(tree => tree.unmount()))
        renderTaskChat({ expandOnInputFocus: false })
        expect(mockInputFocus.enabled).toBe(false)

        act(() => renderedTrees.splice(0).forEach(tree => tree.unmount()))
        mockAccessGranted = false
        renderTaskChat()
        expect(mockInputFocus.enabled).toBe(false)
    })

    it('takes the compact layout when the composer is clicked, tapped or typed into, at the bottom too', () => {
        const { tree, isFullscreen } = renderTaskChat()
        scrollTo(tree, MAX_SCROLL)
        expect(setFullscreen).not.toHaveBeenCalled()

        engage('key')
        expect(isFullscreen()).toBe(true)
        engage('pointer') // repeats change nothing
        expect(setFullscreen).toHaveBeenCalledTimes(1)
    })

    it('restores the full header on blur when scrolling does not call for the compact one', () => {
        const { tree, isFullscreen } = renderTaskChat()
        scrollTo(tree, MAX_SCROLL)
        engage()
        leave()
        expect(setFullscreen.mock.calls).toEqual([[true], [false]])
        expect(isFullscreen()).toBe(false)
    })

    it('stays compact on blur when the reader is mid-thread, then follows scrolling as before', () => {
        const { tree, isFullscreen } = renderTaskChat()
        scrollTo(tree, MAX_SCROLL / 2) // scroll alone expands, as before
        expect(isFullscreen()).toBe(true)
        engage()
        leave()
        expect(setFullscreen.mock.calls).toEqual([[true]])

        scrollTo(tree, MAX_SCROLL)
        expect(isFullscreen()).toBe(false)
    })

    it('keeps the compact layout while focused wherever the reader scrolls, and remembers the scroll decision', () => {
        const { tree, isFullscreen } = renderTaskChat()
        engage()
        scrollTo(tree, MAX_SCROLL / 2)
        scrollTo(tree, MAX_SCROLL) // the scroll exit at the bottom does not apply while focused
        scrollTo(tree, 0)
        expect(isFullscreen()).toBe(true)
        expect(setFullscreen).toHaveBeenCalledTimes(1)

        scrollTo(tree, MAX_SCROLL / 2) // scroll now calls for compact
        leave()
        expect(isFullscreen()).toBe(true)

        scrollTo(tree, MAX_SCROLL)
        expect(isFullscreen()).toBe(false)
    })

    it('keeps the messages next to the composer where they are when the header switches', () => {
        mockScrollNode = { scrollTop: 1000, scrollHeight: CONTENT, clientHeight: VIEWPORT }
        renderTaskChat()
        // The header collapses: the scroller grows by 110px above the thread.
        const distanceFromBottom = CONTENT - VIEWPORT - 1000
        setFullscreen.mockImplementationOnce(value => {
            mockScrollNode.clientHeight = VIEWPORT + 110
            renderedTrees[0].update(element({ isFullscreen: value }))
        })
        engage()
        expect(mockScrollTo).toHaveBeenLastCalledWith({
            x: 0,
            y: CONTENT - (VIEWPORT + 110) - distanceFromBottom,
            animated: false,
        })

        // And back on blur, at the bottom: it stays at the bottom.
        mockScrollTo.mockClear()
        mockScrollNode.scrollTop = CONTENT - (VIEWPORT + 110)
        setFullscreen.mockImplementationOnce(value => {
            mockScrollNode.clientHeight = VIEWPORT
            renderedTrees[0].update(element({ isFullscreen: value }))
        })
        leave()
        expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 0, y: CONTENT - VIEWPORT, animated: false })
    })

    it('does not read its own re-anchoring as the reader scrolling into the thread', () => {
        const { tree, isFullscreen } = renderTaskChat()
        engage()
        leave()
        // The re-anchor's scroll event lands in the new layout right away, mid-thread.
        act(() => {
            tree.root.findByProps({ testID: 'chat-scroll-view' }).props.onScroll({
                nativeEvent: {
                    contentOffset: { y: MAX_SCROLL / 2 },
                    contentSize: { height: CONTENT },
                    layoutMeasurement: { height: VIEWPORT },
                },
            })
        })
        expect(isFullscreen()).toBe(false)
    })

    it('keeps the composer mounted through every switch', () => {
        const { tree } = renderTaskChat()
        engage()
        leave()
        act(() => {
            jest.advanceTimersByTime(CHAT_FULLSCREEN_COOLDOWN_MS)
        })
        scrollTo(tree, MAX_SCROLL / 2)
        scrollTo(tree, MAX_SCROLL)
        expect(setFullscreen).toHaveBeenCalledTimes(4)
        expect(mockChatInputMounts).toBe(1)
    })

    it('after the DV collapses the layout while focused, typing does not reopen it but a click does', () => {
        const { tree, isFullscreen } = renderTaskChat()
        engage()
        act(() => tree.update(element({ isFullscreen: false }))) // e.g. an exit-fullscreen control
        setFullscreen.mockClear()

        engage('key')
        expect(setFullscreen).not.toHaveBeenCalled()
        engage('pointer')
        expect(isFullscreen()).toBe(true)
    })

    it('still restores the normal layout when the chat unmounts while focused', () => {
        const { tree } = renderTaskChat()
        engage()
        act(() => tree.unmount())
        expect(setFullscreen).toHaveBeenLastCalledWith(false)
    })
})
