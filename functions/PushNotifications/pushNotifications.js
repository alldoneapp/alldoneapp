const admin = require('firebase-admin')
const { uniq } = require('lodash')

const { getUserData } = require('../Users/usersFirestore')
const {
    getChatPushNotifications,
    removeChatPushNotifications,
    removeSingleChatNotification,
} = require('../Chats/chatsFirestoreCloud')
const TwilioWhatsAppService = require('../Services/TwilioWhatsAppService')
const { ALERT_NOTIFICATION_TYPE } = require('../Tasks/reminderChannels')
const { MCP_CHANNEL } = require('../shared/mcpActor')
const { loadLinkTitles, renderPlainText } = require('../shared/plainText')
const { getBaseUrl } = require('../Utils/HelperFunctionsCloud')
const { sendDevicePush } = require('./devicePush')

// The notifications here carry comments and updates to WhatsApp. On phones and in browsers these come from the
// red counters (redPushQueue.js, PT-5882); only a task reminder is sent to the devices from here.

// A delivered WhatsApp message marks its comment as read, and the push for the same comment must come first.
const WHATSAPP_DELAY_MS = 30 * 1000
const MAX_NAME_LENGTH = 120

const getUsersMap = async userIds => {
    const promises = []
    userIds.forEach(userId => {
        promises.push(getUserData(userId))
    })
    const users = await Promise.all(promises)

    const usersMap = {}
    users.forEach(user => {
        if (user) usersMap[user.uid] = user
    })
    return usersMap
}

const getUsersMapToNotify = async notifications => {
    let allUserIds = []
    notifications.forEach(notification => {
        const { userIds } = notification
        allUserIds.push(...userIds)
    })
    allUserIds = uniq(allUserIds)

    return await getUsersMap(allUserIds)
}

const parsePushBody = body => {
    try {
        const lines = String(body || '').split('\n')
        const projectName = (lines[0] || '').trim()
        const objectName = (lines[1] || '').replace(/^\s*[✔•\-]*\s*/, '').trim()
        const third = (lines[2] || '').trim()
        const updateText = third.includes(':') ? third.split(':').slice(1).join(':').trim() : third
        return { projectName, objectName, updateText }
    } catch (_) {
        return { projectName: '', objectName: '', updateText: String(body || '') }
    }
}

const getSafe = (val, fallback) => (val && typeof val === 'string' ? val : fallback)

const sendReminder = async (notification, usersMap) => {
    const { projectName, objectName, updateText } = parsePushBody(notification.body)
    const { userIds, projectId, chatId, link } = notification
    await Promise.all(
        userIds.map(async userId => {
            const links = await loadLinkTitles(admin.firestore(), userId, [objectName], getBaseUrl())
            const name = renderPlainText(objectName, { links, maxLength: MAX_NAME_LENGTH }).text
            await sendDevicePush(usersMap[userId], {
                title: projectName || name,
                subtitle: projectName ? name : '',
                body: updateText,
                link,
                threadId: `${projectId}/${chatId}`,
            })
        })
    )
}

const sendWhatsAppForNotifications = async (notifications, usersMap) => {
    const whatsappService = new TwilioWhatsAppService()

    const tasks = []
    notifications.forEach(notification => {
        const { userIds, body, link, chatId, projectId } = notification

        // Task alerts own their WhatsApp delivery end-to-end: checkAndTriggerTaskAlerts
        // enqueues a `whatsAppNotifications` doc with the real project/object names, while
        // the push doc it writes alongside is for FCM only. Without this guard the same
        // reminder goes out over WhatsApp twice (AT-2211).
        if (notification.type === ALERT_NOTIFICATION_TYPE) return
        const { projectName: parsedProjectName, objectName: parsedObjectName, updateText } = parsePushBody(body)
        const commentId = notification.id

        // Something the user's MCP client did is news to the user, so the initiator is not skipped.
        const initiatorId = notification.initiatorVia === MCP_CHANNEL ? null : notification.initiatorId || null

        userIds.forEach(userId => {
            const user = usersMap[userId]
            if (user && user.receiveWhatsApp && user.phone && userId !== initiatorId) {
                tasks.push(
                    (async () => {
                        try {
                            let projectName = getSafe(parsedProjectName, '')
                            let objectName = getSafe(parsedObjectName, '')

                            if (!projectName || !objectName) {
                                try {
                                    const projDoc = await admin.firestore().doc(`projects/${projectId}`).get()
                                    if (!projectName) projectName = projDoc.data()?.name || 'Project'
                                } catch (_) {}
                                try {
                                    const chatDoc = await admin
                                        .firestore()
                                        .doc(`chatObjects/${projectId}/chats/${chatId}`)
                                        .get()
                                    if (!objectName) objectName = chatDoc.data()?.title || 'Item'
                                } catch (_) {}
                            }

                            await whatsappService.sendNotificationWithTemplate(
                                user.phone,
                                user.uid,
                                projectName,
                                objectName,
                                updateText,
                                link
                            )

                            await removeSingleChatNotification(projectId, user.uid, commentId)
                        } catch (e) {
                            console.error('WhatsApp send failed for user', {
                                userId,
                                error: e.message,
                            })
                        }
                    })()
                )
            }
        })
    })

    await Promise.all(tasks)
}

const processPushNotifications = async notifications => {
    const notificationsToProcess = notifications.filter(notification => notification.userIds.length > 0)
    const usersMap = await getUsersMapToNotify(notificationsToProcess)
    await Promise.all([
        ...notificationsToProcess
            .filter(({ type }) => type === ALERT_NOTIFICATION_TYPE)
            .map(notification => sendReminder(notification, usersMap)),
        sendWhatsAppForNotifications(notificationsToProcess, usersMap),
    ])
}

const processChatPushNotifications = async () => {
    const now = Date.now()
    const notifications = (await getChatPushNotifications()).filter(({ type, messageTimestamp }) => {
        const age = now - messageTimestamp
        return type === ALERT_NOTIFICATION_TYPE || !(age >= 0 && age < WHATSAPP_DELAY_MS)
    })
    const promises = []
    promises.push(processPushNotifications(notifications))
    promises.push(removeChatPushNotifications(notifications))
    await Promise.all(promises)
}

module.exports = { processPushNotifications, processChatPushNotifications }
