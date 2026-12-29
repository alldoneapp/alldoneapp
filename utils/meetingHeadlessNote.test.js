import * as Y from 'yjs'

import {
    createMeetingInsertionTarget,
    insertMeetingTranscript,
} from '../components/NotesView/NotesDV/EditorView/meetingNotePersistence'
import { getNoteData } from './backends/firestore'
import { recordNoteTranscription } from './backends/Notes/notesFirestore'
import { createHeadlessNoteWriter } from './meetingHeadlessNote'
import { uploadNoteContent } from './Notes/noteContentUpload'
import { requestNoteSaveRecovery } from './Notes/noteSaveRecovery'
import { clearAllPendingNoteUploads, registerPendingNoteUpload } from './Notes/pendingNoteUploads'

jest.mock('./backends/firestore', () => ({ getNoteData: jest.fn() }))
jest.mock('./backends/Notes/notesFirestore', () => ({ recordNoteTranscription: jest.fn() }))
jest.mock('./connectionState', () => ({ isBrowserOffline: () => false }))
jest.mock('./Notes/noteContentUpload', () => ({ uploadNoteContent: jest.fn() }))
jest.mock('./Notes/noteSaveRecovery', () => ({ requestNoteSaveRecovery: jest.fn() }))

// The stored note behaves like `saveNoteContent`: it merges and returns what the save lacked.
let stored
const textOf = document =>
    document
        .getText('quill')
        .toDelta()
        .map(({ insert }) => insert)
        .join('')
const chunk = (sequence, text, more) => ({ id: `s:${sequence}`, sessionId: 's', sequence, text, ...more })
const always = () => true
const writer = () => createHeadlessNoteWriter({ projectId: 'p', noteId: 'n' })

beforeEach(() => {
    jest.clearAllMocks()
    clearAllPendingNoteUploads()
    stored = new Y.Doc()
    stored.getText('quill').insert(0, 'Agenda\nOld notes\n')
    getNoteData.mockImplementation(async () => Y.encodeStateAsUpdate(stored).buffer)
    uploadNoteContent.mockImplementation(async ({ encodedState, onStoredContent }) => {
        const known = Y.encodeStateVectorFromUpdate(encodedState)
        const before = Y.encodeStateVector(stored)
        const missing = Y.encodeStateAsUpdate(stored, known)
        Y.applyUpdate(stored, encodedState)
        onStoredContent(missing)
        return String(Y.encodeStateVector(stored)) !== String(before)
    })
})

const targetAt = index => createMeetingInsertionTarget({ document: stored, editor: { getLength: () => 0 }, index })

test('puts the text where the recording started and loads the note once for a whole recording', async () => {
    const insertionTarget = targetAt(6)
    const headless = writer()
    await headless.persist(chunk(0, 'One.', { insertionTarget }), always)
    // Somebody else edits the note meanwhile.
    stored.getText('quill').insert(0, 'Title\n')
    await headless.persist(chunk(1, 'Two.', { insertionTarget }), always)
    expect(textOf(stored)).toBe('Title\nAgenda One. Two. \nOld notes\n')
    expect(getNoteData).toHaveBeenCalledTimes(1)
    expect(recordNoteTranscription).toHaveBeenCalledTimes(2)
    const [projectId, noteId, preview] = recordNoteTranscription.mock.calls[1]
    expect([projectId, noteId]).toEqual(['p', 'n'])
    expect(preview.trim()).toBe('Title\nAgenda One. Two. \nOld notes')
})

test('a save without an answer is repeated without a second copy of the text', async () => {
    const headless = writer()
    const store = uploadNoteContent.getMockImplementation()
    uploadNoteContent.mockImplementationOnce(async request => {
        await store(request)
        throw Object.assign(new Error('deadline'), { code: 'functions/deadline-exceeded' })
    })
    await expect(headless.persist(chunk(0, 'One.'), always)).rejects.toThrow('deadline')
    expect(recordNoteTranscription).not.toHaveBeenCalled()
    expect(await headless.persist(chunk(0, 'One.'), always)).toBe(true)
    expect(textOf(stored).split('One.')).toHaveLength(2)
    // The second save changed nothing, but without this the lists would call the note empty.
    expect(recordNoteTranscription).toHaveBeenCalledTimes(1)
    expect(recordNoteTranscription.mock.calls[0][2]).toContain('One.')
})

test('waits while an editor left changes behind that are not saved yet', async () => {
    registerPendingNoteUpload('p', 'n')
    const headless = writer()
    expect(await headless.persist(chunk(0, 'One.'), always)).toBe(false)
    expect(requestNoteSaveRecovery).toHaveBeenCalled()
    expect(uploadNoteContent).not.toHaveBeenCalled()
    clearAllPendingNoteUploads()
    expect(await headless.persist(chunk(0, 'One.'), always)).toBe(true)
})

test('an editor opened before the save arrived takes the insertion over and does not repeat it', async () => {
    const editorDocument = new Y.Doc()
    Y.applyUpdate(editorDocument, Y.encodeStateAsUpdate(stored))
    const headless = writer()
    uploadNoteContent.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }))
    await expect(headless.persist(chunk(0, 'One.'), always)).rejects.toThrow('unavailable')
    headless.getUpdates().forEach(update => Y.applyUpdate(editorDocument, update))
    expect(insertMeetingTranscript({ document: editorDocument, chunk: chunk(0, 'One.') })).toBe(false)
    expect(textOf(editorDocument).split('One.')).toHaveLength(2)
})

test('an editor that opens while the note is loading gets the turn', async () => {
    let open = false
    getNoteData.mockImplementation(async () => {
        open = true
        return Y.encodeStateAsUpdate(stored).buffer
    })
    expect(await writer().persist(chunk(0, 'One.'), () => !open)).toBe(false)
    expect(uploadNoteContent).not.toHaveBeenCalled()
})

test('the preview is the beginning of a long note and names its embeds', async () => {
    stored = new Y.Doc()
    stored.getText('quill').applyDelta([{ insert: { url: { url: 'https://example.com' } } }, { insert: '\n' }])
    const headless = writer()
    await headless.persist(chunk(0, 'word '.repeat(300)), always)
    const preview = recordNoteTranscription.mock.calls[0][2]
    expect(preview).toContain('https://example.com')
    expect(preview.length).toBeLessThan(600)
})

test('silence costs no save, a deleted note is reported as such', async () => {
    const headless = writer()
    expect(await headless.persist(chunk(0, ' '), always)).toBe(true)
    expect(getNoteData).not.toHaveBeenCalled()
    getNoteData.mockRejectedValue({ code: 'storage/object-not-found' })
    await expect(headless.persist(chunk(1, 'One.'), always)).rejects.toMatchObject({ code: 'note-missing' })
})

test('a place the stored note does not know yet leaves the text waiting', async () => {
    const elsewhere = new Y.Doc()
    elsewhere.getText('quill').insert(0, 'Only local')
    const insertionTarget = createMeetingInsertionTarget({
        document: elsewhere,
        editor: { getLength: () => 0 },
        index: 3,
    })
    await expect(writer().persist(chunk(0, 'One.', { insertionTarget }), always)).rejects.toThrow('note-pending')
    expect(textOf(stored)).toBe('Agenda\nOld notes\n')
})
