'use strict'

const listOf = value => (Array.isArray(value) ? value : [])

/**
 * The number on the app's red Chats badge: unread messages in chats the user follows, in every project that is
 * neither archived nor a template (utils/notificationBadges.js).
 */
async function countUnreadMessages(db, userId, userData = {}) {
    const { isProjectMemberData } = require('../shared/privacyAccess')
    const excluded = new Set([...listOf(userData.archivedProjectIds), ...listOf(userData.templateProjectIds)])
    const projectIds = [...new Set(listOf(userData.projectIds))].filter(
        id => typeof id === 'string' && id && !excluded.has(id)
    )
    const counts = await Promise.all(
        projectIds.map(async projectId => {
            const unread = db.collection(`chatNotifications/${projectId}/${userId}`).where('followed', '==', true)
            const { count } = (await unread.count().get()).data()
            if (!count) return 0
            // What a project left behind when the user left it can no longer be read, so it must not stay red.
            const project = await db.doc(`projects/${projectId}`).get()
            return project.exists && isProjectMemberData(project.data(), userId) ? count : 0
        })
    )
    return counts.reduce((total, count) => total + count, 0)
}

module.exports = { countUnreadMessages }
