import * as Y from 'yjs'

import { mergeStoredNoteContent, uploadNoteContent } from './noteContentUpload'

const createDocument = (update, edit = () => {}) => {
    const document = new Y.Doc()
    if (update) Y.applyUpdate(document, update)
    edit(document.getText('quill'))
    return document
}
const encode = Y.encodeStateAsUpdate
const textOf = update => createDocument(update).getText('quill').toString()
const BASE = encode(createDocument(null, text => text.insert(0, 'Base')))

// One stored object, like Cloud Storage: a new generation for every write, by whoever.
const createStorage = (bytes = BASE) => {
    const storage = {
        ...{ bytes, generation: 1 },
        write(next) {
            storage.bytes = next
            storage.generation++
        },
        getMetadata: jest.fn(async () => {
            if (!storage.bytes) throw { code: 'storage/object-not-found' }
            return { generation: String(storage.generation) }
        }),
        put: jest.fn(async next => {
            storage.write(next)
            return { metadata: { generation: String(storage.generation) } }
        }),
        load: jest.fn(async () => storage.bytes),
        serverEdit: text =>
            storage.write(encode(createDocument(storage.bytes, ytext => ytext.insert(ytext.length, text)))),
    }
    return storage
}
const save = (storage, document, base, onStoredContent) =>
    uploadNoteContent({
        ...{ storageRef: storage, encodedState: encode(document), loadStored: storage.load, base, onStoredContent },
    })

describe('uploadNoteContent (AT-3341)', () => {
    it('uploads a note that has no stored content yet', async () => {
        const storage = createStorage(null)
        await save(storage, createDocument(BASE), {})
        expect(storage.load).not.toHaveBeenCalled()
        expect(textOf(storage.bytes)).toBe('Base')
    })

    it('downloads once per session, then only when somebody else stored something', async () => {
        const storage = createStorage()
        const editor = createDocument(BASE)
        const base = {}
        for (const word of [' one', ' two', ' three']) {
            editor.getText('quill').insert(editor.getText('quill').length, word)
            await save(storage, editor, base)
        }
        expect(storage.load).toHaveBeenCalledTimes(1)
        expect(textOf(storage.bytes)).toBe('Base one two three')

        storage.serverEdit(' MCP')
        await save(storage, editor, base)
        expect(storage.load).toHaveBeenCalledTimes(2)
        expect(textOf(storage.bytes)).toBe('Base one two three MCP')
    })

    it('keeps a server edit across later saves of an editor that never received it', async () => {
        const storage = createStorage()
        const editor = createDocument(BASE)
        const base = {}
        await save(storage, editor, base)
        storage.serverEdit(' MCP')
        const received = jest.fn()
        await save(storage, editor, base, received)
        expect(textOf(received.mock.calls[0][0])).toBe('Base MCP')
        // The merged upload is not a base to trust: this editor's own bytes still lack the edit.
        await save(storage, editor, base)
        expect(textOf(storage.bytes)).toBe('Base MCP')
    })

    it('respects deletions from both sides', async () => {
        const storage = createStorage()
        const editor = createDocument(BASE, text => text.delete(0, 1))
        storage.write(encode(createDocument(BASE, text => text.delete(3, 1))))
        await save(storage, editor, {})
        expect(textOf(storage.bytes)).toBe('as')
    })

    it('uploads nothing when the stored content cannot be read or decoded', async () => {
        const storage = createStorage()
        storage.load.mockRejectedValueOnce(new Error('network'))
        await expect(save(storage, createDocument(BASE), {})).rejects.toThrow('network')
        storage.load.mockResolvedValueOnce(new Uint8Array([9, 9, 9]))
        await expect(save(storage, createDocument(BASE), {})).rejects.toThrow()
        storage.getMetadata.mockRejectedValueOnce({ code: 'storage/unauthorized' })
        await expect(save(storage, createDocument(BASE), {})).rejects.toEqual({ code: 'storage/unauthorized' })
        expect(storage.put).not.toHaveBeenCalled()
    })

    it('forgets its base when an upload fails, because the outcome is unknown', async () => {
        const storage = createStorage()
        const base = {}
        await save(storage, createDocument(BASE), base)
        expect(base.generation).toBe('2')
        storage.put.mockRejectedValueOnce(new Error('timeout'))
        await expect(save(storage, createDocument(BASE), base)).rejects.toThrow('timeout')
        expect(base.generation).toBeNull()
    })
})

it('mergeStoredNoteContent reports null when nothing is new', () => {
    const ahead = encode(createDocument(BASE, text => text.insert(0, 'More ')))
    expect(mergeStoredNoteContent(ahead, BASE)).toBeNull()
    expect(mergeStoredNoteContent(ahead, new Uint8Array(0))).toBeNull()
    expect(textOf(mergeStoredNoteContent(BASE, ahead))).toBe('More Base')
})
