// The unread comments of one chat, followed (red) and unfollowed (grey).
export const getAnnaUnreadCommentIds = notification => [
    ...new Set([...(notification?.followedCommentIds || []), ...(notification?.unfollowedCommentIds || [])]),
]
