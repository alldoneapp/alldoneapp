/**
 * @jest-environment jsdom
 */

import React from 'react'
import { StyleSheet, Text } from 'react-native'
import renderer from 'react-test-renderer'

import Comment, { QUEUED_CONTENT_STYLE, keepComposerFocus } from './Comment'
import MessageSendStatus from '../../../ChatsView/ChatDV/EditorView/MessageSendStatus'
import AssistantAvatar from '../../../AdminPanel/Assistants/AssistantAvatar'
import useGetUserPresentationData from '../../../ContactsView/Utils/useGetUserPresentationData'

jest.mock('../../../../i18n/TranslationService', () => ({
    translate: value => value,
}))

jest.mock('react-redux', () => ({
    useSelector: selector =>
        selector({
            smallScreenNavigation: false,
            loggedUser: { uid: 'me' },
            loggedUserProjectsMap: { p2: { id: 'p2', name: 'Alldone Product', color: '#7C70FF' } },
        }),
}))

jest.mock('../../../ContactsView/Utils/useGetUserPresentationData', () =>
    jest.fn(() => ({
        photoURL: 'avatar.png',
        displayName: 'Ada',
    }))
)

jest.mock('../../TextParser/CommentElementsParser', () => 'CommentElementsParser')
jest.mock('../../../ChatsView/ChatDV/EditorView/quoteParserFunctions', () => ({
    divideQuotedText: text => [{ type: 'text', text }],
}))
jest.mock('../../../ChatsView/ChatDV/EditorView/QuotedText', () => 'QuotedText')
jest.mock('../../../ChatsView/ChatDV/EditorView/CodeText', () => 'CodeText')
jest.mock('../../../ChatsView/ChatDV/EditorView/codeParserFunctions', () => ({
    divideCodeText: text => [{ type: 'text', text }],
}))
jest.mock('../../../ChatsView/ChatDV/EditorView/markdownParserFunctions', () => ({
    ...jest.requireActual('../../../ChatsView/ChatDV/EditorView/markdownParserFunctions'),
    getMarkdownTableColumnWidths: jest.fn(),
}))
jest.mock('../../../ChatsView/Utils/ChatHelper', () => ({
    getTimestampInMilliseconds: value => value,
}))
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../../utils/backends/Chats/commentOutbox', () => ({
    commentOutbox: { retry: jest.fn(() => Promise.resolve()), update: jest.fn(), remove: jest.fn() },
}))
jest.mock('../../Utils/HelperFunctions', () => ({
    parseFeedComment: text =>
        text
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .map(value =>
                value === 'attachment-token'
                    ? { type: 'attachment', text: value }
                    : value.startsWith('https://')
                      ? { type: 'url', link: value }
                      : { type: 'text', text: value }
            ),
    TEXT_ELEMENT: 'text',
    HASH_ELEMENT: 'hash',
    URL_ELEMENT: 'url',
    MENTION_ELEMENT: 'mention',
    EMAIL_ELEMENT: 'email',
}))
jest.mock('../../../Tags/HashTag', () => 'HashTag')
jest.mock('../../../Tags/LinkTag', () => {
    const React = require('react')
    const { Text } = require('react-native')

    return props => React.createElement(Text, { ...props, testID: 'rendered-link' }, props.link.replace('https://', ''))
})
jest.mock('../../../Tags/MentionTag', () => 'MentionTag')
jest.mock('../../../Tags/EmailTag', () => 'EmailTag')
jest.mock('../../../TaskListView/Utils/TasksHelper', () => ({
    getDataFromMention: jest.fn(),
}))
jest.mock('../../../Tags/GmailTag', () => 'GmailTag')
jest.mock('../../../TaskListView/EmailLine/EmailTaskAction', () => 'EmailTaskAction')

const getRenderedText = node =>
    node.children.map(child => (typeof child === 'string' ? child : getRenderedText(child))).join('')

describe('feed Comment', () => {
    const defaultProps = {
        projectId: 'project-1',
        comment: {
            commentText: 'Informational email summary',
            lastChangeDate: 1,
            creatorId: 'user-1',
        },
        linkedEmail: {
            connectionProjectId: 'connection-1',
            messageId: 'message-1',
        },
        linkedEmailGmailData: {},
        canArchiveLinkedEmail: false,
    }

    test.each(['carl.png', undefined])(
        'uses the actual assistant avatar with a fallback in the popup (%s)',
        photoURL => {
            useGetUserPresentationData.mockReturnValueOnce({ displayName: 'Carl', isAssistant: true, photoURL })
            const tree = renderer.create(
                <Comment {...defaultProps} comment={{ ...defaultProps.comment, creatorId: 'carl' }} />
            )
            const header = tree.root.findByProps({ testID: 'feed-comment-header' })
            const avatar = header.findByType(AssistantAvatar)
            expect(avatar.props).toEqual(expect.objectContaining({ assistantId: 'carl', photoURL, size: 24 }))
            expect(header.findAllByType(Text)[0].props.children).toBe('Carl')
        }
    )

    test('places a new email badge at the right of the comment header', () => {
        const tree = renderer.create(<Comment {...defaultProps} linkedEmailNew />)
        const header = tree.root.findByProps({ testID: 'feed-comment-header' })
        const badge = header.findByProps({ testID: 'email-new-badge' })
        const actions = tree.root.findByProps({ testID: 'linked-email-actions' })

        expect(StyleSheet.flatten(badge.props.style)).toEqual(
            expect.objectContaining({
                marginLeft: 'auto',
            })
        )
        expect(actions.findAllByProps({ testID: 'email-new-badge' })).toHaveLength(0)
    })

    test('does not render the badge for other comments', () => {
        const tree = renderer.create(<Comment {...defaultProps} linkedEmailNew={false} />)

        expect(tree.root.findAllByProps({ testID: 'email-new-badge' })).toHaveLength(0)
    })

    test('renders wrapped prose with real selectable spaces instead of word-level flex margins', () => {
        const commentText =
            'This is a long prose comment that can wrap across several visual lines while remaining one natural text selection.'
        const tree = renderer.create(
            <Comment
                {...defaultProps}
                comment={{
                    ...defaultProps.comment,
                    commentText,
                }}
            />
        )
        const inlineText = tree.root.findByProps({ testID: 'comment-inline-text' })

        expect(inlineText.findAllByType('CommentElementsParser')).toHaveLength(0)
        expect(getRenderedText(inlineText)).toBe(commentText)
    })

    test('keeps links inline with semantic whitespace on both sides', () => {
        const tree = renderer.create(
            <Comment
                {...defaultProps}
                comment={{
                    ...defaultProps.comment,
                    commentText: 'Read Britannica https://example.com and continue with the paragraph.',
                }}
            />
        )
        const inlineText = tree.root.findByProps({ testID: 'comment-inline-text' })
        const link = inlineText.findByProps({ testID: 'rendered-link' })

        expect(link.props.link).toBe('https://example.com')
        expect(getRenderedText(inlineText)).toBe('Read Britannica example.com and continue with the paragraph.')
    })

    test('keeps attachment content on the rich element renderer', () => {
        const tree = renderer.create(
            <Comment
                {...defaultProps}
                comment={{
                    ...defaultProps.comment,
                    commentText: 'attachment-token',
                }}
            />
        )

        expect(tree.root.findAllByProps({ testID: 'comment-inline-text' })).toHaveLength(0)
        expect(tree.root.findAllByType('CommentElementsParser')).toHaveLength(1)
    })

    test('adds top spacing only to headings that follow rendered content', () => {
        const tree = renderer.create(
            <Comment
                {...defaultProps}
                comment={{
                    ...defaultProps.comment,
                    commentText: '# Opening heading\nParagraph\n## After paragraph\n- List item\n### After list',
                }}
            />
        )
        const headings = tree.root.findAllByProps({ testID: 'markdown-heading' })

        expect(headings).toHaveLength(3)
        expect(StyleSheet.flatten(headings[0].props.style).marginTop).toBeUndefined()
        expect(StyleSheet.flatten(headings[1].props.style).marginTop).toBe(16)
        expect(StyleSheet.flatten(headings[2].props.style).marginTop).toBe(16)
    })

    test('can replace a live technical status with a custom progress presentation', () => {
        const tree = renderer.create(
            <Comment
                {...defaultProps}
                comment={{
                    ...defaultProps.comment,
                    commentText: 'Under the hood: internal_tool_name',
                }}
                contentOverride={<Text testID="friendly-progress">Friendly progress</Text>}
            />
        )

        expect(tree.root.findByProps({ testID: 'friendly-progress' }).props.children).toBe('Friendly progress')
        expect(tree.root.findAllByProps({ testID: 'comment-inline-text' })).toHaveLength(0)
    })

    // AT-3037: the header row is 24px high. A queued note inside it wrapped past that height and
    // lay over the comment text ("Jetzt senden / Entfernen" over the first line).
    describe('queued comment (AT-3037)', () => {
        const queuedPendingSend = { id: 'pending-1', userId: 'user-1', status: 'queued' }
        const renderQueued = pendingSend =>
            renderer.create(
                <Comment {...defaultProps} linkedEmail={undefined} comment={{ ...defaultProps.comment, pendingSend }} />
            )
        const opacityOf = node => StyleSheet.flatten(node.props.style || {}).opacity ?? 1
        const ancestorsOf = node => {
            const chain = []
            for (let parent = node.parent; parent; parent = parent.parent) chain.push(parent)
            return chain
        }

        test('renders the queued note on its own line below the header, not inside it', () => {
            const tree = renderQueued(queuedPendingSend)
            const header = tree.root.findByProps({ testID: 'feed-comment-header' })
            const content = tree.root.findByProps({ testID: 'feed-comment-content' })
            const status = tree.root.findByType(MessageSendStatus)

            expect(header.findAllByType(MessageSendStatus)).toHaveLength(0)
            expect(content.findAllByType(MessageSendStatus)).toHaveLength(0)
            expect(status.props).toEqual(
                expect.objectContaining({ prominent: true, dark: true, pendingSend: queuedPendingSend })
            )
            // Header, note and content are siblings in the comment column, in that order.
            const column = header.parent
            const siblings = column.children.filter(child => typeof child !== 'string')
            const index = node => siblings.findIndex(child => child === node || child.findAll(n => n === node).length)
            expect(index(header)).toBeLessThan(index(status))
            expect(index(status)).toBeLessThan(index(content))
        })

        test('dims the header and the text but keeps Send now / Remove fully opaque', () => {
            const tree = renderQueued(queuedPendingSend)
            const status = tree.root.findByType(MessageSendStatus)

            expect(opacityOf(tree.root.findByProps({ testID: 'feed-comment-header' }))).toBe(
                QUEUED_CONTENT_STYLE.opacity
            )
            expect(opacityOf(tree.root.findByProps({ testID: 'feed-comment-content' }))).toBe(
                QUEUED_CONTENT_STYLE.opacity
            )
            expect(ancestorsOf(status).every(node => opacityOf(node) === 1)).toBe(true)
            expect(status.findAllByProps({ accessibilityRole: 'button' }).length).toBeGreaterThanOrEqual(2)
        })

        test('keeps a pending or failed status inline in the header and does not dim the comment', () => {
            for (const status of ['pending', 'failed']) {
                const tree = renderQueued({ id: 'pending-2', userId: 'user-1', status })
                const header = tree.root.findByProps({ testID: 'feed-comment-header' })

                expect(header.findAllByType(MessageSendStatus)).toHaveLength(1)
                expect(header.findByType(MessageSendStatus).props.prominent).toBeUndefined()
                expect(opacityOf(header)).toBe(1)
                expect(opacityOf(tree.root.findByProps({ testID: 'feed-comment-content' }))).toBe(1)
            }
        })
    })

    describe('chat bubbles in the comment popup (AT-3236)', () => {
        const bubbleStyle = tree =>
            StyleSheet.flatten(tree.root.findByProps({ testID: 'feed-comment-bubble' }).props.style)
        const plain = { commentText: 'Bitte als Chat-Bubbles darstellen.', lastChangeDate: 1 }

        test('puts your own comment on the right and keeps header and text inside the bubble', () => {
            const tree = renderer.create(<Comment projectId="project-1" comment={{ ...plain, creatorId: 'me' }} />)
            const bubble = tree.root.findByProps({ testID: 'feed-comment-bubble' })
            expect(bubbleStyle(tree)).toEqual(expect.objectContaining({ alignSelf: 'flex-end', borderWidth: 1 }))
            expect(bubble.findAllByProps({ testID: 'feed-comment-header' }).length).toBeGreaterThan(0)
            expect(bubble.findAllByProps({ testID: 'feed-comment-content' }).length).toBeGreaterThan(0)
        })

        test("puts an assistant's answer and other people's comments on the left in another fill", () => {
            const other = bubbleStyle(
                renderer.create(<Comment projectId="project-1" comment={{ ...plain, creatorId: 'user-2' }} />)
            )
            useGetUserPresentationData.mockReturnValueOnce({ displayName: 'Carl', isAssistant: true })
            const answer = bubbleStyle(
                renderer.create(
                    <Comment projectId="project-1" comment={{ ...plain, creatorId: 'me', fromAssistant: true }} />
                )
            )
            const own = bubbleStyle(
                renderer.create(<Comment projectId="project-1" comment={{ ...plain, creatorId: 'me' }} />)
            )
            expect(other.alignSelf).toBe('flex-start')
            expect(answer.alignSelf).toBe('flex-start')
            expect(other.backgroundColor).toBeTruthy()
            expect(other.backgroundColor).not.toBe(own.backgroundColor)
        })

        test('shows the live Thinking card at the bubble width without a bubble around it', () => {
            useGetUserPresentationData.mockReturnValueOnce({ displayName: 'Carl', isAssistant: true })
            const style = bubbleStyle(
                renderer.create(
                    <Comment
                        projectId="project-1"
                        comment={{ ...plain, creatorId: 'carl', fromAssistant: true }}
                        contentOverride={<Text>Thinking</Text>}
                    />
                )
            )
            expect(style.alignSelf).toBe('flex-start')
            expect(style.width).toBeTruthy()
            expect(style.backgroundColor).toBeUndefined()
        })
    })
})

// AT-3317: the comment popup draws an answer's chat cards like the chat view does, and a card's
// object link closes the popup before the app opens the object.
jest.mock('../../../ChatsView/ChatDV/EditorView/ChatUi/ChatUiCard', () => {
    const React = require('react')
    const { TouchableOpacity } = require('react-native')
    const { useOpenChatUiPath } = require('../../../ChatsView/ChatDV/EditorView/ChatUi/ChatUiOpenLink')
    return function MockChatUiCard(props) {
        const open = useOpenChatUiPath()
        return React.createElement(TouchableOpacity, {
            testID: 'mock-chat-ui-card',
            card: props,
            onPress: () => open('/projects/project-1/tasks/task-a/properties'),
        })
    }
})
jest.mock('../../../../URLSystem/URLTrigger', () => ({
    __esModule: true,
    default: { processUrl: jest.fn(() => Promise.resolve()) },
}))
jest.mock('../../../../utils/NavigationService', () => ({ __esModule: true, default: { navigate: () => {} } }))

describe('feed Comment chat cards in the comment popup (AT-3317)', () => {
    const URLTrigger = require('../../../../URLSystem/URLTrigger').default
    const CARD = {
        version: 1,
        catalogId: 'https://alldone.app/a2ui/catalogs/chat/v1',
        fallbackText: 'Aufgaben',
        toolCallId: 'card_1',
        createdAt: 1,
        surface: {
            version: '1.0',
            createSurface: {
                surfaceId: 'card_1',
                catalogId: 'https://alldone.app/a2ui/catalogs/chat/v1',
                components: [{ id: 'root', component: 'ObjectCard', objectType: 'task', objectId: 'task-a' }],
            },
        },
    }
    const answer = { id: 'c1', commentText: 'Offene Aufgaben:', creatorId: 'cto', fromAssistant: true, ui: CARD }
    const { TouchableOpacity } = require('react-native')
    const cards = tree =>
        tree.root.findAll(node => node.type === TouchableOpacity && node.props.testID === 'mock-chat-ui-card')
    const renderAnswer = (props = {}, comment = answer) =>
        renderer.create(
            <Comment projectId="project-1" comment={comment} objectType="tasks" objectId="task-1" {...props} />
        )

    beforeEach(() => URLTrigger.processUrl.mockClear())

    test('draws the assistant’s card in the popup, recorded under the popup’s chat', () => {
        useGetUserPresentationData.mockReturnValue({ displayName: 'CTO', isAssistant: true })
        const tree = renderAnswer()
        const drawn = cards(tree)
        expect(drawn).toHaveLength(1)
        expect(drawn[0].props.card).toEqual(
            expect.objectContaining({
                ui: CARD,
                projectId: 'project-1',
                objectType: 'tasks',
                objectId: 'task-1',
                commentId: 'c1',
                assistantId: 'cto',
            })
        )
        // On a surface of its own inside the popup's bubble, so its text reads in both colour modes.
        const surfaces = tree.root.findAll(node => node.props.testID === 'feed-comment-cards')
        expect(surfaces.length).toBeGreaterThan(0)
        // AT-3350: with the page's palette, or the popup would keep that surface white in dark mode.
        expect(surfaces[0].props.dataSet).toEqual({ adPagePalette: 'true' })
        // The narrow popup gives a bubble with cards the bubble maximum, so titles are not cut.
        const bubble = tree.root.find(node => node.props.testID === 'feed-comment-bubble' && node.props.style)
        expect(StyleSheet.flatten(bubble.props.style).width).toBe(
            require('../../../ChatsView/ChatDV/EditorView/chatMessageBubble').CHAT_BUBBLE_MAX_WIDTH
        )
        useGetUserPresentationData.mockReset()
        useGetUserPresentationData.mockImplementation(() => ({ photoURL: 'avatar.png', displayName: 'Ada' }))
    })

    test('a card’s object link closes the popup first, then opens the object with the app’s router', () => {
        useGetUserPresentationData.mockReturnValue({ displayName: 'CTO', isAssistant: true })
        const calls = []
        URLTrigger.processUrl.mockImplementation((navigation, path) => {
            calls.push(`open ${path}`)
            return Promise.resolve()
        })
        const tree = renderAnswer({ onNavigateAway: () => calls.push('close popup') })
        cards(tree)[0].props.onPress()
        expect(calls).toEqual(['close popup', 'open /projects/project-1/tasks/task-a/properties'])
        useGetUserPresentationData.mockReset()
        useGetUserPresentationData.mockImplementation(() => ({ photoURL: 'avatar.png', displayName: 'Ada' }))
    })

    test('no card while the answer is still written, for a member’s own comment, or without the chat', () => {
        useGetUserPresentationData.mockReturnValue({ displayName: 'CTO', isAssistant: true })
        expect(cards(renderAnswer({ showCards: false }))).toHaveLength(0)
        expect(cards(renderAnswer({ objectType: undefined }))).toHaveLength(0)
        expect(cards(renderAnswer({ contentOverride: <Text>Thinking</Text> }))).toHaveLength(0)
        useGetUserPresentationData.mockReturnValue({ displayName: 'Ada' })
        const member = renderAnswer({}, { ...answer, creatorId: 'me', fromAssistant: false })
        expect(cards(member)).toHaveLength(0)
        expect(member.root.findAll(node => node.props.testID === 'feed-comment-cards')).toHaveLength(0)
        useGetUserPresentationData.mockReset()
        useGetUserPresentationData.mockImplementation(() => ({ photoURL: 'avatar.png', displayName: 'Ada' }))
    })
})

describe('a press on a card keeps the popup composer’s focus (AT-3317)', () => {
    const press = target => {
        const event = { target, preventDefault: jest.fn() }
        keepComposerFocus(event)
        return event.preventDefault.mock.calls.length > 0
    }
    test('a link or button on a card does not blur the composer on mousedown', () => {
        const link = document.createElement('a')
        const row = document.createElement('div')
        link.append(row)
        expect(press(row)).toBe(true)
    })
    test('a text field on a card (a Form) still takes the focus', () => {
        const input = document.createElement('input')
        const textarea = document.createElement('textarea')
        expect(press(input)).toBe(false)
        expect(press(textarea)).toBe(false)
    })
})

// AT-3395
it('tints a comment about another project than the chat’s and names that project', () => {
    const show = projectId => {
        let tree
        renderer.act(() => {
            tree = renderer.create(
                <Comment
                    projectId="p1"
                    comment={{
                        id: 'c1',
                        commentText: 'Done',
                        lastChangeDate: 1,
                        creatorId: 'anna',
                        fromAssistant: true,
                        sourceObject: { projectId, objectType: 'tasks', objectId: 't1' },
                    }}
                />
            )
        })
        const bubble = tree.root.findAllByProps({ testID: 'feed-comment-bubble' })[0]
        return {
            style: StyleSheet.flatten(bubble.props.style),
            chips: tree.root.findAll(node => node.type === Text && node.props.children === 'Alldone Product'),
        }
    }
    const other = show('p2')
    const same = show('p1')
    expect(other.style.backgroundColor).not.toBe(same.style.backgroundColor)
    expect(other.style.alignSelf).toBe(same.style.alignSelf)
    expect(other.chips).toHaveLength(1)
    expect(same.chips).toHaveLength(0)
})
