import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import AnnaConversation, { ANNA_TEMPLATES_COMPACT_WIDTH } from './AnnaConversation'
import { createObjectMessage } from '../../utils/backends/Chats/chatsComments'
import { getId, runHttpsCallableFunction } from '../../utils/backends/firestore'
import { commentOutbox } from '../../utils/backends/Chats/commentOutbox'
import { threadRunGate } from '../../utils/backends/Chats/threadRunGate'
import { setAnnaWorkspaceContext } from '../../utils/annaWorkspaceContext'
import { loadAnnaActivityContent } from './annaActivityContent'
import { publishAnnaActivityContext } from './annaActivityContext'
import { markAnnaActivityRead } from './annaActivityReadState'
import { annaActivityHistory } from './annaActivityHistory'
import { updateNewAttachmentsData } from '../Feeds/Utils/HelperFunctions'
import { insertAttachmentInsideEditor, insertFilesAsAttachments } from '../Feeds/CommentsTextInput/textInputHelper'
import { installAppResumeListener } from '../../utils/appResume'
import { generateTaskFromPreConfig } from '../../utils/assistantHelper'
jest.mock('../UIComponents/Ghosts/ghostAnimation', () => ({
    ...jest.requireActual('../UIComponents/Ghosts/ghostAnimation'),
    useReducedMotion: () => mockReducedMotion,
}))
jest.mock('./annaActivityContent', () => ({ loadAnnaActivityContent: jest.fn().mockResolvedValue(null) }))
jest.mock('../../utils/connectionState', () => ({ isBrowserOffline: () => false }))
let mockReducedMotion = true
let mockActivityState
const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockActivityState),
    useDispatch: () => mockDispatch,
}))
jest.mock('../../utils/NavigationService', () => ({ __esModule: true, default: { navigate: jest.fn() } }))

// Keep the real Anna composer and send lifecycle; model the shared Quill input
// as a textarea here. Real embed insertion is exercised by the browser harness.
let mockRichInputProps
jest.mock('react-quill-new', () => ({ Quill: { import: () => require('quill-delta').default } }))
jest.mock('../Feeds/CommentsTextInput/textInputHelper', () => ({
    TASK_THEME: 'task',
    NEW_ATTACHMENT: '1',
    insertAttachmentInsideEditor: jest.fn(),
    insertFilesAsAttachments: jest.fn(({ files, startIndex }) => ({
        addedFiles: Array.from(files),
        nextCursorIndex: startIndex + 3 * files.length,
    })),
}))
let mockTrafficLimited = false
jest.mock('../Premium/PremiumHelper', () => ({ checkIsLimitedByTraffic: () => mockTrafficLimited }))
jest.mock('../Feeds/CommentsTextInput/CustomTextInput3', () => {
    const React = require('react')
    const Delta = require('quill-delta').default
    return React.forwardRef((props, ref) => {
        mockRichInputProps = props
        const node = React.useRef(null)
        // As Quill and react-quill (AT-3346): the caret outlives a DOM blur, and changing the content puts
        // it back, which focuses the editor. Only the editor's own blur() forgets it.
        const rememberedCaret = React.useRef(false)
        const [text, setText] = React.useState(props.initialTextExtended || '')
        const current = React.useRef(props)
        current.current = props
        const change = value => {
            node.current.value = value
            setText(value)
            current.current.onChangeText(value)
        }
        React.useImperativeHandle(ref, () => ({
            focus: () => node.current.focus(),
            clear: () => {
                change('')
                if (rememberedCaret.current) node.current.focus()
            },
            clearAndSetContent: change,
        }))
        React.useLayoutEffect(() => {
            props.setEditor({
                root: node.current,
                hasFocus: () => node.current.ownerDocument.activeElement === node.current,
                blur: () => {
                    rememberedCaret.current = false
                    node.current.blur()
                },
                getSelection: () => ({
                    index: node.current.selectionStart,
                    length: node.current.selectionEnd - node.current.selectionStart,
                }),
                getText: (index, length) => (node.current.value + '\n').slice(index, index + length),
                getLength: () => node.current.value.length + 1,
                updateContents: delta => {
                    change(
                        new Delta()
                            .insert(node.current.value)
                            .compose(delta)
                            .ops.map(op => op.insert)
                            .join('')
                    )
                    if (rememberedCaret.current) node.current.focus()
                },
                setSelection: index => {
                    node.current.focus()
                    node.current.setSelectionRange(index, index)
                },
            })
        }, [])
        return (
            <textarea
                ref={node}
                value={text}
                placeholder={props.placeholder}
                disabled={props.disabledEdition}
                onFocus={() => (rememberedCaret.current = true)}
                onChange={event => change(event.target.value)}
            />
        )
    })
})

let mockDictation
// AT-3025: the second mic, in the send button's place while the draft is empty.
let mockSendSlotDictation
let mockAttachments
jest.mock('../Feeds/AddFeed/AddFeedAttachButton', () => props => {
    mockAttachments = props
    return <button type="button" aria-label="Select kind of file to add" disabled={props.isDisabled} />
})
// AT-3032: the assistant line's own Templates button, reused next to the +.
let mockTemplates
jest.mock('../MyDayView/AssistantLine/AssistantOptions/Search/AssistantTaskSearchButtonWrapper', () => props => {
    mockTemplates = props
    return <button type="button" aria-label="Templates" data-compact={props.compact ? 'true' : 'false'} />
})
// AT-3162: the model button right of Templates, and the comment popup's per-thread model state it
// drives (the real hook is pinned in ThreadAssistantModelUI.test.js).
let mockModelButton
jest.mock('../ChatsView/ChatDV/EditorView/BotOption/ComposerModelButton', () => props => {
    mockModelButton = props
    return <button type="button" aria-label="Select model" data-compact={props.compact ? 'true' : 'false'} />
})
let mockThreadModel = { model: null, isSupported: true }
const mockUpdateThreadModel = jest.fn()
const mockUseThreadAssistantModel = jest.fn(() => ({ ...mockThreadModel, updateModel: mockUpdateThreadModel }))
jest.mock('../ChatsView/ChatDV/EditorView/BotOption/threadAssistantModelState', () => ({
    useThreadAssistantModel: (...args) => mockUseThreadAssistantModel(...args),
}))
let mockDictationSupported = true
jest.mock('../../hooks/useRambleRecorder', () => ({ isDictationSupported: () => mockDictationSupported }))
jest.mock('../UIControls/RambleButton', () => ({
    __esModule: true,
    RAMBLE_PHASE_IDLE: 'idle',
    // Like the real button, an idle mic that is not `visible` renders nothing (it stays mounted).
    default: props => {
        if (props.variant === 'send') mockSendSlotDictation = props
        else mockDictation = props
        if (props.visible === false) return null
        return <button type="button" aria-label="Dictate" data-variant={props.variant || 'inline'} />
    },
}))
const mockContextUpdate = jest.fn().mockResolvedValue(undefined)
const mockContextSet = jest.fn().mockResolvedValue(undefined)
let mockMessages = []
const mockThreadMessages = {}
// Threads whose messages have not arrived yet (useGetMessages reports loaded: false).
const mockUnloadedThreads = new Set()
jest.mock(
    '../../hooks/Chats/useGetMessages',
    () => (_a, _b, _projectId, chatId, _type, limit) =>
        mockUnloadedThreads.has(chatId)
            ? Object.assign([], { loaded: false })
            : Object.assign((mockThreadMessages[chatId] || mockMessages).slice(-limit), { loaded: true })
)
const mockMessageRender = jest.fn()
jest.mock('../ChatsView/ChatDV/EditorView/MessageItemBody', () => props => {
    mockMessageRender(props.messageId)
    return <div>{props.commentText}</div>
})
jest.mock('../../utils/backends/Chats/chatsComments', () => ({ createObjectMessage: jest.fn() }))
jest.mock('../../utils/backends/Chats/commentOutbox', () => ({
    commentOutbox: { retry: jest.fn(), read: jest.fn() },
}))
jest.mock('../Feeds/Utils/HelperFunctions', () => ({
    STAYWARD_COMMENT: 'stayward',
    updateNewAttachmentsData: jest.fn(),
}))
// What the AT-2922 thread gate's listeners see (AT-3058). null = no listener, as in most tests.
let mockGateComments = null
const mockGateListeners = new Set()
const mockEmitGateComments = comments => {
    mockGateComments = comments
    const snapshot = {
        metadata: { fromCache: false },
        forEach: fn => mockGateComments.forEach(({ id, ...data }) => fn({ id, data: () => data })),
    }
    mockGateListeners.forEach(listener => listener(snapshot))
}
jest.mock('../../utils/backends/firestore', () => ({
    getId: jest.fn(() => 'm1'),
    getDb: () => ({
        doc: () => ({ update: mockContextUpdate, set: mockContextSet }),
        collection: path => {
            // Only the thread gate's comments: the shared activity timeline (AT-3239) is another listener.
            if (!mockGateComments || !path.startsWith('chatComments/'))
                throw new Error('No thread listener in this test')
            const query = {
                orderBy: () => query,
                limit: () => query,
                where: () => query,
                onSnapshot: (_options, next) => {
                    mockGateListeners.add(next)
                    mockEmitGateComments(mockGateComments)
                    return () => mockGateListeners.delete(next)
                },
            }
            return query
        },
    }),
    runHttpsCallableFunction: jest.fn(),
}))
jest.mock('../../utils/assistantHelper', () => ({
    CHAT_INPUT_LIMIT_IN_CHARACTERS: 10000,
    generateTaskFromPreConfig: jest.fn(),
}))
jest.mock('../ChatsView/Utils/ChatHelper', () => ({ getTimestampInMilliseconds: value => value }))
jest.mock('../../i18n/TranslationService', () => ({
    translate: (text, values = {}) => text.replace(/%{(\w+)}/g, (_, key) => values[key] ?? ''),
}))
jest.mock('../ChatsView/ChatDV/EditorView/AssistantThinking3D/AssistantThinking3D', () => ({
    __esModule: true,
    default: () => null,
    useAssistantThinking3DEnabled: () => false,
}))
jest.mock('./useAnnaMessageReadState', () => jest.fn())
// AT-3075: the writes are pinned in annaActivityReadState.test.js; here only what is asked for.
jest.mock('./annaActivityReadState', () => ({ markAnnaActivityRead: jest.fn() }))
const mockCreators = {}
jest.mock('../ContactsView/Utils/ContactsHelper', () => ({
    getUserPresentationData: id => mockCreators[id] || { uid: id, displayName: id },
}))
let root, container
const render = (overrides = {}) =>
    act(() =>
        root.render(
            <AnnaConversation
                conversation={{ projectId: 'p1', id: 'anna_u1', assistantId: 'a1' }}
                assistant={{ displayName: 'Existing assistant' }}
                user={{ uid: 'u1', gold: 100 }}
                call={{ status: 'idle' }}
                onExpand={() => {}}
                {...overrides}
            />
        )
    )
const click = text =>
    act(async () => [...container.querySelectorAll('button')].find(node => node.textContent === text).click())
const submit = () =>
    act(async () =>
        container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    )
const type = value =>
    act(() => {
        const input = container.querySelector('textarea')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
    })
const deferred = () => {
    let resolve, reject
    const promise = new Promise((yes, no) => {
        resolve = yes
        reject = no
    })
    return { promise, resolve, reject }
}
beforeEach(() => {
    mockActivityState = {
        loggedUser: { uid: 'u1' },
        loggedUserProjects: [{ id: 'p1', name: 'Launch' }],
        followedFeedsData: {},
        projectChatNotifications: {},
    }
    global.IS_REACT_ACT_ENVIRONMENT = true
    jest.clearAllMocks()
    let messageSequence = 0
    getId.mockImplementation(() => `m${++messageSequence}`)
    localStorage.clear()
    mockDictation = null
    mockSendSlotDictation = null
    mockAttachments = null
    mockTemplates = null
    mockDictationSupported = true
    mockTrafficLimited = false
    mockMessages = []
    Object.keys(mockThreadMessages).forEach(key => delete mockThreadMessages[key])
    mockUnloadedThreads.clear()
    Object.keys(mockCreators).forEach(key => delete mockCreators[key])
    createObjectMessage.mockResolvedValue('m1')
    updateNewAttachmentsData.mockImplementation(async (_projectId, text) => text)
    runHttpsCallableFunction.mockResolvedValue({})
    commentOutbox.retry.mockResolvedValue(undefined)
    commentOutbox.read.mockReturnValue(null)
    setAnnaWorkspaceContext(null)
    threadRunGate.reset()
    mockGateComments = null
    mockGateListeners.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

// AT-3308: the pill floats over the log (no row of its own) and stays keyboard-operable: activated
// from the keyboard it jumps to the end and hands focus to the log, not to the page body.
it.each([
    ['a click', pill => pill.click()],
    // React's handler runs before the composer's document listener that cancels every Enter.
    [
        'Enter',
        pill => pill.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    ],
])(
    'jumps to the latest messages from the floating pill with %s and keeps keyboard focus in the conversation',
    (_, press) => {
        const ref = React.createRef()
        render({ ref })
        const log = container.querySelector('[role="log"]')
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1200 })
        Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
        log.scrollTop = 100
        act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
        mockMessages = [{ id: 'first', creatorId: 'u1', created: 1, commentText: 'First message' }]
        render({ ref })
        const pill = container.querySelector('.anna-chat-pills .anna-latest')
        expect(pill.tagName).toBe('BUTTON')
        expect(pill.getAttribute('type')).toBe('button')
        expect(pill.textContent).toBe('Latest messages ↓')
        // The pill row sits between the log and the composer, as a sibling of both.
        expect(pill.closest('.anna-chat-pills').previousElementSibling.className).toBe('anna-messages-fade')
        expect(pill.closest('.anna-chat-pills').previousElementSibling.previousElementSibling).toBe(log)

        pill.focus()
        expect(document.activeElement).toBe(pill)
        act(() => press(pill))
        expect(log.scrollTop).toBe(1200)
        expect(container.querySelector('.anna-latest')).toBeNull()
        expect(document.activeElement).toBe(log)
    }
)

// AT-3438: further up with nothing new below it is a bare arrow; a new message makes it the pill.
it('offers an arrow whenever the reader is not at the end of the chat', () => {
    jest.useFakeTimers()
    try {
        render({ ref: React.createRef() })
        const log = container.querySelector('[role="log"]')
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1200 })
        Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
        const scrollTo = top => {
            log.scrollTop = top
            act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
            act(() => jest.advanceTimersByTime(200))
        }
        scrollTo(900)
        expect(container.querySelector('.anna-latest')).toBeNull()
        scrollTo(870)
        const arrow = container.querySelector('.anna-latest')
        expect(arrow.className).toContain('anna-latest-arrow')
        expect(arrow.getAttribute('aria-label')).toBe('Jump to newest message')
        expect(arrow.textContent).not.toContain('Latest messages')
        const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        act(() => arrow.dispatchEvent(press))
        expect(press.defaultPrevented).toBe(true)
        scrollTo(900)
        expect(container.querySelector('.anna-latest')).toBeNull()
    } finally {
        jest.useRealTimers()
    }
})

it('returns to the latest messages on request, preserves the draft and resumes following messages', () => {
    const ref = React.createRef()
    render({ ref })
    type('Keep this draft')
    const log = container.querySelector('[role="log"]')
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1200 })
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
    log.scrollTop = 100
    act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
    mockMessages = [{ id: 'first', creatorId: 'u1', created: 1, commentText: 'First message' }]
    render({ ref })
    expect(log.scrollTop).toBe(100)
    expect(container.querySelector('.anna-latest')).not.toBeNull()

    act(() => ref.current.scrollToLatest())
    expect(log.scrollTop).toBe(1200)
    expect(container.querySelector('.anna-latest')).toBeNull()
    expect(container.querySelector('textarea').value).toBe('Keep this draft')
    act(() => ref.current.focusInput())
    expect(document.activeElement).toBe(container.querySelector('textarea'))
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1500 })
    mockMessages = [...mockMessages, { id: 'second', creatorId: 'u1', created: 2, commentText: 'Next message' }]
    render({ ref })
    expect(log.scrollTop).toBe(1500)
})

it.each(['mode', 'pane'])('returns to the bottom on every %s activation after reading older messages', activation => {
    const ref = React.createRef()
    render({ ref })
    type('Keep my draft')
    const log = container.querySelector('[role="log"]')
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1200 })
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
    for (let cycle = 0; cycle < 3; cycle++) {
        log.scrollTop = 100
        act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
        render({ ref, active: activation !== 'mode', visible: false })
        render({ ref, active: true, visible: true })
        expect(log.scrollTop).toBe(1200)
        expect(container.querySelector('textarea').value).toBe('Keep my draft')
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1500 })
        mockMessages = [{ id: `loaded-${cycle}`, creatorId: 'u1', created: 1, commentText: 'Loaded later' }]
        render({ ref })
        expect(log.scrollTop).toBe(1500)
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1200 })
    }
})

it('settles returning activity and late previews before paint while keeping live motion and manual reading', async () => {
    jest.useFakeTimers()
    mockReducedMotion = false
    const details = deferred()
    loadAnnaActivityContent.mockReturnValueOnce(details.promise)
    render()
    const log = container.querySelector('[role="log"]')
    // JSDOM does not clamp scrollTop to the bottom like a browser.
    let top = 0
    Object.defineProperty(log, 'scrollTop', {
        configurable: true,
        get: () => top,
        set: value => {
            top = Math.min(value, log.scrollHeight - log.clientHeight)
        },
    })
    let height = 900
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
    Object.defineProperty(log, 'scrollHeight', {
        configurable: true,
        get: () =>
            height +
            log.querySelectorAll('.anna-activity-notice').length * 100 +
            log.querySelectorAll('.anna-activity-preview').length * 36,
    })
    render({ active: false, visible: false })
    mockActivityState.followedFeedsAmount = 8
    mockActivityState.followedFeedsData = {
        p1: Array.from({ length: 8 }, (_, i) => ({
            id: 'event' + i,
            objectId: 'item' + i,
            objectTypes: 'tasks',
            lastChangeDate: Date.now(),
        })),
    }
    render()
    expect(log.scrollHeight).toBe(1700)
    expect(log.scrollTop).toBe(1400)
    await act(async () => details.resolve({ version: 1, objectName: 'Item', preview: 'A preview', actorName: '' }))
    expect(log.scrollTop).toBe(1436)

    height += 40
    mockMessages = [{ id: 'live', creatorId: 'u1', created: Date.now(), commentText: 'New' }]
    render()
    expect(log.scrollTop).toBe(1436)
    act(() => jest.advanceTimersByTime(32))
    expect(log.scrollTop).toBeGreaterThan(1436)
    log.scrollTop = 100
    act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
    mockActivityState.followedFeedsData = {
        p1: [
            ...mockActivityState.followedFeedsData.p1,
            { id: 'late', objectId: 'later', objectTypes: 'tasks', lastChangeDate: Date.now() },
        ],
    }
    render()
    act(() => jest.advanceTimersByTime(500))
    expect(log.scrollTop).toBe(100)
    expect(container.querySelector('.anna-latest')).not.toBeNull()
})

it('snaps when the first history or a different full page arrives after opening', () => {
    jest.useFakeTimers()
    mockReducedMotion = false
    mockUnloadedThreads.add('anna_u1')
    const ref = React.createRef()
    render({ ref })
    const log = container.querySelector('[role="log"]')
    let height = 900
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height })
    act(() => ref.current.scrollToLatest())
    mockUnloadedThreads.clear()
    for (const page of [1, 2]) {
        height += 1000
        mockMessages = Array.from({ length: 50 }, (_, i) => ({
            id: 'm' + page + '-' + i,
            creatorId: 'u1',
            created: page * 100 + i,
            commentText: 'History',
        }))
        render({ ref })
        expect(log.scrollTop).toBe(height)
    }
})

it('scrolls an async-mounted conversation even when the user has focused the workspace', () => {
    const workspace = document.createElement('input')
    document.body.appendChild(workspace)
    workspace.focus()
    const height = jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1200)
    const viewport = jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
    try {
        render()
        expect(container.querySelector('[role="log"]').scrollTop).toBe(1200)
        expect(document.activeElement).toBe(workspace)
    } finally {
        height.mockRestore()
        viewport.mockRestore()
        workspace.remove()
    }
})

it('follows viewport resizing after focus without pulling a reader away from older messages', () => {
    const originalObserver = global.ResizeObserver
    const observers = []
    global.ResizeObserver = class {
        constructor(callback) {
            this.callback = callback
            this.observe = jest.fn()
            this.disconnect = jest.fn()
            observers.push(this)
        }
    }
    try {
        const ref = React.createRef()
        render({ ref })
        const log = container.querySelector('[role="log"]')
        const observer = observers.find(item => item.observe.mock.calls.some(([node]) => node === log))
        expect(observer).toBeDefined()
        // Observe the content box as well: a late image can grow the content
        // while the fixed-height message viewport remains exactly the same.
        expect(observer.observe).toHaveBeenCalledWith(log.firstElementChild)
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1200 })
        Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
        act(() => observer.callback())
        expect(log.scrollTop).toBe(1200)
        log.scrollTop = 100
        act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
        act(() => observer.callback())
        expect(log.scrollTop).toBe(100)
        render({ ref, visible: false })
        Object.defineProperty(log, 'clientHeight', { configurable: true, value: 0 })
        act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
        render({ ref, visible: true })
        Object.defineProperty(log, 'clientHeight', { configurable: true, value: 300 })
        act(() => observer.callback())
        expect(log.scrollTop).toBe(1200)
        act(() => ref.current.scrollToLatest())
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1500 })
        act(() => observer.callback())
        expect(log.scrollTop).toBe(1500)
        act(() => root.unmount())
        expect(observer.disconnect).toHaveBeenCalledTimes(1)
    } finally {
        global.ResizeObserver = originalObserver
    }
})

it('orders the toolbar as +, model and Templates on the left, then mic, call and send on the right (AT-3029, AT-3032, AT-3162)', () => {
    render()
    const labels = selector =>
        [...container.querySelector(selector).querySelectorAll('button')].map(node => node.getAttribute('aria-label'))
    expect(labels('.anna-composer-tools')).toEqual(['Select kind of file to add', 'Select model', 'Templates'])
    // An empty draft shows its mic in Send's place (AT-3025), still on the right.
    expect(labels('.anna-composer-actions')).toEqual(['Talk with Existing assistant', 'Dictate'])
    type('Draft')
    expect(labels('.anna-composer-tools')).toEqual(['Select kind of file to add', 'Select model', 'Templates'])
    expect(labels('.anna-composer-actions')).toEqual(['Dictate', 'Talk with Existing assistant', 'Send message'])
    // Offline hides only the mic; the rest keep their places.
    render({ offline: true })
    expect(labels('.anna-composer-tools')).toEqual(['Select kind of file to add', 'Select model', 'Templates'])
    expect(labels('.anna-composer-actions')).toEqual(['Talk with Existing assistant', 'Send message'])
})

describe('no project chip in the composer (AT-3055) and Templates beside the + (AT-3032)', () => {
    it('shows no project chip: the editor is the first control of the draft', () => {
        render()
        expect(container.querySelector('.anna-composer-project')).toBeNull()
        expect(container.querySelector('.anna-project-chip')).toBeNull()
        const buttonsAndEditor = [...container.querySelectorAll('.anna-composer-draft button, textarea')]
        expect(buttonsAndEditor[0].tagName).toBe('TEXTAREA')
    })

    it('ignores a project switcher handed in by an older caller', () => {
        const renderProjectSwitcher = jest.fn(() => <button type="button" className="anna-project-chip" />)
        render({ renderProjectSwitcher })
        expect(renderProjectSwitcher).not.toHaveBeenCalled()
        expect(container.querySelector('.anna-project-chip')).toBeNull()
    })

    it('opens the assistant line Templates for the chat’s project and assistant', () => {
        render({ assistant: { uid: 'default-assistant', displayName: 'Existing assistant' } })
        expect(mockTemplates).toEqual(
            expect.objectContaining({ preferredAssistantId: 'a1', preferredProjectId: 'p1', compact: false })
        )
        // Opens upwards over the window, not pushed into the workspace pane's viewport.
        expect(mockTemplates.position[0]).toBe('top')
        expect(mockTemplates.getPopoverViewport()).toEqual(
            expect.objectContaining({ top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight })
        )
        render({
            conversation: { projectId: 'p2', id: 'anna_u1' },
            assistant: { uid: 'default-assistant', displayName: 'Existing assistant' },
        })
        expect(mockTemplates).toEqual(
            expect.objectContaining({ preferredAssistantId: 'default-assistant', preferredProjectId: 'p2' })
        )
    })

    it('names this chat as the origin, so a template announces its new task here (AT-3082)', () => {
        render({
            conversation: { projectId: 'p2', id: 'AnnaChat20261118u1', assistantId: 'a1' },
            assistant: { uid: 'a1', displayName: 'Anna' },
        })
        expect(mockTemplates.originConversation).toEqual({
            projectId: 'p2',
            objectType: 'topics',
            objectId: 'AnnaChat20261118u1',
        })
    })

    it('shows Templates as an icon in a narrow composer', () => {
        const originalObserver = global.ResizeObserver
        const observers = []
        global.ResizeObserver = class {
            constructor(callback) {
                this.callback = callback
                this.observe = jest.fn()
                this.disconnect = jest.fn()
                observers.push(this)
            }
        }
        try {
            render()
            const form = container.querySelector('form')
            const observer = observers.find(item => item.observe.mock.calls.some(([node]) => node === form))
            expect(observer).toBeDefined()
            const width = value =>
                jest.spyOn(form, 'getBoundingClientRect').mockReturnValue({ width: value, toJSON: () => ({}) })
            width(ANNA_TEMPLATES_COMPACT_WIDTH - 1)
            act(() => observer.callback())
            expect(mockTemplates.compact).toBe(true)
            width(ANNA_TEMPLATES_COMPACT_WIDTH)
            act(() => observer.callback())
            expect(mockTemplates.compact).toBe(false)
            // A hidden pane measures 0: keep the last real layout instead of flipping.
            width(0)
            act(() => observer.callback())
            expect(mockTemplates.compact).toBe(false)
            act(() => root.unmount())
            expect(observer.disconnect).toHaveBeenCalledTimes(1)
        } finally {
            global.ResizeObserver = originalObserver
        }
    })
})

describe('model selection right of Templates (AT-3162)', () => {
    beforeEach(() => {
        mockModelButton = undefined
        mockThreadModel = { model: null, isSupported: true }
        mockUpdateThreadModel.mockClear()
        mockUseThreadAssistantModel.mockClear()
    })

    it('sits directly left of Templates, on the left side of the toolbar', () => {
        render()
        const tools = [...container.querySelectorAll('.anna-composer-tools button')].map(node =>
            node.getAttribute('aria-label')
        )
        expect(tools).toEqual(['Select kind of file to add', 'Select model', 'Templates'])
        expect(container.querySelector('.anna-composer-actions [aria-label="Select model"]')).toBeNull()
    })

    it('pins the chat on screen, through the comment popup’s per-thread model state', () => {
        render({
            conversation: { projectId: 'p2', id: 'AnnaChat20261126u1', assistantId: 'a1' },
            assistant: { uid: 'a1', displayName: 'Anna', model: 'MODEL_GPT6_SOL' },
        })
        expect(mockUseThreadAssistantModel).toHaveBeenLastCalledWith('p2', 'AnnaChat20261126u1', 'topics')
        expect(mockModelButton.selectedModel).toBeNull()
        expect(mockModelButton.assistantModel).toBe('MODEL_GPT6_SOL')
        // The picker's choice is stored on the thread exactly as the comment popup stores it.
        expect(mockModelButton.onSelectModel).toBe(mockUpdateThreadModel)
        // Opens upwards over the window, like Templates beside it.
        expect(mockModelButton.position[0]).toBe('top')
        expect(mockModelButton.getPopoverViewport()).toEqual(
            expect.objectContaining({ top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight })
        )
    })

    it('shows the model already pinned on this chat', () => {
        mockThreadModel = { model: 'MODEL_DEEPSEEK_V4_FLASH', isSupported: true }
        render()
        expect(mockModelButton.selectedModel).toBe('MODEL_DEEPSEEK_V4_FLASH')
    })

    // The pin is a field of the chat the message is answered in; askToBotSecondGen never carries a
    // model and the server resolves it there (AT-2502). So what must hold is that the chat the button
    // pins is the chat the message goes to, and that sending does not rewrite the pin.
    it('sends into the chat it pins, and sending leaves the pin alone', async () => {
        mockThreadModel = { model: 'MODEL_DEEPSEEK_V4_FLASH', isSupported: true }
        render()
        expect(mockUseThreadAssistantModel).toHaveBeenLastCalledWith('p1', 'anna_u1', 'topics')
        await click('Show me my tasks')
        await submit()
        await act(async () => {})
        expect(runHttpsCallableFunction).toHaveBeenCalledWith(
            'askToBotSecondGen',
            expect.objectContaining({ projectId: 'p1', objectId: 'anna_u1', objectType: 'topics' }),
            { timeout: 3600000 }
        )
        const [, request] = runHttpsCallableFunction.mock.calls.find(([name]) => name === 'askToBotSecondGen')
        expect(request).not.toHaveProperty('model')
        expect(mockUpdateThreadModel).not.toHaveBeenCalled()
    })

    it('is not offered for a chat that cannot carry a pin', () => {
        mockThreadModel = { model: null, isSupported: false }
        render()
        expect(container.querySelector('[aria-label="Select model"]')).toBeNull()
    })

    it('cannot pin while another project’s chat is still opening', () => {
        render({ switching: true })
        expect(mockModelButton.disabled).toBe(true)
        render({ switching: false })
        expect(mockModelButton.disabled).toBe(false)
    })

    // AT-3162 follow-up: the model button is icon only at every width, so only Templates follows the
    // composer width; the model button is never handed a width tier.
    it('keeps the model button icon only while Templates drops its label', () => {
        const originalObserver = global.ResizeObserver
        const observers = []
        global.ResizeObserver = class {
            constructor(callback) {
                this.callback = callback
                this.observe = jest.fn()
                this.disconnect = jest.fn()
                observers.push(this)
            }
        }
        try {
            render()
            const form = container.querySelector('form')
            const observer = observers.find(item => item.observe.mock.calls.some(([node]) => node === form))
            const width = value =>
                jest.spyOn(form, 'getBoundingClientRect').mockReturnValue({ width: value, toJSON: () => ({}) })
            for (const [value, templatesCompact] of [
                [1000, false],
                [ANNA_TEMPLATES_COMPACT_WIDTH, false],
                [ANNA_TEMPLATES_COMPACT_WIDTH - 1, true],
            ]) {
                width(value)
                act(() => observer.callback())
                expect(mockTemplates.compact).toBe(templatesCompact)
                expect(mockModelButton).not.toHaveProperty('compact')
            }
        } finally {
            global.ResizeObserver = originalObserver
        }
    })
})

it('renders the assistant picker inside the composer toolbar directly left of the + button', () => {
    render({
        assistantPicker: (
            <button type="button" data-testid="composer-assistant-picker">
                Anna Alldone
            </button>
        ),
    })
    const tools = container.querySelector('.anna-composer-tools')
    const children = [...tools.children]
    const assistantIdx = children.findIndex(node => node.classList.contains('anna-composer-assistant'))
    const attachmentIdx = children.findIndex(node => node.classList.contains('anna-composer-attachment'))
    expect(assistantIdx).toBe(0)
    expect(attachmentIdx).toBe(1)
    expect(children[assistantIdx].querySelector('[data-testid="composer-assistant-picker"]')).not.toBeNull()
})

it('places the shared attachment picker in the toolbar and inserts the selected file', () => {
    render()
    const tools = container.querySelector('.anna-composer-tools')
    expect(tools.querySelector('[aria-label="Select kind of file to add"]')).not.toBeNull()
    expect(mockAttachments.compact).toBe(true)
    expect(mockAttachments.projectId).toBe('p1')
    mockAttachments.addAttachmentTag('plan.pdf', 'blob:plan')
    expect(insertAttachmentInsideEditor).toHaveBeenCalledWith(0, expect.any(Object), 'plan.pdf', 'blob:plan')
    // The mic is never next to the + (AT-3029): an empty draft has it in the send slot (AT-3025),
    // with text it sits on the right before the call button.
    const actions = container.querySelector('.anna-composer-actions')
    expect(tools.querySelector('[aria-label="Dictate"]')).toBeNull()
    type('Draft')
    expect(tools.querySelector('[aria-label="Dictate"]')).toBeNull()
    expect(actions.querySelector('[aria-label="Dictate"][data-variant="inline"]')).not.toBeNull()
})

it.each([{ offline: true }, { conversation: { id: 'anna_u1', assistantId: 'a1' } }])(
    'disables attachments when unavailable: %j',
    props => {
        render(props)
        expect(container.querySelector('[aria-label="Select kind of file to add"]').disabled).toBe(true)
    }
)

it('disables the attachment picker during dictation', () => {
    render()
    act(() => mockDictation.onPhaseChange('recording'))
    expect(mockAttachments.isDisabled).toBe(true)
    mockAttachments.addAttachmentTag('plan.pdf', 'blob:plan')
    expect(insertAttachmentInsideEditor).not.toHaveBeenCalled()
})

const fileToken = (uri, name = 'plan.pdf', isNew = '1') =>
    `EbDsQTD14ahtSR5${uri}EbDsQTD14ahtSR5${name}EbDsQTD14ahtSR5${isNew}`

it('uploads files to the resolved conversation before saving or dispatching and keeps the next draft intact', async () => {
    const upload = deferred()
    const localText = `Review ${fileToken('blob:plan')}`
    const uploadedText = `Review ${fileToken('https://storage.example/plan.pdf', 'plan.pdf', 'false')}`
    updateNewAttachmentsData.mockReturnValueOnce(upload.promise)
    render({ resolveConversation: async () => ({ projectId: 'p2', id: 'today', assistantId: 'a2' }) })
    type(localText)
    await submit()
    expect(updateNewAttachmentsData).toHaveBeenCalledWith('p2', localText)
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    type('My next draft')
    await act(async () => upload.resolve(uploadedText))
    expect(createObjectMessage.mock.calls[0].slice(0, 3)).toEqual(['p2', 'today', uploadedText])
    expect(runHttpsCallableFunction.mock.calls[0][1].projectId).toBe('p2')
    expect(container.querySelector('textarea').value).toBe('My next draft')
})

it('retries an assistant request without uploading or saving its files again', async () => {
    const uploadedText = fileToken('https://storage.example/plan.pdf', 'plan.pdf', 'false')
    updateNewAttachmentsData.mockResolvedValueOnce(uploadedText)
    runHttpsCallableFunction.mockRejectedValueOnce(new Error('Try again'))
    render()
    type(fileToken('blob:plan'))
    await submit()
    await click('Retry')
    expect(updateNewAttachmentsData).toHaveBeenCalledTimes(1)
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(createObjectMessage.mock.calls[0][2]).toBe(uploadedText)
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(2)
    expect(runHttpsCallableFunction.mock.calls[1][1].messageId).toBe('m1')
})

it('keeps a partial upload retryable and never posts a local blob reference', async () => {
    const firstUploaded = fileToken('https://storage.example/one.pdf', 'one.pdf', 'false')
    const secondLocal = fileToken('blob:two', 'two.pdf')
    const partialText = `${firstUploaded} ${secondLocal}`
    const completeText = `${firstUploaded} ${fileToken('https://storage.example/two.pdf', 'two.pdf', 'false')}`
    updateNewAttachmentsData.mockResolvedValueOnce(partialText).mockResolvedValueOnce(completeText)
    render()
    type(`${fileToken('blob:one', 'one.pdf')} ${secondLocal}`)
    await submit()
    expect(container.textContent).toContain('Task attachment upload failed')
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(commentOutbox.retry).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    type('My next draft')
    await click('Retry')
    expect(updateNewAttachmentsData).toHaveBeenLastCalledWith('p1', partialText)
    expect(createObjectMessage.mock.calls[0][2]).toBe(completeText)
    expect(createObjectMessage.mock.calls[0][11].id).toBe('m1')
    expect(container.querySelector('textarea').value).toBe('My next draft')
})

it.each([
    'O2TI5plHBf1QfdYblob:photoO2TI5plHBf1QfdYblob:previewO2TI5plHBf1QfdYphoto.pngO2TI5plHBf1QfdY1',
    'ptPQsef7OeB5eWdblob:videoptPQsef7OeB5eWdvideo.webmptPQsef7OeB5eWd1',
])('also blocks failed image and video uploads: %s', async text => {
    render()
    type(text)
    await submit()
    expect(updateNewAttachmentsData).toHaveBeenCalledWith('p1', text)
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Task attachment upload failed')
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    mockReducedMotion = true
    jest.restoreAllMocks()
    jest.useRealTimers()
    delete global.IS_REACT_ACT_ENVIRONMENT
})

it.each([
    'https://alldone.app/projects/p1/tasks/task-1/properties',
    'https://alldone.app/projects/p1/goals/goal-1/properties',
    'https://alldone.app/projects/p2/notes/note-1/editor',
    'https://alldone.app/projects/p1/chats/chat-1/chat',
    '@KarlM2mVOSjAVPPKweLContact#contact-1',
    '@CarlM2mVOSjAVPPKweLCode#assistant-2',
])('preserves the serialized reference through send and retry: %s', async reference => {
    runHttpsCallableFunction.mockRejectedValueOnce(new Error('Try again'))
    render()
    type(`Please review ${reference}`)
    await submit()
    expect(createObjectMessage.mock.calls[0][2]).toBe(`Please review ${reference}`)
    expect(createObjectMessage.mock.calls[0][9]).toBe('a1')
    expect(runHttpsCallableFunction.mock.calls[0][1].assistantId).toBe('a1')
    expect(container.querySelector('textarea').value).toBe('')
    type('My next draft')
    await click('Retry')
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(2)
    expect(container.querySelector('textarea').value).toBe('My next draft')
})

it('selects a mention with Enter without submitting and sends only after the picker closes', async () => {
    render()
    type('@task')
    mockRichInputProps.setMentionsModalActive(true)
    const enter = () =>
        container
            .querySelector('textarea')
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await act(async () => enter())
    expect(createObjectMessage).not.toHaveBeenCalled()
    type('https://alldone.app/projects/p1/tasks/task-1/properties')
    mockRichInputProps.setMentionsModalActive(false)
    await act(async () => enter())
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(container.querySelector('textarea').value).toBe('')
})

it('inserts dictation at the selection and leaves it in the composer for review', async () => {
    render()
    type('Please replace this tomorrow.')
    const input = container.querySelector('textarea')
    act(() => {
        input.focus()
        input.setSelectionRange(7, 19)
        container.querySelector('[aria-label="Dictate"]').focus()
        mockDictation.onTextReady('create a task')
    })
    expect(mockDictation.projectId).toBe('p1')
    expect(mockDictation.targetKind).toBe('generic')
    // A tap-started take never calls onSubmit; only a held one does (AT-2929).
    expect(typeof mockDictation.onSubmit).toBe('function')
    expect(input.value).toBe('Please create a task tomorrow.')
    expect(input.selectionStart).toBe(20)
    expect(document.activeElement).toBe(input)
    expect(createObjectMessage).not.toHaveBeenCalled()
    await submit()
    expect(createObjectMessage.mock.calls[0][2]).toBe('Please create a task tomorrow.')
})

it('preserves text typed while transcription runs and prevents competing calls or partial sends', async () => {
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    render({ call: { status: 'idle', startCall, endCall: jest.fn() } })
    type('First draft')
    const pendingResult = mockDictation.onTextReady
    act(() => mockDictation.onPhaseChange('recording'))
    const phone = container.querySelector('[aria-label="Talk with Existing assistant"]')
    expect(phone.disabled).toBe(true)
    expect(container.querySelector('[aria-label="Send message"]').disabled).toBe(true)
    act(() => mockDictation.onPhaseChange('processing'))
    type('Updated draft: ')
    expect(mockDictation.getCurrentText()).toBe('Updated draft: ')
    await submit()
    expect(createObjectMessage).not.toHaveBeenCalled()
    act(() => {
        pendingResult('Remember the meeting.')
        mockDictation.onPhaseChange('idle')
    })
    expect(container.querySelector('textarea').value).toBe('Updated draft: Remember the meeting.')
    expect(phone.disabled).toBe(false)
    expect(startCall).not.toHaveBeenCalled()
})

describe('a voice message asked for by the iOS widget (PT-5866)', () => {
    const projectId = 'p1'
    const ask = (props = {}) => {
        const onComposeRequestHandled = jest.fn()
        const composeRequest = { id: Date.now(), projectId }
        const conversation = { projectId, id: 'chat', assistantId: 'a1' }
        const show = extra =>
            render({ visible: true, conversation, composeRequest, onComposeRequestHandled, ...props, ...extra })
        show()
        return { show, onComposeRequestHandled }
    }
    const write = () => ({ id: Date.now(), projectId, action: 'write' })
    const requests = () => [mockDictation.startRequest, mockSendSlotDictation.startRequest]

    it("starts the empty composer's microphone and sends", () => {
        const { onComposeRequestHandled } = ask()
        expect(requests()).toEqual([null, expect.objectContaining({ submit: true })])
        expect(onComposeRequestHandled).toHaveBeenCalledTimes(1)
        act(() => mockSendSlotDictation.onStartRequestHandled())
        expect(requests()).toEqual([null, null])
    })

    it('only adds to a draft that is already there', () => {
        render({ visible: true, conversation: { projectId, id: 'chat', assistantId: 'a1' } })
        type('Half-written draft')
        ask()
        expect(requests()).toEqual([expect.objectContaining({ submit: false }), null])
    })

    it.each([
        ['is on screen', { visible: false }],
        ['has switched', { switching: true }],
        ['is the default project', { conversation: { projectId: 'p2', id: 'other', assistantId: 'a2' } }],
    ])('waits until the chat %s', (_name, props) => {
        const { show, onComposeRequestHandled } = ask(props)
        expect(requests()).toEqual([null, null])
        expect(onComposeRequestHandled).not.toHaveBeenCalled()
        show({ visible: true, switching: false, conversation: { projectId, id: 'chat', assistantId: 'a1' } })
        expect(requests()[1]).toEqual(expect.objectContaining({ submit: true }))
    })

    it('focuses the composer to write, without the microphone', () => {
        const { show, onComposeRequestHandled } = ask({ visible: false, composeRequest: write() })
        const input = container.querySelector('textarea')
        expect(document.activeElement).not.toBe(input)
        mockDictationSupported = false
        show({ visible: true })
        mockDictationSupported = true
        expect(document.activeElement).toBe(input)
        expect(onComposeRequestHandled).toHaveBeenCalledTimes(1)
        expect(requests()).toEqual([null, null])
    })

    it('is dropped during a call and when it waited too long', () => {
        const during = ask({ call: { status: 'active' } })
        expect(during.onComposeRequestHandled).toHaveBeenCalledTimes(1)
        const late = ask({ composeRequest: { id: Date.now() - 60000, projectId } })
        expect(late.onComposeRequestHandled).toHaveBeenCalledTimes(1)
        expect(requests()).toEqual([null, null])
    })
})

describe('hold the microphone to send (AT-2929)', () => {
    // The real RambleButton calls onTextReady and then, only for a held take, onSubmit — both
    // while its phase is still 'processing'. Model exactly that order here.
    const holdAndRelease = async transcript => {
        act(() => mockDictation.onPhaseChange('recording'))
        act(() => mockDictation.onPhaseChange('processing'))
        await act(async () => {
            mockDictation.onTextReady(transcript)
            mockDictation.onSubmit(transcript)
        })
        act(() => mockDictation.onPhaseChange('idle'))
    }

    it('sends the transcript immediately on release, without a second click', async () => {
        render()
        await holdAndRelease('Call Sam tomorrow.')
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(createObjectMessage.mock.calls[0][2]).toBe('Call Sam tomorrow.')
        const input = container.querySelector('textarea')
        expect(input.value).toBe('')
        // Sending by voice must not open the keyboard on a phone.
        expect(document.activeElement).not.toBe(input)
    })

    it('sends what was typed before together with the transcript', async () => {
        render()
        type('Please')
        await holdAndRelease('remember the meeting.')
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(createObjectMessage.mock.calls[0][2]).toBe('Please remember the meeting.')
    })

    it('sends once even if the release is reported twice', async () => {
        render()
        await holdAndRelease('Only once.')
        await act(async () => mockDictation.onSubmit('Only once.'))
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
    })

    it('never sends the typed draft when the take produced no transcript', async () => {
        render()
        type('Half-written draft')
        await holdAndRelease('   \n')
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('Half-written draft')
    })

    it('does not let an earlier tap-started take arm a later empty hold', async () => {
        render()
        // Tap: the transcript is inserted for review and nothing is sent.
        act(() => mockDictation.onTextReady('Reviewed text'))
        expect(createObjectMessage).not.toHaveBeenCalled()
        await holdAndRelease('')
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('Reviewed text')
    })

    it('keeps the transcript in the composer when sending is not possible', async () => {
        render({ user: { uid: 'u1', gold: 0 } })
        await holdAndRelease('No Gold left.')
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('No Gold left.')
        expect(container.querySelector('.anna-gold-notice [role="alert"]').textContent).toContain("You're out of Gold")
    })

    it('does not send while the selected project chat is still being resolved', async () => {
        render({ switching: true })
        await holdAndRelease('Wait for the project.')
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('Wait for the project.')
    })
})

it('keeps dictation available while the assistant is answering another message', async () => {
    const pending = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(pending.promise)
    render()
    type('First message')
    await submit()
    expect(container.querySelector('[aria-label="Dictate"]')).not.toBeNull()
    act(() => mockDictation.onTextReady('Second message'))
    expect(container.querySelector('textarea').value).toBe('Second message')
    await act(async () => pending.resolve({}))
})

it('keeps workspace focus when a transcript arrives and does not expand a hidden chat', () => {
    const onExpand = jest.fn()
    render({ onExpand })
    const input = container.querySelector('textarea')
    const pendingResult = mockDictation.onTextReady
    render({ visible: false, onExpand })
    act(() => pendingResult('A saved draft'))
    expect(input.value).toBe('A saved draft')
    expect(document.activeElement).not.toBe(input)
    expect(onExpand).not.toHaveBeenCalled()
})

it('ignores empty dictation and hides the microphone during calls or without browser support', () => {
    render()
    type('Keep this draft')
    act(() => mockDictation.onTextReady('   \n'))
    expect(container.querySelector('textarea').value).toBe('Keep this draft')
    render({ call: { status: 'active' } })
    expect(container.querySelector('[aria-label="Dictate"]').closest('[inert]')).not.toBeNull()
    mockDictationSupported = false
    render()
    expect(container.querySelector('[aria-label="Dictate"]')).toBeNull()
    expect(container.querySelector('textarea').disabled).toBe(false)
})

it('shows only the currently opened view, without posting a message or starting an assistant run (AT-2914)', () => {
    const tasks = { surface: 'alldone', path: '/tasks', title: 'Alldone.app - Tasks' }
    render({ pageContext: tasks })
    render({ pageContext: { ...tasks } })
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(1)
    expect(container.querySelector('.anna-context-notice').textContent).toContain('Looking at: Tasks')
    render({ pageContext: { ...tasks, path: '/other-project/tasks' } })
    render({ pageContext: { surface: 'browser', path: 'https://example.com', title: 'Example' } })
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(1)
    expect(container.querySelector('.anna-context-notice').textContent).toContain('Looking at: Example')
    render({ pageContext: tasks })
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(1)
    expect(container.querySelector('.anna-context-notice').textContent).toContain('Looking at: Tasks')
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
})

it('shows linked red activity between messages without posting to the assistant', () => {
    jest.useFakeTimers()
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000)
    render()
    mockMessages = [{ id: 'm1', creatorId: 'u1', created: 1500, commentText: 'Working here' }]
    now.mockReturnValue(2000)
    mockActivityState.followedFeedsAmount = 1
    mockActivityState.followedFeedsData = {
        p1: [{ id: 'feed1', objectId: 'task1', objectTypes: 'tasks', lastChangeDate: 1900, entryText: 'created task' }],
    }
    mockActivityState.projectChatNotifications = {
        p1: {
            totalFollowed: 1,
            otherChat: { totalFollowed: 1, followedNotifications: [{ commentId: 'message1', date: 1950 }] },
        },
    }
    render()
    act(() => jest.advanceTimersByTime(300))
    const links = [...container.querySelectorAll('.anna-activity-notice a')]
    // A task opens itself; a chat whose object type is not known yet opens its own chat object,
    // which is resolved on click — never the followed chats inbox (AT-2906).
    expect(links.map(link => link.getAttribute('href'))).toEqual([
        '/projects/p1/tasks/task1/properties',
        '/projects/p1/chats/otherChat/chat',
    ])
    expect(links[0].querySelector('.anna-activity-title').textContent).toBe('created task')
    expect(links[1].querySelector('.anna-activity-title').textContent).toBe('New chat message')
    // AT-3046: this thread's own project is not repeated on its cards.
    expect(links[0].querySelector('.anna-activity-meta')).toBeNull()
    expect(container.querySelector('.anna-messages').textContent.indexOf('Working here')).toBeLessThan(
        container.querySelector('.anna-messages').textContent.indexOf('created task')
    )
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    now.mockRestore()
})

it('marks still unread activity cards with an unread edge until their badge clears (AT-3046, red since AT-3075)', () => {
    jest.useFakeTimers()
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000)
    // Feeds only come from the account's own projects; AT-3239 shows cards only for those.
    mockActivityState.loggedUserProjects = [...mockActivityState.loggedUserProjects, { id: 'p2', name: 'Other' }]
    render()
    now.mockReturnValue(2000)
    mockActivityState.followedFeedsAmount = 2
    mockActivityState.followedFeedsData = {
        p1: [{ id: 'feed1', objectId: 'task1', objectTypes: 'tasks', lastChangeDate: 1900, entryText: 'created task' }],
        p2: [{ id: 'feed2', objectId: 'task2', objectTypes: 'tasks', lastChangeDate: 1950, entryText: 'created task' }],
    }
    render()
    const cards = () => [...container.querySelectorAll('.anna-activity-notice a')]
    expect(cards()).toHaveLength(2)
    expect(cards().map(card => card.classList.contains('anna-activity-card-unread'))).toEqual([true, true])
    // A card from another project names it; one from this thread's project does not.
    expect(cards()[0].querySelector('.anna-activity-meta')).toBeNull()
    expect(cards()[1].querySelector('.anna-activity-meta')).not.toBeNull()
    // The first task is read elsewhere: its badge clears, its card stays but turns grey.
    mockActivityState.followedFeedsAmount = 1
    mockActivityState.followedFeedsData = { p2: mockActivityState.followedFeedsData.p2 }
    render()
    expect(cards()).toHaveLength(2)
    expect(cards().map(card => card.classList.contains('anna-activity-card-unread'))).toEqual([false, true])
    now.mockRestore()
})

describe('mark as read in Assistant mode (AT-3075)', () => {
    const cards = () => [...container.querySelectorAll('.anna-activity-notice')]
    const cardButton = card => card.querySelector('button[data-anna-mark-read]')
    const markAll = () => container.querySelector('.anna-chat-pills .anna-mark-all-read')
    // Two red (followed) items arrive while the chat is open: a task change and a chat message.
    const arrive = () => {
        jest.useFakeTimers()
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000)
        render()
        now.mockReturnValue(2000)
        mockActivityState.followedFeedsAmount = 1
        mockActivityState.followedFeedsData = {
            p1: [
                {
                    id: 'feed1',
                    objectId: 'task1',
                    objectTypes: 'tasks',
                    lastChangeDate: 1900,
                    entryText: 'created task',
                },
            ],
        }
        mockActivityState.projectChatNotifications = {
            p1: {
                totalFollowed: 2,
                chatA: {
                    totalFollowed: 2,
                    followedNotifications: [
                        { commentId: 'message1', date: 1950 },
                        { commentId: 'message2', date: 1960 },
                    ],
                },
            },
        }
        render()
        act(() => jest.advanceTimersByTime(300))
        now.mockRestore()
    }
    // What the read-state listeners deliver once the write lands: the badge source is empty.
    const badgesClear = (keep = {}) => {
        mockActivityState = {
            ...mockActivityState,
            followedFeedsAmount: keep.feed ? 1 : 0,
            followedFeedsData: keep.feed ? mockActivityState.followedFeedsData : {},
            projectChatNotifications: keep.chat ? mockActivityState.projectChatNotifications : {},
        }
        render()
    }
    beforeEach(() => markAnnaActivityRead.mockReset().mockResolvedValue(undefined))

    it("offers a button on each unread card that marks that card's items through the read state", async () => {
        arrive()
        expect(cards()).toHaveLength(2)
        expect(cards().map(card => !!cardButton(card))).toEqual([true, true])
        await act(async () => cardButton(cards()[1]).click())
        expect(markAnnaActivityRead).toHaveBeenCalledTimes(1)
        expect(markAnnaActivityRead.mock.calls[0][0].map(notice => notice.id)).toEqual([
            'chat/p1/chatA/message1',
            'chat/p1/chatA/message2',
        ])
        // Nothing was sent to the assistant, and the card did not navigate anywhere.
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    })

    it('turns the card grey and drops its button once the badge clears, not before', async () => {
        arrive()
        await act(async () => cardButton(cards()[1]).click())
        // The click alone hides nothing: the edge follows the persisted badge state.
        expect(cards()[1].querySelector('a').classList.contains('anna-activity-card-unread')).toBe(true)
        badgesClear({ feed: true })
        expect(cards()).toHaveLength(2)
        expect(cards().map(card => card.querySelector('a').classList.contains('anna-activity-card-unread'))).toEqual([
            true,
            false,
        ])
        expect(cardButton(cards()[1])).toBeNull()
        expect(cardButton(cards()[0])).not.toBeNull()
    })

    it('marks every unread card on screen with the ✓✓ at the right end of the "Unread only" pill', async () => {
        arrive()
        expect(markAll()).not.toBeNull()
        expect(markAll().getAttribute('aria-label')).toBe('Anna activity mark all read')
        expect(markAll()).toBe(container.querySelector('.anna-unread-pill').lastElementChild)
        expect(markAll().closest('.anna-messages')).toBeNull()
        await act(async () => markAll().click())
        expect(markAnnaActivityRead).toHaveBeenCalledTimes(1)
        expect(markAnnaActivityRead.mock.calls[0][0].map(notice => notice.id).sort()).toEqual([
            'chat/p1/chatA/message1',
            'chat/p1/chatA/message2',
            'feed/p1/tasks/task1/feed1',
        ])
        badgesClear()
        expect(markAll()).toBeNull()
        expect(cards().every(card => !cardButton(card))).toBe(true)
    })

    it('stays for a single unread card, which can be far up in the chat', () => {
        arrive()
        badgesClear({ feed: true })
        expect(cards().filter(card => cardButton(card))).toHaveLength(1)
        expect(markAll()).not.toBeNull()
    })
})

describe('"Unread only" in Assistant mode', () => {
    const cards = () => container.querySelectorAll('.anna-activity-notice').length
    const texts = () =>
        [...container.querySelectorAll('[data-anna-message-id]')].map(node => node.dataset.annaMessageId)
    const toggle = () => container.querySelector('.anna-unread-toggle')
    const press = () => act(async () => toggle().click())
    const markAll = () => container.querySelector('.anna-unread-pill .anna-mark-all-read')
    const old = { id: 'old', creatorId: 'a1', created: 500, commentText: 'Read long ago' }
    const reply = { id: 'reply1', creatorId: 'a1', created: 1950, commentText: 'Unread answer' }
    const chat = ids => ({
        totalFollowed: ids.length,
        followedCommentIds: ids,
        unfollowedCommentIds: [],
        followedNotifications: ids.map(commentId => ({ commentId, date: 1950 })),
    })
    const setUnread = ({ reply = false, other = false, tasks = [] }) => {
        mockActivityState = {
            ...mockActivityState,
            followedFeedsAmount: tasks.length,
            followedFeedsData: {
                p1: tasks.map(id => ({
                    id: `feed-${id}`,
                    objectId: id,
                    objectTypes: 'tasks',
                    lastChangeDate: 1940,
                    entryText: 'done',
                })),
            },
            projectChatNotifications: {
                p1: { ...(reply && { anna_u1: chat(['reply1']) }), ...(other && { otherChat: chat(['message1']) }) },
            },
        }
        render()
        act(() => jest.advanceTimersByTime(300))
    }
    let now
    beforeEach(() => {
        jest.useFakeTimers()
        now = jest.spyOn(Date, 'now').mockReturnValue(1000)
        markAnnaActivityRead.mockReset().mockResolvedValue(undefined)
        mockMessages = [old, reply]
        render()
        now.mockReturnValue(2000)
    })
    afterEach(() => now.mockRestore())

    it('shows only unread cards and messages, and everything again when pressed once more', async () => {
        setUnread({ reply: true, tasks: ['task1', 'task2'] })
        setUnread({ reply: true, tasks: ['task1'] })
        expect([cards(), texts(), toggle().getAttribute('aria-pressed')]).toEqual([2, ['old', 'reply1'], 'false'])
        await press()
        expect([cards(), texts(), toggle().getAttribute('aria-pressed')]).toEqual([1, ['reply1'], 'true'])
        await press()
        expect([cards(), texts(), toggle().getAttribute('aria-pressed')]).toEqual([2, ['old', 'reply1'], 'false'])
    })

    it('keeps a message that is read by being on screen, but drops a card once it is read', async () => {
        setUnread({ reply: true, tasks: ['task1', 'task2'] })
        await press()
        setUnread({ tasks: ['task1'] })
        expect([cards(), texts()]).toEqual([1, ['reply1']])
    })

    it('shows one card per object, and its check marks read every arrival on it (AT-3424)', async () => {
        const update = (id, objectId, lastChangeDate) => ({
            id,
            objectId,
            objectTypes: 'tasks',
            lastChangeDate,
            entryText: 'done',
        })
        const hour = 60 * 60 * 1000
        now.mockReturnValue(3 * hour)
        mockActivityState = {
            ...mockActivityState,
            followedFeedsAmount: 2,
            followedFeedsData: {
                p1: [update('a', 'task1', 2000), update('b', 'task2', hour), update('c', 'task1', 2 * hour)],
            },
        }
        render()
        act(() => jest.advanceTimersByTime(300))
        const shown = [...container.querySelectorAll('.anna-activity-notice')]
        expect(shown.map(card => card.dataset.annaActivityCount)).toEqual([undefined, '2'])
        await act(async () => shown[1].querySelector('.anna-activity-mark-read').click())
        expect(markAnnaActivityRead.mock.calls.at(-1)[0].map(notice => notice.id)).toEqual([
            'feed/p1/tasks/task1/a',
            'feed/p1/tasks/task1/c',
        ])
    })

    it('ends by itself when nothing is left to show', async () => {
        setUnread({ tasks: ['task1'] })
        await press()
        expect([cards(), texts()]).toEqual([1, []])
        setUnread({})
        expect([cards(), texts(), toggle()]).toEqual([1, ['old', 'reply1'], null])
    })

    it('ends when a message is sent, so the message and its answer are seen', async () => {
        setUnread({ tasks: ['task1'] })
        await press()
        type('Hello')
        await submit()
        expect(toggle().getAttribute('aria-pressed')).toBe('false')
        expect(texts()).toEqual(expect.arrayContaining(['old', 'reply1']))
    })

    it('starts over with what is still unread when the conversation is opened again', async () => {
        setUnread({ reply: true, tasks: ['task1'] })
        await press()
        setUnread({ tasks: ['task1'] })
        expect(texts()).toEqual(['reply1'])
        render({ active: false })
        render()
        expect([cards(), texts(), toggle().getAttribute('aria-pressed')]).toEqual([1, [], 'true'])
    })

    it('ends with a project switch', async () => {
        setUnread({ tasks: ['task1'] })
        await press()
        render({ switching: true })
        render()
        expect(toggle().getAttribute('aria-pressed')).toBe('false')
    })

    it('marks cards and messages read with ✓✓ and shows the whole chat again', async () => {
        setUnread({ reply: true, tasks: ['task1'] })
        await press()
        await act(async () => markAll().click())
        expect(markAnnaActivityRead.mock.calls[0][0].map(notice => notice.id).sort()).toEqual([
            'chat/p1/anna_u1/reply1',
            'feed/p1/tasks/task1/feed-task1',
        ])
        expect(texts()).toEqual(['old', 'reply1'])
    })

    it('keeps the filter when marking all as read fails', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {})
        markAnnaActivityRead.mockRejectedValue(new Error('no'))
        setUnread({ tasks: ['task1'] })
        await press()
        await act(async () => markAll().click())
        expect(toggle().getAttribute('aria-pressed')).toBe('true')
        console.error.mockRestore()
    })

    describe('asked for by the red number of the iOS widget (AT-3451)', () => {
        const pressed = () => toggle()?.getAttribute('aria-pressed')
        const ask = (id = 2000) => {
            const onComposeRequestHandled = jest.fn()
            const composeRequest = { id, projectId: 'p1', action: 'unread' }
            const show = props => render({ visible: true, composeRequest, onComposeRequestHandled, ...props })
            return { show, onComposeRequestHandled }
        }

        it('is on at once when something is unread, and leaves the composer alone', () => {
            setUnread({ reply: true, tasks: ['task1'] })
            const { show, onComposeRequestHandled } = ask()
            show()
            expect([cards(), texts(), pressed()]).toEqual([1, ['reply1'], 'true'])
            expect(onComposeRequestHandled).toHaveBeenCalledWith(2000)
            expect(document.activeElement?.tagName).not.toBe('TEXTAREA')
        })

        it('waits for the unread state, which arrives after the chat on a cold start', () => {
            const { show, onComposeRequestHandled } = ask()
            show()
            expect(pressed()).toBeUndefined()
            expect(onComposeRequestHandled).not.toHaveBeenCalled()
            mockActivityState = {
                ...mockActivityState,
                projectChatNotifications: { p1: { anna_u1: chat(['reply1']) } },
            }
            show()
            expect([texts(), pressed()]).toEqual([['reply1'], 'true'])
            expect(onComposeRequestHandled).toHaveBeenCalledTimes(1)
        })

        it('waits until the chat is on screen', () => {
            setUnread({ reply: true, tasks: ['task1'] })
            const { show, onComposeRequestHandled } = ask()
            show({ visible: false })
            expect(onComposeRequestHandled).not.toHaveBeenCalled()
            show()
            expect(pressed()).toBe('true')
        })

        it('is dropped when nothing turned up in time', () => {
            const { show, onComposeRequestHandled } = ask(2000 - 60000)
            setUnread({ reply: true, tasks: ['task1'] })
            show()
            expect(onComposeRequestHandled).toHaveBeenCalledTimes(1)
            expect(pressed()).toBe('false')
        })

        it('is given up when a message is sent first', async () => {
            const { show, onComposeRequestHandled } = ask()
            show()
            type('Hello')
            await submit()
            expect(onComposeRequestHandled).toHaveBeenCalledWith(2000)
        })
    })

    it('is offered for unread messages alone only when they stay unread, not for each arriving reply', () => {
        setUnread({ reply: true })
        expect(toggle()).toBeNull()
        setUnread({})
        act(() => jest.advanceTimersByTime(2000))
        expect(toggle()).toBeNull()
        setUnread({ reply: true })
        act(() => jest.advanceTimersByTime(1000))
        expect(toggle()).not.toBeNull()
    })
})

describe("Anna's own reply is not repeated as an activity card in its chat (AT-3334)", () => {
    const cards = () => [...container.querySelectorAll('.anna-activity-notice')]
    const hrefs = () => cards().map(card => card.querySelector('a').getAttribute('href'))
    const cardButton = card => card.querySelector('button[data-anna-mark-read]')
    const markAll = () => container.querySelector('.anna-chat-pills .anna-mark-all-read')
    const replyCount = () =>
        (container.querySelector('.anna-messages').textContent.match(/Here is my answer/g) || []).length
    const storedIds = () => annaActivityHistory.read('u1').map(notice => notice.id)
    // Anna's reply in this very chat (anna_u1) stayed unread, e.g. while the app was in the background.
    const reply = { id: 'reply1', creatorId: 'a1', created: 1950, commentText: 'Here is my answer' }
    // The reply and a message in another chat turn red in the same snapshot (optionally a task update).
    const turnRed = ({ feed = false } = {}) => {
        if (feed) {
            mockActivityState.followedFeedsAmount = 1
            mockActivityState.followedFeedsData = {
                p1: [{ id: 'feed1', objectId: 'task1', objectTypes: 'tasks', lastChangeDate: 1940, entryText: 'done' }],
            }
        }
        mockActivityState.projectChatNotifications = {
            p1: {
                totalFollowed: 2,
                anna_u1: {
                    totalFollowed: 1,
                    followedCommentIds: ['reply1'],
                    followedNotifications: [{ commentId: 'reply1', date: 1950 }],
                },
                otherChat: { totalFollowed: 1, followedNotifications: [{ commentId: 'message1', date: 1960 }] },
            },
        }
        render()
        act(() => jest.advanceTimersByTime(300))
    }
    let now
    beforeEach(() => {
        jest.useFakeTimers()
        now = jest.spyOn(Date, 'now').mockReturnValue(1000)
        markAnnaActivityRead.mockReset().mockResolvedValue(undefined)
    })
    afterEach(() => now.mockRestore())

    it('shows the reply once when the message arrives before its card', () => {
        render()
        now.mockReturnValue(2000)
        mockMessages = [reply]
        render()
        expect(replyCount()).toBe(1)
        turnRed()
        expect(replyCount()).toBe(1)
        // Only the other chat's card is shown, as a link to that chat.
        expect(hrefs()).toEqual(['/projects/p1/chats/otherChat/chat'])
        // Nothing is dropped from the activity timeline itself: the arrival is still recorded.
        expect(storedIds()).toEqual(expect.arrayContaining(['chat/p1/anna_u1/reply1', 'chat/p1/otherChat/message1']))
    })

    it('never shows the card when it arrives before the message, also before the thread has loaded', () => {
        mockUnloadedThreads.add('anna_u1')
        render()
        now.mockReturnValue(2000)
        turnRed()
        expect(hrefs()).toEqual(['/projects/p1/chats/otherChat/chat'])
        expect(replyCount()).toBe(0)
        // The thread loads without the reply yet, then the reply arrives.
        mockUnloadedThreads.clear()
        render()
        expect(hrefs()).toEqual(['/projects/p1/chats/otherChat/chat'])
        mockMessages = [reply]
        render()
        expect(replyCount()).toBe(1)
        expect(hrefs()).toEqual(['/projects/p1/chats/otherChat/chat'])
        expect(cards()).toHaveLength(1)
    })

    it('keeps cards for other chats and updates unread, linked and markable as before', async () => {
        render()
        now.mockReturnValue(2000)
        mockMessages = [reply]
        render()
        turnRed({ feed: true })
        expect(hrefs()).toEqual(['/projects/p1/tasks/task1/properties', '/projects/p1/chats/otherChat/chat'])
        expect(cards().map(card => card.querySelector('a').classList.contains('anna-activity-card-unread'))).toEqual([
            true,
            true,
        ])
        // "Mark all as read" covers the cards on screen and the unread reply itself, which has no card.
        await act(async () => markAll().click())
        expect(markAnnaActivityRead.mock.calls[0][0].map(notice => notice.id).sort()).toEqual([
            'chat/p1/anna_u1/reply1',
            'chat/p1/otherChat/message1',
            'feed/p1/tasks/task1/feed1',
        ])
        // A card's own button still marks its chat.
        await act(async () => cardButton(cards()[1]).click())
        expect(markAnnaActivityRead.mock.calls[1][0].map(notice => notice.id)).toEqual(['chat/p1/otherChat/message1'])
        // Its edge follows the badges: read elsewhere, it turns grey and stays.
        mockActivityState = {
            ...mockActivityState,
            projectChatNotifications: {
                p1: {
                    totalFollowed: 1,
                    anna_u1: { totalFollowed: 1, followedNotifications: [{ commentId: 'reply1', date: 1950 }] },
                },
            },
        }
        render()
        expect(hrefs()).toEqual(['/projects/p1/tasks/task1/properties', '/projects/p1/chats/otherChat/chat'])
        expect(cards().map(card => card.querySelector('a').classList.contains('anna-activity-card-unread'))).toEqual([
            true,
            false,
        ])
    })
})

it('shows every unread message in the default project’s chat, wherever it was filed (AT-3442)', async () => {
    const filed = (id, projectId, chatId, created) => {
        const [, sourceProjectId] = id.split('/')
        const path = `/projects/${sourceProjectId}/user/u1/chats/followed`
        annaActivityHistory.append('u1', {
            id,
            kind: 'chat',
            created,
            projectId,
            chatId,
            sourceProjectId,
            path,
            projectName: '',
        })
    }
    const today = `AnnaChat20261231u1`
    const date = new Date(2026, 11, 31, 9, 0).getTime()
    // Filed today while the chat continued in another project, and weeks ago in this one.
    filed('chat/p2/newThread/m1', 'p2', today, date)
    filed('chat/p2/oldThread/m2', 'p1', 'AnnaChat20261201u1', new Date(2026, 11, 1, 14, 20).getTime())
    filed('chat/p2/readThread/m3', 'p1', 'AnnaChat20261201u1', date)
    const chat = commentId => ({ totalFollowed: 1, followedNotifications: [{ commentId, date }] })
    mockActivityState.projectChatNotifications = {
        p2: { totalFollowed: 2, newThread: chat('m1'), oldThread: chat('m2') },
    }
    mockActivityState.loggedUserProjects = ['p1', 'p2'].map(id => ({ id, name: id }))
    const props = {
        user: { ...mockActivityState.loggedUser, defaultProjectId: 'p1' },
        conversation: { projectId: 'p1', id: today },
        threads: [{ projectId: 'p1', chatId: today, dateKey: '20261231' }],
    }
    render(props)
    const cards = () => [...container.querySelectorAll('.anna-activity-notice')]
    expect(cards().map(card => card.querySelector('a').getAttribute('href'))).toEqual([
        '/projects/p2/chats/oldThread/chat',
        '/projects/p2/chats/newThread/chat',
    ])
    expect(cards().every(card => card.querySelector('.anna-activity-card-unread'))).toBe(true)
    // Only a card from another day names its date.
    expect(cards().map(card => card.querySelector('time').textContent)).toEqual(['01.12.2026 14:20', '09:00'])
    // Read, both stay and turn grey.
    mockActivityState = { ...mockActivityState, projectChatNotifications: {} }
    render(props)
    expect(cards()).toHaveLength(2)
    expect(container.querySelector('.anna-activity-card-unread')).toBeNull()
})

it('uses the user date/time setting for messages and every notice, including changes while chat is open', () => {
    jest.useFakeTimers()
    const timestamp = new Date(2026, 9, 12, 13, 7).getTime()
    const now = jest.spyOn(Date, 'now').mockReturnValue(timestamp)
    // An American browser preference must not override the saved Alldone setting.
    jest.spyOn(Date.prototype, 'toLocaleTimeString').mockReturnValue('01:07 PM')
    mockMessages = [
        { id: 'user', creatorId: 'u1', created: timestamp, commentText: 'Hello' },
        { id: 'assistant', creatorId: 'a1', created: timestamp, commentText: 'Hi' },
    ]
    const pageContext = { surface: 'alldone', path: '/tasks', title: 'Alldone.app - Tasks' }
    render({ pageContext })
    now.mockReturnValue(timestamp + 1000)
    mockActivityState.followedFeedsAmount = 1
    mockActivityState.followedFeedsData = {
        p1: [{ id: 'feed', objectId: 'task', objectTypes: 'tasks', lastChangeDate: timestamp + 1000 }],
    }
    mockActivityState.projectChatNotifications = {
        p1: {
            totalFollowed: 1,
            otherChat: { totalFollowed: 1, followedNotifications: [{ commentId: 'message', date: timestamp + 1000 }] },
        },
    }
    for (const [dateFormat, expected] of [
        [undefined, '13:07'],
        ['MM.DD.YYYY', '01:07 pm'],
        ['DD.MM.YYYY', '13:07'],
    ]) {
        mockActivityState.dateFormat = dateFormat
        render({ pageContext })
        act(() => jest.advanceTimersByTime(300))
        const times = [...container.querySelectorAll('time')]
        expect(times).toHaveLength(5)
        expect(times.map(node => node.textContent)).toEqual(Array(5).fill(expected))
        expect(times.every(node => Number.isFinite(Date.parse(node.dateTime)))).toBe(true)
    }
})
it('reports persisted run completion to the workspace without waiting for the spinner timeout', () => {
    const onWorkStateChange = jest.fn()
    mockMessages = [
        {
            id: 'response',
            fromAssistant: true,
            isLoading: true,
            assistantRun: { triggerMessageId: 'request', status: 'running' },
        },
    ]
    render({ onWorkStateChange })
    expect(onWorkStateChange).toHaveBeenLastCalledWith({
        projectId: 'p1',
        chatId: 'anna_u1',
        busy: true,
        changingWorkspace: false,
        completedRequests: [],
    })
    mockMessages = [
        { ...mockMessages[0], isLoading: false, assistantRun: { triggerMessageId: 'request', status: 'completed' } },
    ]
    render({ onWorkStateChange })
    expect(onWorkStateChange).toHaveBeenLastCalledWith({
        projectId: 'p1',
        chatId: 'anna_u1',
        busy: false,
        changingWorkspace: false,
        completedRequests: ['request'],
    })
})

it('keeps the current view as the last entry of the chat, after newer messages (AT-2914)', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000)
    const entries = () =>
        [...container.querySelectorAll('.anna-context-notice, [data-anna-message-id]')].map(
            node => node.dataset.annaMessageId || node.querySelector('span').textContent
        )
    render({ pageContext: { surface: 'alldone', path: '/tasks', title: 'Tasks' } })
    mockMessages = [{ id: 'm1', creatorId: 'u1', created: 2000, commentText: 'Open a note' }]
    render({ pageContext: { surface: 'alldone', path: '/tasks', title: 'Tasks' } })
    expect(entries()).toEqual(['m1', 'Looking at: Tasks'])
    now.mockReturnValue(3000)
    render({ pageContext: { surface: 'alldone', path: '/notes', title: 'Notes' } })
    expect(entries()).toEqual(['m1', 'Looking at: Notes'])
})

it('records a project chosen in the switcher in the chat history of that project (AT-2914)', () => {
    jest.spyOn(Date, 'now').mockReturnValue(5000)
    const p1 = { projectId: 'p1', id: 'anna_u1', assistantId: 'a1' }
    const p2 = { projectId: 'p2', id: 'anna_p2', assistantId: 'a1' }
    const threads = [
        { projectId: 'p1', chatId: 'anna_u1', created: 1 },
        { projectId: 'p2', chatId: 'anna_p2', created: 2 },
    ]
    Object.assign(mockThreadMessages, {
        anna_u1: [{ id: 'm1', creatorId: 'u1', created: 1000, commentText: 'Hello' }],
        anna_p2: [{ id: 'm2', creatorId: 'u1', created: 3000, commentText: 'Earlier in Familie' }],
    })
    const pageContext = { surface: 'alldone', path: '/tasks', title: 'Alldone Product - Tasks' }
    const switchNotices = () =>
        [...container.querySelectorAll('[data-anna-project-switch]')].map(node => [
            node.dataset.annaProjectSwitch,
            node.closest('section').querySelector('[data-anna-message-id]')?.dataset.annaMessageId,
            node.querySelector('span').textContent,
        ])
    render({ conversation: p1, threads, pageContext })
    // While the chosen project's chat is still resolving nothing is recorded yet.
    const toFamilie = { id: 1, projectId: 'p2', name: 'Familie', created: 4000 }
    render({ conversation: p1, threads, pageContext, projectSwitch: toFamilie })
    expect(switchNotices()).toEqual([])
    render({ conversation: p2, threads, pageContext, projectSwitch: toFamilie })
    expect(switchNotices()).toEqual([['p2', 'm2', 'Switched to project: Familie']])
    // AT-3036: the chosen project's chat starts on its own; the previous project's messages are gone.
    expect(container.querySelector('[data-anna-message-id="m1"]')).toBeNull()
    // The current view moves with the conversation and exists only once.
    expect(container.querySelectorAll('.anna-view-notice')).toHaveLength(1)
    expect(
        container.querySelector('.anna-view-notice').closest('section').querySelector('[data-anna-message-id]').dataset
            .annaMessageId
    ).toBe('m2')
    // Re-rendering the same choice does not add a second entry; switching back adds one to that thread.
    render({ conversation: p2, threads, pageContext, projectSwitch: { ...toFamilie } })
    const back = { id: 2, projectId: 'p1', name: 'Alldone Product', created: 6000 }
    render({ conversation: p1, threads, pageContext, projectSwitch: back })
    // AT-3036: each entry stays in its own project's thread, which is shown alone.
    expect(switchNotices()).toEqual([['p1', 'm1', 'Switched to project: Alldone Product']])
    render({ conversation: p2, threads, pageContext, projectSwitch: back })
    expect(switchNotices()).toEqual([['p2', 'm2', 'Switched to project: Familie']])
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
})

it('hides the navigation dividers outside Both and shows them again unchanged on return (AT-3079)', () => {
    jest.spyOn(Date, 'now').mockReturnValue(5000)
    const p2 = { projectId: 'p2', id: 'anna_p2', assistantId: 'a1' }
    const threads = [{ projectId: 'p2', chatId: 'anna_p2', created: 2 }]
    Object.assign(mockThreadMessages, {
        anna_p2: [{ id: 'm2', creatorId: 'u1', created: 3000, commentText: 'Hallo' }],
    })
    const pageContext = { surface: 'alldone', path: '/tasks', title: 'Privat - Tasks' }
    const projectSwitch = { id: 1, projectId: 'p2', name: 'Privat', created: 4000 }
    const base = { conversation: p2, threads, pageContext, projectSwitch }
    const notices = () => [...container.querySelectorAll('.anna-context-notice span')].map(node => node.textContent)
    const section = () => container.querySelector('[data-anna-message-id="m2"]').closest('section')

    render({ ...base, showNavigationNotices: true })
    expect(notices()).toEqual(['Switched to project: Privat', 'Looking at: Privat - Tasks'])
    const timesInBoth = [...container.querySelectorAll('.anna-context-notice')].map(node => node.textContent)

    // Anna only: no divider, no empty element left behind, only the message.
    render({ ...base, showNavigationNotices: false })
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(0)
    expect(container.querySelector('[data-anna-project-switch]')).toBeNull()
    expect([...section().children].filter(node => !node.matches('article, .anna-date-divider'))).toEqual([])
    // A switch made while hidden is still recorded...
    const toFamilie = { id: 2, projectId: 'p2', name: 'Familie', created: 4500 }
    render({ ...base, projectSwitch: toFamilie, showNavigationNotices: false })
    expect(notices()).toEqual([])

    // ...and Both shows every divider again, with its original time.
    render({ ...base, projectSwitch: toFamilie, showNavigationNotices: true })
    expect(notices()).toEqual([
        'Switched to project: Privat',
        'Switched to project: Familie',
        'Looking at: Privat - Tasks',
    ])
    const timesBack = [...container.querySelectorAll('.anna-context-notice')].map(node => node.textContent)
    expect(timesBack[0]).toBe(timesInBoth[0])
    expect(timesBack[2]).toBe(timesInBoth[1])
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
})

it('keeps context hints scoped to the account and daily conversation', () => {
    const pageContext = { surface: 'alldone', path: '/tasks', title: 'Tasks' }
    render({ pageContext })
    render({ pageContext: null })
    // No open view (chat-only mode) means no view indicator.
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(0)
    render({ pageContext })
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(1)
    render({ pageContext, conversation: { projectId: 'p1', id: 'tomorrow', assistantId: 'a1' } })
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(1)
    render({ pageContext: null, user: { uid: 'other', gold: 100 } })
    expect(container.querySelectorAll('.anna-context-notice')).toHaveLength(0)
})

it('saves the visible context and one project conversation message before invoking the existing assistant', async () => {
    render()
    await click('Show me my tasks')
    await submit()
    expect(mockContextUpdate).toHaveBeenCalledWith({ annaPageContext: { path: '/', title: 'Existing assistant' } })
    expect(createObjectMessage).toHaveBeenCalledWith(
        'p1',
        'anna_u1',
        'Show me my tasks',
        'topics',
        'stayward',
        null,
        null,
        true,
        true,
        'a1',
        null,
        { id: 'm1', created: expect.any(Number), requestsAssistantRun: true, threadGateCleared: true }
    )
    expect(mockContextUpdate.mock.invocationCallOrder[0]).toBeLessThan(createObjectMessage.mock.invocationCallOrder[0])
    expect(runHttpsCallableFunction).toHaveBeenCalledWith(
        'askToBotSecondGen',
        expect.objectContaining({ messageId: 'm1', assistantId: 'a1', isPublicFor: [0] }),
        { timeout: 3600000 }
    )
})

it('waits for displayed notices to reach shared storage before asking the assistant to read them', async () => {
    const write = deferred()
    mockContextSet.mockReturnValueOnce(write.promise)
    const published = publishAnnaActivityContext('u1', {
        id: 'chat/p1/topic/send-context',
        userId: 'u1',
        kind: 'chat',
        sourceProjectId: 'p1',
        projectId: 'p1',
        chatId: 'anna_u1',
        created: 1,
        content: { label: 'Agenda updated' },
    })
    render()
    type('What is this update about?')
    await submit()
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    await act(async () => {
        write.resolve()
        await published
    })
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
    expect(mockContextSet.mock.calls[0][0].content.label).toBe('Agenda updated')
})

it('uses the selected assistant name in the welcome text, composer and Gold message', async () => {
    render({ assistant: { displayName: 'Carl Code Mentor' }, user: { uid: 'u1', gold: 0 } })
    const composer = container.querySelector('textarea')
    expect(composer.getAttribute('aria-label')).toBe('Message Carl Code Mentor')
    expect(composer.placeholder).toBe('Talk or type to Carl Code Mentor…')
    expect(container.querySelector('.anna-welcome').textContent).toContain('Talk with Carl Code Mentor.')
    await click('Show me my tasks')
    await submit()
    expect(container.querySelector('[role="alert"]').textContent).toBe(
        "You're out of Gold for now. Get more with Premium or a one-time Gold pack to keep talking with Carl Code Mentor."
    )
    expect(createObjectMessage).not.toHaveBeenCalled()
})

describe('Gold notice (AT-3211)', () => {
    const notice = () => container.querySelector('.anna-composer .anna-gold-notice')

    it('offers Premium where the composer refuses for lack of Gold, and opens Settings > Premium', async () => {
        const NavigationService = require('../../utils/NavigationService').default
        render({ assistant: { displayName: 'Anna' }, user: { uid: 'u1', gold: 0 } })
        expect(notice()).toBeNull()
        type('Hello')
        await submit()
        expect(notice().querySelector('[role="alert"]').textContent).toBe(
            "You're out of Gold for now. Get more with Premium or a one-time Gold pack to keep talking with Anna."
        )
        // The gating is unchanged: nothing went out and the draft stays.
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('Hello')
        await act(async () => notice().querySelector('button').click())
        expect(NavigationService.navigate).toHaveBeenCalledWith('SettingsView')
        expect(mockDispatch).toHaveBeenCalledWith({
            type: 'Navigate to settigns',
            options: { selectedNavItem: 'SETTINGS_PREMIUM' },
        })
        // Opening Premium does not send the form or clear the draft.
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('Hello')
    })

    it('is not shown for other refusals, which keep the plain message', async () => {
        render({ offline: true, assistant: { displayName: 'Anna' }, user: { uid: 'u1', gold: 0 } })
        type('Hello')
        await submit()
        expect(notice()).toBeNull()
        render({ switching: true, assistant: { displayName: 'Anna' }, user: { uid: 'u1', gold: 0 } })
        await submit()
        expect(notice()).toBeNull()
        render({ call: { status: 'idle', error: 'The call failed.' } })
        expect(notice()).toBeNull()
        expect(container.querySelector('.anna-composer .anna-error').textContent).toBe('The call failed.')
        expect(container.textContent).not.toContain('View Premium')
    })

    it('goes away by itself once Gold has arrived, and a message can be sent', async () => {
        render({ assistant: { displayName: 'Anna' }, user: { uid: 'u1', gold: 0 } })
        type('Hello')
        await submit()
        expect(notice()).not.toBeNull()
        render({ assistant: { displayName: 'Anna' }, user: { uid: 'u1', gold: 500 } })
        expect(notice()).toBeNull()
        expect(container.querySelector('.anna-composer [role="alert"]')).toBeNull()
        await submit()
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
    })
})

it('retries a failed assistant request using the saved message without posting a duplicate', async () => {
    runHttpsCallableFunction.mockRejectedValueOnce(new Error('Connection interrupted'))
    render()
    await click('Show me my tasks')
    await submit()
    expect(container.querySelector('[role="alert"]').textContent).toContain('Connection interrupted')
    await click('Retry')
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(2)
    expect(runHttpsCallableFunction.mock.calls[1][1].messageId).toBe('m1')
    expect(container.querySelector('[role="alert"]')).toBeNull()
})

it('keeps failed text in its bubble and leaves the composer ready for another message', async () => {
    createObjectMessage.mockRejectedValueOnce(new Error('Offline'))
    render()
    await click('Find a note')
    await submit()
    expect(container.querySelector('textarea').value).toBe('')
    expect(container.querySelector('textarea').disabled).toBe(false)
    expect(container.querySelector('.anna-message-user').textContent).toContain('Find a note')
    expect(container.querySelector('.anna-message-user [role="alert"]').textContent).toContain('Offline')
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
})

it('returns control before posting and executing a new message', async () => {
    let release
    const onBeforeSend = jest.fn(
        () =>
            new Promise(resolve => {
                release = resolve
            })
    )
    render({ onBeforeSend })
    await click('Find a note')
    await submit()
    expect(onBeforeSend).toHaveBeenCalledTimes(1)
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    await act(async () => release())
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
})

it('keeps a failed control handback retryable without restoring text over the next draft', async () => {
    const onBeforeSend = jest
        .fn()
        .mockRejectedValueOnce(new Error('Could not return control'))
        .mockResolvedValue(undefined)
    render({ onBeforeSend })
    await click('Find a note')
    await submit()
    type('My next draft')
    expect(container.querySelector('.anna-message-user').textContent).toContain('Find a note')
    expect(container.querySelector('[role="alert"]').textContent).toContain('Could not return control')
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    await click('Retry')
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(container.querySelector('textarea').value).toBe('My next draft')
})

it('prevents concurrent text execution during a voice call', async () => {
    render({ call: { status: 'active' } })
    await click('Find a note')
    await submit()
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(container.querySelector('textarea').disabled).toBe(true)
})

it('starts voice in the current conversation without sending or clearing the draft', async () => {
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    render({ call: { status: 'idle', startCall, endCall: jest.fn() } })
    await click('Find a note')
    await act(async () => container.querySelector('[aria-label="Talk with Existing assistant"]').click())
    expect(startCall).toHaveBeenCalledWith({
        assistant: { displayName: 'Existing assistant' },
        resolveTarget: expect.any(Function),
        skipNavigationOnThreadCreate: true,
    })
    expect(container.querySelector('textarea').value).toBe('Find a note')
    expect(createObjectMessage).not.toHaveBeenCalled()
})

it('keeps cancel, hangup and audio recovery available inside the composer without submitting a message', async () => {
    const endCall = jest.fn()
    const playCallAudio = jest.fn()
    render({ call: { status: 'connecting', endCall } })
    await act(async () => container.querySelector('[aria-label="Cancel call"]').click())
    expect(endCall).toHaveBeenCalledTimes(1)
    render({ call: { status: 'active', endCall, needsAudioPlayback: true, playCallAudio } })
    await act(async () => container.querySelector('[aria-label="Enable call audio"]').click())
    expect(playCallAudio).toHaveBeenCalledTimes(1)
    await act(async () => container.querySelector('[aria-label="End call"]').click())
    expect(endCall).toHaveBeenCalledTimes(2)
    render({ call: { status: 'ending', endCall } })
    expect(container.querySelector('[aria-label="End call"]').disabled).toBe(true)
    expect(createObjectMessage).not.toHaveBeenCalled()
})

it('resolves the new local day before sending while preserving retries on their original thread', async () => {
    const resolveConversation = jest
        .fn()
        .mockResolvedValue({ projectId: 'p2', id: 'AnnaChat20261008u1', assistantId: 'a2', isPublicFor: [0] })
    runHttpsCallableFunction.mockRejectedValueOnce(new Error('Offline'))
    render({ resolveConversation })
    await click('Find a note')
    await submit()
    // The next local day of the same project: yesterday's failed message keeps its Retry here.
    render({ resolveConversation, conversation: { projectId: 'p2', id: 'AnnaChat20261009u1', assistantId: 'a3' } })
    await click('Retry')
    expect(resolveConversation).toHaveBeenCalledTimes(1)
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(runHttpsCallableFunction.mock.calls.map(call => call[1].objectId)).toEqual([
        'AnnaChat20261008u1',
        'AnnaChat20261008u1',
    ])
    expect(runHttpsCallableFunction.mock.calls[1][1].projectId).toBe('p2')
})

it('resumes a paused request after hand-back without replacing an unsent draft', async () => {
    render()
    await click('Find a note')
    const onResumeHandled = jest.fn()
    await act(async () =>
        render({
            resumeRequest: {
                id: 'resume1',
                text: 'I have returned control. Continue.',
                thread: { projectId: 'p1', id: 'anna_u1', assistantId: 'a1' },
            },
            onResumeHandled,
        })
    )
    expect(createObjectMessage).toHaveBeenCalledWith(
        'p1',
        'anna_u1',
        'I have returned control. Continue.',
        'topics',
        'stayward',
        null,
        null,
        true,
        true,
        'a1',
        null,
        { id: 'm1', created: expect.any(Number), requestsAssistantRun: true, threadGateCleared: true }
    )
    expect(container.querySelector('textarea').value).toBe('Find a note')
    expect(onResumeHandled).toHaveBeenCalledWith('resume1')
})

it('resolves the authoritative thread before starting voice and keeps the draft intact', async () => {
    let finish
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    const resolveConversation = jest.fn(
        () =>
            new Promise(resolve => {
                finish = resolve
            })
    )
    render({ call: { status: 'idle', startCall, endCall: jest.fn() }, resolveConversation })
    await click('Find a note')
    await act(async () => container.querySelector('[aria-label="Talk with Existing assistant"]').click())
    expect(startCall).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[aria-label="Cancel call"]')).not.toBeNull()
    await act(async () => finish({ projectId: 'p2', id: 'today', assistantId: 'a2' }))
    await expect(startCall.mock.results[0].value).resolves.toEqual({
        projectId: 'p2',
        chatId: 'today',
        assistant: { displayName: 'Existing assistant', uid: 'a2' },
    })
    expect(container.querySelector('textarea').value).toBe('Find a note')
    expect(createObjectMessage).not.toHaveBeenCalled()
})

it('cancels voice while waiting for conversation validation without starting a late call', async () => {
    let finish
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    render({
        call: { status: 'idle', startCall, endCall: jest.fn() },
        resolveConversation: () =>
            new Promise(resolve => {
                finish = resolve
            }),
    })
    await act(async () => container.querySelector('[aria-label="Talk with Existing assistant"]').click())
    expect(container.querySelector('[data-testid="voice-call-connecting"]').textContent).toContain(
        'Connecting with Existing assistant…'
    )
    expect(container.querySelector('[data-testid="voice-call-connecting"]').getAttribute('role')).toBe('status')
    await click('Cancel call')
    expect(container.querySelector('[data-testid="voice-call-connecting"]')).toBeNull()
    await act(async () => finish({ projectId: 'p1', id: 'today', assistantId: 'a1' }))
    expect(startCall).toHaveBeenCalledTimes(1)
    await expect(startCall.mock.results[0].value).resolves.toBeNull()
    expect(container.querySelector('textarea').disabled).toBe(false)
})

it('keeps the draft and reports a failed voice target lookup', async () => {
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    render({
        call: { status: 'idle', startCall, endCall: jest.fn() },
        resolveConversation: async () => {
            throw new Error('Offline')
        },
    })
    await click('Find a note')
    await act(async () => container.querySelector('[aria-label="Talk with Existing assistant"]').click())
    expect(container.querySelector('[role="alert"]').textContent).toBe('Offline')
    expect(container.querySelector('textarea').value).toBe('Find a note')
    expect(startCall).toHaveBeenCalledTimes(1)
})

// AT-3346: sending leaves the focus alone. The field keeps it (and a phone's open keyboard) when it
// had it, and nothing brings it back, now or later, when the user has left the field.
describe('composer focus after a send (AT-3346)', () => {
    const field = () => container.querySelector('textarea')
    const sendButton = () => container.querySelector('.anna-send')
    const enter = (options = {}) =>
        act(async () =>
            field().dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options })
            )
        )
    // jsdom does not move the focus on a press. A browser does, on the mousedown (for touch on the one
    // it derives from the tap), unless that is cancelled; Safari focuses nothing instead of the button.
    const press = target =>
        act(async () => {
            const moves = target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
            if (moves) document.activeElement?.blur()
            target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }))
            target.click()
        })
    const write = text => {
        act(() => field().focus())
        type(text)
    }
    // Every focus event of the field; a blur followed by a focus would close and reopen a keyboard.
    const watchFocus = () => {
        const events = []
        field().addEventListener('focus', () => events.push('focus'))
        field().addEventListener('blur', () => events.push('blur'))
        return events
    }
    const routes = [
        ['the Send button', () => press(sendButton())],
        ['Enter', () => enter()],
    ]

    it.each(routes)('keeps a focused field focused with %s, ready for the next message', async (_, sendMessage) => {
        render()
        const input = field()
        write('First')
        const events = watchFocus()
        await sendMessage()
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(input.value).toBe('')
        type('Second')
        await sendMessage()
        expect(createObjectMessage).toHaveBeenCalledTimes(2)
        expect(createObjectMessage.mock.calls[1][2]).toBe('Second')
        expect(field()).toBe(input)
        expect(input.disabled).toBe(false)
        expect(document.activeElement).toBe(input)
        expect(events).toEqual([])
    })

    it('does not focus a field the user had left before pressing Send', async () => {
        render()
        write('Written, then the keyboard was closed')
        act(() => field().blur())
        const events = watchFocus()
        await press(sendButton())
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(field().value).toBe('')
        expect(document.activeElement).toBe(document.body)
        expect(events).toEqual([])
    })

    it('leaves a press on Send alone while the focus is in another field', async () => {
        const other = document.body.appendChild(document.createElement('input'))
        render()
        type('Sent from beside the chat')
        act(() => other.focus())
        const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        act(() => void sendButton().dispatchEvent(mouseDown))
        expect(mouseDown.defaultPrevented).toBe(false)
        other.remove()
    })

    it.each(routes)('does not take the focus back when the user leaves during delivery: %s', async (_, sendMessage) => {
        const resolution = deferred()
        render({ resolveConversation: () => resolution.promise })
        write('First')
        await sendMessage()
        expect(document.activeElement).toBe(field())
        expect(createObjectMessage).not.toHaveBeenCalled()
        act(() => field().blur())
        const events = watchFocus()
        await act(async () => resolution.resolve({ projectId: 'p1', id: 'today', assistantId: 'a1' }))
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(document.activeElement).toBe(document.body)
        expect(events).toEqual([])
    })

    it('leaves the focus in another field the user moved to during delivery', async () => {
        const resolution = deferred()
        const other = document.body.appendChild(document.createElement('input'))
        render({ resolveConversation: () => resolution.promise })
        write('First')
        await enter()
        act(() => other.focus())
        await act(async () => resolution.resolve({ projectId: 'p1', id: 'today', assistantId: 'a1' }))
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(document.activeElement).toBe(other)
        other.remove()
    })

    it.each([
        ['an empty draft', '   ', {}],
        ['no Gold', 'Keep me', { user: { uid: 'u1', gold: 0 } }],
        ['no connection', 'Keep me', { offline: true }],
        ['a chat that is still opening', 'Keep me', { switching: true }],
    ])('keeps the focus and the draft when nothing is sent: %s', async (_, text, props) => {
        render(props)
        write(text)
        await enter()
        await submit()
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(field().value).toBe(text)
        expect(document.activeElement).toBe(field())
    })

    it('sends nothing on Shift+Enter or while the mention picker has Enter', async () => {
        render()
        write('Line')
        await enter({ shiftKey: true })
        act(() => mockRichInputProps.setMentionsModalActive(true))
        await enter()
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(field())
    })

    it.each([
        ['keeps the focus of a focused field', true],
        ['does not focus a field the user has left', false],
    ])('a held dictation %s', async (_, focused) => {
        render()
        write('Please')
        if (!focused) act(() => field().blur())
        act(() => mockDictation.onPhaseChange('processing'))
        await act(async () => {
            mockDictation.onTextReady('call Sam.')
            mockDictation.onSubmit()
        })
        expect(createObjectMessage.mock.calls[0][2]).toBe('Please call Sam.')
        expect(document.activeElement).toBe(focused ? field() : document.body)
    })
})

it('shows text and frees the focused composer before conversation resolution completes', async () => {
    const resolution = deferred()
    const resolveConversation = jest.fn(() => resolution.promise)
    render({ resolveConversation })
    act(() => container.querySelector('textarea').focus())
    type('First message')
    await submit()
    const input = container.querySelector('textarea')
    expect(container.querySelector('.anna-message-user').textContent).toContain('First message')
    expect(input.value).toBe('')
    expect(input.disabled).toBe(false)
    expect(document.activeElement).toBe(input)
    expect(createObjectMessage).not.toHaveBeenCalled()
    type('Next draft')
    await act(async () => resolution.resolve({ projectId: 'p1', id: 'today', assistantId: 'a1' }))
    expect(input.value).toBe('Next draft')
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(1)
    expect(container.querySelector('.anna-message-user').dataset.annaChatId).toBe('today')
})

it('queues a second message until the first assistant run has settled and keeps aggregate busy state (AT-2922)', async () => {
    const first = deferred()
    const second = deferred()
    const onSendingChange = jest.fn()
    createObjectMessage.mockResolvedValueOnce('first').mockResolvedValueOnce('second')
    getId.mockReturnValueOnce('first').mockReturnValueOnce('second')
    runHttpsCallableFunction.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    render({ onSendingChange })
    type('One')
    await submit()
    type('Two')
    await submit()
    type('Still writing a third')
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(2)
    // The second message waits, unsent, at the end of the conversation.
    expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['first'])
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    const queued = container.querySelector('.anna-message-queued')
    expect(queued.textContent).toContain('Two')
    expect(queued.textContent).toContain('Queued. Sends when the current answer is finished.')
    expect([...container.querySelectorAll('.anna-message-user')].at(-1)).toBe(queued)
    // AT-2927: the note sits on its own line, outside the author row (which it used to overflow)
    // and outside the faded part of the message.
    const note = queued.querySelector(':scope > .anna-message-queue-note')
    expect(note.textContent).toContain('Queued. Sends when the current answer is finished.')
    expect(note.querySelector('[aria-label$="Send now"]')).not.toBeNull()
    expect(queued.querySelector('.anna-message-author').textContent).not.toContain('Queued.')
    expect(queued.querySelector('.anna-message-author-name').textContent).toBe('You')
    expect(container.querySelector('textarea').disabled).toBe(false)
    expect(onSendingChange).toHaveBeenLastCalledWith(true)

    const firstCreated = createObjectMessage.mock.calls[0][11].created
    await act(async () => first.resolve({}))
    expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['first', 'second'])
    expect(createObjectMessage).toHaveBeenCalledTimes(2)
    expect(createObjectMessage.mock.calls[1][11].created).toBeGreaterThanOrEqual(firstCreated)
    expect(container.querySelector('.anna-message-queued')).toBeNull()
    expect(onSendingChange).toHaveBeenLastCalledWith(true)
    await act(async () => second.resolve({}))
    expect(onSendingChange).toHaveBeenLastCalledWith(false)
    expect(container.querySelector('textarea').value).toBe('Still writing a third')
})

describe('a first request that handed its work to a VM (AT-3058)', () => {
    const handoff = inThread => ({
        id: 'handoff',
        fromAssistant: true,
        vmHandoff: true,
        vmHandoffInThread: inThread,
        assistantRun: { kind: 'chat', status: 'completed', triggerMessageId: 'first', completedAt: Date.now() },
        created: Date.now(),
    })
    const sendTwo = async () => {
        const first = deferred()
        createObjectMessage.mockResolvedValueOnce('first').mockResolvedValueOnce('second')
        getId.mockReturnValueOnce('first').mockReturnValueOnce('second')
        runHttpsCallableFunction.mockReturnValueOnce(first.promise).mockReturnValueOnce(Promise.resolve({}))
        mockGateComments = []
        render()
        type('Empty Inbox feiern')
        await submit()
        return first
    }

    it('answers the next message at once when the VM runs in another task', async () => {
        const first = await sendTwo()
        // The request stays open while the model polls the VM; its answer is a finished handoff.
        await act(async () => mockEmitGateComments([handoff(false)]))
        type('Layout rechts')
        await submit()
        expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['first', 'second'])
        expect(createObjectMessage).toHaveBeenCalledTimes(2)
        expect(container.querySelector('.anna-message-queued')).toBeNull()
        await act(async () => first.resolve({}))
    })

    it('keeps the next message queued while the VM runs in this same conversation', async () => {
        const first = await sendTwo()
        const vm = {
            id: 'vm-status',
            isLoading: true,
            assistantRun: { kind: 'vm_job', runId: 'vm-1', status: 'running' },
            created: Date.now() + 1,
        }
        await act(async () => mockEmitGateComments([handoff(true), vm]))
        type('Layout rechts')
        await submit()
        expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['first'])
        expect(container.querySelector('.anna-message-queued').textContent).toContain('Layout rechts')
        await act(async () => first.resolve({}))
        // The request settled, but the VM in this conversation is still running.
        expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['first'])
        await act(async () =>
            mockEmitGateComments([
                handoff(true),
                { ...vm, isLoading: false, assistantRun: { ...vm.assistantRun, status: 'completed' } },
            ])
        )
        expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['first', 'second'])
        expect(container.querySelector('.anna-message-queued')).toBeNull()
    })
})

it('dispatches the next queued message after a failed run, and lets a queued message be sent now or removed (AT-2922)', async () => {
    const first = deferred()
    const third = deferred()
    createObjectMessage.mockImplementation((...args) => Promise.resolve(args[11].id))
    runHttpsCallableFunction.mockReturnValueOnce(first.promise).mockReturnValueOnce(third.promise)
    render()
    type('One')
    await submit()
    type('Two')
    await submit()
    type('Three')
    await submit()
    expect(container.querySelectorAll('.anna-message-queued')).toHaveLength(2)
    // Removing the second one withdraws it without ever writing it.
    const removeButton = [...container.querySelectorAll('.anna-message-queued')]
        .find(node => node.textContent.includes('Two'))
        .querySelector('[aria-label$="Remove queued message"]')
    await act(async () => removeButton.click())
    expect(container.textContent).not.toContain('Two')
    // A failed answer releases the queue as well.
    await act(async () => first.reject(new Error('Could not connect')))
    expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['m1', 'm3'])
    expect(createObjectMessage.mock.calls.map(call => call[2])).toEqual(['One', 'Three'])
    await act(async () => third.resolve({}))

    // "Send now" skips the wait.
    const fourth = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(fourth.promise).mockReturnValueOnce(Promise.resolve({}))
    type('Four')
    await submit()
    type('Five')
    await submit()
    expect(container.querySelectorAll('.anna-message-queued')).toHaveLength(1)
    const sendNowButton = container.querySelector('.anna-message-queued [aria-label$="Send now"]')
    await act(async () => sendNowButton.click())
    expect(runHttpsCallableFunction.mock.calls.map(call => call[1].messageId)).toEqual(['m1', 'm3', 'm4', 'm5'])
    await act(async () => fourth.resolve({}))
})

it('uses the final body renderer and keeps the message node through pending, persisted and acknowledged states', async () => {
    const preparation = deferred()
    const response = deferred()
    const onBeforeSend = () => preparation.promise
    runHttpsCallableFunction.mockReturnValueOnce(response.promise)
    render({ onBeforeSend })
    type('# Heading\n**Bold** and https://example.com')
    await submit()
    const messageNode = container.querySelector('.anna-message-user')
    const bodyNode = messageNode.children[1]
    expect(messageNode.dataset.annaMessageId).toBe('m1')
    expect(mockMessageRender).toHaveBeenCalledWith('m1')
    expect(container.querySelector('.anna-message-text')).toBeNull()
    await act(async () => preparation.resolve())
    expect(createObjectMessage.mock.calls[0][11]).toMatchObject({
        id: 'm1',
        created: expect.any(Number),
        requestsAssistantRun: true,
    })
    expect(container.querySelector('.anna-message-user')).toBe(messageNode)
    expect(messageNode.children[1]).toBe(bodyNode)
    mockMessages = [
        {
            id: 'm1',
            creatorId: 'u1',
            created: createObjectMessage.mock.calls[0][11].created,
            commentText: '# Heading\n**Bold** and https://example.com',
        },
    ]
    render({ onBeforeSend })
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(1)
    expect(container.querySelector('.anna-message-user')).toBe(messageNode)
    await act(async () => response.resolve({}))
    expect(container.querySelector('.anna-message-user')).toBe(messageNode)
    expect(messageNode.children[1]).toBe(bodyNode)
})

it('does not duplicate the draft on two submit events in the same frame', async () => {
    render()
    type('One click')
    await act(async () => {
        const form = container.querySelector('form')
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(1)
})

it('waits for the durable outbox delivery before starting the assistant and retries the same ID', async () => {
    const delivery = deferred()
    commentOutbox.retry.mockReturnValueOnce(delivery.promise)
    render()
    type('Important message')
    await submit()
    type('Do not overwrite this')
    expect(commentOutbox.retry).toHaveBeenCalledWith('u1', 'm1')
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    await act(async () => delivery.reject(new Error('Network interrupted')))
    expect(container.querySelector('.anna-message-user [role="alert"]').textContent).toContain('Network interrupted')
    await click('Retry')
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
    expect(container.querySelector('textarea').value).toBe('Do not overwrite this')
})

it('does not treat an offline outbox entry as a delivered message', async () => {
    commentOutbox.read.mockReturnValue({ id: 'm1', status: 'pending' })
    render()
    type('Offline message')
    await submit()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(1)
    expect(container.querySelector('.anna-message-user [role="alert"]')).not.toBeNull()
    commentOutbox.read.mockReturnValue(null)
    await click('Retry')
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
})

it('merges the Firestore echo with the local message while preserving an assistant failure and retry', async () => {
    const response = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(response.promise)
    render()
    type('One visible copy')
    await submit()
    mockMessages = [{ id: 'm1', creatorId: 'u1', created: Date.now(), commentText: 'One visible copy' }]
    render()
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(1)
    await act(async () => response.reject(new Error('Assistant interrupted')))
    expect(container.querySelector('.anna-message-user [role="alert"]').textContent).toContain('Assistant interrupted')
    type('Later draft')
    await click('Retry')
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(1)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.querySelector('textarea').value).toBe('Later draft')
})

it('uses the context at submission time even when preparation is delayed', async () => {
    const resolution = deferred()
    const resolveConversation = () => resolution.promise
    setAnnaWorkspaceContext({ path: '/notes/original', title: 'Original note' })
    render({ resolveConversation })
    type('Summarize this')
    await submit()
    setAnnaWorkspaceContext({ path: '/tasks/other', title: 'Other task' })
    await act(async () => resolution.resolve({ projectId: 'p1', id: 'anna_u1', assistantId: 'a1' }))
    expect(mockContextUpdate).toHaveBeenCalledWith({
        annaPageContext: { path: '/notes/original', title: 'Original note' },
    })
})

it('hides pending text and stops dispatch after an account change', async () => {
    const resolution = deferred()
    const resolveConversation = () => resolution.promise
    render({ resolveConversation })
    type('Private message')
    await submit()
    render({ resolveConversation, user: { uid: 'another-user', gold: 100 } })
    expect(container.querySelectorAll('.anna-message-user')).toHaveLength(0)
    await act(async () => resolution.resolve({ projectId: 'p1', id: 'anna_u1', assistantId: 'a1' }))
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
})

it('keeps the failed bubble visible when conversation resolution returns no target, then resolves again on retry', async () => {
    const resolveConversation = jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ projectId: 'p1', id: 'today', assistantId: 'a1' })
    render({ resolveConversation })
    type('Keep this message')
    await submit()
    expect(container.querySelector('.anna-message-user').textContent).toContain('Keep this message')
    expect(container.querySelector('.anna-message-user [role="alert"]')).not.toBeNull()
    expect(createObjectMessage).not.toHaveBeenCalled()
    await click('Retry')
    expect(resolveConversation).toHaveBeenCalledTimes(2)
    expect(createObjectMessage).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.anna-message-user').dataset.annaChatId).toBe('today')
})

it('clears shell busy state on unmount and does not dispatch after delayed preparation', async () => {
    const resolution = deferred()
    const onSendingChange = jest.fn()
    render({ resolveConversation: () => resolution.promise, onSendingChange })
    type('Pending message')
    await submit()
    expect(onSendingChange).toHaveBeenLastCalledWith(true)
    act(() => root.render(null))
    expect(onSendingChange).toHaveBeenLastCalledWith(false)
    await act(async () => resolution.resolve({ projectId: 'p1', id: 'today', assistantId: 'a1' }))
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
})

it('automatically releases the workspace before starting a voice request', async () => {
    const handback = deferred()
    const onBeforeSend = jest.fn(() => handback.promise)
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    render({ onBeforeSend, call: { status: 'idle', startCall, endCall: jest.fn() } })
    type('Preserve my text draft')
    await act(async () => container.querySelector('[aria-label="Talk with Existing assistant"]').click())
    expect(onBeforeSend).toHaveBeenCalledTimes(1)
    expect(startCall).toHaveBeenCalledTimes(1)
    await act(async () => handback.resolve())
    expect(startCall).toHaveBeenCalledTimes(1)
    expect(container.querySelector('textarea').value).toBe('Preserve my text draft')
    expect(createObjectMessage).not.toHaveBeenCalled()
})

it('keeps voice from starting if automatic handback fails or preparation is cancelled', async () => {
    const handback = deferred()
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    const onBeforeSend = jest
        .fn()
        .mockRejectedValueOnce(new Error('Workspace unavailable'))
        .mockReturnValueOnce(handback.promise)
    render({ onBeforeSend, call: { status: 'idle', startCall, endCall: jest.fn() } })
    await act(async () => container.querySelector('[aria-label="Talk with Existing assistant"]').click())
    expect(startCall).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="alert"]').textContent).toContain('Workspace unavailable')
    await act(async () => container.querySelector('[aria-label="Talk with Existing assistant"]').click())
    await act(async () => container.querySelector('[aria-label="Cancel call"]').click())
    await act(async () => handback.resolve())
    expect(startCall).toHaveBeenCalledTimes(2)
    await expect(startCall.mock.results[1].value).resolves.toBeNull()
})

it('keeps an offline draft across remounts and sends it only after reconnecting', async () => {
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    render({ offline: true, call: { status: 'idle', startCall, endCall: jest.fn() } })
    type('Remember this when I reconnect')
    expect(container.querySelector('[aria-label="Send message"]').disabled).toBe(true)
    expect(container.querySelector('[aria-label="Talk with Existing assistant"]').disabled).toBe(true)
    expect(container.querySelector('[aria-label="Dictate"]')).toBeNull()
    await submit()
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    act(() => root.unmount())
    root = createRoot(container)
    render({ offline: true })
    expect(container.querySelector('textarea').value).toBe('Remember this when I reconnect')
    render({ offline: false })
    expect(createObjectMessage).not.toHaveBeenCalled()
    await submit()
    expect(createObjectMessage.mock.calls[0][2]).toBe('Remember this when I reconnect')
    act(() => root.unmount())
    root = createRoot(container)
    render()
    expect(container.querySelector('textarea').value).toBe('')
})

it('does not restore another account or default project draft', () => {
    render()
    type('Private draft')
    act(() => root.unmount())
    root = createRoot(container)
    render({ user: { uid: 'u2', gold: 100 } })
    expect(container.querySelector('textarea').value).toBe('')
    act(() => root.unmount())
    root = createRoot(container)
    render({ user: { uid: 'u1', gold: 100, defaultProjectId: 'p2' } })
    expect(container.querySelector('textarea').value).toBe('')
})

it('shows the latest 50 messages per thread and expands only the requested thread', async () => {
    const threads = ['day1', 'day2', 'anna_u1'].map(chatId => ({ projectId: 'p1', chatId }))
    for (const { chatId } of threads) {
        mockThreadMessages[chatId] = Array.from({ length: 101 }, (_, index) => ({
            id: `${chatId}-${index}`,
            creatorId: 'a1',
            commentText: `Previous message ${index}`,
            created: index + 1,
        }))
    }
    render({ threads })
    const messageIds = chatId =>
        [...container.querySelectorAll(`[data-anna-chat-id="${chatId}"]`)].map(node => node.dataset.annaMessageId)
    for (const { chatId } of threads) {
        expect(messageIds(chatId)).toEqual(mockThreadMessages[chatId].slice(-50).map(message => message.id))
    }
    await click('Earlier messages')
    expect(messageIds('day1')).toEqual(mockThreadMessages.day1.slice(-100).map(message => message.id))
    expect(messageIds('day2')).toHaveLength(50)
    expect(messageIds('anna_u1')).toHaveLength(50)
})

it('keeps typing out of the transcript render and synchronous storage paths', () => {
    mockMessages = Array.from({ length: 50 }, (_, i) => ({
        id: `message-${i}`,
        creatorId: 'a1',
        commentText: `Previous message ${i}`,
        created: i + 1,
    }))
    render()
    type('H')
    mockMessageRender.mockClear()
    const writes = jest.spyOn(Storage.prototype, 'setItem')
    for (const text of ['He', 'Hel', 'Hell', 'Hello']) type(text)
    expect({ transcriptRenders: mockMessageRender.mock.calls.length, storageWrites: writes.mock.calls.length }).toEqual(
        {
            transcriptRenders: 0,
            storageWrites: 0,
        }
    )
    expect(container.querySelector('[aria-label="Send message"]').disabled).toBe(false)
})

it('shows the real activity card immediately through slow preparation, delivery, failure and retry', async () => {
    const resolution = deferred()
    const delivery = deferred()
    const response = deferred()
    commentOutbox.retry.mockReturnValueOnce(delivery.promise)
    runHttpsCallableFunction.mockReturnValueOnce(response.promise)
    render({ resolveConversation: () => resolution.promise })
    type('Create a task')
    await submit()
    expect(createObjectMessage).not.toHaveBeenCalled()
    expect(container.querySelector('.anna-pending-activity [data-testid="assistant-progress"]')).not.toBeNull()
    expect(container.textContent).toContain('assistant_progress_sending')
    expect(container.textContent).not.toContain('assistant_progress_thinking_1')
    type('Keep my next draft')
    await act(async () => resolution.resolve({ projectId: 'p1', id: 'anna_u1', assistantId: 'a1' }))
    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    expect(container.textContent).toContain('assistant_progress_sending')
    await act(async () => delivery.resolve())
    expect(container.textContent).toContain('assistant_progress_waiting')
    expect(container.querySelectorAll('[data-testid="assistant-progress"]')).toHaveLength(1)
    await act(async () => response.reject(new Error('Could not connect')))
    expect(container.querySelector('.anna-pending-activity')).toBeNull()
    expect(container.querySelector('[role="alert"]').textContent).toContain('Could not connect')
    const retried = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(retried.promise)
    await click('Retry')
    expect(container.querySelector('.anna-pending-activity')).not.toBeNull()
    expect(container.querySelector('textarea').value).toBe('Keep my next draft')
    await act(async () => retried.resolve({}))
    expect(container.querySelector('.anna-pending-activity')).toBeNull()
})

it('keeps a follow-up startup card until that exact message has a backend response', async () => {
    const first = deferred(),
        second = deferred()
    createObjectMessage.mockImplementation((...args) => Promise.resolve(args[11].id))
    runHttpsCallableFunction.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    mockCreators.a1 = { displayName: 'Carl', isAssistant: true }
    render()
    type('First request')
    await submit()
    mockMessages = [
        {
            id: 'reply1',
            creatorId: 'a1',
            isLoading: true,
            lastChangeDate: Date.now(),
            assistantRun: { kind: 'chat', triggerMessageId: 'm1' },
        },
    ]
    render()
    expect(container.querySelector('.anna-pending-activity')).toBeNull()
    type('Follow up')
    await submit()
    // AT-2922: the follow-up waits for the first answer instead of starting a second run.
    expect(container.querySelector('.anna-message-queued')).not.toBeNull()
    expect(container.querySelector('.anna-pending-activity')).toBeNull()
    mockMessages[0] = {
        ...mockMessages[0],
        isLoading: false,
        assistantRun: { ...mockMessages[0].assistantRun, status: 'completed' },
    }
    await act(async () => first.resolve({}))
    expect(container.querySelector('.anna-message-queued')).toBeNull()
    expect(container.querySelector('.anna-pending-activity')).not.toBeNull()
    // A fast answer may arrive complete, without a loading snapshot ever reaching the browser.
    mockMessages.push({
        id: 'reply2',
        creatorId: 'a1',
        commentText: 'Done',
        isLoading: false,
        assistantRun: { kind: 'chat', triggerMessageId: 'm2', status: 'completed' },
    })
    render()
    expect(container.querySelector('.anna-pending-activity')).toBeNull()
    await act(async () => second.resolve({}))
})

it.each(['running', 'cancel_requested'])(
    'hands the early activity card over to its %s backend response',
    async status => {
        const pending = deferred()
        runHttpsCallableFunction.mockReturnValueOnce(pending.promise)
        mockCreators.a1 = { displayName: 'Carl', isAssistant: true, photoURL: 'carl.png' }
        render()
        type('Please help')
        await submit()
        expect(container.querySelector('.anna-pending-activity [data-testid="assistant-progress"]')).not.toBeNull()
        // AT-3233: the card before any text keeps the answer bubbles' width and side.
        expect(container.querySelector('.anna-pending-activity').className).toBe(
            'anna-message anna-message-assistant anna-message-working anna-pending-activity'
        )
        expect(container.textContent).toContain('assistant_progress_waiting')
        expect(container.textContent).not.toContain('is working…')
        mockMessages = [
            {
                id: 'response',
                creatorId: 'a1',
                fromAssistant: true,
                isLoading: true,
                lastChangeDate: Date.now(),
                commentText: 'Working',
                assistantRun: { kind: 'chat', status, runId: 'r1', triggerMessageId: 'm1' },
            },
        ]
        render()
        expect(container.querySelector('.anna-pending-activity')).toBeNull()
        const author = container.querySelector('[data-anna-message-id="response"] .anna-message-author')
        expect(author.firstElementChild.className).toBe('anna-message-avatar')
        expect(author.querySelector('.anna-message-author-name').textContent).toBe('Carl')
        expect(author.querySelector('.anna-message-avatar').innerHTML).toContain('carl.png')
        expect(container.querySelector('.anna-message-user .anna-message-avatar')).toBeNull()
        // AT-3233: the live Thinking card has the answer bubble's width and side, without a bubble of
        // its own; the user's message stays a user bubble.
        const response = () => container.querySelector('[data-anna-message-id="response"]').classList
        expect([...response()]).toEqual(['anna-message', 'anna-message-assistant', 'anna-message-working'])
        expect(container.querySelector('.anna-message-user').classList.contains('anna-message-assistant')).toBe(false)
        // Once the server owns this response, stale/completed cards must not bring back a startup card.
        mockMessages[0].lastChangeDate = Date.now() - 6 * 60 * 1000
        render()
        expect(container.querySelector('.anna-pending-activity')).toBeNull()
        mockMessages[0].isLoading = false
        mockMessages[0].commentText = 'Finished'
        render()
        expect(container.querySelector('.anna-pending-activity')).toBeNull()
        // The finished answer is an ordinary answer bubble.
        expect([...response()]).toEqual(['anna-message', 'anna-message-assistant'])
        await act(async () => pending.resolve({}))
    }
)

it('does not let an earlier thread hide the startup card for a new request', async () => {
    const pending = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(pending.promise)
    mockCreators.a2 = { displayName: 'Other assistant', isAssistant: true }
    mockThreadMessages.yesterday = [
        {
            id: 'older-response',
            creatorId: 'a2',
            isLoading: true,
            lastChangeDate: Date.now(),
            assistantRun: { kind: 'chat', status: 'running' },
        },
    ]
    const threads = [
        { projectId: 'p1', chatId: 'yesterday' },
        { projectId: 'p1', chatId: 'anna_u1' },
    ]
    render({ threads })
    type('Help today')
    await submit()
    expect(container.querySelector('.anna-pending-activity')).not.toBeNull()
    render({ threads: [threads[1]] })
    expect(container.querySelector('.anna-pending-activity')).not.toBeNull()
    await act(async () => pending.resolve({}))
})

it('preserves pending, offline and VM interaction feedback without a live card', async () => {
    const pending = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(pending.promise)
    render()
    type('Please help')
    await submit()
    mockCreators.a1 = { displayName: 'Carl', isAssistant: true }
    mockMessages = [
        {
            id: 'vm',
            creatorId: 'a1',
            fromAssistant: true,
            isLoading: true,
            lastChangeDate: Date.now(),
            commentText: 'Please confirm the plan',
            assistantRun: { kind: 'vm_job', status: 'awaiting_user' },
        },
    ]
    render({ offline: true })
    expect(container.textContent).toContain('assistant_progress_waiting')
    expect(container.textContent).toContain('Please confirm the plan')
    expect(container.textContent).toContain('You are offline.')
    await act(async () => pending.resolve({}))
})

it('keeps the message sending status and errors visible alongside a live card', async () => {
    const pending = deferred()
    createObjectMessage.mockReturnValueOnce(pending.promise)
    mockCreators.a1 = { displayName: 'Carl', isAssistant: true }
    mockMessages = [
        {
            id: 'response',
            creatorId: 'a1',
            isLoading: true,
            lastChangeDate: Date.now(),
            assistantRun: { kind: 'chat', status: 'running' },
        },
    ]
    render()
    type('Another message')
    await submit()
    expect(container.textContent).not.toContain('is working…')
    expect(container.querySelector('[aria-label="assistantLineSending"]')).not.toBeNull()
    await act(async () => pending.reject(new Error('Message not delivered')))
    expect(container.querySelector('[role="alert"]').textContent).toContain('Message not delivered')
})

it('uses a generic avatar for an unknown assistant and only falls back to matching selected data', () => {
    mockCreators.a1 = { isUnknownUser: true }
    mockCreators.a2 = { isUnknownUser: true }
    mockMessages = ['a1', 'a2'].map(id => ({
        id,
        creatorId: id,
        fromAssistant: true,
        created: 1000,
        commentText: 'Answer',
    }))
    render({ assistant: { uid: 'a1', displayName: 'Carl', photoURL50: 'carl.png' } })
    const matching = container.querySelector('[data-anna-message-id="a1"] .anna-message-author')
    const unknown = container.querySelector('[data-anna-message-id="a2"] .anna-message-author')
    expect(matching.textContent).toContain('Carl')
    expect(matching.innerHTML).toContain('carl.png')
    expect(unknown.textContent).toContain('Assistant')
    expect(unknown.innerHTML).not.toContain('carl.png')
    expect(unknown.querySelector('svg')).not.toBeNull()
})

it('shows connecting feedback until ready and returns to the duration on success', () => {
    render({ call: { status: 'connecting' } })
    expect(container.querySelector('[data-testid="voice-call-connecting"]').textContent).toContain(
        'Connecting with Existing assistant…'
    )
    expect(container.querySelector('.anna-call-duration')).toBeNull()
    render({ call: { status: 'connected', voiceSeconds: 12 } })
    expect(container.querySelector('[data-testid="voice-call-connecting"]')).toBeNull()
    expect(container.querySelector('.anna-call-duration').textContent).toContain('0:12')
    render({ call: { status: 'idle', error: 'Could not start assistant call' } })
    expect(container.querySelector('[role="alert"]').textContent).toContain('Could not start assistant call')
    expect(container.querySelector('[aria-label="Talk with Existing assistant"]').disabled).toBe(false)
})

it('replaces the editor with audio controls during a call and restores the same draft afterward', async () => {
    render()
    type('Keep this exact draft')
    const editor = container.querySelector('textarea')
    const toggleMicrophoneMuted = jest.fn()
    render({ call: { status: 'connected', voiceSeconds: 65, toggleMicrophoneMuted } })
    expect(container.querySelector('textarea')).toBe(editor)
    expect(editor.closest('[inert][aria-hidden="true"]')).not.toBeNull()
    expect(editor.disabled).toBe(true)
    expect(container.querySelector('.anna-composer-field .anna-call-audio')).not.toBeNull()
    expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(2)
    expect(container.querySelector('.anna-call-duration').textContent).toContain('1:05')
    expect(container.querySelector('[aria-label="Select kind of file to add"]').closest('[inert]')).not.toBeNull()
    expect(container.querySelector('[aria-label="Send message"]').closest('[inert]')).not.toBeNull()
    await act(async () => container.querySelector('[aria-label="Mute assistant call"]').click())
    expect(toggleMicrophoneMuted).toHaveBeenCalledTimes(1)
    await submit()
    expect(createObjectMessage).not.toHaveBeenCalled()
    render()
    expect(container.querySelector('textarea')).toBe(editor)
    expect(editor.closest('[inert]')).toBeNull()
    expect(editor.disabled).toBe(false)
    expect(editor.value).toBe('Keep this exact draft')
    expect(container.querySelector('.anna-call-audio')).toBeNull()
    expect(container.querySelector('[aria-label="Send message"]').disabled).toBe(false)
})

it('a rapid second phone click cancels preparation without starting duplicate calls', async () => {
    const pending = deferred()
    const resolveConversation = jest.fn(() => pending.promise)
    const startCall = jest.fn(async ({ resolveTarget }) => resolveTarget())
    render({ resolveConversation, call: { status: 'idle', startCall, endCall: jest.fn() } })
    const phone = container.querySelector('[aria-label="Talk with Existing assistant"]')
    act(() => {
        phone.click()
        phone.click()
    })
    await act(async () => pending.resolve({ id: 'today', projectId: 'p1', assistantId: 'a1' }))
    expect(resolveConversation).toHaveBeenCalledTimes(1)
    expect(startCall).toHaveBeenCalledTimes(1)
    await expect(startCall.mock.results[0].value).resolves.toBeNull()
    expect(container.querySelector('[data-testid="voice-call-connecting"]')).toBeNull()
})

it('exposes audio recovery outside the hidden composer while connecting', async () => {
    const playCallAudio = jest.fn()
    render({ call: { status: 'connecting', needsAudioPlayback: true, playCallAudio } })
    const enable = container.querySelector('[aria-label="Enable call audio"]')
    expect(container.querySelectorAll('[aria-label="Enable call audio"]')).toHaveLength(1)
    expect(enable.closest('.anna-composer-connecting')).not.toBeNull()
    expect(enable.closest('[aria-hidden="true"]')).toBeNull()
    await act(async () => enable.click())
    expect(playCallAudio).toHaveBeenCalledTimes(1)
})

describe('selected project (AT-2903)', () => {
    const threads = [
        { projectId: 'p1', chatId: 'AnnaChat20261029u1', dateKey: '20261029', assistantId: 'a1', created: 1 },
        { projectId: 'p2', chatId: 'AnnaChat20261029u1', dateKey: '20261029', assistantId: 'cto', created: 2 },
    ]
    const sections = () => [...container.querySelectorAll('.anna-date-divider')].map(divider => divider.textContent)
    beforeEach(() => {
        mockActivityState = {
            ...mockActivityState,
            loggedUserProjectsMap: { p1: { id: 'p1', name: 'Home' }, p2: { id: 'p2', name: 'Alldone Product' } },
            projectAssistants: { p2: [{ uid: 'cto', displayName: 'Alldone CTO' }] },
        }
    })

    const user = { uid: 'u1', gold: 100, defaultProjectId: 'p1', projectIds: ['p1', 'p2', 'p3'] }

    // AT-3036: each project has its own daily thread, and the chat shows only the one it writes to.
    it('shows only the chat of the project it continues in, never the previous project’s below it', () => {
        render({
            threads,
            conversation: { projectId: 'p1', id: 'AnnaChat20261029u1', assistantId: 'a1' },
            assistant: { uid: 'a1', displayName: 'Anna' },
            user,
        })
        expect(sections()).toEqual(['2026-10-29'])
        render({
            threads,
            conversation: { projectId: 'p2', id: 'AnnaChat20261029u1', assistantId: 'cto' },
            assistant: { uid: 'cto', displayName: 'Alldone CTO' },
            user,
        })
        expect(sections()).toEqual(['2026-10-29 · Alldone Product · Alldone CTO'])
    })

    it('keeps the composer’s chat last when the project had an earlier day (AT-2903)', () => {
        render({
            threads: [
                { projectId: 'p2', chatId: 'AnnaChat20261029u1', dateKey: '20261029', assistantId: 'cto', created: 3 },
                { projectId: 'p2', chatId: 'AnnaChat20261028u1', dateKey: '20261028', assistantId: 'cto', created: 1 },
            ],
            conversation: { projectId: 'p2', id: 'AnnaChat20261029u1', assistantId: 'cto' },
            assistant: { uid: 'cto', displayName: 'Alldone CTO' },
            user,
        })
        expect(sections()).toEqual([
            '2026-10-28 · Alldone Product · Alldone CTO',
            '2026-10-29 · Alldone Product · Alldone CTO',
        ])
    })

    // 2026-11-16: the row of jumps to the other projects' chats is gone; the project picker reaches them.
    it('offers no row of other projects’ chats', () => {
        render({
            threads: [threads[1]],
            otherThreads: [threads[0]],
            conversation: { projectId: 'p2', id: 'AnnaChat20261029u1', assistantId: 'cto' },
            assistant: { uid: 'cto', displayName: 'Alldone CTO' },
            user,
            onOpenProject: jest.fn(),
        })
        expect(container.querySelector('.anna-project-jumps')).toBeNull()
        expect(container.textContent).not.toContain('Chats in other projects')
    })

    it('keeps a failed message of another project out of this chat, and shows it back in its project (AT-3036)', async () => {
        runHttpsCallableFunction.mockRejectedValueOnce(new Error('Offline'))
        const onOpenProject = jest.fn()
        render({ user, onOpenProject, conversation: { projectId: 'p2', id: 'anna_p2', assistantId: 'a1' } })
        await click('Find a note')
        await submit()
        expect([...container.querySelectorAll('button')].some(node => node.textContent === 'Retry')).toBe(true)
        render({ user, onOpenProject, conversation: { projectId: 'p1', id: 'anna_u1', assistantId: 'a1' } })
        expect([...container.querySelectorAll('button')].some(node => node.textContent === 'Retry')).toBe(false)
        // Back in its project, the message and its Retry are still there.
        render({ user, onOpenProject, conversation: { projectId: 'p2', id: 'anna_p2', assistantId: 'a1' } })
        expect([...container.querySelectorAll('button')].some(node => node.textContent === 'Retry')).toBe(true)
    })

    it('shows no project label while every section is in the default project', () => {
        render({
            threads: [threads[0]],
            conversation: { projectId: 'p1', id: 'AnnaChat20261029u1', assistantId: 'a1' },
            user: { uid: 'u1', gold: 100, defaultProjectId: 'p1' },
        })
        expect(sections()).toEqual(['2026-10-29'])
    })

    it('holds sending and calls until the selected project’s chat is ready, keeping the draft', async () => {
        render({ switching: true })
        type('For the product project')
        expect(container.querySelector('.anna-send').disabled).toBe(true)
        expect(container.querySelector('[aria-label="Talk with Existing assistant"]').disabled).toBe(true)
        await submit()
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('For the product project')
        render({ switching: false })
        expect(container.querySelector('.anna-send').disabled).toBe(false)
    })
})

describe('a request whose connection dropped while the app was in the background (AT-2921)', () => {
    // What the callable SDK throws for a failed fetch (status 0): the server never answered us.
    const connectionLost = () => Object.assign(new Error('internal'), { code: 'functions/internal' })
    const question = { id: 'm1', creatorId: 'u1', created: 1, commentText: 'Find a note' }
    const reply = (status, extra = {}) => ({
        id: 'reply1',
        creatorId: 'a1',
        fromAssistant: true,
        created: 2,
        isLoading: status === 'running',
        lastChangeDate: Date.now(),
        commentText: status === 'failed' ? 'Something went wrong.' : 'Here is your note.',
        assistantRun: { kind: 'chat', status, triggerMessageId: 'm1' },
        ...extra,
    })
    const alert = () => container.querySelector('.anna-message-user [role="alert"]')
    const retryButton = () => [...container.querySelectorAll('button')].find(node => node.textContent === 'Retry')
    let visibility
    let uninstallAppResume
    beforeEach(() => {
        visibility = 'visible'
        jest.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
        mockCreators.a1 = { displayName: 'Carl', isAssistant: true }
        // The real lifecycle owner, as AppNavigator installs it, with its network side effects stubbed.
        uninstallAppResume = installAppResumeListener({
            evaluateConnection: () => {},
            runIntegrityCheck: () => {},
            updateServiceWorker: () => {},
        })
    })
    afterEach(() => uninstallAppResume())
    const setVisibility = value =>
        act(() => {
            visibility = value
            document.dispatchEvent(new Event('visibilitychange'))
        })

    it('shows no error or Retry when the answer is already in the chat on return (the reported case)', async () => {
        const request = deferred()
        runHttpsCallableFunction.mockReturnValueOnce(request.promise)
        render()
        await click('Find a note')
        await submit()
        setVisibility('hidden')
        // The server finished while the app was in the background...
        mockMessages = [question, reply('completed')]
        render()
        // ...and the OS-dropped connection only rejects afterwards.
        await act(async () => request.reject(connectionLost()))
        setVisibility('visible')
        expect(alert()).toBeNull()
        expect(retryButton()).toBeUndefined()
        expect(container.textContent).not.toContain('internal')
        expect(container.querySelector('.anna-pending-activity')).toBeNull()
        expect(container.textContent).toContain('Here is your note.')
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
    })

    it('waits instead of failing when the connection drops before the reply has arrived', async () => {
        jest.useFakeTimers()
        runHttpsCallableFunction.mockRejectedValueOnce(connectionLost())
        render()
        await click('Find a note')
        await submit()
        // No error, no Retry: the message may well be in progress on the server.
        expect(alert()).toBeNull()
        expect(retryButton()).toBeUndefined()
        expect(container.querySelector('.anna-pending-activity')).not.toBeNull()
        expect(container.querySelector('textarea').disabled).toBe(false)
        await act(async () => jest.advanceTimersByTime(30000))
        mockMessages = [question, reply('running')]
        render()
        expect(container.querySelector('.anna-pending-activity')).toBeNull()
        mockMessages = [question, reply('completed')]
        render()
        // Past the deadline the settled message must never come back as a failure.
        await act(async () => jest.advanceTimersByTime(10 * 60 * 1000))
        expect(alert()).toBeNull()
        expect(retryButton()).toBeUndefined()
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
    })

    it('settles on a reply even when its own message has not reached the snapshot yet', async () => {
        jest.useFakeTimers()
        runHttpsCallableFunction.mockRejectedValueOnce(connectionLost())
        render()
        await click('Find a note')
        await submit()
        mockMessages = [reply('completed')]
        render()
        await act(async () => jest.advanceTimersByTime(10 * 60 * 1000))
        expect(alert()).toBeNull()
        expect(container.querySelector('.anna-message-user').textContent).toContain('Find a note')
    })

    it('reports a readable failure, not "internal", once no reply arrives while the page is visible', async () => {
        jest.useFakeTimers()
        runHttpsCallableFunction.mockRejectedValueOnce(connectionLost())
        render()
        await click('Find a note')
        await submit()
        setVisibility('hidden')
        // Nothing can be confirmed while hidden, however long that lasts.
        await act(async () => jest.advanceTimersByTime(60 * 60 * 1000))
        expect(alert()).toBeNull()
        setVisibility('visible')
        await act(async () => jest.advanceTimersByTime(14000))
        expect(alert()).toBeNull()
        await act(async () => jest.advanceTimersByTime(2000))
        expect(alert().textContent).toContain('The connection was interrupted. Please try again.')
        expect(alert().textContent).not.toContain('internal')
        await click('Retry')
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(2)
        expect(runHttpsCallableFunction.mock.calls[1][1].messageId).toBe('m1')
        expect(alert()).toBeNull()
    })

    it('hides a timed-out failure as soon as a late reply (e.g. the server catch-up) arrives', async () => {
        jest.useFakeTimers()
        runHttpsCallableFunction.mockRejectedValueOnce(connectionLost())
        render()
        await click('Find a note')
        await submit()
        await act(async () => jest.advanceTimersByTime(3 * 60 * 1000))
        expect(alert()).not.toBeNull()
        mockMessages = [question, reply('running')]
        render()
        expect(alert()).toBeNull()
        expect(retryButton()).toBeUndefined()
    })

    it('still offers Retry when the run itself failed on the server', async () => {
        jest.useFakeTimers()
        runHttpsCallableFunction.mockRejectedValueOnce(connectionLost())
        render()
        await click('Find a note')
        await submit()
        mockMessages = [question, reply('failed')]
        render()
        expect(alert().textContent).toContain('The assistant could not answer this message. Please try again.')
        await click('Retry')
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(2)
        expect(runHttpsCallableFunction.mock.calls[1][1].messageId).toBe('m1')
    })

    it('still reports an error the server actually returned, immediately', async () => {
        runHttpsCallableFunction.mockRejectedValueOnce(
            Object.assign(new Error('Not enough Gold'), { code: 'functions/resource-exhausted' })
        )
        render()
        await click('Find a note')
        await submit()
        expect(alert().textContent).toContain('Not enough Gold')
        expect(retryButton()).not.toBeUndefined()
    })

    it('does not treat a failure before the request was sent as a lost connection', async () => {
        commentOutbox.read.mockReturnValue({ status: 'pending' })
        render()
        await click('Find a note')
        await submit()
        expect(alert().textContent).toContain('Your message could not be sent. Please try again.')
        expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    })
})

describe('dropping files onto the chat pane (AT-2928)', () => {
    const file = (name = 'plan.pdf') => new File(['x'], name, { type: 'application/pdf' })
    const dragEvent = (type, { files = [], types = files.length ? ['Files'] : ['text/plain'] } = {}) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'dataTransfer', { value: { files, types, dropEffect: 'none' } })
        return event
    }
    const fire = (node, event) => {
        act(() => node.dispatchEvent(event))
        return event
    }
    const renderPane = (overrides = {}) =>
        act(() =>
            root.render(
                <section className="anna-conversation">
                    <header data-testid="pane-header">Anna</header>
                    <AnnaConversation
                        conversation={{ projectId: 'p1', id: 'anna_u1', assistantId: 'a1' }}
                        assistant={{ displayName: 'Existing assistant' }}
                        user={{ uid: 'u1', gold: 100 }}
                        call={{ status: 'idle' }}
                        onExpand={() => {}}
                        {...overrides}
                    />
                </section>
            )
        )
    const overlay = () => container.querySelector('[data-testid="anna-drop-overlay"]')
    const messages = () => container.querySelector('.anna-messages')
    const editor = () => container.querySelector('textarea')

    it('shows drop feedback across the whole pane while files are dragged over it', () => {
        renderPane()
        const header = container.querySelector('[data-testid="pane-header"]')
        const files = [file()]
        expect(fire(header, dragEvent('dragenter', { files })).defaultPrevented).toBe(true)
        expect(overlay().textContent).toContain('Drop files to attach')
        // Moving into a child fires enter on the child before leave on the parent.
        fire(messages(), dragEvent('dragenter', { files }))
        fire(header, dragEvent('dragleave', { files }))
        expect(overlay()).not.toBeNull()
        const over = fire(editor(), dragEvent('dragover', { files }))
        expect(over.defaultPrevented).toBe(true)
        expect(over.dataTransfer.dropEffect).toBe('copy')
        fire(messages(), dragEvent('dragleave', { files }))
        expect(overlay()).toBeNull()
    })

    it('attaches files dropped on the message list to the composer at the caret, once', () => {
        const onExpand = jest.fn()
        renderPane({ onExpand })
        type('Look at this')
        editor().setSelectionRange(4, 4)
        // Stands in for Quill's own uploader drop listener on the editor root (AT-2441).
        const editorDrop = jest.fn()
        editor().addEventListener('drop', editorDrop)
        const files = [file('plan.pdf'), file('notes.txt')]
        fire(messages(), dragEvent('dragenter', { files }))
        const drop = fire(messages(), dragEvent('drop', { files }))
        expect(drop.defaultPrevented).toBe(true)
        expect(overlay()).toBeNull()
        expect(insertFilesAsAttachments).toHaveBeenCalledTimes(1)
        expect(insertFilesAsAttachments).toHaveBeenCalledWith(
            expect.objectContaining({ files, startIndex: 4, editor: expect.any(Object) })
        )
        expect(onExpand).toHaveBeenCalledTimes(1)

        // A drop straight onto the editor is claimed before the editor can insert it again.
        fire(editor(), dragEvent('drop', { files: [file()] }))
        expect(editorDrop).not.toHaveBeenCalled()
        expect(insertFilesAsAttachments).toHaveBeenCalledTimes(2)
    })

    it('leaves drags without files alone, so text and task drags keep working', () => {
        renderPane()
        const editorDrop = jest.fn()
        editor().addEventListener('drop', editorDrop)
        expect(fire(messages(), dragEvent('dragenter')).defaultPrevented).toBe(false)
        expect(overlay()).toBeNull()
        expect(fire(editor(), dragEvent('drop')).defaultPrevented).toBe(false)
        expect(editorDrop).toHaveBeenCalledTimes(1)
        expect(insertFilesAsAttachments).not.toHaveBeenCalled()
    })

    it.each([
        ['offline', { offline: true }],
        ['without a project', { conversation: { id: 'anna_u1', assistantId: 'a1' } }],
        ['during a voice call', { call: { status: 'connected', endCall: jest.fn() } }],
    ])('refuses files %s but still keeps the browser from opening them', (_, overrides) => {
        renderPane(overrides)
        const files = [file()]
        const over = fire(messages(), dragEvent('dragover', { files }))
        expect(over.defaultPrevented).toBe(true)
        expect(over.dataTransfer.dropEffect).toBe('none')
        fire(messages(), dragEvent('dragenter', { files }))
        expect(overlay()).toBeNull()
        expect(fire(messages(), dragEvent('drop', { files })).defaultPrevented).toBe(true)
        expect(insertFilesAsAttachments).not.toHaveBeenCalled()
    })

    it('refuses files while dictating and when the traffic quota is used up', () => {
        renderPane()
        const files = [file()]
        act(() => mockDictation.onPhaseChange('recording'))
        fire(messages(), dragEvent('drop', { files }))
        act(() => mockDictation.onPhaseChange('idle'))
        mockTrafficLimited = true
        fire(messages(), dragEvent('drop', { files }))
        expect(insertFilesAsAttachments).not.toHaveBeenCalled()
    })

    it('clears the feedback when the drag ends somewhere else', () => {
        renderPane()
        fire(messages(), dragEvent('dragenter', { files: [file()] }))
        expect(overlay()).not.toBeNull()
        act(() => window.dispatchEvent(new Event('dragend')))
        expect(overlay()).toBeNull()
    })
})

describe('empty draft shows the mic in place of Send (AT-3025)', () => {
    const actions = () => container.querySelector('.anna-composer-actions')
    const tools = () => container.querySelector('.anna-composer-tools')
    const sendButton = () => container.querySelector('[aria-label="Send message"]')

    it('shows one blue mic where Send sits while the draft is empty', () => {
        render()
        expect(sendButton()).toBeNull()
        expect(actions().querySelector('[aria-label="Dictate"][data-variant="send"]')).not.toBeNull()
        expect(tools().querySelector('[aria-label="Dictate"]')).toBeNull()
        expect(container.querySelectorAll('[aria-label="Dictate"]')).toHaveLength(1)
    })

    it('brings Send back, and the small mic before the call button, as soon as there is text', () => {
        render()
        type('Hello')
        expect(sendButton().disabled).toBe(false)
        expect(actions().querySelector('[aria-label="Dictate"][data-variant="send"]')).toBeNull()
        expect(actions().querySelector('[aria-label="Dictate"][data-variant="inline"]')).not.toBeNull()
        expect(tools().querySelector('[aria-label="Dictate"]')).toBeNull()
        type('   ')
        expect(sendButton()).toBeNull()
    })

    it('shares the composer wiring with the small mic', () => {
        render()
        expect(mockSendSlotDictation.projectId).toBe('p1')
        expect(mockSendSlotDictation.onTextReady).toBe(mockDictation.onTextReady)
        expect(mockSendSlotDictation.onSubmit).toBe(mockDictation.onSubmit)
    })

    it('keeps a take started in the send slot there until it is done, then offers Send', () => {
        render()
        act(() => mockSendSlotDictation.onPhaseChange('recording'))
        act(() => mockSendSlotDictation.onPhaseChange('processing'))
        act(() => mockSendSlotDictation.onTextReady('Call Sam tomorrow.'))
        expect(container.querySelector('textarea').value).toBe('Call Sam tomorrow.')
        // Still processing: the recording mic keeps the slot, no Send and no second mic yet.
        expect(mockSendSlotDictation.visible).toBe(true)
        expect(sendButton()).toBeNull()
        expect(mockDictation.visible).toBe(false)
        act(() => mockSendSlotDictation.onPhaseChange('idle'))
        expect(sendButton().disabled).toBe(false)
        expect(mockSendSlotDictation.visible).toBe(false)
        expect(mockDictation.visible).toBe(true)
    })

    it('sends a held take from the send slot on release', async () => {
        render()
        act(() => mockSendSlotDictation.onPhaseChange('recording'))
        act(() => mockSendSlotDictation.onPhaseChange('processing'))
        await act(async () => {
            mockSendSlotDictation.onTextReady('Book the train.')
            mockSendSlotDictation.onSubmit('Book the train.')
        })
        act(() => mockSendSlotDictation.onPhaseChange('idle'))
        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(createObjectMessage.mock.calls[0][2]).toBe('Book the train.')
    })

    it('keeps the greyed-out Send where dictation is unavailable', () => {
        render({ offline: true })
        expect(sendButton().disabled).toBe(true)
        expect(container.querySelector('[aria-label="Dictate"]')).toBeNull()
        mockDictationSupported = false
        render()
        expect(sendButton().disabled).toBe(true)
    })
})

// AT-3036: a project switch shows a loading state in place of the previous project's chat and
// ends at the very bottom of the new project's chat once its messages are rendered.
describe('project switch loading and scroll (AT-3036)', () => {
    const p1 = { projectId: 'p1', id: 'AnnaChat20261113u1', assistantId: 'a1' }
    const p2 = { projectId: 'p2', id: 'AnnaChat20261113u1', assistantId: 'a1' }
    const p3 = { projectId: 'p3', id: 'AnnaChat20261113u1', assistantId: 'a1' }
    const p2Thread = 'p2-today'
    const p3Thread = 'p3-today'
    const conversation = (base, chatId) => ({ ...base, id: chatId })
    let log
    const layout = (scrollHeight, clientHeight = 300) => {
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: scrollHeight })
        Object.defineProperty(log, 'clientHeight', { configurable: true, value: clientHeight })
    }
    const readEarlier = () => {
        log.scrollTop = 100
        act(() => log.dispatchEvent(new Event('scroll', { bubbles: true })))
    }
    const loading = () => container.querySelector('[data-testid="anna-project-switch-loading"]')
    const text = () => container.querySelector('[role="log"]').textContent
    beforeEach(() => {
        Object.assign(mockThreadMessages, {
            [p1.id]: [{ id: 'old1', creatorId: 'u1', created: 1, commentText: 'Home project message' }],
            [p2Thread]: [{ id: 'new1', creatorId: 'u1', created: 2, commentText: 'Steercom message' }],
            [p3Thread]: [{ id: 'new3', creatorId: 'u1', created: 3, commentText: 'Product message' }],
        })
        render({ conversation: p1 })
        log = container.querySelector('[role="log"]')
        layout(1200)
    })

    it('shows a loading state instead of the previous project’s chat, keeping the draft and holding sends', async () => {
        type('Draft for Steercom')
        expect(text()).toContain('Home project message')
        render({ conversation: p1, switching: true, switchingProjectName: 'Steercom' })
        expect(loading().getAttribute('role')).toBe('status')
        expect(loading().textContent).toBe('Opening the chat in Steercom…')
        expect(text()).not.toContain('Home project message')
        // Nothing of the old project to act on meanwhile.
        expect(container.querySelector('.anna-send').disabled).toBe(true)
        await submit()
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(container.querySelector('textarea').value).toBe('Draft for Steercom')
        // Without a known name the state still says what is happening.
        render({ conversation: p1, switching: true })
        expect(loading().textContent).toBe('Opening the chat…')
        render({ conversation: conversation(p2, p2Thread) })
        expect(loading()).toBeNull()
        expect(text()).toContain('Steercom message')
        expect(container.querySelector('textarea').value).toBe('Draft for Steercom')
    })

    it('scrolls to the very bottom once the new chat’s messages are rendered, not before', () => {
        readEarlier()
        render({ conversation: p1, switching: true, switchingProjectName: 'Steercom' })
        mockUnloadedThreads.add(p2Thread)
        render({ conversation: conversation(p2, p2Thread) })
        // Resolved, but its messages are still on their way.
        expect(text()).toContain('Loading your conversation…')
        expect(log.scrollTop).toBe(100)
        mockUnloadedThreads.delete(p2Thread)
        layout(1800)
        render({ conversation: conversation(p2, p2Thread) })
        expect(text()).toContain('Steercom message')
        expect(log.scrollTop).toBe(1800)
    })

    it('scrolls to the bottom of a reused daily chat that is already cached', () => {
        readEarlier()
        render({ conversation: p1, switching: true })
        render({ conversation: conversation(p2, p2Thread) })
        expect(log.scrollTop).toBe(1200)
    })

    it('scrolls to the bottom of a new, empty chat', () => {
        mockThreadMessages.empty = []
        readEarlier()
        render({ conversation: p1, switching: true })
        render({ conversation: conversation(p2, 'empty') })
        expect(container.querySelector('.anna-welcome')).not.toBeNull()
        expect(log.scrollTop).toBe(1200)
    })

    it('lets the latest of several quick switches decide, and scrolls only for it', () => {
        readEarlier()
        mockUnloadedThreads.add(p2Thread)
        mockUnloadedThreads.add(p3Thread)
        render({ conversation: p1, switching: true })
        render({ conversation: conversation(p2, p2Thread) })
        render({ conversation: conversation(p2, p2Thread), switching: true, switchingProjectName: 'Product' })
        // The overtaken project's messages arrive while the next one opens: no scroll, no content.
        mockUnloadedThreads.delete(p2Thread)
        render({ conversation: conversation(p2, p2Thread), switching: true, switchingProjectName: 'Product' })
        expect(text()).not.toContain('Steercom message')
        expect(log.scrollTop).toBe(100)
        render({ conversation: conversation(p3, p3Thread) })
        expect(log.scrollTop).toBe(100)
        mockUnloadedThreads.delete(p3Thread)
        layout(1500)
        render({ conversation: conversation(p3, p3Thread) })
        expect(text()).toContain('Product message')
        expect(log.scrollTop).toBe(1500)
    })

    it('scrolls once per switch: later updates do not pull a reader down', () => {
        render({ conversation: p1, switching: true })
        render({ conversation: conversation(p2, p2Thread) })
        expect(log.scrollTop).toBe(1200)
        readEarlier()
        mockThreadMessages[p2Thread] = [
            ...mockThreadMessages[p2Thread],
            { id: 'new2', creatorId: 'a1', created: 5, commentText: 'Later answer' },
        ]
        layout(1500)
        render({ conversation: conversation(p2, p2Thread) })
        expect(log.scrollTop).toBe(100)
        expect(container.querySelector('.anna-latest')).not.toBeNull()
    })

    it('returns to the bottom of the previous chat when the switch is refused or taken back', () => {
        readEarlier()
        render({ conversation: p1, switching: true, switchingProjectName: 'Steercom' })
        // The project could not be opened (or was picked away again): the old chat comes back.
        render({ conversation: p1 })
        expect(loading()).toBeNull()
        expect(text()).toContain('Home project message')
        expect(log.scrollTop).toBe(1200)
    })

    it('does not force a scroll when a new day starts in the same project', () => {
        readEarlier()
        render({ conversation: { ...p1, id: 'AnnaChat20261114u1' } })
        expect(log.scrollTop).toBe(100)
    })

    // AT-3036 follow-up: the shell focuses the composer after a switch picked in the chat; it is told
    // when the switch has ended, i.e. once the new chat's messages are on screen.
    describe('reports the end of a switch (composer focus)', () => {
        const settled = jest.fn()
        const seen = []
        beforeEach(() => {
            seen.length = 0
            settled.mockReset().mockImplementation(projectId => seen.push([projectId, text()]))
        })

        it('reports once, after the new chat’s messages are rendered, with the composer and draft in place', () => {
            type('Draft for Steercom')
            render({ conversation: p1, switching: true, onSwitchSettled: settled })
            mockUnloadedThreads.add(p2Thread)
            render({ conversation: conversation(p2, p2Thread), onSwitchSettled: settled })
            expect(settled).not.toHaveBeenCalled()
            mockUnloadedThreads.delete(p2Thread)
            render({ conversation: conversation(p2, p2Thread), onSwitchSettled: settled })
            expect(settled).toHaveBeenCalledTimes(1)
            expect(seen[0][0]).toBe('p2')
            expect(seen[0][1]).toContain('Steercom message')
            expect(container.querySelector('textarea').value).toBe('Draft for Steercom')
            // Later updates and a new day are no switch.
            render({ conversation: conversation(p2, p2Thread), onSwitchSettled: settled })
            render({ conversation: { ...p2, id: 'AnnaChat20261114u1' }, onSwitchSettled: settled })
            expect(settled).toHaveBeenCalledTimes(1)
        })

        it('reports a reused cached chat and a new empty chat right away', () => {
            render({ conversation: p1, switching: true, onSwitchSettled: settled })
            render({ conversation: conversation(p2, p2Thread), onSwitchSettled: settled })
            expect(settled).toHaveBeenLastCalledWith('p2')
            mockThreadMessages.empty = []
            render({ conversation: conversation(p2, p2Thread), switching: true, onSwitchSettled: settled })
            render({ conversation: conversation(p3, 'empty'), onSwitchSettled: settled })
            expect(container.querySelector('.anna-welcome')).not.toBeNull()
            expect(settled.mock.calls).toEqual([['p2'], ['p3']])
        })

        it('reports only the latest of several quick switches', () => {
            mockUnloadedThreads.add(p2Thread)
            mockUnloadedThreads.add(p3Thread)
            render({ conversation: p1, switching: true, onSwitchSettled: settled })
            render({ conversation: conversation(p2, p2Thread), onSwitchSettled: settled })
            render({ conversation: conversation(p2, p2Thread), switching: true, onSwitchSettled: settled })
            mockUnloadedThreads.delete(p2Thread)
            render({ conversation: conversation(p2, p2Thread), switching: true, onSwitchSettled: settled })
            render({ conversation: conversation(p3, p3Thread), onSwitchSettled: settled })
            expect(settled).not.toHaveBeenCalled()
            mockUnloadedThreads.delete(p3Thread)
            render({ conversation: conversation(p3, p3Thread), onSwitchSettled: settled })
            expect(settled.mock.calls).toEqual([['p3']])
        })

        it('reports the previous project when the switch is refused, so the shell can drop it', () => {
            render({ conversation: p1, switching: true, onSwitchSettled: settled })
            render({ conversation: p1, onSwitchSettled: settled })
            expect(settled.mock.calls).toEqual([['p1']])
        })
    })
})

// AT-3119: a thread whose messages have no saved copy on this device yet shows their shape while
// they load, never the welcome (it may well have messages) and never an empty section.
describe('thread loading state (AT-3119)', () => {
    const thread = { projectId: 'p1', chatId: 'anna_u1', id: 'anna_u1', dateKey: '20261120' }
    const skeleton = () => container.querySelector('[data-testid="anna-messages-skeleton"]')

    it('shows a message skeleton with a status label, then the messages', () => {
        mockUnloadedThreads.add('anna_u1')
        render({ threads: [thread] })
        expect(skeleton()).not.toBeNull()
        expect(skeleton().getAttribute('role')).toBe('status')
        expect(skeleton().textContent).toBe('Loading your conversation…')
        expect(container.querySelector('.anna-welcome')).toBeNull()
        // The composer is usable meanwhile: the chat itself is resolved.
        expect(container.querySelector('textarea')).not.toBeNull()
        mockUnloadedThreads.delete('anna_u1')
        mockMessages = [{ id: 'm-saved', creatorId: 'u1', created: 1, commentText: 'Saved message' }]
        render({ threads: [thread] })
        expect(skeleton()).toBeNull()
        expect(container.querySelector('[role="log"]').textContent).toContain('Saved message')
    })

    it('shows saved messages at once, without the skeleton', () => {
        mockMessages = [{ id: 'm-saved', creatorId: 'u1', created: 1, commentText: 'Saved message' }]
        render({ threads: [thread] })
        expect(skeleton()).toBeNull()
        expect(container.querySelector('[role="log"]').textContent).toContain('Saved message')
    })
})

// AT-3153: a template picked in the Anna chat shows up at once as the user's message in this chat.
describe('templates picked in the chat (AT-3153)', () => {
    const anna = { uid: 'a1', displayName: 'Anna', instructions: 'Be Anna.' }
    const historicalFact = {
        id: 'tpl-1',
        name: 'Historical fact of the day',
        type: 'prompt',
        prompt: 'Tell me a historical fact about today.',
        variables: [],
        projectId: 'p1',
        assistantId: 'a1',
        assistant: anna,
        aiModel: null,
        aiSystemMessage: '',
        sendWhatsApp: false,
    }
    const pick = (template, extra = {}) =>
        act(async () => {
            mockTemplates.onRunTemplate({
                template,
                prompt: template.prompt,
                aiSettings: null,
                taskMetadata: { sendWhatsApp: !!template.sendWhatsApp, executionMode: template.executionMode },
                ...extra,
            })
        })
    const userBubbles = () => [...container.querySelectorAll('.anna-message-user')].map(node => node.textContent)

    it('posts a template of this chat’s assistant as a normal message and answers it here', async () => {
        const saved = deferred()
        createObjectMessage.mockReturnValueOnce(saved.promise)
        render({ assistant: anna })
        await pick(historicalFact)

        // Visible before anything reached the server, with the normal "sending" status.
        expect(userBubbles()).toEqual([expect.stringContaining('Tell me a historical fact about today.')])
        expect(container.textContent).toContain('assistant_progress_sending')
        await act(async () => saved.resolve('m1'))

        expect(createObjectMessage).toHaveBeenCalledTimes(1)
        expect(createObjectMessage).toHaveBeenCalledWith(
            'p1',
            'anna_u1',
            'Tell me a historical fact about today.',
            'topics',
            'stayward',
            null,
            null,
            true,
            true,
            'a1',
            null,
            { id: 'm1', created: expect.any(Number), requestsAssistantRun: true, threadGateCleared: true }
        )
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
        expect(runHttpsCallableFunction).toHaveBeenCalledWith(
            'askToBotSecondGen',
            expect.objectContaining({ objectId: 'anna_u1', objectType: 'topics', messageId: 'm1' }),
            { timeout: 3600000 }
        )
        expect(generateTaskFromPreConfig).not.toHaveBeenCalled()
    })

    it('waits behind a running answer like any other message', async () => {
        const first = deferred()
        runHttpsCallableFunction.mockReturnValueOnce(first.promise)
        createObjectMessage.mockImplementation((...args) => Promise.resolve(args[11].id))
        render({ assistant: anna })
        type('First question')
        await submit()
        await pick(historicalFact)
        expect(container.querySelector('.anna-message-queued').textContent).toContain('historical fact')
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
        await act(async () => first.resolve({}))
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(2)
        expect(generateTaskFromPreConfig).not.toHaveBeenCalled()
    })

    it('posts a template with settings of its own at once and runs it as its own task, announced here', async () => {
        const run = deferred()
        generateTaskFromPreConfig.mockReturnValueOnce(run.promise)
        createObjectMessage.mockImplementation((...args) => Promise.resolve(args[11].id))
        const whatsApp = { ...historicalFact, sendWhatsApp: true }
        render({ assistant: anna })
        await pick(whatsApp)

        expect(userBubbles()).toEqual([expect.stringContaining('Tell me a historical fact about today.')])
        // Only the user's message: no trigger, no recorded run request, so nobody answers it here.
        expect(createObjectMessage).toHaveBeenCalledWith(
            'p1',
            'anna_u1',
            'Tell me a historical fact about today.',
            'topics',
            'stayward',
            null,
            null,
            true,
            false,
            'a1',
            null,
            { id: 'm1', created: expect.any(Number) }
        )
        expect(mockContextUpdate).not.toHaveBeenCalled()
        expect(generateTaskFromPreConfig).toHaveBeenCalledTimes(1)
        expect(generateTaskFromPreConfig).toHaveBeenCalledWith(
            'p1',
            'Historical fact of the day',
            'a1',
            'Tell me a historical fact about today.',
            null,
            { sendWhatsApp: true, executionMode: undefined },
            {
                skipNavigation: true,
                originConversation: { projectId: 'p1', objectType: 'topics', objectId: 'anna_u1' },
            }
        )
        expect(createObjectMessage.mock.invocationCallOrder[0]).toBeLessThan(
            generateTaskFromPreConfig.mock.invocationCallOrder[0]
        )
        expect(runHttpsCallableFunction).not.toHaveBeenCalled()
        // The status stays visible while the task runs, and the chat stays free for the next message.
        expect(container.textContent).toContain('assistant_progress_template_task')
        expect(container.querySelector('.anna-voice-button').disabled).toBe(false)
        type('Meanwhile, something else')
        await submit()
        expect(runHttpsCallableFunction).toHaveBeenCalledWith(
            'askToBotSecondGen',
            expect.objectContaining({ messageId: 'm2' }),
            { timeout: 3600000 }
        )

        await act(async () => run.resolve({}))
        expect(container.textContent).not.toContain('assistant_progress_template_task')
        expect(generateTaskFromPreConfig).toHaveBeenCalledTimes(1)
    })

    it('reports a task that could not be started and offers no retry that would run it twice', async () => {
        generateTaskFromPreConfig.mockRejectedValueOnce(new Error('Missing permissions'))
        render({ assistant: anna })
        await pick({ ...historicalFact, assistantId: 'cto' })
        const alert = container.querySelector('.anna-message-user [role="alert"]')
        expect(alert.textContent).toContain('The template could not be started: Missing permissions')
        expect(alert.querySelector('button')).toBeNull()
        expect(container.querySelector('.anna-pending-activity')).toBeNull()
        expect(generateTaskFromPreConfig).toHaveBeenCalledTimes(1)
    })

    it('says why a template cannot start instead of staying silent', async () => {
        render({ assistant: anna, offline: true })
        await pick(historicalFact)
        expect(container.querySelector('.anna-composer [role="alert"]').textContent).toBe(
            'You are offline. Reconnect to start a template.'
        )
        render({ assistant: anna, switching: true })
        await pick(historicalFact)
        expect(container.querySelector('.anna-composer [role="alert"]').textContent).toBe(
            'The chat is still opening. Pick the template again in a moment.'
        )
        render({ assistant: anna, user: { uid: 'u1', gold: 0 } })
        await pick(historicalFact)
        expect(container.querySelector('.anna-composer [role="alert"]').textContent).toBe(
            "You're out of Gold for now. Get more with Premium or a one-time Gold pack to keep talking with Anna."
        )
        expect(container.querySelector('.anna-composer .anna-gold-notice button').textContent).toContain('View Premium')
        expect(createObjectMessage).not.toHaveBeenCalled()
        expect(generateTaskFromPreConfig).not.toHaveBeenCalled()
    })

    it('puts a pasted template into the composer after the draft, without sending it', async () => {
        render({ assistant: anna })
        type('My notes')
        act(() => mockTemplates.onPasteTemplate('Tell me about Berlin'))
        expect(container.querySelector('textarea').value).toBe('My notes\n\nTell me about Berlin')
        expect(createObjectMessage).not.toHaveBeenCalled()
    })
})

// AT-3244: a notice that asks for an answer in a task chat carries that chat on its message, so
// AnnaShell can open the task's comment popup from its link; other messages carry nothing.
it('marks the message of a notice that names a task chat to answer in, and only that one', () => {
    mockMessages = [
        {
            id: 'vm-question',
            creatorId: 'a1',
            fromAssistant: true,
            created: 1,
            commentText: '💬 Claude braucht deine Antwort zu AT-3243, bevor es weitergeht.',
            replyTarget: { projectId: 'p1', objectType: 'tasks', objectId: 't1', reason: 'vm_input' },
        },
        {
            id: 'follow-link',
            creatorId: 'a1',
            fromAssistant: true,
            created: 2,
            commentText: 'Hier geht es mit AT-3243 weiter: https://my.alldone.app/projects/p1/tasks/t1/chat',
        },
    ]
    render()
    expect(container.querySelector('[data-anna-message-id="vm-question"]').getAttribute('data-anna-reply-path')).toBe(
        '/projects/p1/tasks/t1/chat'
    )
    expect(container.querySelector('[data-anna-message-id="follow-link"]').hasAttribute('data-anna-reply-path')).toBe(
        false
    )
})

// AT-3395: a message about a task of another project is tinted and names that project, by the stored
// reference only.
it('marks the messages about another project than the chat’s, for every kind of stored reference', () => {
    mockActivityState = {
        ...mockActivityState,
        loggedUserProjectsMap: {
            p1: { id: 'p1', name: 'Privat', color: '#00F477' },
            p2: { id: 'p2', name: 'Alldone Product', color: '#7C70FF' },
        },
    }
    const task = projectId => ({ projectId, objectType: 'tasks', objectId: 't1' })
    const link = 'https://my.alldone.app/projects/p2/tasks/t1/chat'
    const answer = (id, fields) => ({
        id,
        creatorId: 'a1',
        fromAssistant: true,
        created: 1,
        commentText: `AT-3391 ${link}`,
        ...fields,
    })
    mockMessages = [
        answer('review', { replyTarget: { ...task('p2'), reason: 'workflow_review' } }),
        answer('done', { sourceObject: task('p2') }),
        answer('mirror', { mirroredFrom: { ...task('p2'), commentId: 'c1' } }),
        answer('mine', { creatorId: 'u1', fromAssistant: false, sourceObject: task('p2') }),
        answer('same-project', { sourceObject: task('p1') }),
        answer('only-a-link', {}),
        answer('left-project', { sourceObject: task('p9') }),
    ]
    render()
    const row = id => container.querySelector(`[data-anna-message-id="${id}"]`)
    const chip = id => row(id).querySelector('.anna-message-author [data-testid="message-project-chip"]')
    for (const id of ['review', 'done', 'mirror', 'mine']) {
        expect(row(id).dataset.annaProjectTint).toBe('p2')
        expect(chip(id).textContent).toBe('Alldone Product')
    }
    for (const id of ['same-project', 'only-a-link', 'left-project']) {
        expect(row(id).dataset.annaProjectTint).toBeUndefined()
        expect(chip(id)).toBeNull()
    }
    expect(row('mine').classList.contains('anna-message-user')).toBe(true)
    expect(row('done').classList.contains('anna-message-assistant')).toBe(true)
    expect(row('mine').style.cssText).not.toBe(row('done').style.cssText)
})
