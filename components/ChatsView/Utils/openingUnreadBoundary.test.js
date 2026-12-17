import {
    POPUP_UNREAD_COMMENTS_MAX,
    UNREAD_ANCHOR_TOP_GAP,
    getAnchorScrollOffset,
    getPopupCommentsLimit,
    isUnreadAnchorPending,
    nextOpeningBoundary,
    readUnreadBoundary,
    resolveFirstUnreadMessageId,
} from './openingUnreadBoundary'

// AT-3309: a chat opened with unread messages opens at the first of them.

const notifications = ({ followed = [], unfollowed = [], totalFollowed, totalUnfollowed } = {}) => ({
    followedCommentIds: followed,
    unfollowedCommentIds: unfollowed,
    totalFollowed: totalFollowed ?? followed.length,
    totalUnfollowed: totalUnfollowed ?? unfollowed.length,
})
const thread = (...ids) => ids.map(id => ({ id }))

describe('readUnreadBoundary', () => {
    it('collects red and grey unread ids and counts them', () => {
        expect(readUnreadBoundary(notifications({ followed: ['c3', 'c4'], unfollowed: ['c5'] }))).toEqual({
            ids: ['c3', 'c4', 'c5'],
            count: 3,
        })
    })

    it('keeps the count of notifications that have no comment id', () => {
        expect(readUnreadBoundary(notifications({ totalFollowed: 2 }))).toEqual({ ids: [], count: 2 })
    })

    it('is empty without unread state', () => {
        expect(readUnreadBoundary(undefined)).toEqual({ ids: [], count: 0 })
    })
})

describe('nextOpeningBoundary', () => {
    const unread = notifications({ followed: ['c3', 'c4'] })

    it('captures the unread state the chat opened with and keeps it after the read transition', () => {
        const opened = nextOpeningBoundary({ captured: null, notifications: unread, messagesLoaded: false })
        expect(opened).toEqual({ ids: ['c3', 'c4'], count: 2, fixed: true })
        // Opening marks the chat read: the store empties, the boundary stays.
        expect(nextOpeningBoundary({ captured: opened, notifications: undefined, messagesLoaded: true })).toBe(opened)
    })

    it('ignores messages that arrive unread while the chat is open', () => {
        const opened = nextOpeningBoundary({ captured: null, notifications: undefined, messagesLoaded: true })
        expect(opened.fixed).toBe(true)
        const later = nextOpeningBoundary({
            captured: opened,
            notifications: notifications({ followed: ['c9'] }),
            messagesLoaded: true,
        })
        expect(later).toBe(opened)
        expect(later.ids).toEqual([])
    })

    it('still takes unread state the store delivers before the thread has loaded', () => {
        const atMount = nextOpeningBoundary({ captured: null, notifications: undefined, messagesLoaded: false })
        expect(atMount.fixed).toBe(false)
        expect(nextOpeningBoundary({ captured: atMount, notifications: unread, messagesLoaded: false }).ids).toEqual([
            'c3',
            'c4',
        ])
    })
})

describe('resolveFirstUnreadMessageId', () => {
    it('finds the first of several unread messages, oldest first', () => {
        const boundary = { ids: ['c5', 'c3', 'c4'], count: 3 }
        expect(resolveFirstUnreadMessageId(thread('c1', 'c2', 'c3', 'c4', 'c5'), boundary, true)).toBe('c3')
    })

    it('finds an unread message that is not among the newest ones (AT-3149)', () => {
        expect(resolveFirstUnreadMessageId(thread('c1', 'c2', 'c3'), { ids: ['c1'], count: 1 }, true)).toBe('c1')
    })

    it('waits while the thread loads if the unread ids are not there yet', () => {
        const boundary = { ids: ['c3'], count: 1 }
        expect(resolveFirstUnreadMessageId(thread('c1'), boundary, false)).toBeNull()
        expect(isUnreadAnchorPending(boundary, null, false)).toBe(true)
        expect(isUnreadAnchorPending(boundary, null, true)).toBe(false)
    })

    it('falls back to the count, like the full chat highlight, when the ids are not loaded', () => {
        expect(resolveFirstUnreadMessageId(thread('c1', 'c2', 'c3', 'c4'), { ids: [], count: 2 }, true)).toBe('c3')
        // More unread than loaded: the oldest loaded message.
        expect(resolveFirstUnreadMessageId(thread('c3', 'c4'), { ids: ['c1'], count: 5 }, true)).toBe('c3')
    })

    it('has nothing to open at without unread messages', () => {
        expect(resolveFirstUnreadMessageId(thread('c1', 'c2'), { ids: [], count: 0 }, true)).toBeNull()
        expect(isUnreadAnchorPending({ ids: [], count: 0 }, null, false)).toBe(false)
    })
})

describe('getAnchorScrollOffset', () => {
    it('puts the anchor a small gap below the top of the scroller', () => {
        expect(getAnchorScrollOffset({ markerTop: 500, scrollerTop: 100, scrollTop: 50 })).toBe(
            500 - 100 + 50 - UNREAD_ANCHOR_TOP_GAP
        )
    })

    it('never scrolls above the start of the thread', () => {
        expect(getAnchorScrollOffset({ markerTop: 102, scrollerTop: 100, scrollTop: 0 })).toBe(0)
    })
})

describe('getPopupCommentsLimit', () => {
    it('keeps the usual limit without unread comments', () => {
        expect(getPopupCommentsLimit(5, 0)).toBe(5)
        expect(getPopupCommentsLimit(5, 2)).toBe(5)
    })

    it('loads every unread comment and the one before, up to a maximum', () => {
        expect(getPopupCommentsLimit(5, 8)).toBe(9)
        expect(getPopupCommentsLimit(5, 500)).toBe(POPUP_UNREAD_COMMENTS_MAX)
    })
})
