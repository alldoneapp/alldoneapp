const mockSendNotificationWithTemplate = jest.fn()
const mockRemoveSingleChatNotification = jest.fn(async () => {})
const mockGetUserData = jest.fn()

const mockSendDevicePush = jest.fn(async () => {})
const mockGetChatPushNotifications = jest.fn()
const mockRemoveChatPushNotifications = jest.fn(async () => {})

jest.mock('firebase-admin', () => ({ firestore: jest.fn(() => ({})) }))
jest.mock('./devicePush', () => ({ sendDevicePush: (...args) => mockSendDevicePush(...args) }))

jest.mock('firebase-functions/params', () => ({
    defineString: jest.fn(() => ({ value: jest.fn(() => '') })),
}))

jest.mock('../Users/usersFirestore', () => ({
    getUserData: (...args) => mockGetUserData(...args),
}))

jest.mock('../Chats/chatsFirestoreCloud', () => ({
    getChatPushNotifications: (...args) => mockGetChatPushNotifications(...args),
    removeChatPushNotifications: (...args) => mockRemoveChatPushNotifications(...args),
    removeSingleChatNotification: (...args) => mockRemoveSingleChatNotification(...args),
}))

jest.mock('../Services/TwilioWhatsAppService', () =>
    jest.fn().mockImplementation(() => ({
        sendNotificationWithTemplate: (...args) => mockSendNotificationWithTemplate(...args),
    }))
)

const { processPushNotifications, processChatPushNotifications } = require('./pushNotifications')

describe('pushNotifications WhatsApp auto-read', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockGetUserData.mockResolvedValue({
            uid: 'user-1',
            receiveWhatsApp: true,
            phone: '+1234567890',
            pushNotificationsStatus: false,
            fcmToken: [],
        })
    })

    test('marks unread chat notification as read after successful WhatsApp delivery', async () => {
        mockSendNotificationWithTemplate.mockResolvedValue({ success: true })

        await processPushNotifications([
            {
                id: 'comment-1',
                userIds: ['user-1'],
                body: 'Project A\n✔ Topic A\nAssistant commented: Reply sent',
                link: 'https://my.alldone.app/projects/project-1/chats/chat-1/chat',
                chatId: 'chat-1',
                projectId: 'project-1',
            },
        ])

        expect(mockSendNotificationWithTemplate).toHaveBeenCalledWith(
            '+1234567890',
            'user-1',
            'Project A',
            'Topic A',
            'Reply sent',
            'https://my.alldone.app/projects/project-1/chats/chat-1/chat'
        )
        expect(mockRemoveSingleChatNotification).toHaveBeenCalledWith('project-1', 'user-1', 'comment-1')
    })

    test('leaves unread chat notification when WhatsApp delivery fails', async () => {
        mockSendNotificationWithTemplate.mockRejectedValue(new Error('Twilio failed'))

        await processPushNotifications([
            {
                id: 'comment-2',
                userIds: ['user-1'],
                body: 'Project A\n✔ Topic A\nAssistant commented: Reply sent',
                link: 'https://my.alldone.app/projects/project-1/chats/chat-1/chat',
                chatId: 'chat-1',
                projectId: 'project-1',
            },
        ])

        expect(mockRemoveSingleChatNotification).not.toHaveBeenCalled()
    })
})

describe('task alert notifications are not double-sent over WhatsApp (AT-2211)', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockGetUserData.mockResolvedValue({
            uid: 'user-1',
            receiveWhatsApp: true,
            phone: '+1234567890',
            pushNotificationsStatus: true,
            fcmToken: [],
        })
        mockSendNotificationWithTemplate.mockResolvedValue({ success: true })
    })

    const alertNotification = {
        id: 'alert-1',
        userIds: ['user-1'],
        // Exactly the 3-line body checkAndTriggerTaskAlerts writes.
        body: 'Alldone Product\n  ✔ Call the dentist\n alert time reached',
        link: 'https://my.alldone.app/projects/project-1/tasks/task-1/chat',
        chatId: 'task-1',
        projectId: 'project-1',
        type: 'Alert Notification',
    }

    test('skips WhatsApp for alert-type docs, which checkAndTriggerTaskAlerts already delivered', async () => {
        // checkAndTriggerTaskAlerts enqueues its own whatsAppNotifications doc for the same
        // reminder. Without the type guard the user receives two identical WhatsApp messages.
        await processPushNotifications([alertNotification])

        expect(mockSendNotificationWithTemplate).not.toHaveBeenCalled()
    })

    test('does not touch chat notifications, which still go out over WhatsApp', async () => {
        await processPushNotifications([
            alertNotification,
            {
                id: 'comment-3',
                userIds: ['user-1'],
                body: 'Project A\n✔ Topic A\nAssistant commented: Reply sent',
                link: 'https://my.alldone.app/projects/project-1/chats/chat-1/chat',
                chatId: 'chat-1',
                projectId: 'project-1',
            },
        ])

        expect(mockSendNotificationWithTemplate).toHaveBeenCalledTimes(1)
        expect(mockSendNotificationWithTemplate).toHaveBeenCalledWith(
            '+1234567890',
            'user-1',
            'Project A',
            'Topic A',
            'Reply sent',
            'https://my.alldone.app/projects/project-1/chats/chat-1/chat'
        )
    })
})

describe("the initiator's own MCP client", () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockGetUserData.mockResolvedValue({
            uid: 'user-1',
            receiveWhatsApp: true,
            phone: '+1234567890',
            pushNotificationsStatus: false,
            fcmToken: [],
        })
        mockSendNotificationWithTemplate.mockResolvedValue({ success: true })
    })

    const comment = {
        id: 'comment-4',
        userIds: ['user-1'],
        body: 'Project A\n✔ Topic A\nKarsten (via Claude) commented: Merge request is up',
        link: 'https://my.alldone.app/projects/project-1/tasks/task-1/chat',
        chatId: 'task-1',
        projectId: 'project-1',
        initiatorId: 'user-1',
    }

    test('a comment the user wrote themselves is not sent back to them', async () => {
        await processPushNotifications([comment])
        expect(mockSendNotificationWithTemplate).not.toHaveBeenCalled()
    })

    test('a comment their MCP client wrote in their name reaches them over WhatsApp', async () => {
        await processPushNotifications([{ ...comment, initiatorVia: 'mcp' }])
        expect(mockSendNotificationWithTemplate).toHaveBeenCalledWith(
            '+1234567890',
            'user-1',
            'Project A',
            'Topic A',
            'Merge request is up',
            comment.link
        )
    })
})

describe('phones and browsers (PT-5882)', () => {
    const now = Date.now()
    const base = { userIds: ['user-1'], chatId: 'task-1', projectId: 'project-1', link: 'https://x/y' }
    const comment = { ...base, id: 'c1', type: 'Chat Notification', body: 'P\n ✔ T\n A commented: Hi' }
    const reminder = { ...base, id: 'r1', type: 'Alert Notification', body: 'P\n  ✔ Call\n alert time reached' }

    beforeEach(() => {
        jest.clearAllMocks()
        mockGetUserData.mockResolvedValue({ uid: 'user-1', receiveWhatsApp: true, phone: '+1' })
        mockSendNotificationWithTemplate.mockResolvedValue({ success: true })
    })

    test('get reminders from here, comments only from the red counters', async () => {
        await processPushNotifications([comment, reminder])
        expect(mockSendDevicePush).toHaveBeenCalledTimes(1)
        expect(mockSendDevicePush).toHaveBeenCalledWith(expect.objectContaining({ uid: 'user-1' }), {
            title: 'P',
            subtitle: 'Call',
            body: 'alert time reached',
            link: 'https://x/y',
            threadId: 'project-1/task-1',
        })
    })

    test('name the task of a reminder as the app shows it', async () => {
        const body = 'P\n  ✔ Call @SamM2mVOSjAVPPKweLHill#uid-1 #ai#0070E0 https://example.com/a\n alert time reached'
        await processPushNotifications([{ ...reminder, body }])
        expect(mockSendDevicePush.mock.calls[0][1]).toMatchObject({ subtitle: 'Call @Sam Hill #ai example.com…' })
    })

    test('come before WhatsApp, which marks the comment as read', async () => {
        const fresh = { ...comment, messageTimestamp: now - 5000 }
        const older = { ...comment, id: 'c2', messageTimestamp: now - 45000 }
        const alert = { ...reminder, messageTimestamp: now }
        mockGetChatPushNotifications.mockResolvedValue([fresh, older, alert])
        await processChatPushNotifications()
        expect(mockSendNotificationWithTemplate).toHaveBeenCalledTimes(1)
        expect(mockSendDevicePush).toHaveBeenCalledTimes(1)
        expect(mockRemoveChatPushNotifications).toHaveBeenCalledWith([older, alert])
    })
})
