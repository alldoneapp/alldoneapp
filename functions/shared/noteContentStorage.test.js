jest.mock('lib0/webcrypto', () => {
    const { webcrypto } = require('crypto')
    return { subtle: webcrypto.subtle, getRandomValues: values => webcrypto.getRandomValues(values) }
})

const Y = require('yjs')
const { loadNoteContent, commitNoteContent, restoreNoteContentIfOverwritten } = require('./noteContentStorage')
const { createStoredFile } = require('./storedNoteFileTestDouble')

const encode = text => {
    const doc = new Y.Doc()
    doc.getText('quill').insert(0, text)
    return Buffer.from(Y.encodeStateAsUpdate(doc))
}
const textOf = bytes => {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, new Uint8Array(bytes))
    return doc.getText('quill').toString()
}
const typed = doc => doc.getText('quill').insert(0, 'TYPED ')
const edit = async file => {
    const { doc, generation } = await loadNoteContent(file)
    doc.getText('quill').insert(doc.getText('quill').length, ' MCP')
    return { doc, generation }
}

describe('note content writes from the server (AT-3341)', () => {
    test('creates the file of a note that has none, and only if it still has none', async () => {
        const file = createStoredFile()
        const { doc, generation } = await edit(file)
        await commitNoteContent(file, doc, generation)
        expect(file.save.mock.calls[0][1].preconditionOpts).toEqual({ ifGenerationMatch: 0 })
        expect(textOf(file.stored.bytes)).toBe(' MCP')
    })

    test('merges a newer stored document instead of replacing it', async () => {
        const file = createStoredFile(encode('Base'))
        const { doc, generation } = await edit(file)
        file.editorSaves(typed)
        const committed = await commitNoteContent(file, doc, generation)
        expect(textOf(file.stored.bytes)).toBe('TYPED Base MCP')
        expect(committed).toBe(3)
    })

    test('does not apply the edit twice when the first write landed but its answer was lost', async () => {
        const file = createStoredFile(encode('Base'))
        const { doc, generation } = await edit(file)
        const save = file.save.getMockImplementation()
        file.save.mockImplementationOnce(async (...args) => {
            await save(...args)
            throw Object.assign(new Error('retried by the client library'), { code: 412 })
        })
        await commitNoteContent(file, doc, generation)
        expect(textOf(file.stored.bytes)).toBe('Base MCP')
    })

    test('gives up with an error when the file never stops changing, and on any other failure', async () => {
        const file = createStoredFile(encode('Base'))
        const { doc, generation } = await edit(file)
        file.save.mockRejectedValue(Object.assign(new Error('conflict'), { code: 412 }))
        await expect(commitNoteContent(file, doc, generation)).rejects.toThrow('conflict')
        file.save.mockClear()
        file.save.mockRejectedValue(Object.assign(new Error('denied'), { code: 403 }))
        await expect(commitNoteContent(file, doc, generation)).rejects.toThrow('denied')
        expect(file.save).toHaveBeenCalledTimes(1)
    })

    test('the final check costs one metadata read when nothing else was stored', async () => {
        const file = createStoredFile(encode('Base'))
        const { doc, generation } = await edit(file)
        const committed = await commitNoteContent(file, doc, generation)
        file.download.mockClear()
        expect(await restoreNoteContentIfOverwritten(file, doc, committed)).toBe(false)
        expect(file.download).not.toHaveBeenCalled()
    })

    test('the final check leaves a later save alone when it contains the edit', async () => {
        const file = createStoredFile(encode('Base'))
        const { doc, generation } = await edit(file)
        const committed = await commitNoteContent(file, doc, generation)
        file.editorSaves(typed)
        expect(await restoreNoteContentIfOverwritten(file, doc, committed)).toBe(false)
        expect(file.save).toHaveBeenCalledTimes(1)
    })

    test('the final check merges the edit back when a later save lacks it', async () => {
        const base = encode('Base')
        const file = createStoredFile(base)
        const { doc, generation } = await edit(file)
        const committed = await commitNoteContent(file, doc, generation)
        file.editorSaves(typed, base)
        expect(textOf(file.stored.bytes)).toBe('TYPED Base')
        expect(await restoreNoteContentIfOverwritten(file, doc, committed)).toBe(true)
        expect(textOf(file.stored.bytes)).toBe('TYPED Base MCP')
    })
})
