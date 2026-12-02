const moment = require('moment-timezone')
const { HttpsError } = require('firebase-functions/v2/https')
const { normalizeDayRateTimeLogConfig } = require('../shared/dayRateTimeLogCalculation')
const { isProjectMemberData } = require('../shared/privacyAccess')

const ACTIONS = new Set(['catchUp', 'markWorked', 'reset'])

/**
 * Binds `reconcileDayRateDaysSecondGen` to the signed-in member (security.md): the acting user is
 * `request.auth.uid` and only their own days are touched; the project must list them in
 * `projects/{pid}.userIds` and have day-rate logging on in its stored settings.
 *
 * `markWorked` names the day the user picked as `YYYY-MM-DD`, the calendar day they saw, not a
 * timestamp, so a browser timezone that differs from the stored one cannot shift it.
 */
async function resolveDayRateRequest(db, request) {
    const userId = request?.auth?.uid
    if (!userId) throw new HttpsError('unauthenticated', 'Sign in to update day-rate days')

    const data = request.data || {}
    const action = typeof data.action === 'string' ? data.action : ''
    if (!ACTIONS.has(action)) throw new HttpsError('invalid-argument', 'Unknown day-rate action')
    const projectId = typeof data.projectId === 'string' ? data.projectId.trim() : ''
    if (!projectId || projectId.includes('/')) throw new HttpsError('invalid-argument', 'projectId is required')

    const projectSnapshot = await db.doc(`projects/${projectId}`).get()
    const project = projectSnapshot.exists ? projectSnapshot.data() : null
    if (!project || !isProjectMemberData(project, userId)) {
        throw new HttpsError('permission-denied', 'No access to project')
    }
    if (!normalizeDayRateTimeLogConfig(project.dayRateTimeLog).enabled) {
        throw new HttpsError('failed-precondition', 'Day-rate logging is off for this project')
    }

    let dateKey = null
    if (action === 'markWorked') {
        const day = moment.utc(typeof data.day === 'string' ? data.day : '', 'YYYY-MM-DD', true)
        if (!day.isValid()) throw new HttpsError('invalid-argument', 'day must be YYYY-MM-DD')
        dateKey = day.format('DDMMYYYY')
    }

    return { userId, projectId, action, dateKey }
}

module.exports = { resolveDayRateRequest }
