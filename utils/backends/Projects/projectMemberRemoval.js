import v4 from 'uuid/v4'

import { runHttpsCallableFunction } from '../firestore'

// AT-3189 follow-up: removing a project member ("Remove from project", "Leave project"), with or
// without the explicit content deletion, is the server operation removeProjectMemberSecondGen
// (functions/Projects/projectMemberRemoval.js). The browser no longer writes any of it; it starts
// the operation and follows it until the server reports `completed` or `failed`.
//
// Outcomes this module reports (`state`):
// - `completed`: every cleanup step finished on the server. Only this is success.
// - `failed`: the server says the operation failed, or refused it (`reason`). `retryable` failures
//   are retried with the same operationId, which resumes the same operation.
// - `pending`: the call timed out or the connection dropped after it may have reached the server,
//   or the operation is still running. Not a failure: the server keeps going (and resumes crashed
//   attempts on its own), and the caller keeps polling.

export const MEMBER_REMOVAL_STATES = {
    COMPLETED: 'completed',
    FAILED: 'failed',
    PENDING: 'pending',
}

// Only the member themselves or the project's creator may delete a removed member's content. The
// server checks the same (canDeleteMemberContent in functions/Users/memberRemovalRequest.js).
export function canDeleteMemberContent(project, actorId, removedUserId) {
    if (!project || !actorId || !removedUserId) return false
    return actorId === removedUserId || (!!project.creatorId && actorId === project.creatorId)
}

export const createMemberRemovalOperationId = () => v4()

const START_TIMEOUT_MS = 60 * 1000
const STATUS_TIMEOUT_MS = 20 * 1000
const POLL_INTERVALS_MS = [1500, 2000, 3000, 5000]
// After this long the dialog says the server is still finishing and lets the user close it.
export const MEMBER_REMOVAL_SLOW_AFTER_MS = 20 * 1000

// Errors after which the request may or may not have reached the server.
const AMBIGUOUS_CODES = ['deadline-exceeded', 'unavailable', 'internal', 'unknown', 'aborted', 'cancelled']

const errorCode = error => String(error?.code || '').replace(/^functions\//, '')
const errorReason = error => error?.details?.reason || null

export function startProjectMemberRemoval({ projectId, userId, deleteContent, operationId }) {
    return runHttpsCallableFunction(
        'removeProjectMemberSecondGen',
        // The second, irreversible step of the dialog is what sends deleteContent: true.
        {
            projectId,
            userId,
            operationId,
            deleteContent: deleteContent === true,
            confirmDeletion: deleteContent === true,
        },
        { timeout: START_TIMEOUT_MS }
    )
}

export function getProjectMemberRemovalStatus(operationId) {
    return runHttpsCallableFunction(
        'getProjectMemberRemovalStatusSecondGen',
        { operationId },
        { timeout: STATUS_TIMEOUT_MS }
    )
}

function outcomeFromView(view) {
    if (view?.status === 'completed') return { state: MEMBER_REMOVAL_STATES.COMPLETED, view }
    if (view?.status === 'failed') {
        return {
            state: MEMBER_REMOVAL_STATES.FAILED,
            reason: view.error?.reason || 'cleanup_failed',
            retryable: view.retryable !== false,
            membershipRemoved: true,
            view,
        }
    }
    return { state: MEMBER_REMOVAL_STATES.PENDING, view }
}

// `sent`: whether the request may have reached the server.
function outcomeFromError(error, { sent }) {
    const code = errorCode(error)
    if (code === 'offline' && !sent) {
        return { state: MEMBER_REMOVAL_STATES.FAILED, reason: 'offline', retryable: true }
    }
    if (code === 'offline' || AMBIGUOUS_CODES.includes(code) || !code) {
        return { state: MEMBER_REMOVAL_STATES.PENDING, ambiguous: true, error }
    }
    return {
        state: MEMBER_REMOVAL_STATES.FAILED,
        reason: errorReason(error) || code,
        // The server refused the request itself (rights, already removed, ...); repeating it
        // changes nothing.
        retryable: false,
        error,
    }
}

const defaultSleep = (ms, signal) =>
    new Promise(resolve => {
        const timer = setTimeout(resolve, ms)
        signal?.addEventListener?.('abort', () => {
            clearTimeout(timer)
            resolve()
        })
    })

// A start call that keeps failing without any operation being found is a real failure, not "pending".
const MAX_UNCONFIRMED_STARTS = 3

/**
 * Starts (or resumes) the removal and follows it until it is completed or failed, or `signal`
 * aborts (dialog closed: the server carries on). `onUpdate` receives every intermediate outcome.
 */
export async function runProjectMemberRemoval(
    { projectId, userId, deleteContent = false, operationId },
    {
        start = startProjectMemberRemoval,
        getStatus = getProjectMemberRemovalStatus,
        onUpdate = () => {},
        sleep = defaultSleep,
        signal,
    } = {}
) {
    const params = { projectId, userId, deleteContent: deleteContent === true, operationId }
    let unconfirmedStarts = 0
    const callStart = async sent => {
        try {
            return outcomeFromView(await start(params))
        } catch (error) {
            const outcome = outcomeFromError(error, { sent })
            if (outcome.ambiguous && errorCode(error) !== 'offline') unconfirmedStarts += 1
            return outcome
        }
    }

    let outcome = await callStart(false)
    let poll = 0
    // A call that may not have arrived is repeated with the same operationId: the server either
    // reports the operation that call created or starts it now, never a second one.
    let restart = !!outcome.ambiguous
    while (outcome.state === MEMBER_REMOVAL_STATES.PENDING && !signal?.aborted) {
        if (unconfirmedStarts >= MAX_UNCONFIRMED_STARTS) {
            return { state: MEMBER_REMOVAL_STATES.FAILED, reason: 'server_error', retryable: true }
        }
        onUpdate(outcome)
        await sleep(POLL_INTERVALS_MS[Math.min(poll, POLL_INTERVALS_MS.length - 1)], signal)
        poll += 1
        if (signal?.aborted) break
        if (restart) {
            outcome = await callStart(true)
            restart = !!outcome.ambiguous
            continue
        }
        try {
            const view = await getStatus(operationId)
            // The worker of a running operation died; calling start again resumes it.
            restart = !!view?.stalled
            outcome = outcomeFromView(view)
        } catch (error) {
            if (errorReason(error) === 'operation_not_found' || errorCode(error) === 'not-found') {
                // The operation does not exist (yet): the first call never arrived. Start it.
                restart = true
                outcome = { state: MEMBER_REMOVAL_STATES.PENDING, ambiguous: true }
            } else {
                outcome = outcomeFromError(error, { sent: true })
            }
        }
    }
    return outcome
}
