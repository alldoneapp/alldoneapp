const { KnowledgeFirestoreDouble } = require('../KnowledgeBase/__fixtures__/knowledgeFirestoreDouble')
const { ArtifactBucketDouble } = require('./__fixtures__/artifactBucketDouble')
const { executeArtifactTool, resolveArtifactDraftAttachments } = require('./artifactAssistant')
const { commitArtifactVersion } = require('./artifactStore')

const PROJECT_ID = 'project-a'
const BASE_URL = 'https://my.alldone.app'

let db
let bucket

function run(toolName, args, { userId = 'owner', runtime = {}, assistantId = 'assistant-1' } = {}) {
    return executeArtifactTool({
        toolName,
        args,
        projectId: PROJECT_ID,
        requestUserId: userId,
        assistantId,
        toolRuntimeContext: { projectId: PROJECT_ID, ...runtime },
        db,
        bucket,
        baseUrl: BASE_URL,
    })
}

const dashboard = {
    title: 'Sales dashboard',
    files: [
        { path: 'index.html', content: '<link rel="stylesheet" href="style.css"><h1>Sales: 10</h1>' },
        { path: 'style.css', content: 'h1 { color: red }' },
    ],
}

beforeEach(() => {
    db = new KnowledgeFirestoreDouble({
        [`projects/${PROJECT_ID}`]: { userIds: ['owner', 'teammate'] },
        [`items/${PROJECT_ID}/tasks/public-task`]: { isPublicFor: [0, 'owner'] },
        [`items/${PROJECT_ID}/tasks/private-task`]: { isPrivate: true, isPublicFor: ['owner'] },
    })
    bucket = new ArtifactBucketDouble()
})

describe('artifact attachments for email drafts', () => {
    const resolve = (attachments, userId = 'owner') =>
        resolveArtifactDraftAttachments({ attachments, userId, projectId: PROJECT_ID, db, bucket })
    const pdf = Buffer.from('%PDF-1.7\noriginal binary\x00\xff', 'binary')
    const createPdf = options =>
        commitArtifactVersion({
            db,
            bucket,
            projectId: PROJECT_ID,
            userId: 'owner',
            files: [{ path: 'letter.pdf', base64: pdf.toString('base64') }],
            ...options,
        })

    it('attaches the original bytes of the specified version, even after an update', async () => {
        const { artifactId } = await createPdf()
        await createPdf({
            artifactId,
            files: [{ path: 'letter.pdf', base64: Buffer.from('new version').toString('base64') }],
        })
        const result = await resolve([{ artifactId, versionNumber: 1 }])
        expect(result).toEqual([
            { fileName: 'letter.pdf', mimeType: 'application/pdf', base64: pdf.toString('base64') },
        ])
        expect(Buffer.from(result[0].base64, 'base64')).toEqual(pdf)
        const info = await run('read_artifact', { artifactId, versionNumber: 1 })
        expect(info).toMatchObject({
            content: null,
            attachment: { artifactId, projectId: PROJECT_ID, versionNumber: 1, path: 'letter.pdf' },
        })
        expect(await resolve([info.attachment])).toEqual(result)
    })

    it('rejects private and foreign project files before downloading', async () => {
        const { artifactId } = await createPdf({ isPrivate: true })
        const before = jest.spyOn(bucket, 'file')
        await expect(resolve([{ artifactId }], 'teammate')).rejects.toThrow('Artifact not found')
        await expect(resolve([{ artifactId, projectId: 'foreign' }])).rejects.toThrow('member')
        expect(before).not.toHaveBeenCalled()
    })

    it('rejects unknown paths, traversal and ambiguous binary sources', async () => {
        const { artifactId } = await createPdf()
        await expect(resolve([{ artifactId, path: 'missing.pdf' }])).rejects.toThrow('not part')
        await expect(resolve([{ artifactId, path: '../private.pdf' }])).rejects.toThrow()
        await expect(resolve([{ artifactId, base64: 'YWJj' }])).rejects.toThrow('not both')
    })

    it('rejects oversized storage files before downloading', async () => {
        const { artifactId } = await createPdf()
        const originalFile = bucket.file.bind(bucket)
        const download = jest.fn()
        jest.spyOn(bucket, 'file').mockImplementation(path => ({
            ...originalFile(path),
            getMetadata: async () => [{ size: String(10 * 1024 * 1024 + 1) }],
            download,
        }))
        await expect(resolve([{ artifactId }])).rejects.toThrow('10 MB')
        expect(download).not.toHaveBeenCalled()
    })

    it('keeps existing base64 attachments intact in a mixed list', async () => {
        const { artifactId } = await createPdf()
        const existing = { fileName: 'note.txt', base64: 'YWJj' }
        expect((await resolve([existing, { artifactId }]))[0]).toEqual(existing)
    })
})

describe('create_artifact', () => {
    it('stores the files as an assistant artifact and returns the in-app link, never the serve secret', async () => {
        const result = await run('create_artifact', dashboard)

        expect(result).toMatchObject({
            success: true,
            title: 'Sales dashboard',
            kind: 'web',
            entryPath: 'index.html',
            versionNumber: 1,
            isPrivate: false,
            url: `${BASE_URL}/projects/${PROJECT_ID}/artifacts/${result.artifactId}`,
        })
        expect(JSON.stringify(result)).not.toContain(
            db.read(`artifactItems/${PROJECT_ID}/artifacts/${result.artifactId}`).serveSecret
        )
        expect(db.read(`artifactItems/${PROJECT_ID}/artifacts/${result.artifactId}`)).toMatchObject({
            source: 'assistant',
            creatorAssistantId: 'assistant-1',
            userId: 'owner',
            readerIds: expect.arrayContaining(['owner', 'teammate']),
        })
    })

    it('inherits the privacy of the thread it was made in, and records that thread', async () => {
        const fromPublic = await run('create_artifact', dashboard, {
            runtime: { objectType: 'tasks', objectId: 'public-task' },
        })
        const fromPrivate = await run('create_artifact', dashboard, {
            runtime: { objectType: 'tasks', objectId: 'private-task' },
        })
        const fromUnknown = await run('create_artifact', dashboard, {
            runtime: { objectType: 'tasks', objectId: 'missing-task' },
        })

        expect(fromPublic.isPrivate).toBe(false)
        expect(fromPrivate.isPrivate).toBe(true)
        expect(fromUnknown.isPrivate).toBe(true)
        expect(db.read(`artifactItems/${PROJECT_ID}/artifacts/${fromPrivate.artifactId}`)).toMatchObject({
            isPublicFor: ['owner'],
            parentObject: { type: 'tasks', id: 'private-task', projectId: PROJECT_ID },
        })
    })

    it('returns input mistakes to the model instead of throwing', async () => {
        await expect(run('create_artifact', { title: 'x', files: [] })).resolves.toMatchObject({ success: false })
        await expect(
            run('create_artifact', { title: 'x', files: [{ path: '../escape.html', content: 'x' }] })
        ).resolves.toMatchObject({ success: false })
        await expect(run('create_artifact', dashboard, { userId: 'outsider' })).resolves.toMatchObject({
            success: false,
        })
    })
})

describe('read_artifact and get_artifacts', () => {
    it('reads the entry file, a named file and lists the files', async () => {
        const { artifactId } = await run('create_artifact', dashboard)

        const entry = await run('read_artifact', { artifactId })
        expect(entry).toMatchObject({ path: 'index.html', content: dashboard.files[0].content, truncated: false })
        expect(entry.files.map(file => file.path).sort()).toEqual(['index.html', 'style.css'])

        const css = await run('read_artifact', { artifactId, path: 'style.css' })
        expect(css.content).toBe('h1 { color: red }')
    })

    it('hides a private artifact from a teammate, in reads and in the list', async () => {
        const { artifactId } = await run('create_artifact', { ...dashboard, isPrivate: true })
        const visible = await run('create_artifact', { ...dashboard, title: 'Team report' })

        await expect(run('read_artifact', { artifactId }, { userId: 'teammate' })).resolves.toEqual({
            success: false,
            error: 'Artifact not found.',
        })
        const list = await run('get_artifacts', {}, { userId: 'teammate' })
        expect(list.artifacts.map(artifact => artifact.artifactId)).toEqual([visible.artifactId])
        const filtered = await run('get_artifacts', { query: 'sales' })
        expect(filtered.artifacts.map(artifact => artifact.title)).toEqual(['Sales dashboard'])
    })
})

describe('update_artifact', () => {
    it('applies exact edits, keeps the other files and makes the old version readable', async () => {
        const { artifactId } = await run('create_artifact', dashboard)

        const result = await run('update_artifact', {
            artifactId,
            edits: [{ path: 'index.html', find: 'Sales: 10', replace: 'Sales: 12' }],
            changeSummary: 'New numbers',
        })

        expect(result).toMatchObject({ success: true, versionNumber: 2, changedFiles: ['index.html'] })
        const current = await run('read_artifact', { artifactId })
        expect(current.content).toContain('Sales: 12')
        expect(current.files.map(file => file.path).sort()).toEqual(['index.html', 'style.css'])
        expect((await run('read_artifact', { artifactId, path: 'style.css' })).content).toBe('h1 { color: red }')
        expect((await run('read_artifact', { artifactId, versionNumber: 1 })).content).toContain('Sales: 10')
    })

    it('adds, replaces and removes files', async () => {
        const { artifactId } = await run('create_artifact', dashboard)

        await run('update_artifact', {
            artifactId,
            files: [{ path: 'data.json', content: '{"sales":12}' }],
            removePaths: ['style.css'],
        })

        const current = await run('read_artifact', { artifactId })
        expect(current.files.map(file => file.path).sort()).toEqual(['data.json', 'index.html'])
        expect(current.path).toBe('index.html')
    })

    it('refuses an edit whose text is missing or ambiguous, and writes nothing', async () => {
        const { artifactId } = await run('create_artifact', {
            title: 'Twice',
            files: [{ path: 'index.html', content: '<p>a</p><p>a</p>' }],
        })

        await expect(
            run('update_artifact', { artifactId, edits: [{ path: 'index.html', find: 'nope', replace: 'x' }] })
        ).resolves.toMatchObject({ success: false, error: expect.stringContaining('not found') })
        await expect(
            run('update_artifact', { artifactId, edits: [{ path: 'index.html', find: '<p>a</p>', replace: 'x' }] })
        ).resolves.toMatchObject({ success: false, error: expect.stringContaining('2 times') })
        expect(db.read(`artifactItems/${PROJECT_ID}/artifacts/${artifactId}`).versionCount).toBe(1)
    })

    it('changes the title without writing a version', async () => {
        const { artifactId } = await run('create_artifact', dashboard)

        const result = await run('update_artifact', { artifactId, title: 'Q3 sales' })

        expect(result).toMatchObject({ success: true, title: 'Q3 sales', versionNumber: 1 })
    })

    it('switches live project data for the owner, alone or with a version, and refuses anyone else', async () => {
        const { artifactId, liveData } = await run('create_artifact', { ...dashboard, liveData: true })
        expect(liveData).toBe(true)

        await expect(run('update_artifact', { artifactId, liveData: false }, { userId: 'teammate' })).resolves.toEqual({
            success: false,
            error: "Only the artifact's owner can switch live project data on or off.",
        })
        await expect(run('update_artifact', { artifactId, liveData: false })).resolves.toMatchObject({
            success: true,
            liveData: false,
            versionNumber: 1,
        })
    })

    it('cannot touch an artifact the requesting user cannot see', async () => {
        const { artifactId } = await run('create_artifact', { ...dashboard, isPrivate: true })

        await expect(
            run('update_artifact', { artifactId, title: 'Mine now' }, { userId: 'teammate' })
        ).resolves.toEqual({ success: false, error: 'Artifact not found.' })
        expect(db.read(`artifactItems/${PROJECT_ID}/artifacts/${artifactId}`).title).toBe('Sales dashboard')
    })
})

describe('update_artifact beyond content: privacy, public link, versions and comments', () => {
    const artifactPath = artifactId => `artifactItems/${PROJECT_ID}/artifacts/${artifactId}`

    it('switches the public link off and on again, and refuses one for a private artifact', async () => {
        const { artifactId } = await run('create_artifact', dashboard)
        expect(db.read(artifactPath(artifactId)).publicLink).toBeTruthy()

        const off = await run('update_artifact', { artifactId, publicLink: 'off' }, { userId: 'teammate' })
        expect(off).toMatchObject({ success: true, publicLink: false, changes: ['public link off'] })
        expect(db.read(artifactPath(artifactId)).publicLink).toBeNull()

        const on = await run('update_artifact', { artifactId, publicLink: 'on' })
        expect(on).toMatchObject({ success: true, publicLink: true, changes: ['public link on'] })

        const { artifactId: privateId } = await run('create_artifact', { ...dashboard, isPrivate: true })
        await expect(run('update_artifact', { artifactId: privateId, publicLink: 'on' })).resolves.toMatchObject({
            success: false,
            error: expect.stringContaining('private artifact has no public link'),
        })
        await expect(run('update_artifact', { artifactId, publicLink: 'maybe' })).resolves.toMatchObject({
            success: false,
            error: 'publicLink must be "on", "off" or "new".',
        })
    })

    it('lets only the owner change who sees it, and takes the chat along', async () => {
        const { artifactId } = await run('create_artifact', dashboard)
        db.write(`chatObjects/${PROJECT_ID}/chats/${artifactId}`, {
            isPublicFor: [0, 'owner'],
            usersFollowing: ['owner', 'teammate'],
        })

        await expect(run('update_artifact', { artifactId, isPrivate: true }, { userId: 'teammate' })).resolves.toEqual({
            success: false,
            error: 'Only the owner of an artifact can change who sees it.',
        })

        const result = await run('update_artifact', { artifactId, isPrivate: true })
        expect(result).toMatchObject({ success: true, isPrivate: true, changes: ['made private'] })
        expect(db.read(artifactPath(artifactId))).toMatchObject({ isPrivate: true, isPublicFor: ['owner'] })
        expect(db.read(`chatObjects/${PROJECT_ID}/chats/${artifactId}`)).toMatchObject({
            isPublicFor: ['owner'],
            usersFollowing: ['owner'],
        })

        await run('update_artifact', { artifactId, isPrivate: false })
        expect(db.read(artifactPath(artifactId))).toMatchObject({ isPrivate: false, isPublicFor: [0, 'owner'] })
    })

    it('restores an earlier version, and does not mix a restore with new content', async () => {
        const { artifactId } = await run('create_artifact', dashboard)
        await run('update_artifact', {
            artifactId,
            edits: [{ path: 'index.html', find: 'Sales: 10', replace: 'Sales: 12' }],
        })

        const restored = await run('update_artifact', { artifactId, restoreVersion: 1 })
        expect(restored).toMatchObject({ success: true, changes: ['version 1 restored'] })
        expect((await run('read_artifact', { artifactId })).content).toContain('Sales: 10')
        expect((await run('read_artifact', { artifactId, versionNumber: 2 })).content).toContain('Sales: 12')

        await expect(
            run('update_artifact', {
                artifactId,
                restoreVersion: 2,
                files: [{ path: 'x.txt', content: 'x' }],
            })
        ).resolves.toMatchObject({ success: false, error: expect.stringContaining('cannot be combined') })
        await expect(run('update_artifact', { artifactId, restoreVersion: 9 })).resolves.toMatchObject({
            success: false,
            error: 'The artifact has no version 9.',
        })
    })

    it('adds a comment alone or after other changes, through the hook it is given', async () => {
        const { artifactId } = await run('create_artifact', dashboard)
        const postComment = jest.fn(async () => ({ commentId: 'c1', notifiedFollowers: 1 }))
        const withHook = args =>
            executeArtifactTool({
                toolName: 'update_artifact',
                args,
                projectId: PROJECT_ID,
                requestUserId: 'owner',
                assistantId: 'assistant-1',
                toolRuntimeContext: { projectId: PROJECT_ID },
                db,
                bucket,
                baseUrl: BASE_URL,
                postComment,
            })

        const alone = await withHook({ artifactId, comment: '  Numbers checked against Stripe.  ' })
        expect(alone).toMatchObject({ success: true, changes: ['comment added'], comment: { commentId: 'c1' } })
        expect(postComment).toHaveBeenCalledWith({
            artifact: expect.objectContaining({ id: artifactId }),
            comment: 'Numbers checked against Stripe.',
        })
        expect(db.read(artifactPath(artifactId)).versionCount).toBe(1)

        postComment.mockRejectedValueOnce(new Error('thread unavailable'))
        const withTitle = await withHook({ artifactId, title: 'Q3 sales', comment: 'Renamed.' })
        expect(withTitle).toMatchObject({ success: true, title: 'Q3 sales' })
        expect(withTitle.changes).toEqual(['details updated', 'comment failed (thread unavailable)'])

        await expect(run('update_artifact', { artifactId, comment: 'x' })).resolves.toMatchObject({
            success: false,
            error: 'Comments on artifacts are not available here.',
        })
    })
})

describe('delete_artifact', () => {
    it('deletes an artifact the requesting user can see, and nothing they cannot', async () => {
        const { artifactId } = await run('create_artifact', dashboard)
        const { artifactId: privateId } = await run('create_artifact', { ...dashboard, isPrivate: true })

        await expect(run('delete_artifact', { artifactId: privateId }, { userId: 'teammate' })).resolves.toEqual({
            success: false,
            error: 'Artifact not found.',
        })
        expect(db.read(`artifactItems/${PROJECT_ID}/artifacts/${privateId}`)).toBeTruthy()

        const result = await run('delete_artifact', { artifactId }, { userId: 'teammate' })
        expect(result).toMatchObject({ success: true, deleted: true, artifactId, title: 'Sales dashboard' })
        expect(db.read(`artifactItems/${PROJECT_ID}/artifacts/${artifactId}`)).toBeUndefined()
    })

    // The delete trigger only sees the document as it was before the delete; the stamp in it names
    // the deleter of the "deleted artifact" line in Updates (artifactFeeds.recordArtifactDeletedFeed).
    it('stamps who deletes it, in a write of its own before the delete', async () => {
        const path = artifactId => `artifactItems/${PROJECT_ID}/artifacts/${artifactId}`
        const { artifactId } = await run('create_artifact', dashboard)
        const { artifactId: mcpId } = await run('create_artifact', dashboard)
        const updates = jest.spyOn(db, 'update')

        await run('delete_artifact', { artifactId }, { userId: 'teammate' })
        await run(
            'delete_artifact',
            { artifactId: mcpId },
            { assistantId: null, runtime: { sourceChannel: 'mcp', mcpClient: 'Codex' } }
        )

        expect(updates.mock.calls.map(([updatedPath, data]) => [updatedPath, data.deletedBy])).toEqual([
            [path(artifactId), { userId: 'teammate', date: expect.any(Number), assistantId: 'assistant-1' }],
            [path(mcpId), { userId: 'owner', date: expect.any(Number), via: 'mcp', viaClient: 'Codex' }],
        ])
        expect(db.read(path(artifactId))).toBeUndefined()
        expect(db.read(path(mcpId))).toBeUndefined()
    })
})

describe('an edit an assistant makes in the user name', () => {
    const artifactPath = artifactId => `artifactItems/${PROJECT_ID}/artifacts/${artifactId}`

    it('names the assistant for that very edition, so the trigger can tell who renamed or shared it', async () => {
        const { artifactId } = await run('create_artifact', dashboard)

        await run('update_artifact', { artifactId, title: 'Q3 sales' })
        const renamed = db.read(artifactPath(artifactId))
        expect(renamed).toMatchObject({ lastEditorId: 'owner' })
        expect(renamed.lastEditorAssistant).toEqual({
            assistantId: 'assistant-1',
            editionDate: renamed.lastEditionDate,
        })

        await run('update_artifact', { artifactId, isPrivate: true })
        const madePrivate = db.read(artifactPath(artifactId))
        expect(madePrivate.lastEditorAssistant).toEqual({
            assistantId: 'assistant-1',
            editionDate: madePrivate.lastEditionDate,
        })
    })

    it('names nobody but the user over MCP', async () => {
        const mcp = { assistantId: null, runtime: { sourceChannel: 'mcp', mcpClient: 'Claude' } }
        const { artifactId } = await run('create_artifact', dashboard, mcp)
        await run('update_artifact', { artifactId, title: 'Q3 sales' }, { ...mcp, assistantId: 'assistant-1' })
        expect(db.read(artifactPath(artifactId)).lastEditorAssistant).toBeNull()
    })

    it('records the assistant in the history of a restore, the public link and live data', async () => {
        const { artifactId } = await run('create_artifact', dashboard)
        await run('update_artifact', {
            artifactId,
            edits: [{ path: 'index.html', find: 'Sales: 10', replace: 'Sales: 12' }],
        })
        await run('update_artifact', { artifactId, restoreVersion: 1, publicLink: 'off' })
        await run('update_artifact', { artifactId, liveData: true })

        const events = [...db.documents.keys()]
            .filter(path => path.startsWith(`${artifactPath(artifactId)}/history/`))
            .map(path => db.read(path))
            .filter(event => ['restored', 'public_link_off', 'data_access_on'].includes(event.type))
        expect(events.map(({ type, actorId, assistantId }) => ({ type, actorId, assistantId }))).toEqual(
            expect.arrayContaining([
                { type: 'restored', actorId: 'owner', assistantId: 'assistant-1' },
                { type: 'public_link_off', actorId: 'owner', assistantId: 'assistant-1' },
                { type: 'data_access_on', actorId: 'owner', assistantId: 'assistant-1' },
            ])
        )
        expect(events).toHaveLength(3)
    })
})

describe('over MCP', () => {
    // An MCP client acts in the user's name; the history says which client it was (shared/mcpActor.js).
    const mcp = { assistantId: null, runtime: { sourceChannel: 'mcp', mcpClient: 'Claude' } }
    const artifactPath = artifactId => `artifactItems/${PROJECT_ID}/artifacts/${artifactId}`
    const historyEvents = artifactId =>
        [...db.documents.keys()]
            .filter(path => path.startsWith(`${artifactPath(artifactId)}/history/`))
            .map(path => db.read(path))

    it('labels the versions it saves with the client, in the version and in the history', async () => {
        const { artifactId } = await run('create_artifact', dashboard, mcp)
        const versionId = db.read(artifactPath(artifactId)).currentVersionId
        expect(db.read(`${artifactPath(artifactId)}/versions/${versionId}`)).toMatchObject({
            createdBy: 'owner',
            via: 'mcp',
            viaClient: 'Claude',
        })

        await run(
            'update_artifact',
            { artifactId, edits: [{ path: 'index.html', find: 'Sales: 10', replace: 'Sales: 12' }] },
            mcp
        )

        expect(
            historyEvents(artifactId).map(({ type, actorId, via, viaClient }) => ({ type, actorId, via, viaClient }))
        ).toEqual(
            expect.arrayContaining([
                { type: 'created', actorId: 'owner', via: 'mcp', viaClient: 'Claude' },
                { type: 'version', actorId: 'owner', via: 'mcp', viaClient: 'Claude' },
            ])
        )
        const artifact = db.read(artifactPath(artifactId))
        expect(artifact.lastEditorVia).toEqual({
            via: 'mcp',
            viaClient: 'Claude',
            editionDate: artifact.lastEditionDate,
        })
    })

    it('stamps a rename so the trigger can label it, and labels the live data switch', async () => {
        const { artifactId } = await run('create_artifact', { ...dashboard, liveData: true }, mcp)

        await run('update_artifact', { artifactId, title: 'Q3 sales' }, mcp)
        const renamed = db.read(artifactPath(artifactId))
        expect(renamed.lastEditorVia).toEqual({ via: 'mcp', viaClient: 'Claude', editionDate: renamed.lastEditionDate })

        await run('update_artifact', { artifactId, liveData: false }, mcp)
        expect(historyEvents(artifactId).find(event => event.type === 'data_access_off')).toMatchObject({
            actorId: 'owner',
            via: 'mcp',
            viaClient: 'Claude',
        })
    })

    it('leaves what an assistant does in the app unlabelled', async () => {
        const { artifactId } = await run('create_artifact', dashboard)
        const versionId = db.read(artifactPath(artifactId)).currentVersionId
        await run('update_artifact', { artifactId, title: 'Q3 sales' })

        expect(db.read(`${artifactPath(artifactId)}/versions/${versionId}`)).not.toHaveProperty('via')
        expect(historyEvents(artifactId).every(event => !('via' in event))).toBe(true)
        expect(db.read(artifactPath(artifactId)).lastEditorVia).toBeFalsy()
    })
})

describe('artifacts in chats: a preview of the written version under the answer (AT-3209)', () => {
    const { resetChatUiRolloutCacheForTests } = require('../Assistant/chatUi/chatUiTool')
    const artifactPath = artifactId => `artifactItems/${PROJECT_ID}/artifacts/${artifactId}`
    let onToolCard
    const chat = (extra = {}) => ({
        runtime: {
            requestUserId: 'owner',
            objectType: 'topics',
            objectId: 'chat-1',
            assistantCommentId: 'answer-1',
            currentToolCallId: 'call_1',
            onToolCard,
            ...extra,
        },
    })
    const cardOf = call => onToolCard.mock.calls[call][0]
    const objectOf = card => card.surface.createSurface.components[0]

    beforeEach(() => {
        resetChatUiRolloutCacheForTests()
        onToolCard = jest.fn(async () => true)
    })

    it('create_artifact attaches the version it wrote, links in-app only, and tells the model not to repeat it', async () => {
        const result = await run('create_artifact', dashboard, chat())
        const stored = db.read(artifactPath(result.artifactId))

        expect(onToolCard).toHaveBeenCalledTimes(1)
        const card = cardOf(0)
        expect(objectOf(card)).toEqual({
            id: 'root',
            component: 'ObjectCard',
            objectType: 'artifact',
            objectId: result.artifactId,
            projectId: PROJECT_ID,
            versionId: stored.currentVersionId,
        })
        expect(card.source).toEqual({ tool: 'create_artifact', toolCallId: 'call_1' })
        expect(card.fallbackText).toBe(
            `Sales dashboard: ${BASE_URL}/projects/${PROJECT_ID}/artifacts/${result.artifactId}`
        )
        expect(result).toMatchObject({ success: true, previewShown: true })
        expect(result.message).toMatch(/preview of it is shown under your answer automatically: do not repeat the url/)
        // The serve address is a capability: neither its secret nor serveArtifact appear anywhere.
        expect(stored.serveSecret).toBeTruthy()
        for (const text of [JSON.stringify(card), JSON.stringify(result)]) {
            expect(text).not.toContain(stored.serveSecret)
            expect(text).not.toContain('serveArtifact')
            expect(text).not.toContain('/a/')
        }
    })

    it('each update pins its own version, a restore pins the restored one, a rename attaches nothing', async () => {
        const { artifactId } = await run('create_artifact', dashboard, chat())
        const first = db.read(artifactPath(artifactId)).currentVersionId

        const edited = await run(
            'update_artifact',
            { artifactId, edits: [{ path: 'index.html', find: 'Sales: 10', replace: 'Sales: 12' }] },
            chat({ currentToolCallId: 'call_2' })
        )
        const second = db.read(artifactPath(artifactId)).currentVersionId
        expect(second).not.toBe(first)
        expect(objectOf(cardOf(1)).versionId).toBe(second)
        expect(cardOf(1).source).toEqual({ tool: 'update_artifact', toolCallId: 'call_2' })
        expect(edited.message).toMatch(/^Version 2 saved\. A live preview/)

        const restored = await run(
            'update_artifact',
            { artifactId, restoreVersion: 1 },
            chat({ currentToolCallId: 'call_3' })
        )
        expect(objectOf(cardOf(2)).versionId).toBe(first)
        expect(restored).toMatchObject({ success: true, previewShown: true })

        const renamed = await run(
            'update_artifact',
            { artifactId, title: 'Q3 sales' },
            chat({ currentToolCallId: 'call_4' })
        )
        expect(onToolCard).toHaveBeenCalledTimes(3)
        expect(renamed).not.toHaveProperty('previewShown')
        expect(renamed.message).toBe('Artifact updated (details updated).')
    })

    it('keeps the link in the text where no card can be shown: no answer, WhatsApp, a full answer', async () => {
        const plain = await run('create_artifact', dashboard)
        expect(plain.message).toBe('Artifact created. Give the user the url.')
        expect(plain).not.toHaveProperty('previewShown')

        const whatsApp = await run('create_artifact', dashboard, chat({ channel: 'whatsapp' }))
        expect(whatsApp.message).toBe('Artifact created. Give the user the url.')
        expect(onToolCard).not.toHaveBeenCalled()

        onToolCard.mockResolvedValueOnce(false)
        const full = await run('create_artifact', dashboard, chat())
        expect(full.message).toBe('Artifact created. Give the user the url.')

        onToolCard.mockRejectedValueOnce(new Error('write failed'))
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const failedWrite = await run(
            'update_artifact',
            { artifactId: full.artifactId, edits: [{ path: 'index.html', find: 'Sales: 10', replace: 'Sales: 11' }] },
            chat()
        )
        console.warn.mockRestore()
        expect(failedWrite).toMatchObject({ success: true, versionNumber: 2 })
        expect(failedWrite.message).toBe('Version 2 saved. Give the user the url.')
    })

    it('respects the kill switch', async () => {
        db.write('chatUiSettings/rollout', { enabled: false, userIds: [] })
        const result = await run('create_artifact', dashboard, chat())
        expect(onToolCard).not.toHaveBeenCalled()
        expect(result.message).toBe('Artifact created. Give the user the url.')
    })
})
