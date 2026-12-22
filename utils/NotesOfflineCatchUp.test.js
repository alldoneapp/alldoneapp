/**
 * AT-2340. Firebase Storage has no offline write queue, so a note edited offline
 * and then CLOSED used to sit stale on the server until the user happened to
 * reopen that exact note. These tests drive the reconnect sweep with real Yjs
 * documents — the merge semantics are the whole point, and a mocked
 * CRDT would prove nothing.
 */
import * as Y from 'yjs'

const mockUpdateUploads = jest.fn(() => Promise.resolve())
const mockSave = jest.fn()
let mockStored = {}
let mockStoreState = { activeNoteId: '' }
let mockBrowserOffline = false
let mockSeededLocalStateByNote = {}

// The server side of a save (functions/Notes/saveNoteContent.js): merge, and store only a difference.
const mockMergeIntoStored = async (_name, { noteId, content }) => {
    const Y = require('yjs')
    const document = new Y.Doc()
    if (mockStored[noteId]) Y.applyUpdate(document, mockStored[noteId])
    const before = Buffer.from(Y.encodeStateAsUpdate(document))
    Y.applyUpdate(document, new Uint8Array(Buffer.from(content, 'base64')))
    mockStored[noteId] = Y.encodeStateAsUpdate(document)
    return { changed: !before.equals(Buffer.from(mockStored[noteId])), missing: null }
}

jest.mock('./backends/firestore', () => ({
    runHttpsCallableFunction: (...args) => mockSave(...args),
    getDb: () => ({ doc: () => ({ update: mockUpdateUploads }) }),
    getId: () => 'caught-up',
}))
jest.mock('../redux/store', () => ({ __esModule: true, default: { getState: () => mockStoreState } }))
jest.mock('./connectionState', () => ({ isBrowserOffline: () => mockBrowserOffline }))
jest.mock('./Notes/noteSaveRecovery', () => ({ setNoteSaveRecovery: jest.fn(), setNotesUnsynced: jest.fn() }))
jest.mock('../components/NotesView/NotesDV/EditorView/noteLocalPersistence', () => ({
    createNoteLocalPersistence: (noteId, document) => {
        const seed = mockSeededLocalStateByNote[noteId]
        if (seed === undefined) return null
        if (seed) require('yjs').applyUpdate(document, seed)
        return { whenSynced: Promise.resolve(), destroy: jest.fn() }
    },
}))

const { runNotesOfflineCatchUp, readLocalNoteState, scheduleNotesOfflineCatchUp } = require('./NotesOfflineCatchUp')
const { setNoteSaveRecovery, setNotesUnsynced } = require('./Notes/noteSaveRecovery')
const {
    clearPendingNoteUpload,
    registerPendingNoteUpload,
    readPendingNoteUploads,
} = require('./Notes/pendingNoteUploads')

const encodeText = text => {
    const document = new Y.Doc()
    document.getText('quill').insert(0, text)
    const update = Y.encodeStateAsUpdate(document)
    document.destroy()
    return update
}

const textOf = update => {
    const document = new Y.Doc()
    Y.applyUpdate(document, update)
    const text = document.getText('quill').toString()
    document.destroy()
    return text
}

const edited = (base, edit) => {
    const document = new Y.Doc()
    if (base) Y.applyUpdate(document, base)
    edit(document.getText('quill'))
    return Y.encodeStateAsUpdate(document)
}

beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    mockStored = {}
    mockStoreState = { activeNoteId: '' }
    mockBrowserOffline = false
    mockSeededLocalStateByNote = {}
    mockSave.mockReset().mockImplementation(mockMergeIntoStored)
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => console.warn.mockRestore())

describe('NotesOfflineCatchUp', () => {
    it('saves a note the server is behind on, and clears it from the registry', async () => {
        const base = encodeText('Base')
        mockStored['note-a'] = base
        mockSeededLocalStateByNote['note-a'] = edited(base, text => text.insert(4, ' plus an offline edit'))
        registerPendingNoteUpload('project-1', 'note-a')

        await expect(runNotesOfflineCatchUp()).resolves.toEqual({ failed: false })

        expect(mockSave.mock.calls[0][0]).toBe('saveNoteContent')
        expect(mockSave.mock.calls[0][1]).toMatchObject({ projectId: 'project-1', noteId: 'note-a' })
        expect(textOf(mockStored['note-a'])).toBe('Base plus an offline edit')
        expect(mockUpdateUploads).toHaveBeenCalledWith({ uploadsRevision: 'caught-up' })
        expect(readPendingNoteUploads()).toEqual([])
    })

    it('announces nothing when the server already has the local state', async () => {
        mockStored['note-a'] = mockSeededLocalStateByNote['note-a'] = encodeText('Already synced')
        registerPendingNoteUpload('project-1', 'note-a')

        await runNotesOfflineCatchUp()

        expect(mockUpdateUploads).not.toHaveBeenCalled()
        // Verified as unnecessary, so the entry is retired rather than retried forever.
        expect(readPendingNoteUploads()).toEqual([])
    })

    it('keeps an edit made elsewhere, however late it was stored', async () => {
        const base = encodeText('Base')
        mockStored['note-a'] = base
        mockSeededLocalStateByNote['note-a'] = edited(base, text => text.insert(4, ' OURS'))
        mockSave.mockImplementationOnce(async (...args) => {
            // Stored while our save was on its way.
            mockStored['note-a'] = edited(base, text => text.insert(0, 'THEIRS '))
            return mockMergeIntoStored(...args)
        })
        registerPendingNoteUpload('project-1', 'note-a')

        await runNotesOfflineCatchUp()

        expect(textOf(mockStored['note-a'])).toBe('THEIRS Base OURS')
    })

    it('never touches the note open in the live editor', async () => {
        mockSeededLocalStateByNote['note-a'] = encodeText('Being edited right now')
        mockStoreState = { activeNoteId: 'note-a' }
        registerPendingNoteUpload('project-1', 'note-a')

        await runNotesOfflineCatchUp()

        expect(mockSave).not.toHaveBeenCalled()
        // Left registered: the editor owns that store and does its own verified
        // catch-up, but if it closes without one this sweep still gets a turn.
        expect(readPendingNoteUploads()).toHaveLength(1)
    })

    it('keeps the entry when saving fails', async () => {
        mockSeededLocalStateByNote['note-a'] = encodeText('Offline edit')
        mockSave.mockRejectedValue(new Error('network down'))
        registerPendingNoteUpload('project-1', 'note-a')

        await expect(runNotesOfflineCatchUp()).resolves.toEqual({ failed: true })

        expect(readPendingNoteUploads()).toHaveLength(1)
    })

    it('does nothing while the browser is offline, or when nothing is pending', async () => {
        mockSeededLocalStateByNote['note-a'] = encodeText('Offline edit')
        await runNotesOfflineCatchUp()
        mockBrowserOffline = true
        registerPendingNoteUpload('project-1', 'note-a')
        await runNotesOfflineCatchUp()

        expect(mockSave).not.toHaveBeenCalled()
        expect(readPendingNoteUploads()).toHaveLength(1)
    })

    it('has nothing to save when the browser has no local durability', async () => {
        expect(await readLocalNoteState('unknown-note')).toBeNull()
    })
})

describe('retries after a failed save (AT-3341)', () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it('goes on until the closed note is saved, tells the user meanwhile, and then stops', async () => {
        scheduleNotesOfflineCatchUp()
        await jest.advanceTimersByTimeAsync(0)
        const [requestRecovery] = setNoteSaveRecovery.mock.calls[0]

        mockSeededLocalStateByNote['note-a'] = encodeText('Typed before closing')
        mockSave.mockRejectedValue(new Error('unavailable'))
        registerPendingNoteUpload('project-1', 'note-a')
        setNotesUnsynced.mockClear()
        requestRecovery()
        requestRecovery() // one timer, however many saves fail

        await jest.advanceTimersByTimeAsync(4900)
        expect(mockSave).not.toHaveBeenCalled()
        await jest.advanceTimersByTimeAsync(500)
        expect(mockSave).toHaveBeenCalledTimes(1)
        expect(setNotesUnsynced).toHaveBeenLastCalledWith(true)

        await jest.advanceTimersByTimeAsync(9000)
        expect(mockSave).toHaveBeenCalledTimes(1) // growing pauses
        mockSave.mockImplementation(mockMergeIntoStored)
        await jest.advanceTimersByTimeAsync(2000)
        expect(textOf(mockStored['note-a'])).toBe('Typed before closing')
        expect(setNotesUnsynced).toHaveBeenLastCalledWith(false)

        mockSave.mockClear()
        await jest.advanceTimersByTimeAsync(3600000)
        expect(mockSave).not.toHaveBeenCalled()
    })

    it('picks up a note that is closed before its editor could try again', async () => {
        scheduleNotesOfflineCatchUp()
        await jest.advanceTimersByTimeAsync(0)
        const [requestRecovery] = setNoteSaveRecovery.mock.calls[0]
        mockSeededLocalStateByNote['note-a'] = encodeText('Typed before closing')
        mockStoreState = { activeNoteId: 'note-a' }
        registerPendingNoteUpload('project-1', 'note-a')
        requestRecovery()

        await jest.advanceTimersByTimeAsync(16000)
        expect(mockSave).not.toHaveBeenCalled()
        expect(setNotesUnsynced).not.toHaveBeenCalledWith(true)

        mockStoreState = { activeNoteId: '' }
        await jest.advanceTimersByTimeAsync(6000)
        expect(textOf(mockStored['note-a'])).toBe('Typed before closing')
        clearPendingNoteUpload('note-a')
    })
})
