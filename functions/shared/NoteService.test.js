const nodeCrypto = require('crypto')

if (!global.crypto) {
    global.crypto = nodeCrypto.webcrypto || {
        getRandomValues: typedArray => nodeCrypto.randomFillSync(typedArray),
    }
}

// lib0's CommonJS dist files self-reference `require('lib0/webcrypto')`, which this
// Jest version resolves to lib0's untranspiled ESM source. Serve the Node webcrypto
// implementation instead so requiring yjs does not blow up on `export` syntax.
jest.mock('lib0/webcrypto', () => {
    const crypto = require('crypto')
    return {
        subtle: crypto.webcrypto ? crypto.webcrypto.subtle : undefined,
        getRandomValues: typedArray =>
            crypto.webcrypto ? crypto.webcrypto.getRandomValues(typedArray) : crypto.randomFillSync(typedArray),
    }
})

const Y = require('yjs')

const { NoteService, seedCurrentNoteFeedObject } = require('./NoteService')
const { createStoredFile } = require('./storedNoteFileTestDouble')

const createService = options =>
    new NoteService({
        database: null,
        storage: null,
        moment: { format: () => '01.01.2026 ' },
        enableFeeds: false,
        enableValidation: false,
        isCloudFunction: true,
        storageBucket: 'notescontentdev',
        ...options,
    })

const encodePlainContent = content => {
    const doc = new Y.Doc()
    const ytext = doc.getText('quill')
    ytext.insert(0, content)
    return Buffer.from(Y.encodeStateAsUpdate(doc))
}

const decodeContent = buffer => {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, new Uint8Array(buffer))
    return doc.getText('quill').toString()
}

const decodeDelta = buffer => {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, new Uint8Array(buffer))
    return doc.getText('quill').toDelta()
}

describe('NoteService note creation formatting', () => {
    test('stores new note Markdown as Quill formatting', () => {
        const service = createService()
        const content = service.createNoteContent('Meeting', '# Meeting\n\n**Speaker 1**', { editorId: 'note-1' })
        const delta = decodeDelta(content)

        expect(delta).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ insert: '\n', attributes: { header: 1 } }),
                expect.objectContaining({ insert: 'Speaker 1', attributes: expect.objectContaining({ bold: true }) }),
            ])
        )
    })

    test('stores screenshot H4 syntax as headings instead of literal markers', () => {
        const service = createService()
        const markdown = [
            ' #### 4. Partnerperspektiven konkret einbauen',
            '- **Roger / Zigarrenschachtel:** tägliche Prüfung',
            '#### 5. Trust, control and learning',
        ].join('\n')

        const content = service.createNoteContent('Juno', markdown)
        const delta = decodeDelta(content)

        expect(delta.filter(op => op.insert === '\n' && op.attributes?.header === 4)).toHaveLength(2)
        expect(decodeContent(content)).not.toContain('####')
        expect(delta).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ insert: '4. Partnerperspektiven konkret einbauen' }),
                expect.objectContaining({ insert: '5. Trust, control and learning' }),
            ])
        )
    })

    test('stores generated meeting links as clickable URL embeds', () => {
        const service = createService()
        const calendarUrl = 'https://www.google.com/calendar/event?eid=abc123+user%40gmail.com'
        const content = service.createNoteContent(
            'Meeting',
            ['# Summary', '- **Calendar entry:** ' + calendarUrl].join('\n'),
            { editorId: 'note-1' }
        )
        const delta = decodeDelta(content)

        expect(delta).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    insert: {
                        url: expect.objectContaining({
                            url: calendarUrl,
                            type: 'plain',
                            editorId: 'note-1',
                        }),
                    },
                }),
            ])
        )
    })

    test('keeps generated meeting email addresses intact in stored note content', () => {
        const service = createService()
        const meetingUrl = 'https://meet.google.com/abc-defg-hij'
        const emailAddresses = ['karsten.wysk@gmail.com', 'jan.gohrke@rmc-consult.de']
        const content = service.createNoteContent(
            'Meeting',
            [
                '*Calendar-derived details.*',
                `- **Organizer:** Karsten Wysk <${emailAddresses[0]}>`,
                `  - Jan Gohrke <${emailAddresses[1]}>`,
                `- **Location:** Google Meet ${meetingUrl}`,
            ].join('\n'),
            { editorId: 'note-1' }
        )
        const delta = decodeDelta(content)
        const text = delta
            .filter(op => typeof op.insert === 'string')
            .map(op => op.insert)
            .join('')
        const urls = delta.filter(op => op.insert?.url).map(op => op.insert.url.url)

        expect(text).toContain('Calendar-derived details.')
        expect(
            delta.some(
                op =>
                    typeof op.insert === 'string' &&
                    op.insert.includes('Calendar-derived details.') &&
                    op.attributes?.italic === true
            )
        ).toBe(true)
        emailAddresses.forEach(emailAddress => expect(text).toContain(emailAddress))
        expect(urls).toEqual([meetingUrl])
    })
})

describe('NoteService patch planning', () => {
    test('replaces exact text when it appears once', () => {
        const service = createService()

        const result = service.buildPatchOperations('Alpha old text Omega', [
            { type: 'replace_text', find: 'old text', replaceWith: 'new text' },
        ])

        expect(result.success).toBe(true)
        expect(result.content).toBe('Alpha new text Omega')
        expect(result.changes).toEqual(['patched exact text'])
    })

    test('rejects ambiguous exact text unless occurrence is provided', () => {
        const service = createService()

        const result = service.buildPatchOperations('same then same', [
            { type: 'replace_text', find: 'same', replaceWith: 'changed' },
        ])

        expect(result.success).toBe(false)
        expect(result.error).toBe('PATCH_ANCHOR_AMBIGUOUS')
    })

    test('replaces a specified exact text occurrence', () => {
        const service = createService()

        const result = service.buildPatchOperations('same then same', [
            { type: 'replace_text', find: 'same', replaceWith: 'changed', occurrence: 2 },
        ])

        expect(result.success).toBe(true)
        expect(result.content).toBe('same then changed')
    })

    test('rejects missing anchors without producing operations', () => {
        const service = createService()

        const result = service.buildPatchOperations('Alpha Beta', [
            { type: 'insert_after', anchor: 'Gamma', content: '\nInserted' },
        ])

        expect(result.success).toBe(false)
        expect(result.error).toBe('PATCH_ANCHOR_NOT_FOUND')
        expect(result.changes).toEqual([])
    })

    test('replaces content under a heading until the next heading', () => {
        const service = createService()

        const result = service.buildPatchOperations(
            'Summary\nold line\nDetails\nkeep line',
            [{ type: 'replace_section', heading: 'Summary', content: 'new line\n' }],
            new Set(['Summary', 'Details'])
        )

        expect(result.success).toBe(true)
        expect(result.content).toBe('Summary\nnew line\nDetails\nkeep line')
    })

    test('applies multiple inserts in order', () => {
        const service = createService()

        const result = service.buildPatchOperations('Hello world', [
            { type: 'insert_before', anchor: 'world', content: 'beautiful ' },
            { type: 'insert_after', anchor: 'Hello', content: ',' },
        ])

        expect(result.success).toBe(true)
        expect(result.content).toBe('Hello, beautiful world')
        expect(result.changes).toEqual(['inserted content before anchor', 'inserted content after anchor'])
    })
})

describe('NoteService patch storage updates', () => {
    test('includes the assistant actor and note owner as update feed followers', () => {
        const service = createService()

        expect(
            service.getNoteUpdateFeedFollowers(
                {
                    userId: 'user-1',
                    followersIds: ['user-1', 'user-2'],
                },
                { uid: 'assistant-1' }
            )
        ).toEqual(['assistant-1', 'user-1', 'user-2'])
    })

    // AT-2194 follow-up. Once an assistant both ACTS (feedUser) and OWNS the note,
    // actorId and ownerId collapse onto the same assistant id. Without the creator in
    // this list the human who asked for the note stops following it and loses every
    // notification about their own meeting note.
    test('keeps the human creator following a note the assistant acts on and owns', () => {
        const service = createService()

        expect(
            service.getNoteUpdateFeedFollowers({ userId: 'assistant-1', creatorId: 'human-1' }, { uid: 'assistant-1' })
        ).toEqual(['assistant-1', 'human-1'])
    })

    test('does not duplicate the id for a human-created note', () => {
        const service = createService()

        expect(
            service.getNoteUpdateFeedFollowers({ userId: 'human-1', creatorId: 'human-1' }, { uid: 'human-1' })
        ).toEqual(['human-1'])
    })

    test('updates storage content and metadata for a safe patch', async () => {
        let savedBuffer = null
        const file = {
            getMetadata: jest.fn(async () => [{ generation: '1' }]),
            download: jest.fn(async () => [encodePlainContent('Hello old world')]),
            save: jest.fn(async buffer => {
                savedBuffer = buffer
            }),
        }
        const update = jest.fn(async () => {})
        const service = createService({
            storage: {
                bucket: jest.fn(() => ({
                    file: jest.fn(() => file),
                })),
            },
            database: {
                doc: jest.fn(() => ({ update })),
            },
        })

        const result = await service.applyPatchEditsToStorage(
            'project-1',
            'note-1',
            [{ type: 'replace_text', find: 'old', replaceWith: 'new' }],
            { uid: 'user-1', displayName: 'Ada' }
        )

        expect(result.success).toBe(true)
        expect(decodeContent(savedBuffer)).toBe('Hello new world')
        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
                preview: 'Hello new world',
                lastEditorId: 'user-1',
                lastEditorName: 'Ada',
            })
        )
    })

    test('converts markdown in patch replacement to Quill formatting', async () => {
        let savedBuffer = null
        const file = {
            getMetadata: jest.fn(async () => [{ generation: '1' }]),
            download: jest.fn(async () => [encodePlainContent('Meeting Notes\nplaceholder')]),
            save: jest.fn(async buffer => {
                savedBuffer = buffer
            }),
        }
        const update = jest.fn(async () => {})
        const service = createService({
            storage: {
                bucket: jest.fn(() => ({
                    file: jest.fn(() => file),
                })),
            },
            database: {
                doc: jest.fn(() => ({ update })),
            },
        })

        const markdown = '## Summary\n\n_Duration: 63 min_\n\n- First point\n- Second point'
        const result = await service.applyPatchEditsToStorage(
            'project-1',
            'note-1',
            [{ type: 'replace_text', find: 'placeholder', replaceWith: markdown }],
            { uid: 'user-1', displayName: 'Ada' }
        )

        expect(result.success).toBe(true)
        const delta = decodeDelta(savedBuffer)
        expect(delta).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ insert: '\n', attributes: { header: 2 } }),
                expect.objectContaining({ attributes: expect.objectContaining({ italic: true }) }),
                expect.objectContaining({ insert: '\n', attributes: expect.objectContaining({ list: 'bullet' }) }),
            ])
        )
        // Literal markdown markers must not survive in the rendered text.
        expect(decodeContent(savedBuffer)).not.toContain('## Summary')
        expect(decodeContent(savedBuffer)).not.toContain('- First point')
    })

    test('keeps later patch edits aligned when markdown conversion changes length', async () => {
        let savedBuffer = null
        const file = {
            getMetadata: jest.fn(async () => [{ generation: '1' }]),
            download: jest.fn(async () => [encodePlainContent('AAA\nBBB')]),
            save: jest.fn(async buffer => {
                savedBuffer = buffer
            }),
        }
        const update = jest.fn(async () => {})
        const service = createService({
            storage: {
                bucket: jest.fn(() => ({
                    file: jest.fn(() => file),
                })),
            },
            database: {
                doc: jest.fn(() => ({ update })),
            },
        })

        const result = await service.applyPatchEditsToStorage('project-1', 'note-1', [
            { type: 'replace_text', find: 'AAA', replaceWith: '## Heading' },
            { type: 'replace_text', find: 'BBB', replaceWith: 'CCC' },
        ])

        expect(result.success).toBe(true)
        // The second (plain) edit still lands on BBB even though the first edit's
        // markdown conversion shortened the inserted text relative to the raw markdown.
        expect(decodeContent(savedBuffer)).toBe('Heading\nCCC')
        expect(decodeDelta(savedBuffer)).toEqual(
            expect.arrayContaining([expect.objectContaining({ insert: '\n', attributes: { header: 2 } })])
        )
    })

    test('does not save storage or metadata when a patch is ambiguous', async () => {
        const file = {
            getMetadata: jest.fn(async () => [{ generation: '1' }]),
            download: jest.fn(async () => [encodePlainContent('same same')]),
            save: jest.fn(async () => {}),
        }
        const update = jest.fn(async () => {})
        const service = createService({
            storage: {
                bucket: jest.fn(() => ({
                    file: jest.fn(() => file),
                })),
            },
            database: {
                doc: jest.fn(() => ({ update })),
            },
        })

        const result = await service.applyPatchEditsToStorage('project-1', 'note-1', [
            { type: 'replace_text', find: 'same', replaceWith: 'changed' },
        ])

        expect(result.success).toBe(false)
        expect(result.error).toBe('PATCH_ANCHOR_AMBIGUOUS')
        expect(file.save).not.toHaveBeenCalled()
        expect(update).not.toHaveBeenCalled()
    })

    test('ignores stray top-level content when valid patch edits are provided', async () => {
        const file = createStoredFile(encodePlainContent('Keep old value'))
        const update = jest.fn(async () => {})
        const get = jest.fn(async () => ({
            exists: true,
            data: () => ({ preview: 'Keep new value' }),
        }))
        const service = createService({
            storage: {
                bucket: jest.fn(() => ({
                    file: jest.fn(() => file),
                })),
            },
            database: {
                doc: jest.fn(() => ({ update, get })),
            },
        })

        const result = await service.updateAndPersistNote({
            noteId: 'note-1',
            projectId: 'project-1',
            currentNote: { id: 'note-1', title: 'Note' },
            mode: 'patch',
            content: 'This must not be prepended',
            edits: [{ type: 'replace_text', find: 'old', replaceWith: 'new' }],
        })

        expect(result.success).toBe(true)
        expect(decodeContent(file.stored.bytes)).toBe('Keep new value')
    })

    // AT-3341: an MCP edit of a note that is open in the editor.
    describe('writes that an open editor has to notice', () => {
        const update = params => ({
            noteId: 'note-1',
            projectId: 'project-1',
            currentNote: { id: 'note-1', title: 'Note' },
            feedUser: { uid: 'user-1', displayName: 'Ada' },
            ...params,
        })
        const patch = { mode: 'patch', edits: [{ type: 'replace_text', find: 'old', replaceWith: 'new' }] }
        const setup = (file, onUpdate = () => {}) => {
            const writes = []
            const noteDoc = {
                update: jest.fn(async data => {
                    writes.push(data)
                    await onUpdate(data)
                }),
                get: jest.fn(async () => ({ exists: true, data: () => ({}) })),
            }
            const service = createService({
                moment: require('moment'),
                storage: { bucket: jest.fn(() => ({ file: jest.fn(() => file) })) },
                database: { doc: jest.fn(() => noteDoc) },
            })
            return { service, writes }
        }

        test('a prepend and a patch each stamp a new content revision, after the content is stored', async () => {
            const file = createStoredFile(encodePlainContent('Keep old value'))
            const storedAtStamp = []
            const { service, writes } = setup(file, () => storedAtStamp.push(decodeContent(file.stored.bytes)))

            await service.updateAndPersistNote(update({ content: 'Added' }))
            await service.updateAndPersistNote(update(patch))

            expect(writes).toHaveLength(2)
            expect(writes[0].serverContentRevision).toBeTruthy()
            expect(writes[1].serverContentRevision).toBeTruthy()
            expect(writes[1].serverContentRevision).not.toBe(writes[0].serverContentRevision)
            expect(storedAtStamp[0]).toContain('Added')
            expect(storedAtStamp[1]).toContain('Keep new value')
        })

        test('a rename alone is not a content revision', async () => {
            const { service, writes } = setup(createStoredFile(encodePlainContent('Text')))
            await service.updateAndPersistNote(update({ title: 'Renamed' }))
            expect(writes[0]).toMatchObject({ title: 'Renamed' })
            expect(writes[0]).not.toHaveProperty('serverContentRevision')
        })

        test('merges with an editor save that lands between its read and its write', async () => {
            const file = createStoredFile(encodePlainContent('Keep old value'))
            file.beforeSave = () => file.editorSaves(doc => doc.getText('quill').insert(0, 'TYPED '))
            const { service } = setup(file)

            const result = await service.updateAndPersistNote(update(patch))

            expect(result.success).toBe(true)
            expect(decodeContent(file.stored.bytes)).toBe('TYPED Keep new value')
        })

        test('puts the edit back, and says so, when an editor save replaced it before the confirmation', async () => {
            const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
            const beforeEdit = encodePlainContent('Keep old value')
            const file = createStoredFile(beforeEdit)
            let overwritten = false
            const { service, writes } = setup(file, () => {
                if (overwritten) return
                overwritten = true
                // Encoded by an editor that never saw the edit.
                file.editorSaves(doc => doc.getText('quill').insert(0, 'TYPED '), beforeEdit)
            })

            await service.updateAndPersistNote(update(patch))

            expect(decodeContent(file.stored.bytes)).toBe('TYPED Keep new value')
            expect(writes).toHaveLength(2)
            expect(writes[1].serverContentRevision).not.toBe(writes[0].serverContentRevision)
            warn.mockRestore()
        })

        test('does not confirm a prepend that could not be stored', async () => {
            const error = jest.spyOn(console, 'error').mockImplementation(() => {})
            const file = createStoredFile(encodePlainContent('Precious'))
            file.download.mockRejectedValue(new Error('storage unavailable'))
            const { service, writes } = setup(file)

            await expect(service.updateAndPersistNote(update({ content: 'Added' }))).rejects.toThrow(
                /storage unavailable/
            )
            // It used to start from an empty document here and store that over the note.
            expect(decodeContent(file.stored.bytes)).toBe('Precious')
            expect(writes).toEqual([])
            error.mockRestore()
        })
    })

    test('returns a safe failure when patch mode has top-level content but no edits', async () => {
        const service = createService()

        const result = await service.updateAndPersistNote({
            noteId: 'note-1',
            projectId: 'project-1',
            currentNote: { id: 'note-1', title: 'Note' },
            mode: 'patch',
            content: 'Top-level patch content',
        })

        expect(result).toMatchObject({
            success: false,
            error: 'PATCH_EDITS_REQUIRED',
            persisted: false,
        })
    })

    test('persists a feed when content is appended directly to storage', async () => {
        let savedBuffer = null
        const file = {
            exists: jest.fn(async () => [true]),
            download: jest.fn(async () => [encodePlainContent('# Karsten memory\n\n')]),
            save: jest.fn(async buffer => {
                savedBuffer = buffer
            }),
        }
        const noteDoc = {
            update: jest.fn(async () => {}),
            get: jest.fn(async () => ({
                exists: true,
                data: () => ({
                    id: 'note-1',
                    title: 'karsten memory',
                    extendedTitle: 'Karsten memory',
                    userId: 'user-1',
                    isPrivate: false,
                    isPublicFor: [0, 'user-1'],
                }),
            })),
        }
        const service = createService({
            enableFeeds: true,
            storage: {
                bucket: jest.fn(() => ({
                    file: jest.fn(() => file),
                })),
            },
            database: {
                doc: jest.fn(() => noteDoc),
            },
        })
        const createNoteFeedSpy = jest.spyOn(service, 'createNoteFeed').mockResolvedValue({
            feedId: 'feed-1',
            feed: { id: 'feed-1' },
        })
        const persistNoteUpdateFeedSpy = jest.spyOn(service, 'persistNoteUpdateFeed').mockResolvedValue(true)

        await service.addContentToStorage('project-1', 'note-1', '2026-03-11: Prefers short summaries\n', {
            uid: 'assistant-1',
            displayName: 'Assistant',
        })

        expect(decodeContent(savedBuffer)).toBe('2026-03-11: Prefers short summaries\n# Karsten memory\n\n')
        expect(createNoteFeedSpy).toHaveBeenCalledWith(
            'updated',
            expect.objectContaining({
                noteId: 'note-1',
                projectId: 'project-1',
                feedUser: expect.objectContaining({ uid: 'assistant-1' }),
            })
        )
        expect(persistNoteUpdateFeedSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId: 'project-1',
                noteId: 'note-1',
                feedUser: expect.objectContaining({ uid: 'assistant-1' }),
                feedData: expect.objectContaining({ feedId: 'feed-1' }),
            })
        )
    })
})

// A line's block format is stored on its line break, closed by a marker right behind it. Every case
// below used to move or lose one of the two, so text next to a heading turned into a heading.
describe('NoteService patch edits next to formatted lines', () => {
    const Y = require('yjs')

    const reload = doc => {
        const copy = new Y.Doc()
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
        return copy
    }

    const linesOf = doc => {
        const lines = []
        let text = ''
        for (const { insert, attributes = {} } of doc.getText('quill').toDelta()) {
            if (typeof insert !== 'string') {
                text += '[embed]'
                continue
            }
            const parts = insert.split('\n')
            parts.forEach((part, index) => {
                text += part
                if (index === parts.length - 1) return
                const format = attributes.header ? `h${attributes.header}` : attributes.list || 'p'
                lines.push(`${format}: ${text}`)
                text = ''
            })
        }
        return lines
    }

    // Each batch runs on a freshly decoded document, like separate update_note calls.
    const patch = (markdown, ...batches) => {
        const service = createService()
        let doc = new Y.Doc()
        require('../Assistant/markdownToYjs').insertMarkdownToYjs(doc.getText('quill'), 0, markdown)
        for (const edits of batches) {
            doc = reload(doc)
            expect(service.applyPatchEditsToYText(doc.getText('quill'), edits).success).toBe(true)
        }
        return linesOf(doc)
    }

    test('replacing the line below a heading leaves the rest of the section alone', () => {
        const result = patch(
            '## Team\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nLead\n## Plan\n- Q1\n',
            [
                {
                    type: 'replace_section',
                    heading: 'Team',
                    content: '24 people:\n\n- **App:** 5 [open]\n\nLead\n\nWhy?\n',
                },
            ],
            [
                { type: 'replace_text', find: '[open]', replaceWith: 'later' },
                { type: 'replace_text', find: '24 people:', replaceWith: '24 people in total:' },
            ]
        )

        expect(result).toEqual([
            'h2: Team',
            'p: 24 people in total:',
            'p: ',
            'bullet: App: 5 later',
            'p: ',
            'p: Lead',
            'p: ',
            'p: Why?',
            'h2: Plan',
            'bullet: Q1',
        ])
    })

    test('content that starts with a blank line or a table does not become a heading', () => {
        const table = '| a | b |\n| --- | --- |\n| 1 | 2 |'
        expect(
            patch('## Team\nold\n## Plan\n', [
                { type: 'replace_section', heading: 'Team', content: `\n${table}\n\nLead\n` },
            ])
        ).toEqual(['h2: Team', 'p: ', 'p: [embed]', 'p: ', 'p: Lead', 'h2: Plan'])
        expect(patch(`## Team\n${table}\n\nLead\n`)).toEqual(['h2: Team', 'p: [embed]', 'p: ', 'p: Lead'])
    })

    test('replacing a heading with a markdown heading leaves no empty heading behind', () => {
        expect(patch('## Team\ntext\n', [{ type: 'replace_text', find: 'Team', replaceWith: '### Our team' }])).toEqual(
            ['h3: Our team', 'p: text']
        )
    })

    test.each([
        ['insert_after', { type: 'insert_after', anchor: 'Team', content: '\nnew line' }],
        ['replace_text', { type: 'replace_text', find: 'Team', replaceWith: 'Team\nnew line' }],
    ])('%s with several lines at a heading keeps the heading where it was', (_name, edit) => {
        expect(patch('## Team\ntext\n', [edit])).toEqual(['h2: Team', 'p: new line', 'p: text'])
    })

    test('markdown inserted behind a heading or a list item keeps both formats', () => {
        expect(patch('## Team\ntext\n', [{ type: 'insert_after', anchor: 'Team', content: '\n- item' }])).toEqual([
            'h2: Team',
            'bullet: item',
            'p: text',
        ])
        expect(patch('- one\n- two\n', [{ type: 'insert_after', anchor: 'two', content: '\n\n---\n' }])).toEqual([
            'bullet: one',
            'bullet: two',
            'p: ',
            'p: ────────────────────',
            'p: ',
        ])
    })
})

describe('NoteService feed persistence', () => {
    test('refreshes the feed object name from a renamed note while keeping the update action', () => {
        const historicalAction = { entryText: 'changed note title • From Old note name to New note name' }
        const batch = {
            feedObjects: { 'note-1': { type: 'note', name: 'Old note name' } },
            historicalActions: [historicalAction],
        }
        const generateNoteObjectModel = jest.fn((lastChangeDate, note, noteId) => ({
            type: 'note',
            lastChangeDate,
            noteId,
            name: note.extendedTitle || note.title,
        }))

        seedCurrentNoteFeedObject(
            batch,
            { title: 'new note name', extendedTitle: 'New note name' },
            'note-1',
            123,
            generateNoteObjectModel
        )

        expect(batch.feedObjects['note-1']).toEqual({
            type: 'note',
            lastChangeDate: 123,
            noteId: 'note-1',
            name: 'New note name',
        })
        expect(batch.historicalActions).toEqual([historicalAction])
    })

    test('loads project users before creating note feeds so notifications have recipients', async () => {
        const createNoteCreatedFeed = jest.fn(async () => {})
        const createNoteFollowedFeed = jest.fn(async () => {})
        jest.doMock('../Feeds/notesFeeds', () => ({
            createNoteCreatedFeed,
            createNoteFollowedFeed,
        }))
        const globalState = require('../GlobalState/globalState')
        const loadFeedsGlobalStateSpy = jest.spyOn(globalState, 'loadFeedsGlobalState')
        const noteSet = jest.fn(async () => {})
        const projectGet = jest.fn(async () => ({
            exists: true,
            data: () => ({
                userIds: ['user-1', 'user-2'],
                name: 'Project',
            }),
        }))
        const service = createService({
            enableFeeds: true,
            database: {
                collection: jest.fn(() => ({
                    doc: jest.fn(() => ({
                        set: noteSet,
                    })),
                })),
                doc: jest.fn(path => ({
                    get: path === 'projects/project-1' ? projectGet : jest.fn(async () => ({ exists: false })),
                })),
                batch: jest.fn(() => ({
                    set: jest.fn(),
                    commit: jest.fn(async () => {}),
                })),
            },
        })

        await service.persistNote(
            {
                note: {
                    id: 'note-1',
                    title: 'assistant note',
                    extendedTitle: 'Assistant note',
                    userId: 'user-1',
                    isPublicFor: [0],
                    stickyData: { days: 0 },
                },
                noteContent: Buffer.alloc(0),
                feedData: { feedId: 'feed-1' },
                noteId: 'note-1',
                success: true,
            },
            {
                projectId: 'project-1',
                feedUser: { uid: 'assistant-1', displayName: 'Anna' },
            }
        )

        expect(loadFeedsGlobalStateSpy).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({ uid: 'assistant-1' }),
            expect.objectContaining({ id: 'project-1', userIds: ['user-1', 'user-2'] }),
            [],
            null
        )
        expect(createNoteCreatedFeed).toHaveBeenCalledWith(
            'project-1',
            expect.objectContaining({ id: 'note-1' }),
            'note-1',
            expect.anything(),
            expect.objectContaining({ uid: 'assistant-1' }),
            true
        )
        expect(createNoteFollowedFeed).toHaveBeenCalled()
        jest.dontMock('../Feeds/notesFeeds')
    })

    // AT-2194 follow-up: the menubar meeting-notes flow acts as the assistant AND now
    // owns the note with it. Both ids the follower list was previously built from
    // (feedUser.uid, note.userId) are then the assistant, so only note.creatorId keeps
    // the requesting human subscribed to their own meeting note.
    test('seeds the human creator as a follower of an assistant-owned note', () => {
        const service = createService()

        expect(
            service.getNoteCreateFeedFollowers({ userId: 'assistant-1', creatorId: 'human-1' }, { uid: 'assistant-1' })
        ).toEqual(['assistant-1', 'human-1'])
    })

    test('seeds a single follower for a note a human created and owns', () => {
        const service = createService()

        expect(
            service.getNoteCreateFeedFollowers({ userId: 'human-1', creatorId: 'human-1' }, { uid: 'human-1' })
        ).toEqual(['human-1'])
    })

    test('tolerates a note with no explicit creator', () => {
        const service = createService()

        expect(service.getNoteCreateFeedFollowers({ userId: 'human-1' }, { uid: 'assistant-1' })).toEqual([
            'assistant-1',
            'human-1',
        ])
    })
})

describe('buildNote ownership (AT-2194)', () => {
    const baseParams = { title: 'Some note', projectId: 'project-1', userId: 'human-1', noteId: 'note-1', now: 1000 }

    it('keeps the acting user as owner, creator and follower when no override is given', async () => {
        const note = await createService().buildNote({ ...baseParams })

        expect(note.userId).toBe('human-1')
        expect(note.creatorId).toBe('human-1')
        expect(note.lastEditorId).toBe('human-1')
        expect(note.followersIds).toEqual(['human-1'])
        expect(note.isPublicFor).toEqual([0, 'human-1'])
        expect(note.isVisibleInFollowedFor).toEqual(['human-1'])
    })

    it('makes the assistant the owner while the human stays the creator', async () => {
        const note = await createService().buildNote({
            ...baseParams,
            ownerId: 'assistant-1',
            creatorId: 'human-1',
        })

        expect(note.userId).toBe('assistant-1')
        expect(note.creatorId).toBe('human-1')
    })

    it("keeps an assistant-owned note visible in the requesting human's Followed tab", async () => {
        const note = await createService().buildNote({
            ...baseParams,
            ownerId: 'assistant-1',
            creatorId: 'human-1',
        })

        // The regression this guards: deriving every field from the owner would drop the
        // human out of these arrays and the note would vanish from their default notes tab.
        expect(note.isVisibleInFollowedFor).toContain('human-1')
        expect(note.followersIds).toContain('human-1')
        expect(note.isPublicFor).toContain('human-1')
    })

    it('grants the assistant owner access alongside the human', async () => {
        const note = await createService().buildNote({
            ...baseParams,
            ownerId: 'assistant-1',
            creatorId: 'human-1',
        })

        expect(note.isPublicFor).toEqual([0, 'human-1', 'assistant-1'])
    })

    it('does not duplicate ids when the owner is the acting user', async () => {
        const note = await createService().buildNote({ ...baseParams, ownerId: 'human-1', creatorId: 'human-1' })

        expect(note.isPublicFor).toEqual([0, 'human-1'])
        expect(note.followersIds).toEqual(['human-1'])
    })

    it('still honours an explicit isPublicFor (private notes)', async () => {
        const note = await createService().buildNote({
            ...baseParams,
            ownerId: 'assistant-1',
            isPrivate: true,
            isPublicFor: ['human-1'],
        })

        expect(note.isPublicFor).toEqual(['human-1'])
        expect(note.isVisibleInFollowedFor).toEqual(['human-1'])
    })
})

// The production note that looped (8b4wQWfKyLXpZFtqYsNC, 2026-09-28): the calendar link in
// "Meeting Details" is a `url` embed. toString() dropped it, so the read-back showed nothing
// after the dash, and patch offsets computed on that string sat one position early per embed.
describe('NoteService notes with embeds', () => {
    const CALENDAR_URL = 'https://www.google.com/calendar/event?eid=abc123'

    const encodeMeetingNote = () => {
        const doc = new Y.Doc()
        const ytext = doc.getText('quill')
        ytext.applyDelta([
            { insert: 'Summary' },
            { insert: '\n', attributes: { header: 2 } },
            { insert: 'Sidebar refresh agreed.\n\nMeeting Details' },
            { insert: '\n', attributes: { header: 2 } },
            { insert: 'Calendar event: Re-Design Juno — ' },
            { insert: { url: { url: CALENDAR_URL, type: 'plain', id: 'u1', editorId: '' } } },
            { insert: '\nLocation: Teams\n\nAction Items' },
            { insert: '\n', attributes: { header: 2 } },
            { insert: 'Karsten: follow up\n' },
        ])
        return Buffer.from(Y.encodeStateAsUpdate(doc))
    }

    const createStorageService = (buffer, onSave = () => {}) => {
        const file = {
            exists: jest.fn(async () => [true]), // getStorageContent
            getMetadata: jest.fn(async () => [{ generation: '1' }]),
            download: jest.fn(async () => [buffer]),
            save: jest.fn(async saved => onSave(saved)),
        }
        const update = jest.fn(async () => {})
        const service = createService({
            storage: { bucket: jest.fn(() => ({ file: jest.fn(() => file) })) },
            database: { doc: jest.fn(() => ({ update })) },
        })
        return { service, file, update }
    }

    test('reads the note back with the link it contains', async () => {
        const { service } = createStorageService(encodeMeetingNote())

        const content = await service.getStorageContent('project-1', 'note-1')

        expect(content).toContain(`Calendar event: Re-Design Juno — ${CALENDAR_URL}\nLocation: Teams`)
    })

    test('replaces a section containing a link without disturbing the next heading', async () => {
        let savedBuffer = null
        const { service } = createStorageService(encodeMeetingNote(), saved => {
            savedBuffer = saved
        })

        const result = await service.applyPatchEditsToStorage('project-1', 'note-1', [
            {
                type: 'replace_section',
                heading: 'Meeting Details',
                content: 'Organizer: Karsten\n',
            },
        ])

        expect(result.success).toBe(true)
        const delta = decodeDelta(savedBuffer)
        expect(delta.some(op => typeof op.insert === 'object' && op.insert.url)).toBe(false)
        expect(decodeContent(savedBuffer)).toBe(
            'Summary\nSidebar refresh agreed.\n\nMeeting Details\nOrganizer: Karsten\nAction Items\nKarsten: follow up\n'
        )
        // "Action Items" is still the heading it was, not merged into the section body.
        const actionItemsHeading = delta.findIndex(
            (op, index) =>
                op.insert === '\n' &&
                op.attributes?.header === 2 &&
                typeof delta[index - 1]?.insert === 'string' &&
                delta[index - 1].insert.endsWith('\nAction Items')
        )
        expect(actionItemsHeading).toBeGreaterThan(-1)
    })

    test('lands exact-text edits after a link on the right characters', async () => {
        let savedBuffer = null
        const { service } = createStorageService(encodeMeetingNote(), saved => {
            savedBuffer = saved
        })

        const result = await service.applyPatchEditsToStorage('project-1', 'note-1', [
            { type: 'replace_text', find: 'Teams', replaceWith: 'Microsoft Teams' },
        ])

        expect(result.success).toBe(true)
        expect(decodeContent(savedBuffer)).toContain('\nLocation: Microsoft Teams\n')
        // The link survives an edit next to it, and the model sees it in the result.
        expect(decodeDelta(savedBuffer).some(op => op.insert?.url?.url === CALENDAR_URL)).toBe(true)
        expect(result.content).toContain(`— ${CALENDAR_URL}\nLocation: Microsoft Teams`)
    })

    test('treats a link as atomic when the edit targets its rendered text', async () => {
        let savedBuffer = null
        const { service } = createStorageService(encodeMeetingNote(), saved => {
            savedBuffer = saved
        })

        const result = await service.applyPatchEditsToStorage('project-1', 'note-1', [
            { type: 'replace_text', find: `— ${CALENDAR_URL}`, replaceWith: '(no link)' },
        ])

        expect(result.success).toBe(true)
        expect(decodeDelta(savedBuffer).some(op => typeof op.insert === 'object')).toBe(false)
        expect(decodeContent(savedBuffer)).toContain('Calendar event: Re-Design Juno (no link)\nLocation: Teams')
    })
})
