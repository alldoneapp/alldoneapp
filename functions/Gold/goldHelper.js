const admin = require('firebase-admin')

const { logEvent } = require('../GAnalytics/GAnalytics')
const { PLAN_STATUS_FREE, PLAN_STATUS_PREMIUM } = require('../Payment/premiumHelper')
const { applyGoldChange, applyGoldChangeInTransaction, getGoldChangeClaim } = require('./goldTransactions')
const {
    getUsersByPremiumStatus,
    getLastActiveUsers,
    getUsersThatEarnedSomeGoldToday,
} = require('../Users/usersFirestore')
const { inProductionEnvironment } = require('../Utils/HelperFunctionsCloud')
const { FieldValue } = require('firebase-admin/firestore')

function logGoldAnalytics(userId, eventName, amount, source, context = {}, options = undefined) {
    return logEvent(
        userId,
        eventName,
        {
            amount,
            userId,
            source,
            ...context,
        },
        options
    )
}

function getProjectIdsFromUserData(userData = {}) {
    const projectIds = new Set()

    ;['projectIds', 'guideProjectIds', 'templateProjectIds', 'archivedProjectIds'].forEach(key => {
        const ids = userData?.[key]
        if (!Array.isArray(ids)) return

        ids.forEach(id => {
            if (typeof id === 'string' && id.trim()) projectIds.add(id.trim())
        })
    })

    return projectIds
}

const addMonthlyPrmiumGoldToUsers = async () => {
    const users = await getUsersByPremiumStatus(PLAN_STATUS_PREMIUM, false)

    const promises = []
    users.forEach(user => {
        promises.push(addMonthlyGoldToUser(user, true))
    })
    await Promise.all(promises)
}

const addMonthlyGoldToFreeUsers = async () => {
    const users = await getUsersByPremiumStatus(PLAN_STATUS_FREE, false)

    let promises = []
    for (let i = 0; i < users.length; i++) {
        if (promises.length > 500) {
            await Promise.all(promises)
            promises = []
        }
        const user = users[i]
        promises.push(addMonthlyGoldToUser(user, false))
    }
    await Promise.all(promises)
}

const addMonthlyGoldToAllUsers = async () => {
    const maxAmountOfUser = 150
    const users = await getLastActiveUsers(maxAmountOfUser)

    let promises = []
    for (let i = 0; i < users.length; i++) {
        if (promises.length > 500) {
            await Promise.all(promises)
            promises = []
        }
        const user = users[i]
        promises.push(addMonthlyGoldToUser(user, user.premium ? user.premium.status === PLAN_STATUS_PREMIUM : false))
    }
    await Promise.all(promises)
}

const addMonthlyGoldToUser = async (user, premiumUser) => {
    const { email: userEmail, displayName, photoURL, notificationEmail, receiveEmails } = user
    const email = notificationEmail ? notificationEmail : userEmail

    const PREMIUM_GOLD_AMOUNT = premiumUser ? 1000 : 100
    const source = 'monthly_gold'

    const promises = []
    promises.push(
        applyGoldChange({
            userId: user.uid,
            delta: PREMIUM_GOLD_AMOUNT,
            direction: 'earn',
            source,
        })
    )
    promises.push(logGoldAnalytics(user.uid, 'earn_gold', PREMIUM_GOLD_AMOUNT, source))

    if (receiveEmails && email && email !== 'alldoneapp@exdream.com') {
        const moment = require('moment')
        const SendInBlueManager = require('../SendInBlueManager')
        const mailData = {
            userEmail: email,
            userName: displayName.split(' ')[0],
            userPhotoURL: photoURL,
            date: moment().format('DD.MM.YYYY HH:mm'),
        }

        if (inProductionEnvironment())
            promises.push(
                premiumUser
                    ? SendInBlueManager.sendMonthlyPremiumGoldNotification(mailData)
                    : SendInBlueManager.sendMonthlyFreeGoldNotification(mailData)
            )
    }

    await Promise.all(promises)
}

const EARN_SOURCES = ['task_completion', 'guide_comment']

const earnGold = async (projectId, userId, gold, slimDate, timestamp, dayDate, context = {}) => {
    const userRef = admin.firestore().doc(`users/${userId}`)
    const statisticsRef = admin.firestore().doc(`statistics/${projectId}/${userId}/${slimDate}`)
    const rewardKey = typeof context.rewardKey === 'string' && context.rewardKey.trim() ? context.rewardKey.trim() : ''
    const rewardRef = rewardKey ? userRef.collection('goldRewardClaims').doc(rewardKey) : null
    // Rewards are granted by the server (Gold/serverGoldRewards.js); a comment reward books under its
    // own source so the Gold history and goldStats can tell it from a task.
    const source = EARN_SOURCES.includes(context.source) ? context.source : 'task_completion'
    let result = { success: false, message: 'User not found' }

    console.log('[gold][server] earnGold requested', {
        projectId,
        userId,
        requestedGold: Number(gold) || 0,
        slimDate,
        timestamp,
        dayDate,
        rewardKey,
        objectId: context.objectId || '',
        objectType: context.objectType || '',
    })

    await admin.firestore().runTransaction(async transaction => {
        const userDoc = await transaction.get(userRef)

        if (!userDoc.exists) {
            console.warn('[gold][server] earnGold aborted because user was not found', {
                projectId,
                userId,
                rewardKey,
            })
            result = { success: false, message: 'User not found' }
            return
        }

        const userData = userDoc.data() || {}
        const accessibleProjectIds = getProjectIdsFromUserData(userData)

        console.log('[gold][server] Loaded user gold state', {
            projectId,
            userId,
            currentGold: Number(userData.gold) || 0,
            dailyGold: Number(userData.dailyGold) || 0,
            rewardKey,
            projectAccessCount: accessibleProjectIds.size,
        })

        if (projectId && accessibleProjectIds.size > 0 && !accessibleProjectIds.has(projectId)) {
            console.warn('[gold][server] earnGold aborted because user has no access to project', {
                projectId,
                userId,
                rewardKey,
            })
            result = {
                success: false,
                message: 'User has no access to project',
                currentGold: Number(userData.gold) || 0,
            }
            return
        }

        if (rewardRef) {
            const rewardDoc = await transaction.get(rewardRef)
            if (rewardDoc.exists) {
                console.log('[gold][server] Duplicate reward key detected, returning previous result', {
                    projectId,
                    userId,
                    rewardKey,
                    previousAmount: rewardDoc.data()?.amount || 0,
                    previousStatus: rewardDoc.data()?.status || '',
                })
                result = { success: true, alreadyProcessed: true, amount: rewardDoc.data()?.amount || 0 }
                return
            }
        }

        const dailyGold = Number(userData.dailyGold) || 0
        const goldToIncrease = Math.min(Number(gold) || 0, dailyGold)

        console.log('[gold][server] Computed earnGold amount', {
            projectId,
            userId,
            rewardKey,
            requestedGold: Number(gold) || 0,
            dailyGold,
            goldToIncrease,
        })

        if (goldToIncrease <= 0) {
            if (rewardRef) {
                transaction.set(rewardRef, {
                    amount: 0,
                    projectId,
                    objectId: context.objectId || '',
                    objectType: context.objectType || '',
                    status: 'skipped_no_daily_gold',
                    timestamp,
                    createdAt: FieldValue.serverTimestamp(),
                })
            }
            console.log('[gold][server] earnGold skipped because no daily gold remained', {
                projectId,
                userId,
                rewardKey,
                currentGold: Number(userData.gold) || 0,
            })
            result = { success: false, message: 'No daily gold left', currentGold: Number(userData.gold) || 0 }
            return
        }

        result = applyGoldChangeInTransaction({
            transaction,
            userRef,
            userData,
            delta: goldToIncrease,
            direction: 'earn',
            source,
            context: {
                projectId,
                objectId: context.objectId || '',
                objectType: context.objectType || '',
            },
            additionalUserFields: { dailyGold: dailyGold - goldToIncrease },
        })

        if (!result.success) {
            console.warn('[gold][server] applyGoldChangeInTransaction failed', {
                projectId,
                userId,
                rewardKey,
                message: result.message || '',
                currentGold: result.currentGold,
            })
            return
        }

        if (rewardRef) {
            transaction.set(rewardRef, {
                amount: goldToIncrease,
                entryId: result.entryId,
                projectId,
                objectId: context.objectId || '',
                objectType: context.objectType || '',
                status: 'processed',
                timestamp,
                createdAt: FieldValue.serverTimestamp(),
            })
        }

        console.log('[gold][server] Applied task reward transaction', {
            projectId,
            userId,
            rewardKey,
            amount: goldToIncrease,
            previousBalance: result.previousBalance,
            newBalance: result.newBalance,
            remainingDailyGold: dailyGold - goldToIncrease,
            entryId: result.entryId,
        })

        transaction.set(
            statisticsRef,
            {
                gold: FieldValue.increment(goldToIncrease),
                timestamp,
                day: dayDate,
            },
            { merge: true }
        )
    })

    if (result.success && !result.alreadyProcessed && result.amount > 0) {
        console.log('[gold][server] Logging analytics for successful task reward', {
            projectId,
            userId,
            rewardKey,
            amount: result.amount,
        })
        await logGoldAnalytics(userId, 'earn_gold', result.amount, source, { projectId })
    }

    console.log('[gold][server] earnGold completed', {
        projectId,
        userId,
        rewardKey,
        success: !!result.success,
        alreadyProcessed: !!result.alreadyProcessed,
        amount: result.amount || 0,
        message: result.message || '',
        currentGold: result.currentGold,
        newBalance: result.newBalance,
    })

    return result
}

const resetDailyGoldLimit = async () => {
    const DAILY_GOLD_LIMIT = 100
    const userDocs = await getUsersThatEarnedSomeGoldToday(true)

    // Use BulkWriter so the reset reliably completes at scale (thousands of users):
    // it auto-batches, rate-limits and retries, and close() awaits every write.
    // The previous per-user Promise.all could exceed limits / be cut off mid-run.
    const bulkWriter = admin.firestore().bulkWriter()
    let failed = 0
    bulkWriter.onWriteError(error => {
        // Retry transient failures a few times; give up (and log) after that so one
        // bad doc can't block the whole reset.
        if (error.failedAttempts < 5) return true
        failed++
        console.error('[gold] resetDailyGoldLimit failed to reset a user', {
            userId: error.documentRef.id,
            code: error.code,
        })
        return false
    })

    userDocs.forEach(doc => {
        bulkWriter.update(doc.ref, { dailyGold: DAILY_GOLD_LIMIT })
    })
    await bulkWriter.close()

    const usersReset = userDocs.length - failed
    console.log('[gold] resetDailyGoldLimit completed', { candidates: userDocs.length, usersReset, failed })
    return { usersReset, failed }
}

const deductGold = async (userId, gold, context = {}) => {
    const source = context.source || 'unknown_spend'
    const result = await applyGoldChange({
        userId,
        delta: -gold,
        direction: 'spend',
        source,
        context,
        requireSufficientBalance: true,
        // Forwarded exactly as `refundGold` already does. A spend site that can be replayed — a
        // retried Cloud Function, an at-least-once redelivery — has no other way to be idempotent,
        // and without it the only options are "charge twice" or "hand-roll a second claim store".
        // Callers that pass nothing behave exactly as before: no key, no claim, no change.
        idempotencyKey: context.idempotencyKey,
    })

    if (result.success && !result.alreadyProcessed) {
        await logGoldAnalytics(userId, 'spend_gold', result.amount, source, context)
    }

    return result
}

// Settles work that has ALREADY been done (an assistant answer, a dictation). deductGold is
// all-or-nothing, so a settlement larger than the balance used to charge nothing at all, and the
// assistant path also capped the cost at the balance read when the run STARTED (security audit
// 2026-11). The interim fix took whatever was left and wrote the rest off, so a long run started on
// 1 Gold still cost 1 Gold.
//
// Since AT-2978 (security decision 3) the full cost is always charged and the balance may go below
// 0. Every paid entry point refuses to start while the balance is 0 or less, so a negative balance
// blocks the next run until the user tops up (the monthly Gold or a purchase pays the debt off
// first). A run is never cut off half-way.
const settleUsageGold = async (userId, cost, context = {}) => {
    const source = context.source || 'unknown_spend'
    const requested = Math.round(Number(cost))
    if (!Number.isFinite(requested) || requested <= 0) {
        return { success: true, amount: 0, nothingToCharge: true }
    }

    const userRef = admin.firestore().doc(`users/${userId}`)
    let result = { success: false, message: 'User not found', amount: 0 }
    let settledUserData = null

    await admin.firestore().runTransaction(async transaction => {
        const userDoc = await transaction.get(userRef)
        if (!userDoc.exists) {
            result = { success: false, message: 'User not found', amount: 0 }
            return
        }
        settledUserData = userDoc.data() || {}
        result = applyGoldChangeInTransaction({
            transaction,
            userRef,
            userData: settledUserData,
            delta: -requested,
            direction: 'spend',
            source,
            context,
            allowNegativeBalance: true,
        })
    })

    if (result.success) {
        // Reuse the userData just read by the transaction (saves an extra Firestore read) and keep
        // the analytics HTTP timeout short so GA4 latency never stalls user-facing responses.
        await logGoldAnalytics(userId, 'spend_gold', result.amount, source, context, {
            userData: settledUserData,
            timeoutMs: 1000,
        })
        if (result.newBalance < 0) {
            console.warn('[gold] Usage settled into a negative balance', {
                userId,
                source,
                charged: result.amount,
                newBalance: result.newBalance,
                projectId: context.projectId || '',
                objectId: context.objectId || '',
            })
        }
    }

    return result
}

const refundGold = async (userId, gold, context = {}) => {
    console.log('refundGold: starting refund', { userId, gold, source: context.source || 'manual_refund' })

    const source = context.source || 'manual_refund'
    const result = await applyGoldChange({
        userId,
        delta: gold,
        direction: 'refund',
        source,
        context,
        idempotencyKey: context.idempotencyKey,
    })

    if (result.success && !result.alreadyProcessed) {
        await logGoldAnalytics(userId, 'refund_gold', result.amount, source, context)
    }

    return result
}

// refundGoldSecondGen is callable by any signed-in client, and it used to credit whatever amount it
// was sent: every account could mint Gold. A client refund now names the source it spent under,
// and gives back part or all of one of the user's own recent spends of that source, never more in
// total than was spent. The ledger entries it matches are server-written (clients cannot write
// goldTransactions), so a spend cannot be forged to refund against. Server code that refunds its
// own charges (VM runs, calls) keeps using refundGold.
const REFUNDABLE_CLIENT_SPENDS = {
    // IframeModal REFUND_GOLD: an embedded alldone.team tool charged and then failed.
    iframe_refund: 'iframe_deduction',
    // refundGoldForGoalUnlock: a goal unlock whose write failed after the charge.
    goal_unlock: 'goal_unlock',
}
const CLIENT_REFUND_WINDOW_MS = 24 * 60 * 60 * 1000
const CLIENT_REFUND_CANDIDATE_LIMIT = 200

const refundClientSpend = async (userId, gold, context = {}, { now = Date.now() } = {}) => {
    const amount = Number(gold)
    if (!Number.isInteger(amount) || amount <= 0) {
        return { success: false, message: 'Invalid gold amount' }
    }

    const source = typeof context.source === 'string' ? context.source.trim() : ''
    const spendSource = REFUNDABLE_CLIENT_SPENDS[source]
    if (!spendSource) {
        return { success: false, message: 'This charge cannot be refunded' }
    }

    const db = admin.firestore()
    const userRef = db.doc(`users/${userId}`)
    const recent = await userRef
        .collection('goldTransactions')
        .where('createdAt', '>=', new Date(now - CLIENT_REFUND_WINDOW_MS))
        .orderBy('createdAt', 'desc')
        .limit(CLIENT_REFUND_CANDIDATE_LIMIT)
        .get()

    const refundable = entry =>
        entry.direction === 'spend' &&
        entry.source === spendSource &&
        (Number(entry.amount) || 0) - (Number(entry.refundedAmount) || 0) >= amount &&
        (!context.objectId || !entry.objectId || entry.objectId === context.objectId)

    // The newest matching spend: the query is ordered newest first.
    const candidate = recent.docs.find(doc => refundable(doc.data() || {}))

    if (!candidate) {
        return { success: false, message: 'No matching charge to refund' }
    }

    let result = { success: false, message: 'No matching charge to refund' }
    await db.runTransaction(async transaction => {
        const [userDoc, spendDoc] = await Promise.all([transaction.get(userRef), transaction.get(candidate.ref)])
        if (!userDoc.exists) {
            result = { success: false, message: 'User not found' }
            return
        }
        // Re-checked inside the transaction: two refunds racing for the same spend must not
        // both succeed.
        const spend = spendDoc.exists ? spendDoc.data() || {} : {}
        if (!refundable(spend)) {
            result = { success: false, message: 'No matching charge to refund' }
            return
        }

        result = applyGoldChangeInTransaction({
            transaction,
            userRef,
            userData: userDoc.data() || {},
            delta: amount,
            direction: 'refund',
            source,
            context: { ...context, refundOf: candidate.id },
        })
        if (result.success) {
            transaction.update(candidate.ref, { refundedAmount: (Number(spend.refundedAmount) || 0) + amount })
        }
    })

    if (result.success) {
        await logGoldAnalytics(userId, 'refund_gold', result.amount, source, context)
    }

    return result
}

const adjustGold = async (userId, delta, context = {}) => {
    const source = context.source || 'admin_adjustment'
    const result = await applyGoldChange({
        userId,
        delta,
        direction: 'adjustment',
        source,
        context,
        requireSufficientBalance: delta < 0,
    })

    if (result.success) {
        // Pass the signed delta (not result.amount, which is absolute) so a
        // negative admin adjustment is reported as a negative value and the
        // adjust_virtual_currency total sums to the net adjustment.
        await logGoldAnalytics(userId, 'adjust_gold', Number(delta), source, context)
    }

    return result
}

module.exports = {
    addMonthlyGoldToUser,
    addMonthlyGoldToAllUsers,
    adjustGold,
    applyGoldChange,
    applyGoldChangeInTransaction,
    earnGold,
    resetDailyGoldLimit,
    deductGold,
    settleUsageGold,
    refundGold,
    refundClientSpend,
    getGoldChangeClaim,
}
