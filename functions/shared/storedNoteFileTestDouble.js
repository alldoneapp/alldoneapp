'use strict'

// Test double for one note's file in Cloud Storage: real bytes, a generation per write, and the
// `ifGenerationMatch` precondition the Storage emulator ignores. `beforeSave` runs once, between a
// writer's read and its write; `editorSaves` is a browser upload, which has no precondition.
const Y = require('yjs')

function createStoredFile(initialBytes = null) {
    const stored = { bytes: initialBytes, generation: initialBytes ? 1 : 0 }
    const failure = code => Object.assign(new Error(`HTTP ${code}`), { code })
    const store = bytes => {
        stored.bytes = Buffer.from(bytes)
        stored.generation++
    }
    const file = {
        stored,
        beforeSave: null,
        getMetadata: jest.fn(async () => {
            if (!stored.bytes) throw failure(404)
            return [{ generation: stored.generation }]
        }),
        download: jest.fn(async () => {
            if (!stored.bytes) throw failure(404)
            return [Buffer.from(stored.bytes)]
        }),
        save: jest.fn(async (bytes, options = {}) => {
            const { beforeSave } = file
            file.beforeSave = null
            if (beforeSave) await beforeSave()
            const expected = options.preconditionOpts?.ifGenerationMatch
            if (expected !== undefined && Number(expected) !== stored.generation) throw failure(412)
            store(bytes)
            file.metadata = { generation: stored.generation }
        }),
        editorSaves(edit, basedOn = stored.bytes) {
            const doc = new Y.Doc()
            if (basedOn) Y.applyUpdate(doc, new Uint8Array(basedOn))
            edit(doc)
            store(Y.encodeStateAsUpdate(doc))
        },
    }
    return file
}

module.exports = { createStoredFile }
