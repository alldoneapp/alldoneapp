jest.mock('lib0/webcrypto', () => {
    const { webcrypto } = require('crypto')
    return { subtle: webcrypto.subtle, getRandomValues: values => webcrypto.getRandomValues(values) }
})
jest.mock('firebase-functions/v2/https', () => ({
    onCall: (_options, handler) => handler,
    HttpsError: class extends Error {
        constructor(code, message) {
            super(message)
            this.code = code
        }
    },
}))
jest.mock('../shared/notesStorageBucket', () => ({ getNotesBucketName: () => 'notes-bucket' }))
const mockDocuments = {}
const mockFile = jest.fn()
const mockBucket = jest.fn(() => ({ file: mockFile }))
jest.mock('firebase-admin', () => ({
    firestore: () => ({
        doc: path => ({ get: async () => ({ exists: !!mockDocuments[path], data: () => mockDocuments[path] }) }),
    }),
    storage: () => ({ bucket: mockBucket }),
}))

const Y = require('yjs')
const { saveNoteContent } = require('./saveNoteContent')
const { loadNoteContent, commitNoteContent } = require('../shared/noteContentStorage')
const { createStoredFile } = require('../shared/storedNoteFileTestDouble')

const edited = (bytes, edit) => {
    const doc = new Y.Doc()
    if (bytes) Y.applyUpdate(doc, new Uint8Array(bytes))
    edit?.(doc.getText('quill'))
    return Buffer.from(Y.encodeStateAsUpdate(doc))
}
const textOf = bytes => {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, new Uint8Array(bytes))
    return doc.getText('quill').toString()
}
const BASE = edited(null, text => text.insert(0, 'Base'))
const save = (content, uid = 'member', ids = {}) =>
    saveNoteContent({
        auth: uid && { uid },
        data: { projectId: 'p1', noteId: 'n1', content: content.toString('base64'), ...ids },
    })
const mcpEdits = async file => {
    const { doc, generation } = await loadNoteContent(file)
    doc.getText('quill').insert(0, 'MCP ')
    await commitNoteContent(file, doc, generation)
}

let file
beforeEach(() => {
    file = createStoredFile(BASE)
    mockFile.mockReset().mockReturnValue(file)
    Object.keys(mockDocuments).forEach(path => delete mockDocuments[path])
    mockDocuments['projects/p1'] = { userIds: ['member', 'outsideNote'], isShared: 2 }
    mockDocuments['noteItems/p1/notes/n1'] = { readerIds: ['member'], isPublicFor: ['member'] }
})

describe('saveNoteContent (AT-3341)', () => {
    test('stores an ordinary save under the generation it was merged with', async () => {
        const result = await save(edited(BASE, text => text.insert(4, ' TYPED')))
        expect(mockBucket).toHaveBeenCalledWith('notes-bucket')
        expect(mockFile).toHaveBeenCalledWith('notesData/p1/n1')
        expect(file.save.mock.calls[0][1].preconditionOpts).toEqual({ ifGenerationMatch: 1 })
        expect(textOf(file.stored.bytes)).toBe('Base TYPED')
        expect(result).toEqual({ changed: true, missing: null })
    })

    test('a save that arrives after a confirmed MCP edit is merged into it', async () => {
        const stale = edited(BASE, text => text.insert(4, ' TYPED'))
        await mcpEdits(file)
        const { missing } = await save(stale)
        expect(textOf(file.stored.bytes)).toBe('MCP Base TYPED')
        // The editor may be open: it gets exactly what it did not have.
        const editor = new Y.Doc()
        Y.applyUpdate(editor, new Uint8Array(stale))
        Y.applyUpdate(editor, new Uint8Array(Buffer.from(missing, 'base64')))
        expect(editor.getText('quill').toString()).toBe('MCP Base TYPED')
    })

    test('THE RACE: an MCP edit confirmed between the read and the commit of a stale save survives', async () => {
        const seen = []
        file.beforeSave = async () => {
            file.beforeSave = null
            await mcpEdits(file)
            seen.push(textOf(file.stored.bytes)) // confirmed to the MCP client from here on
        }
        const result = await save(edited(BASE, text => text.insert(4, ' TYPED')))
        expect(seen).toEqual(['MCP Base'])
        // Refused once with 412, then merged and stored; never written over the edit.
        const editorCommits = file.save.mock.calls.filter(([, options]) => options.preconditionOpts)
        expect(editorCommits.map(([, options]) => options.preconditionOpts.ifGenerationMatch)).toEqual([1, 1, 2])
        expect(textOf(file.stored.bytes)).toBe('MCP Base TYPED')
        expect(result.missing).not.toBeNull()
    })

    test('a repeated save stores nothing, and never a second copy of the text', async () => {
        const content = edited(BASE, text => text.insert(4, ' TYPED'))
        await save(content)
        expect(await save(content)).toEqual({ changed: false, missing: null })
        expect(file.save).toHaveBeenCalledTimes(1)
        expect(textOf(file.stored.bytes)).toBe('Base TYPED')
    })

    test('keeps deletions from both sides', async () => {
        const stale = edited(BASE, text => text.delete(0, 1))
        file.editorSaves(doc => doc.getText('quill').delete(3, 1))
        const { missing } = await save(stale)
        expect(textOf(file.stored.bytes)).toBe('as')
        expect(missing).not.toBeNull()
    })

    test('creates the body of a note that has none, also before its document exists', async () => {
        delete mockDocuments['noteItems/p1/notes/n1']
        file = createStoredFile()
        mockFile.mockReturnValue(file)
        await save(BASE)
        expect(textOf(file.stored.bytes)).toBe('Base')
    })

    test('refuses whoever storage.notes.rules would refuse', async () => {
        await expect(save(BASE, null)).rejects.toMatchObject({ code: 'unauthenticated' })
        await expect(save(BASE, 'stranger')).rejects.toMatchObject({ code: 'permission-denied' })
        await expect(save(BASE, 'outsideNote')).rejects.toMatchObject({ code: 'permission-denied' })
        // A public link or a public project gives reading, never writing.
        mockDocuments['noteItems/p1/notes/n1'].publicLinkEnabled = true
        mockDocuments['noteItems/p1/notes/n1'].readerIds.push(0)
        mockDocuments['projects/p1'].isShared = 1
        await expect(save(BASE, 'stranger')).rejects.toMatchObject({ code: 'permission-denied' })
        expect(mockFile).not.toHaveBeenCalled()
    })

    test('refuses a path or a content that is none', async () => {
        await expect(save(BASE, 'member', { noteId: '../n2' })).rejects.toMatchObject({ code: 'invalid-argument' })
        await expect(save(BASE, 'member', { content: '' })).rejects.toMatchObject({ code: 'invalid-argument' })
        await expect(save(Buffer.from([9, 9, 9]))).rejects.toMatchObject({ code: 'invalid-argument' })
        expect(file.save).not.toHaveBeenCalled()
    })

    test('reports a failure instead of storing over a note it could not read', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})
        file.download.mockRejectedValue(new Error('network'))
        await expect(save(BASE)).rejects.toMatchObject({ code: 'unavailable' })
        expect(file.save).not.toHaveBeenCalled()
        error.mockRestore()
    })
})
