/**
 * @jest-environment jsdom
 */

import React from 'react'
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import renderer, { act } from 'react-test-renderer'

import MessageItemBody from './MessageItemBody'
import AssistantProgress from './AssistantProgress'
import StopAssistantRunButton from './StopAssistantRunButton'
import { cancelAssistantRun } from '../../../../utils/backends/Assistants/assistantRuns'
import { resetStopRequests } from './stopAssistantRunRequests'
import McpAppViews from './McpAppViews'

jest.mock('../../../../i18n/TranslationService', () => ({
    translate: value => value,
}))
jest.mock('../../../Feeds/TextParser/CommentElementsParser', () => 'CommentElementsParser')
jest.mock('./quoteParserFunctions', () => ({
    divideQuotedText: text => [{ type: 'text', text }],
}))
jest.mock('./QuotedText', () => 'QuotedText')
jest.mock('./codeParserFunctions', () => ({
    divideCodeText: text => [{ type: 'text', text }],
}))
jest.mock('./CodeText', () => 'CodeText')
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../Feeds/Utils/HelperFunctions', () => ({
    parseFeedComment: text =>
        text
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .map(value =>
                value.startsWith('https://link') ? { type: 'url', link: value } : { type: 'text', text: value }
            ),
    TEXT_ELEMENT: 'text',
    HASH_ELEMENT: 'hash',
    URL_ELEMENT: 'url',
    MENTION_ELEMENT: 'mention',
    EMAIL_ELEMENT: 'email',
}))
jest.mock('../../../Tags/HashTag', () => 'HashTag')
jest.mock('../../../Tags/LinkTag', () => 'LinkTag')
jest.mock('../../../Tags/MentionTag', () => 'MentionTag')
jest.mock('../../../Tags/EmailTag', () => 'EmailTag')
jest.mock('../../../TaskListView/Utils/TasksHelper', () => ({
    getDataFromMention: jest.fn(),
}))
jest.mock('../../../Tags/GmailTag', () => 'GmailTag')
jest.mock('../../../TaskListView/EmailLine/emailLineHelper', () => ({
    openUrlInNewTab: jest.fn(),
    resolveUnsubscribeUrl: jest.fn(),
}))
jest.mock('../../../TaskListView/EmailLine/EmailTaskAction', () => 'EmailTaskAction')
jest.mock('../../../../utils/backends/Chats/markChatCommentsAsRead', () => ({
    markAlldoneChatsReadForLinkedEmails: jest.fn(),
}))
jest.mock('./VmInteractionCard', () => 'VmInteractionCard')
// Same reason as the line above: the card subscribes to redux and to a Firestore listener, and this
// suite renders without a Provider.
jest.mock('./BrowserApprovalCard', () => 'BrowserApprovalCard')
// The app views of an answer (MCP Apps, e.g. Judy) watch Firestore too; this stub counts its mounts.
let mockAppViewsMounts = 0
jest.mock('./McpAppViews', () => {
    const React = require('react')
    return function McpAppViews() {
        React.useEffect(() => {
            mockAppViewsMounts++
        }, [])
        return null
    }
})
jest.mock('./messageLoadingState', () => ({
    ...jest.requireActual('./messageLoadingState'),
    isAwaitingVmInteraction: jest.fn(() => false),
}))
jest.mock('react-redux', () => ({
    useSelector: selector => selector({ loggedUser: { uid: 'user-1' } }),
}))
jest.mock('../../../../utils/backends/Assistants/assistantRuns', () => ({
    cancelAssistantRun: jest.fn(() => Promise.resolve()),
}))

describe('MessageItemBody markdown heading spacing', () => {
    test('adds top spacing to section headings without shifting an opening heading', () => {
        const tree = renderer.create(
            <MessageItemBody
                projectId="project-1"
                commentText={'# Opening heading\nParagraph\n## After paragraph\n- List item\n### After list'}
                creatorData={{ isAssistant: true }}
            />
        )
        const headings = tree.root.findAllByProps({ testID: 'markdown-heading' })

        expect(headings).toHaveLength(3)
        expect(StyleSheet.flatten(headings[0].props.style).marginTop).toBeUndefined()
        expect(StyleSheet.flatten(headings[1].props.style).marginTop).toBe(16)
        expect(StyleSheet.flatten(headings[2].props.style).marginTop).toBe(16)
    })
})

// 2026-12-28: your own bubble is the strong blue, so its text is white; an answer keeps the text tokens.
describe('MessageItemBody on the strong blue of your own bubble', () => {
    const textColors = onAccent => {
        let tree
        act(() => {
            tree = renderer.create(
                <MessageItemBody
                    messageId="m"
                    projectId="p"
                    commentText={
                        '## Title\nplain **bold**\n- item\n1. first\n- [x] done\n| A | B |\n|---|---|\n| 1 | 2 |'
                    }
                    creatorData={{}}
                    onAccent={onAccent}
                />
            )
        })
        return new Set(tree.root.findAllByType(Text).map(node => StyleSheet.flatten(node.props.style).color))
    }

    test('writes every kind of line in white', () => {
        expect([...textColors(true)]).toEqual(['#FFFFFF'])
    })

    test('draws table lines in the translucent white, not in the page grey', () => {
        let tree
        act(() => {
            tree = renderer.create(
                <MessageItemBody
                    messageId="m"
                    projectId="p"
                    commentText={'| A | B |\n|---|---|\n| 1 | 2 |'}
                    creatorData={{}}
                    onAccent={true}
                />
            )
        })
        const borders = tree.root
            .findAllByType(View)
            .map(node => StyleSheet.flatten(node.props.style)?.borderColor)
            .filter(Boolean)
        expect(new Set(borders)).toEqual(new Set(['rgba(255, 255, 255, 0.4)']))
    })

    test('leaves answers in the text tokens', () => {
        expect(textColors(false).has('#FFFFFF')).toBe(false)
    })
})

describe('MessageItemBody list items in a narrow chat (AT-2917)', () => {
    // A wrapping column sizes its flex line to the widest unbreakable token, so a file path in a
    // list item pushed the item (and the Assistant Mode chat with it) wider than the pane.
    test.each([
        ['bullet', '- components/ChatsView/ChatDV/EditorView/MessageItemBody.js'],
        ['numbered', '1. components/ChatsView/ChatDV/EditorView/MessageItemBody.js'],
        ['checkbox', '- [ ] components/ChatsView/ChatDV/EditorView/MessageItemBody.js'],
    ])('%s content may shrink and never wraps as a flex column', (_kind, commentText) => {
        const tree = renderer.create(
            <MessageItemBody projectId="project-1" commentText={commentText} creatorData={{ isAssistant: true }} />
        )
        const content = tree.root.findAllByType(View).filter(node => StyleSheet.flatten(node.props.style)?.flex === 1)
        expect(content).toHaveLength(1)
        const style = StyleSheet.flatten(content[0].props.style)
        expect(style.flexWrap).toBeUndefined()
        expect(style.minWidth).toBe(0)
    })
})

describe('MessageItemBody loading card cancellation', () => {
    beforeEach(() => {
        resetStopRequests()
        cancelAssistantRun.mockClear()
    })

    const renderLoadingMessage = kind => {
        let tree
        act(() => {
            tree = renderer.create(
                <MessageItemBody
                    projectId="project-1"
                    objectType="tasks"
                    chat={{ id: 'task-1' }}
                    messageId="comment-1"
                    commentText="Working"
                    creatorData={{ isAssistant: true }}
                    isLoading={true}
                    assistantRun={{ kind, status: 'running', runId: 'run-1', activity: { phase: 'thinking' } }}
                />
            )
        })
        return tree
    }

    test('keeps one Stop inside the live card, outside the scrolling activity, and cancels the same run', async () => {
        const tree = renderLoadingMessage('chat')
        const card = tree.root.findByType(AssistantProgress)
        expect(tree.root.findAllByType(StopAssistantRunButton)).toHaveLength(1)
        expect(card.findAllByType(StopAssistantRunButton)).toHaveLength(1)
        expect(card.findByType(ScrollView).findAllByType(StopAssistantRunButton)).toHaveLength(0)
        const button = card.findByType(TouchableOpacity)
        expect(StyleSheet.flatten(button.props.style).minHeight).toBe(44)

        await act(async () => button.props.onPress())

        expect(cancelAssistantRun).toHaveBeenCalledTimes(1)
        expect(cancelAssistantRun).toHaveBeenCalledWith({
            projectId: 'project-1',
            objectType: 'tasks',
            objectId: 'task-1',
            commentId: 'comment-1',
            runKind: 'chat',
            runId: 'run-1',
        })
        expect(card.findByType(TouchableOpacity).props.disabled).toBe(true)
        act(() => tree.unmount())
    })

    test('retains the standalone Stop for VM messages without a live-activity card', () => {
        const tree = renderLoadingMessage('vm_job')
        expect(tree.root.findAllByType(AssistantProgress)).toHaveLength(0)
        expect(tree.root.findAllByType(StopAssistantRunButton)).toHaveLength(1)
        expect(tree.root.findByType(StopAssistantRunButton).props.variant).toBe('standalone')
        act(() => tree.unmount())
    })
})

// A view (e.g. Judy) is recorded while the run is still working and opens by itself only while it is
// fresh (two minutes). The views used to be watched only once the answer was done, so a run that kept
// working for longer (five minutes on 2026-11-03) never opened its view at all.
describe('MessageItemBody app views', () => {
    const answer = isLoading => (
        <MessageItemBody
            projectId="project-1"
            objectType="topics"
            chat={{ id: 'topic-1' }}
            messageId="comment-1"
            commentText={isLoading ? 'Working' : 'Judy ist offen.'}
            creatorData={{ isAssistant: true }}
            isLoading={isLoading}
            assistantRun={isLoading ? { kind: 'chat', status: 'running', runId: 'run-1' } : null}
        />
    )

    test('are watched while the answer is still being written and stay mounted when it finishes', () => {
        mockAppViewsMounts = 0
        let tree
        act(() => {
            tree = renderer.create(answer(true))
        })
        expect(tree.root.findByType(McpAppViews).props.commentId).toBe('comment-1')
        act(() => tree.update(answer(false)))
        expect(tree.root.findAllByType(McpAppViews)).toHaveLength(1)
        // A remount would forget which views already opened by themselves and open them again.
        expect(mockAppViewsMounts).toBe(1)
        act(() => tree.unmount())
    })

    test('belong only to assistant answers', () => {
        let tree
        act(() => {
            tree = renderer.create(
                <MessageItemBody
                    projectId="project-1"
                    objectType="topics"
                    chat={{ id: 'topic-1' }}
                    messageId="comment-2"
                    commentText="lass mal mit Judy Job arbeiten"
                    creatorData={{ isAssistant: false }}
                />
            )
        })
        expect(tree.root.findAllByType(McpAppViews)).toHaveLength(0)
        act(() => tree.unmount())
    })
})

describe('MessageItemBody tool cards (AT-3209)', () => {
    const ChatUiCard = require('./ChatUi/ChatUiCard').default
    const CATALOG = 'https://alldone.app/a2ui/catalogs/chat/v1'
    const textCard = (surfaceId, text, createdAt) => ({
        version: 1,
        catalogId: CATALOG,
        fallbackText: text,
        toolCallId: surfaceId,
        createdAt,
        surface: {
            version: '1.0',
            createSurface: {
                surfaceId,
                catalogId: CATALOG,
                components: [{ id: 'root', component: 'Text', text }],
            },
        },
    })
    const uiState = { card_ui: { answered: true } }
    const answer = creatorData => (
        <MessageItemBody
            projectId="project-1"
            objectType="topics"
            chat={{ id: 'topic-1' }}
            messageId="comment-3"
            commentText="Fertig."
            creatorData={creatorData}
            toolCards={[textCard('tool_a', 'From the first call', 1), null, textCard('tool_b', 'From the second', 2)]}
            ui={textCard('card_ui', 'The chosen card', 3)}
            uiState={uiState}
            assistantId="anna"
        />
    )

    test('draws the cards tool calls attached first, in call order, then the chosen card, each with the state', () => {
        let tree
        act(() => {
            tree = renderer.create(answer({ isAssistant: true }))
        })
        const cards = tree.root.findAllByType(ChatUiCard)
        expect(cards.map(card => card.props.ui.surface.createSurface.surfaceId)).toEqual([
            'tool_a',
            'tool_b',
            'card_ui',
        ])
        cards.forEach(card => {
            expect(card.props.uiState).toBe(uiState)
            expect(card.props).toEqual(
                expect.objectContaining({ projectId: 'project-1', objectId: 'topic-1', assistantId: 'anna' })
            )
        })
        act(() => tree.unmount())
    })

    test('belong only to assistant answers', () => {
        let tree
        act(() => {
            tree = renderer.create(answer({ isAssistant: false }))
        })
        expect(tree.root.findAllByType(ChatUiCard)).toHaveLength(0)
        act(() => tree.unmount())
    })

    // A card an MCP client posted with add_chat_comment (AT-3209, docs/claude/mcp.md "Chat cards over
    // MCP"): the user's own comment, drawn only with the server's stamp for that same user.
    describe('on a comment an MCP client posted', () => {
        const stamped = (author = { via: 'mcp', viaClient: 'Claude', uid: 'user-1' }) => ({
            ...textCard('card_mcp', 'Which day?', 4),
            toolCallId: null,
            assistantId: null,
            author,
        })
        const comment = ({ ui, via = 'mcp', creatorId = 'user-1' } = {}) => (
            <MessageItemBody
                projectId="project-1"
                objectType="chats"
                chat={{ id: 'topic-1', type: 'topics' }}
                messageId="comment-9"
                commentText="Please pick a day."
                creatorData={{ isAssistant: false }}
                ui={ui}
                toolCards={[textCard('tool_x', 'Never on a member comment', 1)]}
                uiState={uiState}
                assistantId={creatorId}
                creatorId={creatorId}
                via={via}
            />
        )
        const cardsOf = element => {
            let tree
            act(() => {
                tree = renderer.create(element)
            })
            const cards = tree.root.findAllByType(ChatUiCard).map(card => card.props)
            act(() => tree.unmount())
            return cards
        }

        test('draws its card, with no assistant to answer a reply', () => {
            const cards = cardsOf(comment({ ui: stamped() }))
            expect(cards).toHaveLength(1)
            expect(cards[0]).toEqual(
                expect.objectContaining({
                    ui: stamped(),
                    uiState,
                    projectId: 'project-1',
                    objectType: 'topics',
                    objectId: 'topic-1',
                    commentId: 'comment-9',
                    assistantId: null,
                })
            )
        })

        test.each([
            ['a card without the stamp', { ui: textCard('card_mcp', 'Forged', 4) }],
            ['a stamp for another user', { ui: stamped({ via: 'mcp', uid: 'user-2' }) }],
            ['a stamp without the MCP marker', { ui: stamped({ uid: 'user-1' }) }],
            ['a comment without the MCP marker', { ui: stamped(), via: null }],
            ['a comment by someone else', { ui: stamped(), creatorId: 'user-2' }],
        ])('draws nothing for %s', (_, props) => {
            expect(cardsOf(comment(props))).toHaveLength(0)
        })
    })
})

// AT-3457: a streamed answer renders several times a second. Lines that did not change must keep their
// elements (React skips those), while links stay numbered through the whole message.
describe('MessageItemBody while an answer grows', () => {
    const body = commentText => <MessageItemBody projectId="project-1" commentText={commentText} chat={{ id: 'c' }} />
    const lineOf = (tree, text) =>
        tree.root.findAll(node => node.type === Text && node.props.children?.includes?.(text))[0]?.props
    const links = tree => tree.root.findAllByType('LinkTag').map(({ props }) => `${props.link} ${props.text}`)

    it('keeps the lines above and renders the changed one', () => {
        let tree
        act(() => {
            tree = renderer.create(body('Erste\nZweite'))
        })
        const first = lineOf(tree, 'Erste')
        act(() => tree.update(body('Erste\nZweite waechst\nDritte')))
        expect(first).toBeTruthy()
        expect(lineOf(tree, 'Erste')).toBe(first)
        expect(lineOf(tree, 'waechst')).toBeTruthy()
        expect(lineOf(tree, 'Dritte')).toBeTruthy()
    })

    it('keeps the links numbered when lines are kept and when one comes in above', () => {
        let tree
        act(() => {
            tree = renderer.create(body('https://link/a\nText\nhttps://link/b'))
        })
        act(() => tree.update(body('https://link/a\nText\nhttps://link/b\nhttps://link/c')))
        expect(links(tree)).toEqual(['https://link/a Link 1', 'https://link/b Link 2', 'https://link/c Link 3'])
        act(() => tree.update(body('https://link/a https://link/x\nText\nhttps://link/b')))
        expect(links(tree)).toEqual(['https://link/a Link 1', 'https://link/x Link 2', 'https://link/b Link 3'])
    })
})
