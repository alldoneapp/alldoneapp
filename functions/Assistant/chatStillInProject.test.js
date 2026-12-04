const { isChatStillInProject } = require('./chatStillInProject')

const dbWith = getImpl => ({ doc: jest.fn(path => ({ get: () => getImpl(path) })) })

describe('isChatStillInProject', () => {
    it('is true while the chat exists in the project', async () => {
        const db = dbWith(async () => ({ exists: true }))
        await expect(isChatStillInProject(db, 'p1', 'c1')).resolves.toBe(true)
        expect(db.doc).toHaveBeenCalledWith('chatObjects/p1/chats/c1')
    })

    it('is false once the chat was moved or deleted', async () => {
        const db = dbWith(async () => ({ exists: false }))
        await expect(isChatStillInProject(db, 'p1', 'c1')).resolves.toBe(false)
    })

    it('fails open on a read error so unread markers are not lost', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const db = dbWith(async () => {
            throw new Error('unavailable')
        })
        await expect(isChatStillInProject(db, 'p1', 'c1')).resolves.toBe(true)
        console.warn.mockRestore()
    })

    it('is false without a project or chat id', async () => {
        const db = dbWith(async () => ({ exists: true }))
        await expect(isChatStillInProject(db, '', 'c1')).resolves.toBe(false)
        expect(db.doc).not.toHaveBeenCalled()
    })
})
