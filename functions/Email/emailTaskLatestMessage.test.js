/**
 * @jest-environment jsdom
 */
// AT-3200: when a newer email updates an email task, the task's Email badge opens that newer
// email; a late or repeated older email never moves the badge back. Real TaskService +
// TaskCommentService on the transactional in-memory Firestore (optimistic retries, see
// __fixtures__/emailDatabase.js), and the real badge (components/Tags/GmailTag.js) on the stored
// task. Only the summary model, Gold and follower notifications are stubbed. All mail is synthetic.
jest.mock('./emailLine/taskSummarizer', () => ({ summarizeEmailContinuation: jest.fn() }))
jest.mock('../Assistant/assistantHelper', () => ({ calculateGoldCostFromTokens: jest.fn(() => 0) }))
jest.mock('../Assistant/assistantModelRuntime', () => jest.requireMock('../Assistant/assistantHelper'))
jest.mock('../Gold/goldHelper', () => ({ deductGold: jest.fn(async () => ({ success: true })) }))
jest.mock('../Firestore/generalFirestoreCloud', () => ({ getId: () => 'unused' }))
jest.mock('../Utils/HelperFunctionsCloud', () => ({ FEED_PUBLIC_FOR_ALL: 0, STAYWARD_COMMENT: 2 }))
// The root __mocks__/moment.js pins Date.now to 2019 once moment is loaded (getEmailOwnerTodayEnd).
jest.mock('moment', () => jest.requireActual('moment'))
jest.mock('../../i18n/TranslationService', () => ({ translate: value => value }))
jest.mock('../../components/Icon', () => () => null)

const React = require('react')
const renderer = require('react-test-renderer')
const { act } = renderer
const { TouchableOpacity } = require('react-native')

const { TaskService } = require('../shared/TaskService')
const { TaskCommentService } = require('../shared/TaskCommentService')
const { createEmailDatabase } = require('./__fixtures__/emailDatabase')
const { getEmailIdentity } = require('./emailThreadIdentity')
const { continueEmailThread } = require('./emailThreadContinuation')
const { summarizeEmailContinuation } = require('./emailLine/taskSummarizer')
const {
    appendEmailToBundleTask,
    buildEmailBundleItemLine,
    buildEmailBundleTitle,
    resolveEmailBundle,
} = require('./emailTaskBundle')
const { buildLatestEmailMessage } = require('./emailTaskLatestMessage')
const { getGmailTaskWebUrl } = require('../../utils/Gmail/gmailTaskUtils')
const GmailTag = require('../../components/Tags/GmailTag').default

const MAILBOX = 'digest-reader@example.com'
const SENDER = 'Hacker News Digest <digest@hn-digest.example.org>'
const PROJECTS = ['consulting']
const T0 = Date.parse('2026-12-01T07:00:00Z')
const HOUR = 60 * 60 * 1000

const mail = (messageId, threadId) => ({
    provider: 'google',
    accountUserId: 'u',
    gmailEmail: MAILBOX,
    origin: 'gmail_label_follow_up',
    connectionId: 'email_google_test',
    projectId: 'consulting',
    messageId,
    threadId,
    webUrl: `https://mail.google.com/mail/u/0/#all/${messageId}`,
    archiveOnComplete: true,
})
const emailContext = (receivedAt, subject = 'Hacker News Digest') => ({
    from: SENDER,
    subject,
    date: new Date(receivedAt).toUTCString(),
    internalDate: String(receivedAt),
    snippet: 'Top stories of the day',
})

let nextId = 0
let database
const taskService = () =>
    new TaskService({ database, enableFeeds: false, enableValidation: false, idGenerator: () => `t${++nextId}` })
const tasks = () => [...database.docs.entries()].filter(([path]) => path.startsWith('items/'))
const onlyTask = () => {
    const all = tasks()
    expect(all).toHaveLength(1)
    return all[0][1]
}

// What the badge in the task row / Messages section opens when it is clicked.
function clickEmailBadge(task) {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null)
    let tree
    act(() => {
        tree = renderer.create(React.createElement(GmailTag, { gmailData: task.gmailData, showLabel: true }))
    })
    act(() => {
        tree.root.findByType(TouchableOpacity).props.onPress({ stopPropagation() {}, preventDefault() {} })
    })
    expect(open).toHaveBeenCalledTimes(1)
    const url = open.mock.calls[0][0]
    open.mockRestore()
    act(() => tree.unmount())
    return url
}
// The Gmail message a badge URL opens (desktop: inside the account chooser's continue URL).
function openedMessageId(url) {
    const continueUrl = new URL(url).searchParams.get('continue') || url
    return decodeURIComponent(new URL(continueUrl).hash.replace(/^#all\//, ''))
}

beforeEach(() => {
    jest.clearAllMocks()
    nextId = 0
    jest.spyOn(TaskCommentService.prototype, 'notifyFollowers').mockResolvedValue(1)
    database = createEmailDatabase()
    summarizeEmailContinuation.mockResolvedValue({
        totalTokens: 0,
        modelKey: 'MODEL_GPT5_4_NANO',
        plan: { summary: 'New digest', state: 'New digest' },
    })
})
afterEach(() => jest.restoreAllMocks())

describe('which email is newer (buildLatestEmailMessage)', () => {
    const task = { messageId: 'A', receivedAt: T0 }

    test('a newer email becomes the link target, with its thread and URL', () => {
        expect(buildLatestEmailMessage(task, { ...mail('B', 'TB'), receivedAt: T0 + HOUR })).toEqual({
            messageId: 'B',
            threadId: 'TB',
            receivedAt: T0 + HOUR,
            webUrl: 'https://mail.google.com/mail/u/0/#all/B',
        })
    })

    test('an older, equal-id or undated email never moves it', () => {
        const linked = { ...task, latestMessage: { messageId: 'B', receivedAt: T0 + HOUR } }
        expect(buildLatestEmailMessage(linked, { messageId: 'A0', receivedAt: T0 - HOUR })).toBeNull()
        expect(buildLatestEmailMessage(linked, { messageId: 'A', receivedAt: T0 })).toBeNull()
        expect(buildLatestEmailMessage(linked, { messageId: 'B', receivedAt: T0 + 2 * HOUR })).toBeNull()
        expect(buildLatestEmailMessage(linked, { messageId: 'C', receivedAt: 0 })).toBeNull()
        expect(buildLatestEmailMessage(linked, { messageId: 'C' })).toBeNull()
    })

    test('the same received time is ordered by message id, whatever is processed first', () => {
        const a = { messageId: '18c0000000000001', receivedAt: T0 }
        const b = { messageId: '18c0000000000002', receivedAt: T0 }
        expect(buildLatestEmailMessage({ latestMessage: a }, b)?.messageId).toBe(b.messageId)
        expect(buildLatestEmailMessage({ latestMessage: b }, a)).toBeNull()
    })

    test('a task created without a received time is overtaken by a dated email', () => {
        expect(buildLatestEmailMessage({ messageId: 'A' }, { messageId: 'B', receivedAt: T0 })?.messageId).toBe('B')
    })
})

describe('thread task: the badge follows the newest email of the thread', () => {
    async function createThreadTask() {
        const gmailData = { ...mail('A', 'thread-1'), receivedAt: T0 }
        const result = await taskService().createAndPersistTask(
            { name: 'Read Hacker News Digest', userId: 'u', projectId: 'consulting', isPrivate: true, gmailData },
            {},
            { emailThread: { userId: 'u', projectIds: PROJECTS } }
        )
        expect(result.existing).toBeFalsy()
        return result
    }
    const continueWith = (messageId, receivedAt) =>
        continueEmailThread({
            database,
            userId: 'u',
            userData: { projectIds: PROJECTS, timezone: 'Europe/Berlin' },
            gmailData: mail(messageId, 'thread-1'),
            context: emailContext(receivedAt),
            actor: { uid: 'assistant', displayName: 'Anna', fromAssistant: true },
            fromAssistant: true,
            reopenOnNewEmail: false,
        })

    test('create for A, update with newer B: the badge opens B; replay or late A keeps B', async () => {
        await createThreadTask()
        expect(openedMessageId(clickEmailBadge(onlyTask()))).toBe('A')

        const updated = await continueWith('B', T0 + HOUR)
        expect(updated).toMatchObject({ updated: true })
        const task = onlyTask()
        expect(task.gmailData.latestMessage).toEqual({
            messageId: 'B',
            threadId: 'thread-1',
            receivedAt: T0 + HOUR,
            webUrl: 'https://mail.google.com/mail/u/0/#all/B',
        })
        expect(openedMessageId(clickEmailBadge(task))).toBe('B')
        expect(openedMessageId(getGmailTaskWebUrl(task, { platform: 'ios' }))).toBe('B')
        // The task's identity and the rest of its email metadata stay as they were.
        expect(task.gmailData).toMatchObject({
            messageId: 'A',
            threadId: 'thread-1',
            receivedAt: T0,
            webUrl: 'https://mail.google.com/mail/u/0/#all/A',
            gmailEmail: MAILBOX,
            connectionId: 'email_google_test',
            archiveOnComplete: true,
            messageIds: ['A', 'B'],
            lastEmailReceivedAt: T0 + HOUR,
        })

        // Replays of A and of B change nothing.
        const before = JSON.stringify(onlyTask())
        await continueWith('A', T0)
        await continueWith('B', T0 + HOUR)
        expect(JSON.stringify(onlyTask())).toBe(before)

        // An older email of the thread that is processed only now is linked, but not opened.
        const late = await continueWith('A0', T0 - HOUR)
        expect(late).toMatchObject({ updated: true })
        expect(onlyTask().gmailData.messageIds).toEqual(['A', 'B', 'A0'])
        expect(onlyTask().gmailData.latestMessage.messageId).toBe('B')
        expect(openedMessageId(clickEmailBadge(onlyTask()))).toBe('B')
    })

    test('concurrent processing of an older and a newer email ends on the newer one', async () => {
        for (const order of [
            ['B', 'C'],
            ['C', 'B'],
        ]) {
            database = createEmailDatabase()
            await createThreadTask()
            const at = { B: T0 + HOUR, C: T0 + 2 * HOUR }
            await Promise.all([...order.map(id => continueWith(id, at[id])), continueWith('A', T0)])
            const task = onlyTask()
            expect([...task.gmailData.messageIds].sort()).toEqual(['A', 'B', 'C'])
            expect(task.gmailData.latestMessage).toMatchObject({ messageId: 'C', receivedAt: T0 + 2 * HOUR })
            expect(openedMessageId(clickEmailBadge(task))).toBe('C')
        }
    })
})

describe('collection to-do (one digest per thread): the badge follows the newest digest', () => {
    const PROPOSAL = { key: 'daily-digest', label: 'Hacker News Digest' }

    async function digest(messageId, threadId, receivedAt) {
        const gmailData = { ...mail(messageId, threadId), receivedAt }
        const bundle = resolveEmailBundle({
            identity: getEmailIdentity('u', gmailData),
            from: SENDER,
            proposal: PROPOSAL,
        })
        const result = await taskService().createAndPersistTask(
            {
                name: buildEmailBundleTitle(bundle.label, `Digest ${messageId}`),
                description: buildEmailBundleItemLine({ text: `Digest ${messageId}`, webUrl: gmailData.webUrl }),
                userId: 'u',
                projectId: 'consulting',
                isPrivate: true,
                creatorId: 'assistant',
                gmailData: {
                    ...gmailData,
                    threadIds: [threadId],
                    bundle: {
                        id: bundle.id,
                        key: bundle.key,
                        label: bundle.label,
                        senderDomain: bundle.senderDomain,
                        itemCount: 1,
                    },
                },
            },
            {},
            { emailThread: { userId: 'u', projectIds: PROJECTS, bundle } }
        )
        if (!(result.existing && result.bundleExisting)) return result
        // What create_task does when the context already has its to-do (assistantHelper.js).
        return appendEmailToBundleTask({
            database,
            userId: 'u',
            projectIds: PROJECTS,
            selected: { taskId: result.taskId, projectId: result.projectId, task: result.task },
            bundleId: bundle.id,
            via: 'bundle',
            gmailData: mail(messageId, threadId),
            context: emailContext(receivedAt),
            itemText: `Digest ${messageId}`,
            state: `Digest ${messageId}`,
            actionable: true,
            actor: { uid: 'assistant', displayName: 'Anna', fromAssistant: true },
            userData: { timezone: 'Europe/Berlin' },
        })
    }

    test('digest A creates the to-do, digest B opens B, a late digest A0 keeps B', async () => {
        await digest('A', 'T-A', T0)
        expect(openedMessageId(clickEmailBadge(onlyTask()))).toBe('A')

        const appended = await digest('B', 'T-B', T0 + 24 * HOUR)
        expect(appended).toMatchObject({ bundled: true, updated: true })
        let task = onlyTask()
        expect(task.gmailData.latestMessage).toMatchObject({ messageId: 'B', threadId: 'T-B' })
        expect(openedMessageId(clickEmailBadge(task))).toBe('B')
        expect(task.gmailData).toMatchObject({ messageId: 'A', threadId: 'T-A', threadIds: ['T-A', 'T-B'] })

        const before = JSON.stringify(task)
        await digest('B', 'T-B', T0 + 24 * HOUR)
        expect(JSON.stringify(onlyTask())).toBe(before)

        await digest('A0', 'T-A0', T0 - 24 * HOUR)
        task = onlyTask()
        expect(task.gmailData.messageIds).toEqual(['A', 'B', 'A0'])
        expect(task.gmailData.latestMessage.messageId).toBe('B')
        expect(openedMessageId(clickEmailBadge(task))).toBe('B')
    })
})
