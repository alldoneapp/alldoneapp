import { useEffect, useRef, useState } from 'react'
import { translate } from '../../i18n/TranslationService'
import { isAwaitingVmInteraction } from '../ChatsView/ChatDV/EditorView/messageLoadingState'
import { getAnnaActivityObject } from './annaActivityGroups'
import { annaActivityPreview } from './annaActivityText'

// AT-3382: what a VM is doing right now, for the activity card about its message.
//
// A VM run has ONE comment in its chat, rewritten in place: working, "needs your input", working
// again, result (functions/Assistant/vmJobRunner.js, writeStatusComment). A card saves its preview
// once, so a card made from the question kept saying "Claude needs your input" after the answer. The
// truth is the comment's structured `assistantRun`, the same field that draws the answer form in the
// chat, so a card follows it until the run has settled. Never derive the state from the comment's
// wording, nor from the unread notification (reading the chat clears that; the VM still waits).

// Saved with a card's content as `vmRun`: '' (not a VM's comment), 'live', or 'settled'.
export const VM_RUN_LIVE = 'live'
export const VM_RUN_SETTLED = 'settled'

const SETTLED_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'incomplete', 'expired'])

export const getVmRunMarker = assistantRun => {
    if (assistantRun?.kind !== 'vm_job') return ''
    return SETTLED_STATUSES.has(assistantRun.status) ? VM_RUN_SETTLED : VM_RUN_LIVE
}

// `interaction.provider` is the agent that asks (VALID_VM_AGENTS); product names are not translated.
const AGENT_NAMES = { claude: 'Claude', codex: 'Codex' }
const getAgentName = provider => AGENT_NAMES[provider] || translate('Anna activity vm agent')

// The three things a VM can wait for (VALID_VM_INTERACTION_KINDS), each with its own words.
const WAIT_LABELS = {
    clarification: { status: 'Anna activity vm waits for answer', action: 'Anna activity vm answer' },
    plan_review: { status: 'Anna activity vm waits for plan review', action: 'Anna activity vm review plan' },
    tool_approval: { status: 'Anna activity vm waits for approval', action: 'Anna activity vm review approval' },
}

// What is asked, as the VM wrote it. An approval names the operation and the reason, never the command.
function getWaitDetail(interaction) {
    if (interaction.kind === 'plan_review') return { text: annaActivityPreview(interaction.plan) }
    if (interaction.kind === 'tool_approval')
        return {
            text: [annaActivityPreview(interaction.toolName, 120), annaActivityPreview(interaction.reason)]
                .filter(Boolean)
                .join(': '),
        }
    const questions = (Array.isArray(interaction.questions) ? interaction.questions : [])
        .map(question => annaActivityPreview(question?.question || question?.header))
        .filter(Boolean)
    return { text: questions[0] || '', more: Math.max(0, questions.length - 1) }
}

/**
 * The state of the VM run a comment belongs to.
 * - 'waiting': blocked on this user (`wait` holds the interaction)
 * - 'waiting_other': blocked on the person who started it; only they can answer
 * - 'expired': the question ran out and the server has not settled the run yet
 * - 'running' | 'stopping'
 * - 'settled': the comment holds the outcome (`preview`)
 * - 'gone': the comment was deleted
 */
export function readVmRunState(comment, userId) {
    if (!comment) return { state: 'gone' }
    const run = comment.assistantRun
    if (getVmRunMarker(run) !== VM_RUN_LIVE)
        return { state: 'settled', preview: annaActivityPreview(comment.previewText || comment.commentText) }
    if (run.status === 'cancel_requested') return { state: 'stopping' }
    // An interaction can outlive its answer (merged writes), so the status decides, not its presence.
    if (!isAwaitingVmInteraction(run) || !run.interaction?.requestId) return { state: 'running' }
    const { interaction } = run
    return {
        state: run.requestUserId === userId ? 'waiting' : 'waiting_other',
        wait: {
            kind: WAIT_LABELS[interaction.kind] ? interaction.kind : 'clarification',
            provider: interaction.provider || '',
            expiresAt: Number(interaction.expiresAt) || 0,
            ...getWaitDetail(interaction),
        },
    }
}

const isWaiting = run => run?.state === 'waiting' || run?.state === 'waiting_other'

/** The run as it is at `now`: an expired question no longer asks for anything. */
export const getCurrentVmRun = (run, now = Date.now()) =>
    isWaiting(run) && run.wait.expiresAt && run.wait.expiresAt <= now ? { state: 'expired' } : run

/** The words of a card's waiting box, or null when nothing waits for this user. */
export function getVmWaitText(run) {
    if (run?.state !== 'waiting') return null
    const labels = WAIT_LABELS[run.wait.kind]
    return {
        kind: run.wait.kind,
        status: translate(labels.status, { agent: getAgentName(run.wait.provider) }),
        action: translate(labels.action),
        detail: run.wait.text,
        more: run.wait.more ? translate('Anna activity vm more questions', { count: run.wait.more }) : '',
    }
}

/** The preview of a card whose VM is not waiting for this user; undefined keeps the saved one. */
export function getVmRunPreview(run) {
    switch (run?.state) {
        case 'running':
            return translate('Anna activity vm continues')
        case 'stopping':
            return translate('vm_workspace_stopping')
        case 'waiting_other':
            return translate('Anna activity vm waits for someone', { agent: getAgentName(run.wait.provider) })
        case 'settled':
            return run.preview
        case 'expired':
        case 'gone':
            return ''
        default:
            return undefined
    }
}

// setTimeout fires at once beyond 2^31 ms; a VM question expires after 24 hours.
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/**
 * Follows the VM runs of a card's notices, by notice id. Only a card whose run is not known to be
 * settled listens, so a chat full of old cards opens no listener. While a VM works it rewrites its
 * comment every few seconds; the card renders again only when what it shows changed.
 */
export function useAnnaActivityVmRuns(notices, contents, { userId, enabled }) {
    const [runs, setRuns] = useState({})
    const [, setTick] = useState(0)
    const signatures = useRef({})
    const paths = notices
        .map((notice, index) => {
            const object = getAnnaActivityObject({ ...notice, content: contents[index] })
            if (notice.kind !== 'chat' || notice.userId !== userId || contents[index]?.vmRun !== VM_RUN_LIVE) return ''
            if (!object?.objectType) return ''
            const commentId = notice.id.split('/')[3]
            const path = `chatComments/${object.projectId}/${object.objectType}/${object.objectId}/comments/${commentId}`
            return `${notice.id}\n${path}`
        })
        .filter(Boolean)
    const pathsKey = paths.join('\n\n')

    useEffect(() => {
        if (!enabled || !pathsKey) return
        let active = true
        // Loaded on first use, like annaActivitySync: light suites mount cards without Firestore.
        const { getDb } = require('../../utils/backends/firestore')
        const stops = pathsKey.split('\n\n').map(entry => {
            const [noticeId, path] = entry.split('\n')
            const key = `${userId}/${noticeId}`
            return getDb()
                .doc(path)
                .onSnapshot(
                    snapshot => {
                        if (!active) return
                        const run = readVmRunState(snapshot.data(), userId)
                        const signature = JSON.stringify(run)
                        if (signatures.current[key] === signature) return
                        signatures.current[key] = signature
                        setRuns(previous => ({ ...previous, [key]: run }))
                    },
                    // Access lost or a broken listener: claim nothing. A reconnect or remount tries again.
                    () => {
                        if (!active) return
                        delete signatures.current[key]
                        setRuns(({ [key]: _, ...previous }) => previous)
                    }
                )
        })
        return () => {
            active = false
            stops.forEach(stop => stop?.())
        }
    }, [pathsKey, userId, enabled])

    const current = notices.map(notice => getCurrentVmRun(runs[`${userId}/${notice.id}`]))
    const nextExpiry = Math.min(...current.filter(isWaiting).map(run => run.wait.expiresAt || Infinity))
    useEffect(() => {
        if (!Number.isFinite(nextExpiry)) return
        const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, nextExpiry - Date.now()) + 50)
        const timer = setTimeout(() => setTick(tick => tick + 1), delay)
        return () => clearTimeout(timer)
    }, [nextExpiry])

    return current
}
