import React from 'react'
import { render, act } from '@testing-library/react'
import * as Y from 'yjs'
import NotesEditorView from './NotesEditorView'
import { exportRef } from './noteEditorRef'
import { installAppResumeListener } from '../../../../utils/appResume'
import { clearPendingNoteUpload, hasPendingNoteUpload } from '../../../../utils/Notes/pendingNoteUploads'

const mockToolbar = jest.fn(() => null)
const mockSave = jest.fn(() => Promise.resolve(true))
const mockDownload = jest.fn()
const mockDispatch = jest.fn()
let mockBrowserOffline = false
let mockSeed
const mockState = {
    loggedUser: { uid: 'user', displayName: 'User' },
    isLoadingData: 1,
    notesInnerTasks: {},
    isLoadingNoteData: false,
    blockShortcuts: true,
    smallScreenNavigation: false,
}
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState), useDispatch: () => mockDispatch }))
jest.mock('../../../../redux/store', () => ({ getState: () => mockState, subscribe: () => () => {} }))
jest.mock('react-hot-keys', () => () => null)
jest.mock('./EditorToolbar', () => {
    const Quill = require('react-quill-new').default.Quill
    class Meta {
        constructor(editor) {
            const id = editor.options.placeholder
            editor.container.classList.add(`ql-container-${id}`)
            editor.root.classList.add(`ql-editor-${id}`)
        }
    }
    Quill.register('modules/editorMeta', Meta, true)
    return {
        __esModule: true,
        default: props => mockToolbar(props),
        modules: { toolbar: false, editorMeta: true },
        formats: ['bold', 'image'],
    }
})
jest.mock('../../../TaskListView/Utils/TasksHelper', () => ({ getUserInProject: () => null }))
jest.mock('../../../../utils/BackendBridge', () => ({
    getNoteData: (...args) => mockDownload(...args),
    addNoteEditor: () => Promise.resolve(),
    removeNoteEditor: () => Promise.resolve(),
    watchNotesCollab: () => () => {},
    tryAddFollower: jest.fn(),
    setLinkedParentObjects: jest.fn(),
    logEvent: jest.fn(),
}))
jest.mock('../../../../URLSystem/Notes/URLsNotes', () => ({ push: jest.fn() }))
jest.mock('../../../styles/global', () => ({
    __esModule: true,
    default: {},
    colors: {},
    getRandomCollabColor: () => '#123456',
}))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../../UIComponents/ModalShell/AppPopover', () => ({ POPOVER_CONTAINER_CLASS: 'popover-container' }))
jest.mock('../../../UIControls/CustomScrollView', () => {
    const React = require('react')
    return React.forwardRef(({ children }, ref) => {
        React.useImperativeHandle(ref, () => ({ scrollTo: jest.fn() }))
        return <div>{children}</div>
    })
})
jest.mock('../../../../utils/LinkingHelper', () => ({}))
jest.mock('../../../../utils/SharedHelper', () => ({ accessGranted: () => true }))
jest.mock('../../../Feeds/CommentsTextInput/textInputHelper', () => ({
    createPlaceholder: (_text, _type, id) => id,
    cleanTagsInteractionsPopus: jest.fn(),
}))
jest.mock('../../../ModalsManager/modalsManager', () => ({ removeModal: jest.fn(), storeModal: jest.fn() }))
jest.mock('./mentionsHelper', () => ({
    handleTextChangeForMentions: jest.fn(),
    loadMentionsData: jest.fn(),
    resetMentionsData: jest.fn(),
    onKeyDownInMentionsModal: jest.fn(),
    onChangeSelection: jest.fn(),
    getSelection: () => ({ index: 0, length: 0 }),
}))
jest.mock('../../NotesHelper', () => ({
    getNotePreviewText: (_project, editor) => editor.getText(0, 500),
}))
jest.mock('../../../Feeds/Utils/HelperFunctions', () => ({ updateNewAttachmentsDataInNotes: jest.fn() }))
jest.mock('../../../UIComponents/FloatModals/DateFormatPickerModal', () => ({}))
jest.mock('../../../UIComponents/ConfirmPopup', () => ({}))
jest.mock('../../../Feeds/CommentsTextInput/CustomTextInput3', () => ({ quillTextInputProjectIds: {} }))
jest.mock('../../../Premium/PremiumHelper', () => ({}))
jest.mock('../../../../utils/Levels', () => ({ updateXpByEditingNote: jest.fn() }))
jest.mock('../../../../utils/backends/firestore', () => ({
    getDb: () => ({}),
    getNotesCollaborationServerData: () => ({ NOTES_COLLABORATION_SERVER: 'ws://fixture' }),
}))
jest.mock('../../../../utils/backends/Notes/notesFirestore', () => ({ setNoteData: (...args) => mockSave(...args) }))
jest.mock('../../../../utils/connectionState', () => ({ isBrowserOffline: () => mockBrowserOffline }))
jest.mock('./noteLocalPersistence', () => ({
    createNoteLocalPersistence: (_id, document) => {
        require('yjs').applyUpdate(document, mockSeed)
        return { whenSynced: Promise.resolve(), destroy: jest.fn() }
    },
}))
jest.mock('y-websocket', () => ({
    WebsocketProvider: class {
        constructor(_url, _room, doc) {
            this.synced = false
            this.awareness = new (require('y-protocols/awareness').Awareness)(doc)
        }
        on() {}
        off() {}
        connect() {}
        destroy() {
            this.awareness.destroy()
        }
    },
}))

const props = {
    project: { id: 'project' },
    note: { id: 'note', preview: 'Original' },
    readOnly: false,
    isFullscreen: false,
    setFullscreen: jest.fn(),
    followState: true,
}
let resolveDownload
let originalBytes
let stopAppResumeListener
let visibilityDescriptor
beforeEach(() => {
    jest.useFakeTimers()
    visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    stopAppResumeListener = installAppResumeListener({
        evaluateConnection: jest.fn(),
        runIntegrityCheck: jest.fn(),
        updateServiceWorker: jest.fn(),
    })
    mockToolbar.mockClear()
    mockSave.mockClear()
    mockDownload.mockClear()
    mockDispatch.mockClear()
    mockBrowserOffline = false
    mockState.isLoadingNoteData = false
    const doc = new Y.Doc()
    doc.getText('quill').insert(0, 'Original\n')
    originalBytes = Y.encodeStateAsUpdate(doc)
    doc.getText('quill').insert(0, 'Cached ')
    mockSeed = Y.encodeStateAsUpdate(doc)
    doc.destroy()
    mockDownload.mockImplementation(
        () =>
            new Promise(resolve => {
                resolveDownload = resolve
            })
    )
    Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
    Range.prototype.getClientRects = () => []
})
afterEach(() => {
    stopAppResumeListener()
    if (visibilityDescriptor) Object.defineProperty(document, 'visibilityState', visibilityDescriptor)
    else delete document.visibilityState
    jest.useRealTimers()
})

it('shows cached content before download, skips renders per key, then saves the merged document', async () => {
    let view
    await act(async () => {
        view = render(<NotesEditorView {...props} />)
    })
    const editor = exportRef.getEditor()
    expect(editor.getText()).toContain('Cached Original')
    expect(view.queryByText('Syncing')).toBeNull()
    const loadingOperation = mockDispatch.mock.calls
        .map(([action]) => action)
        .find(action => action.source === 'note_content_sync')
    expect(loadingOperation).toMatchObject({ type: 'Start loading operation' })
    const renders = mockToolbar.mock.calls.length
    act(() => {
        editor.insertText(0, 'Typed ', 'user')
        editor.insertText(0, 'More ', 'user')
    })
    expect(mockToolbar).toHaveBeenCalledTimes(renders)
    await act(async () => {
        await jest.advanceTimersByTimeAsync(3000)
    })
    expect(mockSave).not.toHaveBeenCalled() // first Storage union is pending
    await act(async () => {
        resolveDownload(originalBytes)
    })
    expect(mockSave).toHaveBeenCalledTimes(1)
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'Finish loading operation', id: loadingOperation.id })
    const saved = new Y.Doc()
    Y.applyUpdate(saved, mockSave.mock.calls[0][2])
    expect(saved.getText('quill').toString()).toBe('More Typed Cached Original\n')
    saved.destroy()
    view.unmount()
})

it('releases pending sync feedback when closing a note before the download finishes', async () => {
    let view
    await act(async () => {
        view = render(<NotesEditorView {...props} />)
    })
    const operation = mockDispatch.mock.calls
        .map(([action]) => action)
        .find(action => action.source === 'note_content_sync')
    expect(operation).toBeDefined()
    view.unmount()
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'Finish loading operation', id: operation.id })
    await act(async () => resolveDownload(originalBytes))
    expect(mockSave).not.toHaveBeenCalled()
})

it('keeps the pending-sync explanation when only an offline local copy is available', async () => {
    mockBrowserOffline = true
    let view
    await act(async () => {
        view = render(<NotesEditorView {...props} />)
    })
    expect(exportRef.getEditor().getText()).toContain('Cached Original')
    expect(view.getByText('Note content is available locally; sync is pending')).toBeTruthy()
    expect(mockDownload).not.toHaveBeenCalled()
    expect(mockDispatch.mock.calls.some(([action]) => action.source === 'note_content_sync')).toBe(false)
    view.unmount()
})

it('keeps failed-sync feedback and retries the Storage comparison without losing cached content', async () => {
    const failure = new Error('Storage unavailable')
    mockDownload.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure).mockRejectedValueOnce(failure)
    let view
    await act(async () => {
        view = render(<NotesEditorView {...props} />)
    })
    await act(async () => {
        await jest.advanceTimersByTimeAsync(750)
    })
    expect(view.getByText('Note content is available locally; sync is pending')).toBeTruthy()
    expect(exportRef.getEditor().getText()).toContain('Cached Original')
    expect(mockSave).not.toHaveBeenCalled()

    mockDownload.mockResolvedValue(originalBytes)
    await act(async () => {
        await jest.advanceTimersByTimeAsync(5000)
    })
    expect(view.queryByText('Note content is available locally; sync is pending')).toBeNull()
    expect(mockSave).toHaveBeenCalledTimes(1)
    expect(exportRef.getEditor().getText()).toContain('Cached Original')
    view.unmount()
})

it('preserves the offline explanation and locked editor when no cached content is available', async () => {
    mockBrowserOffline = true
    mockState.isLoadingNoteData = true
    const empty = new Y.Doc()
    mockSeed = Y.encodeStateAsUpdate(empty)
    empty.destroy()
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    let view
    try {
        await act(async () => {
            view = render(<NotesEditorView {...props} />)
        })
        await act(async () => {
            await jest.advanceTimersByTimeAsync(10000)
        })
        expect(view.getByText('This note is not available offline yet')).toBeTruthy()
        expect(view.getByText('It will load automatically when you are back online')).toBeTruthy()
        expect(exportRef.getEditor().isEnabled()).toBe(false)
        expect(mockDispatch).toHaveBeenCalledWith({ type: 'Set is loading note data', isLoadingNoteData: false })
    } finally {
        view?.unmount()
        error.mockRestore()
    }
})
it('captures edits during an in-flight save before close and uploads them after the first snapshot', async () => {
    let releaseUpload
    mockSave
        .mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    releaseUpload = resolve
                })
        )
        .mockResolvedValue(true)
    let view
    await act(async () => {
        view = render(<NotesEditorView {...props} />)
    })
    await act(async () => {
        resolveDownload(originalBytes)
    })
    expect(mockSave).toHaveBeenCalledTimes(1)
    act(() => exportRef.getEditor().insertText(0, 'Last edit ', 'user'))
    view.unmount()
    await act(async () => {
        releaseUpload(true)
    })
    expect(mockSave).toHaveBeenCalledTimes(2)
    const saved = new Y.Doc()
    Y.applyUpdate(saved, mockSave.mock.calls[1][2])
    expect(saved.getText('quill').toString()).toContain('Last edit Cached Original')
    saved.destroy()
})
it.each(['visibilitychange', 'freeze', 'pagehide', 'beforeunload'])(
    'queues final metadata immediately on %s during an upload and keeps the editor alive',
    async signal => {
        let releaseUpload
        mockSave
            .mockImplementationOnce(
                () =>
                    new Promise(resolve => {
                        releaseUpload = resolve
                    })
            )
            .mockResolvedValue(true)
        let view
        await act(async () => {
            view = render(<NotesEditorView {...props} />)
        })
        await act(async () => {
            resolveDownload(originalBytes)
        })
        act(() => exportRef.getEditor().insertText(0, 'Hidden edit ', 'user'))
        const target = ['visibilitychange', 'freeze'].includes(signal) ? document : window
        if (signal === 'visibilitychange') {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
        }
        act(() => target.dispatchEvent(new Event(signal)))
        expect(mockSave).toHaveBeenCalledTimes(2)
        expect(mockSave.mock.calls[1][3]).toContain('Hidden edit')
        expect(exportRef.getEditor().getText()).toContain('Hidden edit')
        const saved = new Y.Doc()
        Y.applyUpdate(saved, mockSave.mock.calls[1][2])
        expect(saved.getText('quill').toString()).toContain('Hidden edit Cached Original')
        saved.destroy()
        // A single hide can emit all three signals. Clean snapshots must not be reissued.
        act(() => {
            document.dispatchEvent(new Event('freeze'))
            window.dispatchEvent(new Event('pagehide'))
        })
        expect(mockSave).toHaveBeenCalledTimes(2)
        await act(async () => {
            releaseUpload(true)
        })
        // Returning must leave autosave usable for the next edit without another hide.
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(new Event('pageshow'))
            window.dispatchEvent(new Event('focus'))
            exportRef.getEditor().insertText(0, 'After return ', 'user')
        })
        await act(async () => {
            await jest.advanceTimersByTimeAsync(3000)
        })
        expect(mockSave).toHaveBeenCalledTimes(3)
        expect(mockSave.mock.calls[2][3]).toContain('After return Hidden edit')
        view.unmount()
        // The shared owner outlives the editor; an old subscriber must not touch destroyed Quill/Yjs.
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        act(() => document.dispatchEvent(new Event('freeze')))
        expect(mockSave).toHaveBeenCalledTimes(3)
        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
    }
)

// AT-3323: the canvas follows editing focus. Driven through the REAL editor: the note's own
// auto-focus on open must not expand it, a click into the text must, and focus leaving the editor
// (or the note closing) must restore the header — scrolling plays no part.
it('expands the canvas on a click into the note, not on the auto-focus at open, and restores it on leave', async () => {
    const setFullscreen = jest.fn()
    let view
    await act(async () => {
        view = render(
            <>
                <button data-testid="outside">outside</button>
                <NotesEditorView {...props} setFullscreen={setFullscreen} />
            </>
        )
    })
    const root = exportRef.getEditor().root
    expect(root.getAttribute('contenteditable')).toBe('true')
    expect(document.activeElement).toBe(root) // the editor focused itself on open
    expect(setFullscreen).not.toHaveBeenCalled()

    const mouse = type => {
        const event = new MouseEvent(type, { bubbles: true })
        Object.defineProperty(event, 'pointerType', { value: 'mouse' })
        root.dispatchEvent(event)
    }
    act(() => {
        mouse('pointerdown')
        mouse('pointerup')
    })
    expect(setFullscreen).toHaveBeenLastCalledWith(true)

    act(() => view.getByTestId('outside').focus())
    expect(setFullscreen).toHaveBeenLastCalledWith(false)

    act(() => {
        mouse('pointerdown')
        mouse('pointerup')
    })
    expect(setFullscreen).toHaveBeenLastCalledWith(true)
    view.unmount() // closing the note while editing: the next one opens with its header
    expect(setFullscreen).toHaveBeenLastCalledWith(false)
    await act(async () => resolveDownload(originalBytes))
})

it('opens with the full header even when the shared fullscreen flag was left on (e.g. by the Chat tab)', async () => {
    const setFullscreen = jest.fn()
    let view
    await act(async () => {
        view = render(<NotesEditorView {...props} isFullscreen={true} setFullscreen={setFullscreen} />)
    })
    expect(setFullscreen).toHaveBeenCalledWith(false)
    view.unmount()
    await act(async () => resolveDownload(originalBytes))
})

// AT-3341: MCP writes as the user who has the note open, so `lastEditorId` is our own id.
describe('content written by the server while the note is open', () => {
    const noteAt = (lastEditionDate, serverContentRevision, lastEditorId = 'user') => ({
        ...{ ...props.note, lastEditionDate, lastEditorId, serverContentRevision },
    })
    // The stored document after an edit that started from what this editor loaded.
    const storedWith = (text, index = 0) => {
        const doc = new Y.Doc()
        Y.applyUpdate(doc, mockSeed)
        doc.getText('quill').insert(index, text)
        return Y.encodeStateAsUpdate(doc)
    }
    const openNote = async (note, { finishLoading = true, setFullscreen = props.setFullscreen } = {}) => {
        let view
        await act(async () => {
            view = render(<NotesEditorView {...props} note={note} setFullscreen={setFullscreen} />)
        })
        if (finishLoading) {
            await act(async () => resolveDownload(mockSeed))
            mockDownload.mockClear()
            mockSave.mockClear()
        }
        const receive = next =>
            act(async () => view.rerender(<NotesEditorView {...props} note={next} setFullscreen={setFullscreen} />))
        return { view, receive }
    }
    const text = () => exportRef.getEditor().getText()

    it('appears in a clean editor without a local save', async () => {
        const { view, receive } = await openNote(noteAt(1, 'r1'))
        await receive(noteAt(2, 'r2'))
        expect(mockDownload).toHaveBeenCalledTimes(1)
        await act(async () => resolveDownload(storedWith('MCP ')))
        expect(text()).toBe('MCP Cached Original\n')
        await act(async () => {
            await jest.advanceTimersByTimeAsync(15000)
        })
        expect(mockSave).not.toHaveBeenCalled() // received text is not this user's edit (AT-2340)
        view.unmount()
    })

    it('leaves the focus and the layout to whoever had them', async () => {
        const setFullscreen = jest.fn()
        const input = document.body.appendChild(document.createElement('input'))
        const { view, receive } = await openNote(noteAt(1, 'r1'), { setFullscreen })
        act(() => input.focus())
        // The browser keeps the note's selection when the focus moves to a control beside it.
        exportRef.getEditor().selection.setNativeRange(exportRef.getEditor().root.firstChild, 0)
        act(() => input.focus())
        setFullscreen.mockClear()
        await receive(noteAt(2, 'r2'))
        await act(async () => resolveDownload(storedWith('MCP ')))
        expect(text()).toBe('MCP Cached Original\n')
        expect(document.activeElement).toBe(input)
        expect(setFullscreen).not.toHaveBeenCalled()

        act(() => exportRef.getEditor().focus())
        await receive(noteAt(3, 'r3'))
        await act(async () => resolveDownload(storedWith('Again ')))
        expect(document.activeElement).toBe(exportRef.getEditor().root)
        view.unmount()
        input.remove()
    })

    it('is noticed even when this editor stamped a newer edition over it', async () => {
        const { view, receive } = await openNote(noteAt(5, 'r1'))
        await receive(noteAt(5, 'r2'))
        expect(mockDownload).toHaveBeenCalledTimes(1)
        view.unmount()
    })

    it('merges into unsaved typing, which the next autosave stores together with it', async () => {
        const { view, receive } = await openNote(noteAt(1, 'r1'))
        act(() => exportRef.getEditor().insertText(7, 'TYPED ', 'user'))
        await receive(noteAt(2, 'r2'))
        await act(async () => resolveDownload(storedWith('MCP ')))
        expect(text()).toBe('MCP Cached TYPED Original\n')
        await act(async () => {
            await jest.advanceTimersByTimeAsync(15000)
        })
        expect(mockSave).toHaveBeenCalledTimes(1)
        const saved = new Y.Doc()
        Y.applyUpdate(saved, mockSave.mock.calls[0][2])
        expect(saved.getText('quill').toString()).toBe('MCP Cached TYPED Original\n')
        view.unmount()
    })

    it('appears when an autosave is the first to find it', async () => {
        const { view } = await openNote(noteAt(1, 'r1'))
        act(() => exportRef.getEditor().insertText(7, 'TYPED ', 'user'))
        await act(async () => {
            await jest.advanceTimersByTimeAsync(15000)
        })
        const { onStoredContent } = mockSave.mock.calls[0][6]
        await act(async () => onStoredContent(storedWith('MCP ')))
        expect(text()).toBe('MCP Cached TYPED Original\n')
        view.unmount()
        expect(() => onStoredContent(storedWith('Late '))).not.toThrow()
    })

    it('may be anywhere in the text: a change that is not at the top is received like any other', async () => {
        const { view } = await openNote(noteAt(1, 'r1'))
        act(() => exportRef.getEditor().insertText(0, 'TYPED ', 'user'))
        await act(async () => {
            await jest.advanceTimersByTimeAsync(15000)
        })
        clearPendingNoteUpload('note')
        const { onStoredContent } = mockSave.mock.calls[0][6]
        // Used to throw on the leading `retain`, which made a save that had succeeded look failed.
        expect(() => act(() => onStoredContent(storedWith('MCP ', 7)))).not.toThrow()
        expect(text()).toBe('TYPED Cached MCP Original\n')
        expect(hasPendingNoteUpload('note')).toBe(true) // kept until this editor has stored it as well
        view.unmount()
    })

    it('is not missed when it arrives while the note is still opening', async () => {
        mockSeed = Y.encodeStateAsUpdate(new Y.Doc()) // nothing cached: the editor waits for the download
        const { view, receive } = await openNote(noteAt(1, 'r1'), { finishLoading: false })
        await receive(noteAt(2, 'r2'))
        const finishOpening = resolveDownload
        await act(async () => finishOpening(originalBytes))
        expect(mockDownload).toHaveBeenCalledTimes(2)
        view.unmount()
    })

    it('is not downloaded for our own saves, other field changes or the revision we opened with', async () => {
        const { view, receive } = await openNote(noteAt(1, 'r1'))
        await receive(noteAt(2, 'r1'))
        await receive({ ...noteAt(3, 'r1'), title: 'Renamed' })
        expect(mockDownload).not.toHaveBeenCalled()
        await receive(noteAt(4, 'r1', 'someone-else')) // a collaborator, as before
        expect(mockDownload).toHaveBeenCalledTimes(1)
        view.unmount()
    })

    it('stops with the editor: a download that ends after closing changes nothing', async () => {
        const { view, receive } = await openNote(noteAt(1, 'r1'))
        await receive(noteAt(2, 'r2'))
        view.unmount()
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        await act(async () => resolveDownload(storedWith('MCP ')))
        window.dispatchEvent(new Event('online'))
        await act(async () => {
            await jest.advanceTimersByTimeAsync(120000)
        })
        expect(mockDownload).toHaveBeenCalledTimes(1)
        expect(mockSave).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
    })
})

// The listener maps a note field by field, so a field it does not name never reaches the editor.
it('keeps serverContentRevision in the note the listener delivers', () => {
    const source = require('fs').readFileSync(require('path').resolve('utils/backends/firestore.js'), 'utf8')
    const mapper = source.slice(
        source.indexOf('export function mapNoteData'),
        source.indexOf('export function mapGoalData')
    )
    expect(mapper).toMatch(/serverContentRevision: note\.serverContentRevision/)
})
