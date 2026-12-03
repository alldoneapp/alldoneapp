jest.mock('./assistantGmailSearch', () => ({
    searchGmailForAssistantRequest: jest.fn(),
    getConnectedGmailAccounts: jest.fn(),
    getGmailClient: jest.fn(),
}))

jest.mock('../Email/providers/microsoftEmailProvider', () => ({
    createMicrosoftDraftForAssistantRequest: jest.fn(),
    createMicrosoftReplyDraftForAssistantRequest: jest.fn(),
    getConnectedMicrosoftEmailAccounts: jest.fn(),
    updateMicrosoftDraftForAssistantRequest: jest.fn(),
}))

const {
    buildMimeMessage,
    buildPlainTextMimeMessage,
    buildGmailDraftUrl,
    buildGmailThreadUrl,
    buildReferencesHeader,
    createGmailDraftForAssistantRequest,
    findGmailMessageSummary,
    normalizeAttachmentList,
    normalizeDraftData,
    normalizeRecipientList,
    pickLatestResult,
    selectDefaultAccount,
    sendGmailDraftForUser,
    updateGmailDraftForAssistantRequest,
} = require('./assistantGmailDrafts')
const { getConnectedGmailAccounts, getGmailClient } = require('./assistantGmailSearch')
const { getConnectedMicrosoftEmailAccounts } = require('../Email/providers/microsoftEmailProvider')

function toBase64Url(value) {
    return Buffer.from(value, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function decodeBase64Url(value) {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
    const padding = normalized.length % 4
    const padded = padding === 0 ? normalized : normalized + '='.repeat(4 - padding)
    return Buffer.from(padded, 'base64').toString('utf8')
}

describe('assistantGmailDrafts helpers', () => {
    test('normalizes recipients from string or array input', () => {
        expect(normalizeRecipientList('a@example.com, b@example.com')).toEqual(['a@example.com', 'b@example.com'])
        expect(normalizeRecipientList(['a@example.com', ' ', 'b@example.com'])).toEqual([
            'a@example.com',
            'b@example.com',
        ])
    })

    test('builds a plain text MIME message for a new draft', () => {
        const mimeMessage = buildPlainTextMimeMessage({
            to: ['alice@example.com', 'bob@example.com'],
            cc: 'carol@example.com',
            subject: 'Project update',
            body: 'Hello team,\nStatus update.',
        })

        expect(mimeMessage).toContain('To: alice@example.com, bob@example.com')
        expect(mimeMessage).toContain('Cc: carol@example.com')
        expect(mimeMessage).toContain('Subject: Project update')
        expect(mimeMessage).toContain('Content-Type: text/plain; charset="UTF-8"')
        expect(mimeMessage).toContain('\r\n\r\nHello team,\r\nStatus update.')
    })

    test('builds a multipart MIME message when attachments are provided', () => {
        const mimeMessage = buildMimeMessage({
            to: ['alice@example.com'],
            subject: 'Project update',
            body: 'Attached.',
            attachments: [
                {
                    fileName: 'summary.txt',
                    mimeType: 'text/plain',
                    base64: Buffer.from('File contents', 'utf8').toString('base64'),
                },
            ],
        })

        expect(mimeMessage).toContain('Content-Type: multipart/mixed; boundary="')
        expect(mimeMessage).toContain('Content-Type: text/plain; charset="UTF-8"')
        expect(mimeMessage).toContain('Content-Type: text/plain; name="summary.txt"')
        expect(mimeMessage).toContain('Content-Disposition: attachment; filename="summary.txt"')
        expect(mimeMessage).toContain(Buffer.from('File contents', 'utf8').toString('base64'))
    })

    test('normalizes attachment tool payloads for draft MIME generation', () => {
        const attachments = normalizeAttachmentList([
            {
                fileName: 'invoice.pdf',
                fileMimeType: 'application/pdf',
                fileBase64: Buffer.from('pdf bytes', 'utf8').toString('base64'),
            },
        ])

        expect(attachments).toEqual([
            {
                fileName: 'invoice.pdf',
                mimeType: 'application/pdf',
                base64: Buffer.from('pdf bytes', 'utf8').toString('base64'),
                sizeBytes: 9,
                inline: false,
            },
        ])
    })

    test('builds reply MIME message headers with threading metadata', () => {
        const references = buildReferencesHeader({
            references: '<older@example.com>',
            rfcMessageId: '<latest@example.com>',
        })
        const mimeMessage = buildPlainTextMimeMessage({
            to: ['alice@example.com'],
            subject: 'Re: Project update',
            body: 'Thanks.',
            inReplyTo: '<latest@example.com>',
            references,
        })

        expect(references).toBe('<older@example.com> <latest@example.com>')
        expect(mimeMessage).toContain('In-Reply-To: <latest@example.com>')
        expect(mimeMessage).toContain('References: <older@example.com> <latest@example.com>')
    })

    test('builds a Gmail URL that opens a specific draft message', () => {
        const url = buildGmailDraftUrl('person@example.com', 'message-123')

        expect(url).toBe('https://mail.google.com/mail/u/0/?authuser=person%40example.com#drafts?compose=message-123')
    })

    test('builds a Gmail drafts list URL when no message id is available', () => {
        const url = buildGmailDraftUrl('person@example.com', '')

        expect(url).toBe('https://mail.google.com/mail/u/0/?authuser=person%40example.com#drafts')
    })

    test('builds a Gmail URL that opens the normal email thread view', () => {
        const url = buildGmailThreadUrl('person@example.com', 'message-123')

        expect(url).toBe('https://mail.google.com/mail/u/0/?authuser=person%40example.com#all/message-123')
    })

    test('normalizes a Gmail draft payload for editing', () => {
        const normalized = normalizeDraftData({
            id: 'draft-123',
            message: {
                id: 'message-123',
                threadId: 'thread-123',
                payload: {
                    headers: [
                        { name: 'To', value: 'alice@example.com, bob@example.com' },
                        { name: 'Cc', value: 'carol@example.com' },
                        { name: 'Bcc', value: 'dave@example.com' },
                        { name: 'Subject', value: 'Project update' },
                    ],
                    body: {},
                    parts: [
                        {
                            mimeType: 'text/plain',
                            body: {
                                data: Buffer.from('Hello team', 'utf8')
                                    .toString('base64')
                                    .replace(/\+/g, '-')
                                    .replace(/\//g, '_')
                                    .replace(/=+$/g, ''),
                            },
                        },
                    ],
                },
            },
        })

        expect(normalized).toEqual({
            draftId: 'draft-123',
            messageId: 'message-123',
            threadId: 'thread-123',
            to: ['alice@example.com', 'bob@example.com'],
            cc: ['carol@example.com'],
            bcc: ['dave@example.com'],
            subject: 'Project update',
            body: 'Hello team',
        })
    })

    test('selects the default account when one is marked', () => {
        const account = selectDefaultAccount([
            { projectId: 'p1', gmailEmail: 'a@example.com', gmailDefault: false },
            { projectId: 'p2', gmailEmail: 'b@example.com', gmailDefault: true },
        ])

        expect(account).toEqual({ projectId: 'p2', gmailEmail: 'b@example.com', gmailDefault: true })
    })

    test('picks the latest Gmail search result for reply resolution', () => {
        const result = pickLatestResult([
            { messageId: 'm1', internalDate: 1000 },
            { messageId: 'm2', internalDate: 5000 },
            { messageId: 'm3', internalDate: 3000 },
        ])

        expect(result).toEqual({ messageId: 'm2', internalDate: 5000 })
    })
})

describe('assistantGmailDrafts global account selection', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        getConnectedMicrosoftEmailAccounts.mockResolvedValue([])
    })

    test('creates a draft with the global default account from another project', async () => {
        const gmail = {
            users: {
                drafts: {
                    create: jest.fn().mockResolvedValue({
                        data: { id: 'draft-1', message: { id: 'message-1', threadId: 'thread-1' } },
                    }),
                },
            },
        }
        getConnectedGmailAccounts.mockResolvedValue([
            {
                projectId: 'email_google_default',
                connectionProjectId: 'integration-home-project',
                gmailEmail: 'default@example.com',
                gmailDefault: true,
            },
        ])
        getGmailClient.mockResolvedValue(gmail)

        const result = await createGmailDraftForAssistantRequest({
            userId: 'user-1',
            projectId: 'current-chat-project',
            to: 'recipient@example.com',
            subject: 'Global integration',
            body: 'This draft should use the account default.',
        })

        expect(result.success).toBe(true)
        expect(result.gmailEmail).toBe('default@example.com')
        expect(getGmailClient).toHaveBeenCalledWith('user-1', 'email_google_default')
    })

    test('does not use the current project to choose between global email accounts', async () => {
        getConnectedGmailAccounts.mockResolvedValue([
            {
                projectId: 'email_google_first',
                connectionProjectId: 'current-chat-project',
                gmailEmail: 'first@example.com',
                gmailDefault: false,
            },
            {
                projectId: 'email_google_second',
                connectionProjectId: 'another-project',
                gmailEmail: 'second@example.com',
                gmailDefault: false,
            },
        ])

        const result = await createGmailDraftForAssistantRequest({
            userId: 'user-1',
            projectId: 'current-chat-project',
            to: 'recipient@example.com',
            subject: 'Global integration',
            body: 'Choose only through the global default.',
        })

        expect(result).toMatchObject({
            success: false,
            code: 'email_account_ambiguous',
        })
        expect(getGmailClient).not.toHaveBeenCalled()
    })
})

describe('assistantGmailDrafts updates', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    function buildGmailClient(existingAttachmentText = 'Existing file') {
        return {
            users: {
                drafts: {
                    get: jest.fn().mockResolvedValue({
                        data: {
                            id: 'draft-123',
                            message: {
                                id: 'message-123',
                                threadId: 'thread-123',
                                payload: {
                                    headers: [
                                        { name: 'To', value: 'alice@example.com' },
                                        { name: 'Subject', value: 'Project update' },
                                    ],
                                    parts: [
                                        {
                                            mimeType: 'text/plain',
                                            body: {
                                                data: toBase64Url('Original body'),
                                            },
                                        },
                                        {
                                            filename: 'existing.txt',
                                            mimeType: 'text/plain',
                                            body: {
                                                data: toBase64Url(existingAttachmentText),
                                                size: existingAttachmentText.length,
                                            },
                                        },
                                    ],
                                },
                            },
                        },
                    }),
                    update: jest.fn().mockResolvedValue({
                        data: {
                            id: 'draft-123',
                            message: {
                                id: 'message-456',
                                threadId: 'thread-123',
                            },
                        },
                    }),
                },
                messages: {
                    attachments: {
                        get: jest.fn(),
                    },
                },
            },
        }
    }

    test('preserves existing draft attachments when adding a new attachment', async () => {
        const gmail = buildGmailClient()
        getConnectedGmailAccounts.mockResolvedValue([
            { projectId: 'project-1', gmailEmail: 'person@example.com', gmailDefault: true },
        ])
        getGmailClient.mockResolvedValue(gmail)

        const result = await updateGmailDraftForAssistantRequest({
            userId: 'user-1',
            draftId: 'draft-123',
            body: 'Updated body',
            attachments: [
                {
                    fileName: 'new.txt',
                    mimeType: 'text/plain',
                    base64: Buffer.from('New file', 'utf8').toString('base64'),
                },
            ],
        })

        const raw = gmail.users.drafts.update.mock.calls[0][0].requestBody.message.raw
        const mimeMessage = decodeBase64Url(raw)

        expect(result.success).toBe(true)
        expect(result.attachments.map(attachment => attachment.fileName)).toEqual(['existing.txt', 'new.txt'])
        expect(mimeMessage).toContain('Updated body')
        expect(mimeMessage).toContain('filename="existing.txt"')
        expect(mimeMessage).toContain(Buffer.from('Existing file', 'utf8').toString('base64'))
        expect(mimeMessage).toContain('filename="new.txt"')
        expect(mimeMessage).toContain(Buffer.from('New file', 'utf8').toString('base64'))
    })

    test('says whether the rewrite changed the draft', async () => {
        getConnectedGmailAccounts.mockResolvedValue([
            { projectId: 'project-1', gmailEmail: 'person@example.com', gmailDefault: true },
        ])
        getGmailClient.mockResolvedValue(buildGmailClient())

        const same = await updateGmailDraftForAssistantRequest({
            userId: 'user-1',
            draftId: 'draft-123',
            subject: 'Project update',
            body: 'Original body',
        })
        const edited = await updateGmailDraftForAssistantRequest({
            userId: 'user-1',
            draftId: 'draft-123',
            body: 'Updated body',
        })

        expect(same).toMatchObject({ success: true, changed: false })
        expect(edited).toMatchObject({ success: true, changed: true })
    })

    test('can replace existing draft attachments', async () => {
        const gmail = buildGmailClient()
        getConnectedGmailAccounts.mockResolvedValue([
            { projectId: 'project-1', gmailEmail: 'person@example.com', gmailDefault: true },
        ])
        getGmailClient.mockResolvedValue(gmail)

        const result = await updateGmailDraftForAssistantRequest({
            userId: 'user-1',
            draftId: 'draft-123',
            replaceAttachments: true,
            attachments: [
                {
                    fileName: 'replacement.txt',
                    mimeType: 'text/plain',
                    base64: Buffer.from('Replacement file', 'utf8').toString('base64'),
                },
            ],
        })

        const raw = gmail.users.drafts.update.mock.calls[0][0].requestBody.message.raw
        const mimeMessage = decodeBase64Url(raw)

        expect(result.success).toBe(true)
        expect(result.attachments.map(attachment => attachment.fileName)).toEqual(['replacement.txt'])
        expect(mimeMessage).not.toContain('filename="existing.txt"')
        expect(mimeMessage).toContain('filename="replacement.txt"')
    })
})

test('an artifact reference becomes the original PDF attachment in the Gmail draft MIME', async () => {
    const { KnowledgeFirestoreDouble } = require('../KnowledgeBase/__fixtures__/knowledgeFirestoreDouble')
    const { ArtifactBucketDouble } = require('../Artifacts/__fixtures__/artifactBucketDouble')
    const { commitArtifactVersion } = require('../Artifacts/artifactStore')
    const { resolveArtifactDraftAttachments } = require('../Artifacts/artifactAssistant')
    const db = new KnowledgeFirestoreDouble({ 'projects/p': { userIds: ['u'] } })
    const bucket = new ArtifactBucketDouble()
    const pdf = Buffer.from('%PDF-1.7\nletter\x00\xff', 'binary')
    const { artifactId } = await commitArtifactVersion({
        db,
        bucket,
        projectId: 'p',
        userId: 'u',
        files: [{ path: 'letter.pdf', base64: pdf.toString('base64') }],
    })
    const attachments = await resolveArtifactDraftAttachments({
        db,
        bucket,
        projectId: 'p',
        userId: 'u',
        attachments: [{ artifactId, versionNumber: 1 }],
    })
    const create = jest.fn(async () => ({ data: { id: 'draft-1', message: { id: 'm', threadId: 't' } } }))
    getConnectedGmailAccounts.mockResolvedValue([
        { projectId: 'mail', gmailEmail: 'sender@example.com', gmailDefault: true },
    ])
    getConnectedMicrosoftEmailAccounts.mockResolvedValue([])
    getGmailClient.mockResolvedValue({ users: { drafts: { create } } })
    const result = await createGmailDraftForAssistantRequest({
        userId: 'u',
        projectId: 'p',
        to: 'recipient@example.com',
        subject: 'Letter',
        body: 'Attached.',
        attachments,
    })
    expect(result.success).toBe(true)
    const mime = decodeBase64Url(create.mock.calls[0][0].requestBody.message.raw)
    expect(mime).toContain('Content-Type: application/pdf; name="letter.pdf"')
    expect(mime).toContain(pdf.toString('base64'))
    expect(result.attachments).toEqual([expect.objectContaining({ fileName: 'letter.pdf', sizeBytes: pdf.length })])
    expect(JSON.stringify(result)).not.toContain(pdf.toString('base64'))
})

// Chat cards (AT-3209): "Send" on a drafted reply and the wording of "Archive".
describe('assistantGmailDrafts chat card helpers', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    test('sends the resolved draft from its own account', async () => {
        const send = jest.fn().mockResolvedValue({ data: { id: 'sent-1', threadId: 'thread-9' } })
        const target = {
            gmail: { users: { drafts: { send } } },
            account: { projectId: 'P1', gmailEmail: 'k@example.com' },
            normalizedDraft: { threadId: 'thread-9' },
        }

        await expect(sendGmailDraftForUser({ target, draftId: ' r-1 ' })).resolves.toEqual({
            success: true,
            projectId: 'P1',
            gmailEmail: 'k@example.com',
            messageId: 'sent-1',
            threadId: 'thread-9',
        })
        expect(send).toHaveBeenCalledWith({ userId: 'me', requestBody: { id: 'r-1' } })
        await expect(sendGmailDraftForUser({ target: {}, draftId: 'r-1' })).resolves.toEqual(
            expect.objectContaining({ success: false })
        )
    })

    test('finds a message in any connected account by headers only', async () => {
        const missing = { users: { messages: { get: jest.fn().mockRejectedValue(new Error('Not Found')) } } }
        const get = jest.fn().mockResolvedValue({
            data: {
                id: 'mail-1',
                threadId: 'thread-1',
                labelIds: ['INBOX', 'UNREAD'],
                payload: {
                    headers: [
                        { name: 'Subject', value: 'Newsletter' },
                        { name: 'From', value: 'News <news@example.com>' },
                    ],
                },
            },
        })
        getConnectedGmailAccounts.mockResolvedValue([
            { projectId: 'P1', gmailEmail: 'first@example.com' },
            { projectId: 'P2', gmailEmail: 'second@example.com' },
        ])
        getGmailClient.mockResolvedValueOnce(missing).mockResolvedValueOnce({ users: { messages: { get } } })

        await expect(findGmailMessageSummary({ userId: 'u1', messageId: 'mail-1' })).resolves.toEqual({
            messageId: 'mail-1',
            threadId: 'thread-1',
            subject: 'Newsletter',
            from: 'News <news@example.com>',
            account: 'second@example.com',
            inInbox: true,
        })
        expect(get).toHaveBeenCalledWith(expect.objectContaining({ id: 'mail-1', format: 'metadata' }))
        await expect(findGmailMessageSummary({ userId: 'u1', messageId: '' })).resolves.toBeNull()
    })
})
