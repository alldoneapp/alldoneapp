const mockSend = jest.fn()
const mockSendIosPush = jest.fn(async () => {})
const mockRemoveTokens = jest.fn()

jest.mock('firebase-admin', () => ({
    firestore: jest.fn(() => 'db'),
    messaging: () => ({ sendEachForMulticast: mockSend }),
}))
jest.mock('./apnsPush', () => ({ sendIosPush: (...args) => mockSendIosPush(...args) }))
jest.mock('../Users/usersFirestore', () => ({ removeUserFcmTokens: (...args) => mockRemoveTokens(...args) }))
jest.mock('../Utils/HelperFunctionsCloud', () => ({ divideArrayIntoSubgroups: tokens => [tokens] }))
jest.mock('../BatchWrapper/batchWrapper', () => ({ BatchWrapper: jest.fn(() => ({ commit: async () => {} })) }))

const { sendDevicePush } = require('./devicePush')

const MESSAGE = { title: 'Project', subtitle: 'Task', body: 'Anna: done', link: 'https://x/y' }

describe('sendDevicePush', () => {
    beforeEach(() => jest.clearAllMocks())

    it('reaches browsers and iPhones, and forgets a browser that is gone', async () => {
        mockSend.mockResolvedValue({ responses: [{ success: true }, { success: false }] })
        await sendDevicePush({ uid: 'u1', pushNotificationsStatus: true, fcmToken: ['a', 'b'] }, MESSAGE)
        // The service worker shows `type` as the title.
        expect(mockSend).toHaveBeenCalledWith({
            data: { type: 'Project', body: 'Task\nAnna: done', link: 'https://x/y' },
            tokens: ['a', 'b'],
        })
        expect(mockRemoveTokens).toHaveBeenCalledWith('u1', ['b'], expect.anything())
        expect(mockSendIosPush).toHaveBeenCalledWith('db', 'u1', MESSAGE)
    })

    it('reaches an iPhone of somebody without a browser', async () => {
        await sendDevicePush({ uid: 'u1', pushNotificationsStatus: true }, MESSAGE)
        expect(mockSend).not.toHaveBeenCalled()
        expect(mockSendIosPush).toHaveBeenCalledTimes(1)
    })

    it('leaves people without push alone', async () => {
        await sendDevicePush({ uid: 'u1', pushNotificationsStatus: false, fcmToken: ['a'] }, MESSAGE)
        await sendDevicePush(undefined, MESSAGE)
        expect(mockSend).not.toHaveBeenCalled()
        expect(mockSendIosPush).not.toHaveBeenCalled()
    })
})
