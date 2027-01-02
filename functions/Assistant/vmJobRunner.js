const { filterToProjectMembers } = require('../shared/projectMemberRecipients')
const { replaceSupersededCodexModel } = require('./codexModelReplacements')
const admin = require('firebase-admin')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { getEnvFunctions } = require('../envFunctionsHelper')
const { advanceVmThreadQueue, requeueVmJobToThreadFront } = require('./vmThreadQueue')
const {
    buildVmFailureHoldUpdate,
    prepareVmFailureHoldForRun,
    restoreVmFailureWorkflowHold,
} = require('./vmWorkflowHold')
const {
    GOAL_NOT_REACHED_FAILURE_REASON,
    buildGoalOutcomePromptLines,
    extractVmGoalOutcome,
    stripVmGoalMarker,
} = require('./vmGoalOutcome')
const { buildVmChatPath, summarizeVmObjectiveForSession } = require('./vmHostTaskHelper')
const { DEFAULT_APPROVAL_POLICY_LEVEL } = require('./vmAgentApprovalPolicy')
const { VM_AGENT_TEMPLATES, createAgentSandbox } = require('./vmTemplates')
const { ensureVmNodeRuntime } = require('./vmNodeRuntime')
const { buildAssistantCommentPointer } = require('./assistantCommentPointer')
const { FEED_PUBLIC_FOR_ALL, STAYWARD_COMMENT, getBaseUrl } = require('../Utils/HelperFunctionsCloud')
const {
    LAST_COMMENT_CHARACTER_LIMIT_IN_BIG_SCREEN,
    cleanTextMetaData,
    removeFormatTagsFromText,
    shrinkTagText,
} = require('../Utils/parseTextUtils')
const {
    VM_JOB_GOLD_SOURCE,
    VM_JOB_GOLD_REFUND_SOURCE,
    VM_GOLD_PER_MINUTE,
    getAgentLabel,
    formatAgentRunSuffix,
    formatVmBillingStatus,
    DEFAULT_CLAUDE_MODEL,
    DEFAULT_CODEX_MODEL,
    DEFAULT_CLAUDE_EFFORT_LEVEL,
    DEFAULT_CODEX_REASONING_EFFORT,
} = require('./vmJob')
const {
    resolveModelRoute,
    isOpenRouterRun,
    resolveJobCredentialProvider,
    OPENROUTER_LABEL,
} = require('./vmModelRouting')
const { resolveEffectiveTokensPerGold, calculateTokenGold, calculateSolUsageGold } = require('./vmTokenPricing')
const { isSolPricedModel } = require('./solModelPricing')
const {
    MAX_VM_RUNTIME_MS,
    VM_JOB_FINALIZATION_HEADROOM_MS,
    E2B_SANDBOX_TERMINATION_GRACE_MS,
    E2B_SANDBOX_TIMEOUT_MS,
    E2B_SANDBOX_SLICE_MS,
    E2B_COMMAND_CONNECTION_TIMEOUT_MS,
} = require('./vmJobConfig')
const { buildVmGoldBillingDimensions } = require('./vmGoldDimensions')
const { bindTokenToProjectRepository, sanitizeBaseBranch } = require('./vmRepoTokenBinding')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
const { recordVmSandboxDeletion, drainVmSandboxDeletions } = require('./vmSandboxCleanup')

// Don't refresh the live status comment more often than this (Firestore write rate).
const PROGRESS_UPDATE_INTERVAL_MS = 3000
// Runtime Gold is charged while the VM is running. The interval can fire twice per
// billable minute; only newly accrued whole-minute charges are deducted.
const VM_GOLD_MONITOR_INTERVAL_MS = 30 * 1000
const VM_GOLD_EXHAUSTED_FAILURE_REASON = 'insufficient_gold'
const VM_GOLD_EXHAUSTED_TEXT =
    '🛑 VM task stopped because you ran out of Gold. Add Gold and start a new VM task to continue.'
const VM_JOB_CANCELLED_STATUS = 'cancelled'
const VM_JOB_CANCEL_REQUESTED_STATUS = 'cancel_requested'
const VM_JOB_CANCELLED_TEXT = 'Stopped.'
const VM_JOB_INTERRUPTED_STATUS = 'interrupted'
const VM_JOB_INTERRUPTED_FAILURE_REASON = 'execution_interrupted'
const VM_SANDBOX_REBOOTED_FAILURE_REASON = 'sandbox_rebooted'
const VM_RUNTIME_TIMEOUT_FAILURE_REASON = 'runtime_timeout'
const VM_SUBSCRIPTION_AUTH_FAILURE_REASON = 'subscription_auth_refresh_required'
const VM_AUTH_RECOVERY_WAIT_MS = 2 * 60 * 1000
const VM_AUTH_RECOVERY_POLL_MS = 5 * 1000
const VM_JOB_HEARTBEAT_INTERVAL_MS = 30 * 1000
const VM_JOB_LEASE_MS = 2 * 60 * 1000
const VM_SESSION_HEARTBEAT_INTERVAL_MS = 30 * 1000
const VM_SESSION_LEASE_MS = 2 * 60 * 1000
const CODEX_AUTH_DIR = '/home/user/.codex'
const CODEX_AUTH_PATH = `${CODEX_AUTH_DIR}/auth.json`
const AGENT_CLI_NPM_PREFIX = '/home/user/.local'
// Keep runner and agent scratch data on the sandbox's disk-backed home filesystem.
// E2B mounts /tmp as a 1 GB tmpfs; browser/tool downloads can fill it even while the
// main filesystem has ample capacity, causing Node's ENOSPC (-28) to surface as exit
// status 228. The environment is inherited by agent shell commands as well.
const VM_RUNTIME_ROOT = '/home/user/.cache/alldone-vm'
const VM_NPM_CACHE_DIR = `${VM_RUNTIME_ROOT}/npm`
const VM_TMP_DIR = `${VM_RUNTIME_ROOT}/tmp`
const LEGACY_VM_NPM_CACHE_DIR = '/tmp/alldone-npm-cache'
const VM_DISK_FULL_EXIT_STATUS = 228
const MAX_BOOTSTRAP_DIAGNOSTIC_CHARS = 16 * 1024
const VM_AGENT_BRIDGE_DIR = '/home/user/.alldone/agent-bridge'
const VM_AGENT_BRIDGE_INPUT_PATH = `${VM_AGENT_BRIDGE_DIR}/input.json`
const VM_INTERACTIVE_EXECUTION_MODES = ['plan_first', 'interactive']
// Claude Code tools that schedule later work in the same session. A run is finished only when the
// agent's session ends, and a pending wakeup or cron keeps it open after the agent has written its
// final answer: on 2026-11-16 (AT-3061) a `ScheduleWakeup` fallback kept a finished merge-and-deploy
// run "running", so its result, the origin-chat note and the workflow never arrived. A VM run waits
// in the foreground or on a background command that ends.
const VM_CLAUDE_DISALLOWED_TOOLS = ['ScheduleWakeup', 'CronCreate', 'CronDelete', 'CronList', 'RemoteTrigger']
const RUNTIME_MODEL_SAFE_PATTERN = /^[A-Za-z0-9._-]+$/

// Persistent per-thread VM session: after a run we PAUSE the sandbox (snapshotting its
// filesystem + the agent's session store) and save its id on a vmSessions doc keyed by the
// chat thread, so the next run in that thread resumes it and the agent continues. Paused
// sandboxes are deleted after this idle window. (e2b@1.x has no pause() method, so we call
// the pause + resume REST endpoints directly (connect alone won't resume a paused sandbox),
// then Sandbox.connect() to attach; cleanup is Sandbox.kill().)
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days idle before a paused session is deleted
const E2B_API_BASE = 'https://api.e2b.dev'

// Keep-alive: after a run we leave the sandbox RUNNING (not paused) for a grace window so
// back-to-back tasks in a thread hit a live VM (instant, no resume). The `pauseIdleVmSessions`
// scheduler pauses sessions idle longer than the grace window. The sandbox's own self-kill
// timeout is set comfortably ABOVE the grace window + scheduler interval so the pauser always
// pauses (preserving state) before E2B would kill the idle VM.
const KEEP_ALIVE_GRACE_MS = 10 * 60 * 1000 // pause after 10 min idle
const KEEP_ALIVE_KILL_MS = 15 * 60 * 1000 // sandbox self-kill timeout (> grace + 2-min pauser interval)

// After resuming a paused sandbox, E2B's `resume` REST call + Sandbox.connect + setTimeout can
// all succeed while the sandbox's command channel (envd) comes back dead — a known E2B resume
// beta issue (https://github.com/e2b-dev/E2B/issues/884). Every subsequent command (skill mount,
// git clone, CLI bootstrap) then hangs until its own multi-minute timeoutMs and fails the whole
// paid run. We probe the resumed sandbox with a trivial command under this short timeout: if it
// doesn't respond we discard the zombie and fall through to a fresh sandbox instead of burning
// minutes and refunding Gold on a doomed run.
const RESUME_HEALTHCHECK_TIMEOUT_MS = 15 * 1000

// Upper bound for the E2B control-plane read that reports a sandbox's real expiry. It runs
// once per run on the startup path, and every failure (including this timeout) degrades to
// the caller's assumed deadline rather than failing the run.
const SANDBOX_INFO_REQUEST_TIMEOUT_MS = 10 * 1000

// Per-task-type guidance prepended to the agent's objective.
const TASK_TYPE_PROFILES = {
    research:
        'You are an autonomous research agent. Do thorough multi-source web research and produce a clear, well-structured written report with sources.',
    document:
        'You are an autonomous agent that produces polished documents. Generate the requested deliverable (document, spreadsheet, or slides) and summarize what you produced.',
    prototype:
        'You are an autonomous coding agent. Write working code / a small prototype to satisfy the objective, then explain what you built and how to run it.',
    data: 'You are an autonomous data agent. Acquire, clean and analyze the relevant data, then report the findings with any key figures.',
}

// --- Git repository integration (optional, per-project; GitLab or GitHub) ---
// When the project has a repo connected AND the requesting user has stored a token, a coding
// ("prototype") task runs inside an authenticated checkout of that repo and opens a Merge
// Request (GitLab) / Pull Request (GitHub). SECURITY: the token is passed to the sandbox ONLY
// as a per-command env var (the e2b `envs` option) — never written to disk, prompt.txt, or the
// paused-session snapshot. The git credential helper we configure stores only a reference to
// $GIT_TOKEN, not the token itself, so resuming a paused sandbox never leaks it.
const REPO_DIR = '/home/user/repo'
// Codex's workspace-write sandbox intentionally protects a checkout's `.git` path as
// read-only. Keep Git's mutable refs, index, and locks in one dedicated directory outside
// the worktree instead of weakening the entire inner sandbox. The runner creates/migrates
// this directory before Codex starts and grants only its parent as an extra writable root.
const GIT_METADATA_ROOT = '/home/user/git-metadata'
const GIT_METADATA_DIR = `${GIT_METADATA_ROOT}/repo`
const VM_RUN_STATE_ROOT = '/home/user/.alldone/vm-runs'

function buildVmRunStatePaths(correlationId) {
    const safeCorrelationId = String(correlationId || 'run').replace(/[^a-zA-Z0-9_-]/g, '_')
    const basePath = `${VM_RUN_STATE_ROOT}/${safeCorrelationId}`
    return {
        stdoutPath: `${basePath}.stdout.jsonl`,
        stderrPath: `${basePath}.stderr.log`,
        exitCodePath: `${basePath}.exit-code`,
        stdoutPipePath: `${basePath}.stdout.pipe`,
        stderrPipePath: `${basePath}.stderr.pipe`,
    }
}

function buildDurableVmCommand(command, paths) {
    return [
        `mkdir -p ${shellQuoteArg(VM_RUN_STATE_ROOT)}`,
        `: > ${shellQuoteArg(paths.stdoutPath)}`,
        `: > ${shellQuoteArg(paths.stderrPath)}`,
        `rm -f ${shellQuoteArg(paths.exitCodePath)}`,
        `rm -f ${shellQuoteArg(paths.stdoutPipePath)} ${shellQuoteArg(paths.stderrPipePath)}`,
        `mkfifo ${shellQuoteArg(paths.stdoutPipePath)} ${shellQuoteArg(paths.stderrPipePath)}`,
        `tee -a ${shellQuoteArg(paths.stdoutPath)} < ${shellQuoteArg(paths.stdoutPipePath)} & stdout_tee_pid=$!`,
        `tee -a ${shellQuoteArg(paths.stderrPath)} < ${shellQuoteArg(paths.stderrPipePath)} >&2 & stderr_tee_pid=$!`,
        `( ${command} ) > ${shellQuoteArg(paths.stdoutPipePath)} 2> ${shellQuoteArg(paths.stderrPipePath)}`,
        'command_exit=$?',
        'wait "$stdout_tee_pid" "$stderr_tee_pid"',
        `rm -f ${shellQuoteArg(paths.stdoutPipePath)} ${shellQuoteArg(paths.stderrPipePath)}`,
        `printf '%s' "$command_exit" > ${shellQuoteArg(paths.exitCodePath)}`,
        'exit "$command_exit"',
    ].join('; ')
}

async function readVmCommandCompletion(sandbox, paths) {
    try {
        const rawExitCode = await sandbox.files.read(paths.exitCodePath)
        const exitCode = Number.parseInt(String(rawExitCode).trim(), 10)
        return Number.isFinite(exitCode) ? { exitCode } : null
    } catch (_) {
        return null
    }
}

function formatVmRuntimeDuration(runtimeMs = MAX_VM_RUNTIME_MS) {
    const minutes = runtimeMs / (60 * 1000)
    if (Number.isInteger(minutes) && minutes >= 60 && minutes % 60 === 0) {
        const hours = minutes / 60
        return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
    }
    return Number.isInteger(minutes) ? `${minutes} minutes` : `${Math.round(minutes * 10) / 10} minutes`
}

function buildVmRuntimeTimeoutText(runtimeMs = MAX_VM_RUNTIME_MS) {
    return `❌ The VM task exceeded its allowed execution time of ${formatVmRuntimeDuration(
        runtimeMs
    )}. Start a new VM task to continue.`
}

function buildVmExecutionInterruptedText(agentLabel = 'the agent') {
    return `⚠️ The VM lost its connection to ${agentLabel} before receiving a final result. Some requested actions may already have completed. The same VM session was preserved when possible; check the current state before continuing. No consequential action was repeated automatically.`
}

function buildVmSandboxRebootedText(agentLabel = 'the agent') {
    return `⚠️ The VM had to restart while its runtime was being extended, which stopped ${agentLabel} mid-run. The files in the VM were kept (anything not yet saved to disk may be missing). Reply in this thread to let ${agentLabel} check the current state and continue.`
}

function isInteractiveVmExecutionEnabled(env = process.env, userId = '') {
    if (env.VM_INTERACTIVE_EXECUTION_ENABLED === 'true') return true
    const allowedUserIds = String(env.VM_INTERACTIVE_USER_IDS || '')
        .split(',')
        .map(value => value.trim())
        .filter(Boolean)
    return !!userId && allowedUserIds.includes(userId)
}

function resolveVmInteractionPhase(executionMode, pendingWebhook = {}) {
    if (executionMode === 'interactive') return 'executing'
    const action = pendingWebhook.interactionResponse?.action
    const answeredKind = pendingWebhook.answeredInteraction?.kind
    if (answeredKind === 'plan_review' && action === 'approve') return 'executing'
    if (answeredKind === 'plan_review' && action === 'revise') return 'planning'
    return pendingWebhook.interactionPhase === 'executing' ? 'executing' : 'planning'
}

function formatVmInteractionAnswers(answers = {}) {
    return Object.entries(answers)
        .map(([questionId, answer]) => {
            const value = Array.isArray(answer) ? answer.join(', ') : String(answer || '')
            return `${questionId}: ${value}`
        })
        .filter(line => !line.endsWith(': '))
        .join('\n')
}

function buildVmBridgeTurnPrompt(basePrompt, pendingWebhook = {}, phase = 'executing') {
    const response = pendingWebhook.interactionResponse
    const answered = pendingWebhook.answeredInteraction
    if (!response || !answered || !pendingWebhook.interactionProviderState) return basePrompt

    if (answered.kind === 'plan_review') {
        if (response.action === 'revise') {
            return `The user requested these plan changes:\n${response.message}\n\nRevise the plan only. Do not execute it yet.`
        }
        return 'The user approved the plan. Execute it now, verify the result, and report what you completed.'
    }
    if (answered.kind === 'clarification') {
        return `The user answered your questions:\n${formatVmInteractionAnswers(response.answers)}\n\nContinue ${
            phase === 'planning' ? 'planning without making changes' : 'the task'
        }.`
    }
    if (answered.kind === 'tool_approval') {
        if (response.action === 'approve_for_run') {
            return `The user approved the previously requested operation, and approved this kind of operation for the rest of this run - equivalent operations will no longer pause.${
                response.message ? ` Their note: ${response.message}` : ''
            } Continue the task.`
        }
        return response.action === 'approve'
            ? `The user approved the previously requested operation once.${
                  response.message ? ` Their note: ${response.message}` : ''
              } Continue the task.`
            : `The user denied the previously requested operation.${
                  response.message ? ` Their note: ${response.message}` : ''
              } Continue safely without it, or ask a different question if the task cannot proceed.`
    }
    return basePrompt
}

class VmRuntimeTimeoutError extends Error {
    constructor(runtimeMs = MAX_VM_RUNTIME_MS, cause = null) {
        super(buildVmRuntimeTimeoutText(runtimeMs).replace(/^❌\s*/, ''))
        this.name = 'VmRuntimeTimeoutError'
        this.code = VM_RUNTIME_TIMEOUT_FAILURE_REASON
        this.runtimeMs = runtimeMs
        if (cause) this.cause = cause
    }
}

function isE2bSandboxTimeout(error) {
    const message = String(error?.message || error || '').trim()
    const normalizedMessage = message.toLowerCase()
    return (
        normalizedMessage.includes('deadline exceeded') ||
        normalizedMessage.includes('deadline_exceeded') ||
        normalizedMessage.includes('operation timed out') ||
        normalizedMessage.includes('command timed out') ||
        normalizedMessage.includes('command timeout') ||
        normalizedMessage.includes('sandbox timed out') ||
        normalizedMessage.includes('sandbox timeout')
    )
}

function isVmRuntimeTimeoutError(error) {
    return !!error && (error.code === VM_RUNTIME_TIMEOUT_FAILURE_REASON || error instanceof VmRuntimeTimeoutError)
}

function normalizeVmCommandError(error, runtimeMs = MAX_VM_RUNTIME_MS) {
    if (isVmRuntimeTimeoutError(error)) return error
    return isE2bSandboxTimeout(error) ? new VmRuntimeTimeoutError(runtimeMs, error) : error
}

function selectVmCommandError(runError, detailedError, runtimeMs = MAX_VM_RUNTIME_MS) {
    const normalizedError = normalizeVmCommandError(runError, runtimeMs)
    return isVmRuntimeTimeoutError(normalizedError) ? normalizedError : detailedError
}

function resolveVmAgentSliceRuntimeMs(sandboxLeaseDeadlineMs, totalRuntimeDeadlineMs, nowMs = Date.now()) {
    const remainingTotalMs = Number(totalRuntimeDeadlineMs) - Number(nowMs)
    const remainingLeaseMs =
        sandboxLeaseDeadlineMs == null
            ? NaN
            : Number(sandboxLeaseDeadlineMs) - Number(nowMs) - E2B_SANDBOX_TERMINATION_GRACE_MS
    if (!Number.isFinite(remainingTotalMs)) return E2B_SANDBOX_SLICE_MS
    const leaseBudgetMs = Number.isFinite(remainingLeaseMs) ? remainingLeaseMs : E2B_SANDBOX_SLICE_MS
    return Math.max(0, Math.min(E2B_SANDBOX_SLICE_MS, remainingTotalMs, leaseBudgetMs))
}

function startVmRuntimeTimeout(commandHandle, runtimeMs = MAX_VM_RUNTIME_MS, reportedRuntimeMs = runtimeMs) {
    let timer = null
    const promise = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            try {
                Promise.resolve(commandHandle.kill()).catch(() => {})
            } catch (_) {
                // The typed timeout still needs to win even if E2B already removed the command.
            }
            reject(new VmRuntimeTimeoutError(reportedRuntimeMs))
        }, runtimeMs)
    })
    return {
        promise,
        stop: () => {
            if (timer) clearTimeout(timer)
            timer = null
        },
    }
}

async function claimVmJobLease(pendingRef, correlationId) {
    const db = admin.firestore()
    const now = Date.now()
    const leaseOwner = process.env.CLOUD_RUN_EXECUTION || `${correlationId}-${crypto.randomUUID()}`
    const claimed = await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(pendingRef)
        if (!snapshot.exists) return false
        const data = snapshot.data() || {}
        if (
            ['completed', 'failed', 'cancelled', VM_JOB_INTERRUPTED_STATUS, VM_JOB_CANCEL_REQUESTED_STATUS].includes(
                data.status
            )
        )
            return false
        if (data.status === 'initiated' && Number(data.leaseExpiresAt) > now && data.leaseOwner !== leaseOwner) {
            return false
        }
        transaction.set(
            pendingRef,
            {
                status: 'initiated',
                initiatedAt: data.initiatedAt || now,
                heartbeatAt: now,
                leaseExpiresAt: now + VM_JOB_LEASE_MS,
                leaseOwner,
            },
            { merge: true }
        )
        return true
    })
    return { claimed, leaseOwner }
}

function startVmJobHeartbeat(pendingRef, leaseOwner) {
    let stopped = false
    let writing = false
    let leaseLost = false
    const tick = async () => {
        if (stopped || writing) return
        writing = true
        const now = Date.now()
        try {
            const renewed = await admin.firestore().runTransaction(async transaction => {
                const snapshot = await transaction.get(pendingRef)
                const data = snapshot.exists ? snapshot.data() || {} : {}
                if (data.status !== 'initiated' || data.leaseOwner !== leaseOwner) return false
                transaction.set(
                    pendingRef,
                    { heartbeatAt: now, leaseExpiresAt: now + VM_JOB_LEASE_MS },
                    { merge: true }
                )
                return true
            })
            if (!renewed) {
                leaseLost = true
                stopped = true
                clearInterval(timer)
                console.warn('🖥️ VM JOB: lease lost; heartbeat stopped', { leaseOwner })
            }
        } catch (error) {
            console.warn('🖥️ VM JOB: heartbeat update failed', { error: error.message })
        } finally {
            writing = false
        }
    }
    const timer = setInterval(tick, VM_JOB_HEARTBEAT_INTERVAL_MS)
    return {
        stop: () => {
            stopped = true
            clearInterval(timer)
        },
        hasLostLease: () => leaseLost,
    }
}

async function claimVmSessionLease(sessionRef, leaseOwner, correlationId = leaseOwner, sessionMetadata = {}) {
    const now = Date.now()
    return admin.firestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(sessionRef)
        const session = snapshot.exists ? snapshot.data() || {} : null
        const activeLeaseOwner = session?.activeLeaseOwner || null
        const activeLeaseExpiresAt = Number(session?.activeLeaseExpiresAt) || 0
        // The dispatch lease this job took at admission (owner `dispatch:<correlationId>`) is ours to
        // take over — recognize it by correlationId even though the owner string differs. A live lease
        // held by any OTHER job means the thread is busy: refuse so the runner re-queues instead of
        // starting a throwaway isolated sandbox.
        const isOwnDispatchLease = !!session && session.activeCorrelationId === correlationId
        if (activeLeaseOwner && activeLeaseOwner !== leaseOwner && activeLeaseExpiresAt > now && !isOwnDispatchLease) {
            return { claimed: false, session }
        }
        transaction.set(
            sessionRef,
            {
                ...sessionMetadata,
                status: 'busy',
                lastRunStatus: null,
                activeLeaseOwner: leaseOwner,
                activeLeaseExpiresAt: now + VM_SESSION_LEASE_MS,
                activeCorrelationId: correlationId,
            },
            { merge: true }
        )
        return { claimed: true, session }
    })
}

function startVmSessionHeartbeat(sessionRef, leaseOwner) {
    let stopped = false
    let writing = false
    const tick = async () => {
        if (stopped || writing) return
        writing = true
        try {
            const now = Date.now()
            const renewed = await admin.firestore().runTransaction(async transaction => {
                const snapshot = await transaction.get(sessionRef)
                const session = snapshot.exists ? snapshot.data() || {} : {}
                if (session.activeLeaseOwner !== leaseOwner) return false
                transaction.set(sessionRef, { activeLeaseExpiresAt: now + VM_SESSION_LEASE_MS }, { merge: true })
                return true
            })
            if (!renewed) {
                stopped = true
                clearInterval(timer)
                console.warn('🖥️ VM JOB: sandbox lease lost; heartbeat stopped', { leaseOwner })
            }
        } catch (error) {
            console.warn('🖥️ VM JOB: sandbox lease heartbeat failed', { leaseOwner, error: error.message })
        } finally {
            writing = false
        }
    }
    const timer = setInterval(tick, VM_SESSION_HEARTBEAT_INTERVAL_MS)
    return {
        stop: () => {
            stopped = true
            clearInterval(timer)
        },
    }
}

function isReusableVmSession(session) {
    return !!session && ['paused', 'idle_running'].includes(session.status || 'paused')
}

function shouldResumeVmSession(session) {
    // Missing status is the legacy paused shape. `idle_running` is deliberately still live during
    // the keep-alive window and must be connected directly; POST /resume returns 409 for it.
    return !!session && (session.status || 'paused') === 'paused'
}

// E2B answers every operation on an expired, killed or paused sandbox with a 404 whose body
// reads `Sandbox "<id>" doesn't exist or you don't have access to it`. A sandbox that has
// vanished can never be kept alive or paused, so recognizing it lets the runner discard the
// session deterministically instead of discovering it through the keep-alive/pause/kill
// cascade (the `keep-alive failed — pausing instead` line every one of these incidents left).
function isE2bSandboxMissing(error) {
    const message = String(error?.message || error || '')
    // Deliberately keyed on E2B's exact shape — the quoted sandbox id — rather than on a bare
    // "not found". An agent-exit error carries the assistant's own narration, and a loose
    // match there would discard a perfectly healthy warm session because the model happened to
    // write the words.
    if (/sandbox\s+["'`][^"'`]+["'`]\s+(?:doesn'?t|does not)\s+exist/i.test(message)) return true
    return Number(error?.status || error?.statusCode) === 404 && /\bsandbox\b/i.test(message)
}

function isUnhealthyVmSessionError(error) {
    const message = String(error?.message || error || '')
    return (
        isE2bSandboxTimeout(error) ||
        isE2bSandboxMissing(error) ||
        error?.vmCommandTerminationUncertain === true ||
        /exited with exit status -1\b/i.test(message)
    )
}

// Probe a just-resumed sandbox's command channel with a trivial command under a short timeout.
// E2B's resume (a beta feature) can hand back a sandbox whose `resume`/connect/setTimeout all
// succeeded but whose envd is dead — every later command then hangs until its own multi-minute
// timeoutMs and fails the paid run. Rejecting here lets the caller discard the zombie and fall
// through to a fresh sandbox. Kept as a thin helper so the probe timeout is unit-testable.
async function probeResumedVmSandbox(sandbox) {
    await sandbox.commands.run('true', { timeoutMs: RESUME_HEALTHCHECK_TIMEOUT_MS })
}

function uniqueDefined(values) {
    return Array.from(new Set((Array.isArray(values) ? values : []).filter(value => !!value)))
}

function buildSandboxCommandEnv(...environments) {
    return Object.assign({}, ...environments.filter(environment => environment && typeof environment === 'object'), {
        // Apply last so a template or credential environment cannot restore npm's
        // read-only default cache or the size-limited /tmp tmpfs.
        NPM_CONFIG_CACHE: VM_NPM_CACHE_DIR,
        TMPDIR: VM_TMP_DIR,
    })
}

function buildVmRuntimeSetupCommand() {
    return [
        `mkdir -p ${shellQuoteArg(VM_RUNTIME_ROOT)} ${shellQuoteArg(VM_TMP_DIR)}`,
        `if [ -d ${shellQuoteArg(LEGACY_VM_NPM_CACHE_DIR)} ] && [ ! -L ${shellQuoteArg(
            LEGACY_VM_NPM_CACHE_DIR
        )} ] && [ ! -e ${shellQuoteArg(VM_NPM_CACHE_DIR)} ]; then mv ${shellQuoteArg(
            LEGACY_VM_NPM_CACHE_DIR
        )} ${shellQuoteArg(VM_NPM_CACHE_DIR)}; fi`,
        `mkdir -p ${shellQuoteArg(VM_NPM_CACHE_DIR)}`,
        `if [ ! -e ${shellQuoteArg(LEGACY_VM_NPM_CACHE_DIR)} ] && [ ! -L ${shellQuoteArg(
            LEGACY_VM_NPM_CACHE_DIR
        )} ]; then ln -s ${shellQuoteArg(VM_NPM_CACHE_DIR)} ${shellQuoteArg(LEGACY_VM_NPM_CACHE_DIR)}; fi`,
        `chmod 700 ${shellQuoteArg(VM_RUNTIME_ROOT)} ${shellQuoteArg(VM_NPM_CACHE_DIR)} ${shellQuoteArg(VM_TMP_DIR)}`,
    ].join('\n')
}

async function prepareVmRuntimeDirectories(sandbox) {
    await sandbox.commands.run(`bash -lc ${shellQuoteArg(buildVmRuntimeSetupCommand())}`, {
        timeoutMs: 5 * 60 * 1000,
    })
}

function buildVmAdditionalWritableRoots(gitContext) {
    return gitContext && gitContext.enabled ? [GIT_METADATA_ROOT, VM_RUNTIME_ROOT] : []
}

function getVmParentObjectPath(projectId, objectType, objectId) {
    switch (objectType) {
        case 'assistants':
            return `assistants/${projectId}/items/${objectId}`
        case 'contacts':
            return `projectsContacts/${projectId}/contacts/${objectId}`
        case 'goals':
            return `goals/${projectId}/items/${objectId}`
        case 'notes':
            return `noteItems/${projectId}/notes/${objectId}`
        case 'skills':
            return `skills/${projectId}/items/${objectId}`
        case 'tasks':
            return `items/${projectId}/tasks/${objectId}`
        case 'artifacts':
            return `artifactItems/${projectId}/artifacts/${objectId}`
        default:
            return null
    }
}

function buildVmChatLink(projectId, objectType, objectId) {
    return `${getBaseUrl()}${buildVmChatPath(projectId, objectType, objectId)}`
}

function getNonEmptyString(...values) {
    return values.find(value => typeof value === 'string' && value.trim())?.trim() || ''
}

/**
 * Restore the immutable thread routing context captured when the VM was dispatched.
 *
 * pendingWebhooks is a mutable status record and older records may not have all routing fields.
 * vmJobs is the request snapshot, so it wins when available; the duplicated top-level fields keep
 * jobs created before callbackContext was introduced compatible. If an assistant is absent from
 * both records, leave it absent — guessing from the task's current/default assistant is exactly
 * what can route a delayed callback to the wrong project assistant.
 */
function resolveVmCallbackContext(pendingWebhook = {}, vmJob = {}) {
    const jobContext = vmJob.callbackContext || {}
    const pendingContext = pendingWebhook.callbackContext || {}

    const projectId = getNonEmptyString(
        jobContext.projectId,
        vmJob.projectId,
        pendingContext.projectId,
        pendingWebhook.projectId
    )
    const objectType =
        getNonEmptyString(
            jobContext.objectType,
            vmJob.objectType,
            pendingContext.objectType,
            pendingWebhook.objectType
        ) || 'tasks'
    const objectId = getNonEmptyString(
        jobContext.objectId,
        vmJob.objectId,
        pendingContext.objectId,
        pendingWebhook.objectId
    )
    const assistantId = getNonEmptyString(
        jobContext.assistantId,
        vmJob.assistantId,
        pendingContext.assistantId,
        pendingWebhook.assistantId
    )

    return {
        ...pendingWebhook,
        ...(projectId ? { projectId } : {}),
        objectType,
        ...(objectId ? { objectId } : {}),
        ...(assistantId ? { assistantId } : {}),
    }
}

async function resolveVmCompletionFollowers(pendingWebhook) {
    const { projectId, objectType = 'tasks', objectId, assistantId, isPublicFor = [] } = pendingWebhook
    let followerIds = []
    try {
        const { getObjectFollowersIds } = require('../Feeds/globalFeedsHelper')
        followerIds = await getObjectFollowersIds(projectId, objectType, objectId)
    } catch (error) {
        console.warn('🖥️ VM JOB: Failed resolving followers for completion metadata', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
    }

    const visibleToAll = Array.isArray(isPublicFor) && isPublicFor.includes(FEED_PUBLIC_FOR_ALL)
    const visibleFollowerIds = visibleToAll
        ? followerIds
        : followerIds.filter(followerId => !Array.isArray(isPublicFor) || isPublicFor.includes(followerId))

    return uniqueDefined([...(visibleFollowerIds || []), ...(pendingWebhook.userIdsToNotify || [])]).filter(
        followerId => followerId !== assistantId
    )
}

async function applyVmCompletionMetadata(
    pendingWebhook,
    commentId,
    text,
    { activateTaskAssistant = false, failureHoldUserId = null, failureReason = null } = {}
) {
    const { projectId, objectType = 'tasks', objectId, assistantId } = pendingWebhook
    if (!projectId || !objectId || !assistantId || !commentId) return { applied: false, reason: 'missing-context' }

    const db = admin.firestore()
    const now = Date.now()
    const userIdsToNotify = uniqueDefined([...(pendingWebhook.userIdsToNotify || []), pendingWebhook.userId])
    const threadFollowerIds = await resolveVmCompletionFollowers(pendingWebhook)
    const requestedNotificationUsers = uniqueDefined(userIdsToNotify)
    const lastComment = cleanTextMetaData(removeFormatTagsFromText(text), true)
    const parentLastComment = shrinkTagText(lastComment, LAST_COMMENT_CHARACTER_LIMIT_IN_BIG_SCREEN)
    const commentRef = db.doc(`chatComments/${projectId}/${objectType}/${objectId}/comments/${commentId}`)
    const chatRef = db.doc(`chatObjects/${projectId}/chats/${objectId}`)
    const parentObjectPath = getVmParentObjectPath(projectId, objectType, objectId)
    const parentRef = parentObjectPath ? db.doc(parentObjectPath) : null
    const projectRef = db.doc(`projects/${projectId}`)
    const assistantRef = db.doc(`assistants/${projectId}/items/${assistantId}`)

    return db.runTransaction(async transaction => {
        const [commentSnap, chatSnap, parentSnap, projectSnap, assistantSnap] = await Promise.all([
            transaction.get(commentRef),
            transaction.get(chatRef),
            parentRef ? transaction.get(parentRef) : Promise.resolve(null),
            transaction.get(projectRef),
            transaction.get(assistantRef),
        ])

        // AT-2196: a run that failed or was cancelled hands the task to the requesting user, the
        // same way an agent question does — reviewer only, workflow step untouched. Otherwise the
        // task keeps its assistant reviewer and vanishes from every human's list with only an unread
        // comment to show for it.
        const failureHold =
            failureHoldUserId && objectType === 'tasks' && parentRef && parentSnap && parentSnap.exists
                ? buildVmFailureHoldUpdate(parentSnap.data() || {}, {
                      correlationId: pendingWebhook.correlationId,
                      reviewerId: failureHoldUserId,
                      triggeredAt: now,
                      failureReason,
                      // A missed goal only takes the task back from the assistant that worked on
                      // it, never from another member who reviews it while a chat run goes on.
                      claimableReviewerIds:
                          failureReason === GOAL_NOT_REACHED_FAILURE_REASON
                              ? [assistantId]
                              : [pendingWebhook.taskReviewerAtRunStart, assistantId],
                  })
                : null

        if (commentSnap.exists && commentSnap.data()?.vmCompletionMetadataAppliedAt) {
            // The comment metadata is one-shot, but the hold is not: a run that already posted a
            // final answer and then threw during billing settles as failed, and that failure still
            // has to reach a human.
            if (failureHold) transaction.update(parentRef, failureHold)
            return { applied: false, reason: 'already-applied' }
        }

        // The thread moved to another project (or was deleted) while the VM ran: its parent object
        // is gone from this project, or, for a topic, the chat itself. Notifying here would leave an
        // unread marker and an assistant-line pointer for a chat this project no longer has.
        const threadLeftProject = parentRef ? !(parentSnap && parentSnap.exists) : !chatSnap.exists
        if (threadLeftProject) {
            console.warn('🖥️ VM JOB: Thread left this project; skipping completion fan-out', {
                correlationId: pendingWebhook.correlationId,
                projectId,
                objectType,
                objectId,
            })
            return { applied: false, reason: 'thread-left-project' }
        }

        const chat = chatSnap.exists ? chatSnap.data() || {} : {}
        const project = projectSnap && projectSnap.exists ? projectSnap.data() || {} : {}
        const assistant = assistantSnap && assistantSnap.exists ? assistantSnap.data() || {} : {}
        // Security audit 2026-11 (#11): the follower list and userIdsToNotify are member-writable and
        // outlive membership, so a VM result reaches only current members of the project.
        const followerIds = filterToProjectMembers(threadFollowerIds, project)
        const notificationUsers = filterToProjectMembers(requestedNotificationUsers, project)
        const members = uniqueDefined([...(chat.members || []), ...notificationUsers, assistantId])
        const followersMap = {}
        followerIds.forEach(followerId => {
            followersMap[followerId] = true
        })

        transaction.set(
            commentRef,
            {
                vmCompletionMetadataAppliedAt: now,
                vmCompletionNotificationUserIds: notificationUsers,
            },
            { merge: true }
        )

        transaction.set(
            chatRef,
            {
                members,
                lastEditionDate: now,
                lastEditorId: assistantId,
                lastAssistantComment: now,
                assistantId,
                followerIds,
                commentsData: {
                    lastCommentOwnerId: assistantId,
                    lastComment,
                    lastCommentType: STAYWARD_COMMENT,
                    amount: FieldValue.increment(1),
                },
            },
            { merge: true }
        )

        if (parentRef && parentSnap && parentSnap.exists) {
            transaction.update(parentRef, {
                [`commentsData.lastComment`]: parentLastComment,
                [`commentsData.lastCommentType`]: STAYWARD_COMMENT,
                [`commentsData.amount`]: FieldValue.increment(1),
                ...(activateTaskAssistant && objectType === 'tasks'
                    ? {
                          assistantId,
                          isAssistantEnabled: true,
                      }
                    : {}),
                ...(failureHold || {}),
            })
        }

        const pointer = buildAssistantCommentPointer(projectId, objectType, objectId, assistantId, now)
        followerIds.forEach(followerId => {
            transaction.set(db.doc(`users/${followerId}`), pointer, { merge: true })
        })

        notificationUsers.forEach(userId => {
            transaction.set(db.doc(`chatNotifications/${projectId}/${userId}/${commentId}`), {
                chatId: objectId,
                chatType: objectType,
                followed: !!followersMap[userId],
                date: now,
                creatorId: assistantId,
                creatorType: 'assistant',
            })
        })

        transaction.set(
            db.doc(`emailNotifications/${objectId}`),
            {
                userIds: followerIds,
                projectId,
                objectType: objectType === 'topics' ? 'chats' : objectType,
                objectId,
                objectName: chat.title || 'Task',
                messageTimestamp: now,
            },
            { merge: true }
        )

        if (followerIds.length > 0) {
            transaction.set(db.doc(`pushNotifications/${commentId}`), {
                userIds: followerIds,
                body: `${project.name || projectId}\n  ✔ ${chat.title || 'Task'}\n ${
                    assistant.displayName || assistant.name || 'Assistant'
                } commented: ${lastComment}`,
                link: buildVmChatLink(projectId, objectType, objectId),
                messageTimestamp: now,
                type: 'Chat Notification',
                chatId: objectId,
                projectId,
                initiatorId: pendingWebhook.userId || notificationUsers[0] || null,
            })
        }

        return { applied: true, followerIds, userIdsToNotify: notificationUsers }
    })
}

/**
 * Mirror an in-place VM status edit to the denormalized comment previews used by
 * chat and parent-object lists. This deliberately does not increment amount,
 * because editing the existing status comment does not add another comment.
 */
async function syncVmStatusCommentPreview(pendingWebhook, text) {
    const { projectId, objectType = 'tasks', objectId, assistantId } = pendingWebhook
    if (!projectId || !objectId || !assistantId) return

    const db = admin.firestore()
    // A moved or deleted thread must not pull the assistant line back to this project.
    const { isChatStillInProject } = require('./chatStillInProject')
    if (!(await isChatStillInProject(db, projectId, objectId))) return
    const lastComment = cleanTextMetaData(removeFormatTagsFromText(text), true)
    const followerIds = await resolveVmCompletionFollowers(pendingWebhook)
    const previewUpdates = [
        db.doc(`chatObjects/${projectId}/chats/${objectId}`).update({
            lastEditionDate: Date.now(),
            lastEditorId: assistantId,
            [`commentsData.lastCommentOwnerId`]: assistantId,
            [`commentsData.lastComment`]: lastComment,
            [`commentsData.lastCommentType`]: STAYWARD_COMMENT,
        }),
    ]
    const parentObjectPath = getVmParentObjectPath(projectId, objectType, objectId)
    if (parentObjectPath) {
        previewUpdates.push(
            db.doc(parentObjectPath).update({
                [`commentsData.lastComment`]: shrinkTagText(lastComment, LAST_COMMENT_CHARACTER_LIMIT_IN_BIG_SCREEN),
                [`commentsData.lastCommentType`]: STAYWARD_COMMENT,
            })
        )
    }

    // Progress edits must also select this thread in the assistant line. Updating
    // only chat/task commentsData leaves it subscribed to an older conversation.
    // Keep this separate from completion metadata: no unread/push/email or counts.
    const pointer = buildAssistantCommentPointer(projectId, objectType, objectId, assistantId)
    followerIds.forEach(followerId => {
        previewUpdates.push(db.doc(`users/${followerId}`).set(pointer, { merge: true }))
    })

    await Promise.all(previewUpdates)
}

// Printed by the setup script when a resumed checkout belongs to another repository.
const GIT_UNRELATED_HISTORY_MARKER = 'GIT_SETUP_UNRELATED_HISTORY'

// Installed into the checkout's hooks directory by the setup script. A sandbox can hold local
// branches and tags of a repository the project was connected to before (a resumed thread, or a
// golden snapshot built from it); pushing one would upload that whole history to the repository
// connected now. So a push may not bring in a root commit the base branch does not have. This is
// stricter than "has a common ancestor": a merge with --allow-unrelated-histories has one and
// still carries the other history. Anything that cannot be checked is refused.
const GIT_PRE_PUSH_HOOK = `#!/bin/sh
# alldone-history-guard
base=$(git config --get alldone.baseBranch)
base_ref="refs/remotes/origin/$base"
updates=$(cat)
refuse() {
  echo "Push refused: $1" >&2
  exit 1
}
if [ -n "$updates" ]; then
  git rev-parse --verify --quiet "$base_ref^{commit}" >/dev/null || refuse "origin/$base is not available, so the history cannot be checked. Run git fetch origin first."
fi
while read -r local_ref local_oid remote_ref remote_oid; do
  case "$local_oid" in
    *[!0]*) ;;
    *) continue ;; # deleting a remote ref uploads nothing
  esac
  commit=$(git rev-parse --verify --quiet "$local_oid^{commit}") || refuse "$local_ref is not a commit."
  new_roots=$(git rev-list --max-parents=0 "$commit" --not "$base_ref") || refuse "the history of $local_ref could not be checked."
  [ -z "$new_roots" ] && continue
  if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    refuse "this is a shallow clone, so the history of $local_ref cannot be checked. Run git fetch --unshallow origin first."
  fi
  refuse "$local_ref contains history that is unrelated to origin/$base of the connected repository. Do not bypass this check or merge the histories. Create a new branch from origin/$base and apply only the intended changes to it."
done <<EOF
$updates
EOF
# The repository's own pre-push hook, if it has one.
if [ -x "$0.repository" ]; then
  if [ -n "$updates" ]; then printf '%s\\n' "$updates"; fi | "$0.repository" "$@"
fi
`

// Runs a hook from the directory the repository had configured as core.hooksPath.
const GIT_HOOKS_PATH_WRAPPER = `#!/bin/sh
hook="$(git config --get alldone.hooksPath)/$(basename "$0" .repository)"
[ -x "$hook" ] || exit 0
exec "$hook" "$@"
`

// Static setup script. ALL dynamic values arrive via env vars (so nothing untrusted is
// interpolated into the script text — no shell injection). The credential helper is
// single-quoted so $GIT_TOKEN is resolved by git at push time from the live env, not baked
// into ~/.gitconfig (GitLab auths as oauth2:<token>, GitHub as x-access-token:<token>). Fresh
// start: clone + checkout the base branch. A cold sandbox seeded from a golden snapshot already
// has a repo too, so GIT_PRESERVE_WORKTREE explicitly distinguishes it from a resumed thread:
// cold golden checkouts are fast-forwarded to origin/base, while genuine resumes only fetch and
// leave the agent's working state intact.
//
// A resumed branch without a common ancestor with origin/base comes from a repository the project
// was connected to before. The setup then fails and leaves the checkout as it is: the agent's
// normal `git push -u origin HEAD` would upload that repository's full history.
//
// git is ensured at RUNTIME (not via the E2B template): the worker runs on E2B's prebuilt
// `claude`/`codex` templates by default — our custom template (functions/e2b-template) is only
// used if E2B_*_TEMPLATE overrides point at it — so we can't assume git is baked in. This
// mirrors the per-agent installGuard pattern. (gh is NOT ensured here: the GitHub PR step has a
// REST-API-via-curl fallback in the prompt, so it works whether or not gh is present.)
const GIT_SETUP_SCRIPT = `set -e
if ! command -v git >/dev/null 2>&1; then
  (sudo apt-get update && sudo apt-get install -y git) >/dev/null 2>&1 || (apt-get update && apt-get install -y git) >/dev/null 2>&1 || true
fi
command -v git >/dev/null 2>&1 || { echo "git is not available in this sandbox and could not be installed automatically" >&2; exit 3; }
# security audit 2026-11: the helper is scoped to the ONE origin the token was validated for
# (GIT_CRED_ORIGIN, from the token owner's own private doc). An unscoped helper hands the token
# to any HTTPS host that answers 401 — a redirected remote, a submodule, an agent's own clone.
# Drop the unscoped helper earlier runs (and golden snapshots) left in ~/.gitconfig.
git config --global --unset-all credential.helper >/dev/null 2>&1 || true
if [ -n "\${GIT_CRED_ORIGIN:-}" ]; then
  git config --global --replace-all "credential.$GIT_CRED_ORIGIN.helper" '!f() { echo "username=$GIT_CRED_USERNAME"; echo "password=$GIT_TOKEN"; }; f'
fi
git config --global user.name "$GIT_USER_NAME"
git config --global user.email "$GIT_USER_EMAIL"
git config --global advice.detachedHead false
fresh_checkout=false
mkdir -p "$(dirname "$GIT_DIR")"
if [ -d "$GIT_DIR" ]; then
  : # Resumed checkout already using sandbox-compatible Git metadata.
elif [ -d "$GIT_WORK_TREE/.git" ]; then
  # Transparently migrate sessions created before Git metadata was separated.
  mv "$GIT_WORK_TREE/.git" "$GIT_DIR"
else
  # clone must not inherit the target GIT_DIR/GIT_WORK_TREE or Git treats the checkout
  # destination itself as a bare metadata directory.
  env -u GIT_DIR -u GIT_WORK_TREE git clone "$GIT_REPO_URL" "$GIT_WORK_TREE"
  mv "$GIT_WORK_TREE/.git" "$GIT_DIR"
  fresh_checkout=true
fi
cd "$GIT_WORK_TREE"
git config core.worktree "$GIT_WORK_TREE"
git remote set-url origin "$GIT_REPO_URL"
git config alldone.baseBranch "$GIT_BASE_BRANCH"
hooks_dir="$GIT_DIR/hooks"
mkdir -p "$hooks_dir"
if [ -e "$hooks_dir/pre-push" ] && ! grep -q alldone-history-guard "$hooks_dir/pre-push"; then
  mv -f "$hooks_dir/pre-push" "$hooks_dir/pre-push.repository"
fi
# core.hooksPath would make git ignore the guard. Keep the repository's hooks running through
# wrappers in the default directory instead.
hooks_path=$(git config --type=path --get core.hooksPath || true)
if [ -n "$hooks_path" ] && [ "$hooks_path" != "$hooks_dir" ]; then
  case "$hooks_path" in /*) ;; *) hooks_path="$GIT_WORK_TREE/$hooks_path" ;; esac
  git config alldone.hooksPath "$hooks_path"
  for hook in "$hooks_path"/*; do
    [ -f "$hook" ] && [ -x "$hook" ] || continue
    name=$(basename "$hook")
    [ "$name" = pre-push ] && name=pre-push.repository
    rm -f "$hooks_dir/$name"
    cat > "$hooks_dir/$name" <<'ALLDONE_HOOK'
${GIT_HOOKS_PATH_WRAPPER}ALLDONE_HOOK
    chmod +x "$hooks_dir/$name"
  done
  git config --local --unset-all core.hooksPath || true
  [ -z "$(git config --get core.hooksPath || true)" ] || git config core.hooksPath "$hooks_dir"
fi
rm -f "$hooks_dir/pre-push"
cat > "$hooks_dir/pre-push" <<'ALLDONE_HOOK'
${GIT_PRE_PUSH_HOOK}ALLDONE_HOOK
chmod +x "$hooks_dir/pre-push"
if [ "$fresh_checkout" = true ]; then
  git checkout "$GIT_BASE_BRANCH" 2>/dev/null || true
elif [ "\${GIT_PRESERVE_WORKTREE:-false}" = true ]; then
  # A failed fetch ends the script here (set -e), before the histories are compared.
  git fetch origin --prune
  # merge-base exits 1 for "no common ancestor" and 128 when it could not tell.
  related=0
  git merge-base HEAD "refs/remotes/origin/$GIT_BASE_BRANCH" >/dev/null || related=$?
  if [ "$related" -eq 1 ] && [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    # The common ancestor may only be cut off.
    git fetch --unshallow origin
    related=0
    git merge-base HEAD "refs/remotes/origin/$GIT_BASE_BRANCH" >/dev/null || related=$?
  fi
  if [ "$related" -eq 1 ]; then
    echo "${GIT_UNRELATED_HISTORY_MARKER}" >&2
    exit 4
  fi
  [ "$related" -eq 0 ] || exit "$related"
else
  git fetch origin --prune
  git checkout -f "$GIT_BASE_BRANCH" 2>/dev/null || git checkout -f -B "$GIT_BASE_BRANCH" "origin/$GIT_BASE_BRANCH"
  git reset --hard "origin/$GIT_BASE_BRANCH"
fi
mkdir -p "$GIT_DIR/info"
grep -qxF "node_modules/" "$GIT_DIR/info/exclude" 2>/dev/null || printf "\\nnode_modules/\\n" >> "$GIT_DIR/info/exclude"
git_branch=$(git rev-parse --abbrev-ref HEAD)
git_head=$(git rev-parse HEAD)
git_base=$(git rev-parse "origin/$GIT_BASE_BRANCH")
echo "GIT_SETUP_OK branch=$git_branch head=$git_head base=$git_base preserve=$GIT_PRESERVE_WORKTREE"
`

// Build the provider-specific context from the repository a user token doc was validated for.
// GitLab auths git as oauth2:<token> and opens MRs; GitHub auths as x-access-token:<token>
// and opens PRs (via the gh CLI / REST API). `bound` comes from bindTokenToProjectRepository: the
// clone URL, credential origin and API base are the token's own binding, never the shared
// (member-writable) project fields. Only the base branch is read from the project, sanitized.
function buildProviderContext(provider, bound, project, tokenData) {
    if (provider === 'github') {
        const login = tokenData.username || ''
        return {
            enabled: true,
            provider: 'github',
            repoUrl: bound.repoUrl,
            credentialOrigin: bound.origin,
            baseBranch: sanitizeBaseBranch(project.githubBaseBranch),
            token: tokenData.token,
            credentialUsername: 'x-access-token',
            identityName: login || 'Alldone Assistant',
            identityEmail: tokenData.email || (login ? `${login}@users.noreply.github.com` : 'assistant@alldone.app'),
            apiBase: bound.apiBase,
            repoSlug: bound.repoSlug,
        }
    }
    return {
        enabled: true,
        provider: 'gitlab',
        repoUrl: bound.repoUrl,
        credentialOrigin: bound.origin,
        baseBranch: sanitizeBaseBranch(project.gitlabBaseBranch),
        token: tokenData.token,
        credentialUsername: 'oauth2',
        identityName: tokenData.username || 'Alldone Assistant',
        identityEmail: tokenData.email || 'assistant@alldone.app',
        // REST API v4 of the validated host, exactly as gitlabConnect calls it.
        apiBase: `${bound.origin}/api/v4`,
        repoPath: bound.repoPath,
    }
}

// Read the project's connected repo (GitHub or GitLab) + the requesting user's token. Returns
// an { enabled: true, provider, ... } context only when a repo is connected AND the user has a
// token validated for exactly that repo; { enabled: false, repoConnectedButNoToken: true } when a
// repo is connected but the user hasn't linked a token; { enabled: false, repoTokenMismatch: true }
// when the user's token was validated for a different repo than the project now names (security
// audit 2026-11 — the project fields are member-writable, the token binding is not); otherwise
// null. Best-effort — never throws. GitHub is preferred if both providers are connected.
async function loadRepoContext(vmJob) {
    try {
        const db = admin.firestore()
        const projectSnap = await db.doc(`projects/${vmJob.projectId}`).get()
        if (!projectSnap.exists) return null
        const project = projectSnap.data() || {}
        const userId = vmJob.requestUserId
        if (!userId) return null

        const providers = [
            { name: 'github', url: (project.githubRepoUrl || '').trim() },
            { name: 'gitlab', url: (project.gitlabRepoUrl || '').trim() },
        ].filter(p => p.url)
        if (!providers.length) return null

        let mismatch = null
        for (const p of providers) {
            const tokenSnap = await db.doc(`users/${userId}/private/${p.name}Auth_${vmJob.projectId}`).get()
            const tokenData = tokenSnap.exists ? tokenSnap.data() || {} : {}
            if (!tokenData.token) continue
            const binding = bindTokenToProjectRepository(p.name, p.url, tokenData)
            if (!binding.allowed) {
                // Never pair this token with a repo it was not validated for. Logged without the
                // URLs' secrets (there are none) so a reconnect can be suggested.
                console.warn('🖥️ VM JOB: repo token not bound to the project repository', {
                    correlationId: vmJob.correlationId,
                    provider: p.name,
                    reason: binding.reason,
                })
                mismatch = mismatch || { provider: p.name, reason: binding.reason }
                continue
            }
            tokenSnap.ref.set({ lastUsed: Date.now() }, { merge: true }).catch(() => {})
            const ctx = buildProviderContext(p.name, binding.bound, project, tokenData)
            // Carry the project's golden-snapshot state so cold sandbox creation can seed from it
            // (deps pre-baked) and drift can be detected after clone. Read from the server-only
            // vmGoldens/{projectId} document, never from the member-writable project doc (security
            // audit 2026-11). See vmGolden.js.
            ctx.vmGolden = await require('./vmGolden').readGoldenState(vmJob.projectId)
            return ctx
        }
        if (mismatch) {
            return { enabled: false, repoTokenMismatch: true, provider: mismatch.provider, reason: mismatch.reason }
        }
        // A repo is connected for the project, but THIS user hasn't linked their own token.
        return { enabled: false, repoConnectedButNoToken: true }
    } catch (error) {
        console.warn('🖥️ VM JOB: failed loading repo context', {
            correlationId: vmJob.correlationId,
            error: error.message,
        })
        return null
    }
}

// The per-command env carrying the git credentials + identity into the sandbox.
function buildGitEnv(gitContext) {
    const env = {
        GIT_TOKEN: gitContext.token,
        GIT_CRED_USERNAME: gitContext.credentialUsername || 'oauth2',
        // The only origin the credential helper answers for (see GIT_SETUP_SCRIPT).
        GIT_CRED_ORIGIN: gitContext.credentialOrigin || '',
        GIT_REPO_URL: gitContext.repoUrl,
        GIT_BASE_BRANCH: gitContext.baseBranch,
        GIT_USER_NAME: gitContext.identityName,
        GIT_USER_EMAIL: gitContext.identityEmail,
        GIT_TERMINAL_PROMPT: '0',
        // Every git process launched by the agent inherits these paths. The worktree stays
        // conventional while mutable metadata avoids Codex's protected `.git` name.
        GIT_DIR: GIT_METADATA_DIR,
        GIT_WORK_TREE: REPO_DIR,
    }
    if (gitContext.provider === 'github') Object.assign(env, buildGithubApiEnv(gitContext))
    if (gitContext.provider === 'gitlab' && gitContext.apiBase && gitContext.repoPath) {
        Object.assign(env, buildGitlabApiEnv(gitContext))
    }
    return env
}

// The GitHub REST API env: lets the gh CLI / curl calls authenticate without re-plumbing the
// token. `apiBase` and `repoSlug` come from the token's own binding (vmRepoTokenBinding.js).
function buildGithubApiEnv(context) {
    const env = {
        GH_TOKEN: context.token,
        GITHUB_TOKEN: context.token,
        GH_API: context.apiBase || 'https://api.github.com',
        GH_REPO: context.repoSlug || '',
    }
    if (context.apiBase && context.apiBase !== 'https://api.github.com') {
        env.GH_HOST = context.apiBase.replace(/^https?:\/\//, '').replace(/\/api\/v3$/, '')
    }
    return env
}

// The GitLab REST API env. `apiBase` and `repoPath` come from the token's own binding
// (vmRepoTokenBinding.js), never from the member-writable project doc. GITLAB_PROJECT is the
// URL-encoded path, which the API accepts wherever it takes a project id.
function buildGitlabApiEnv(context) {
    return {
        GITLAB_TOKEN: context.token,
        GITLAB_API: context.apiBase,
        GITLAB_PROJECT: encodeURIComponent(context.repoPath),
    }
}

function buildRepoApiEnv(context) {
    return context.provider === 'gitlab' ? buildGitlabApiEnv(context) : buildGithubApiEnv(context)
}

// AM-1304: a VM run that is not a coding task (research, data, document) gets no checkout, but
// when the project has a repository and the requesting user's token is bound to it, it may use
// that repository through the provider's REST API: pipeline status, pull/merge requests, issues.
// Before, only "prototype" runs received the token, so "check the pipeline" runs could not see
// anything. GitLab came later (2026-12-03): a non-coding run on a GitLab project got no token at
// all, the likely cause of a merge request run failing with "HTTP Basic: Access denied". The
// context carries no push identity or git credential helper.
function buildRepoApiContext(gitContext) {
    if (!gitContext || !gitContext.enabled || !gitContext.token) return null
    if (gitContext.provider === 'github') {
        return {
            enabled: true,
            provider: 'github',
            token: gitContext.token,
            apiBase: gitContext.apiBase || 'https://api.github.com',
            repoSlug: gitContext.repoSlug || '',
            repoUrl: gitContext.repoUrl || '',
            baseBranch: gitContext.baseBranch || 'main',
        }
    }
    if (gitContext.provider === 'gitlab' && gitContext.apiBase && gitContext.repoPath) {
        return {
            enabled: true,
            provider: 'gitlab',
            token: gitContext.token,
            apiBase: gitContext.apiBase,
            repoPath: gitContext.repoPath,
            repoUrl: gitContext.repoUrl || '',
            baseBranch: gitContext.baseBranch || 'main',
        }
    }
    return null
}

// How to read CI through the GitHub REST API. curl first: the gh CLI is not guaranteed in the
// sandbox (E2B's prebuilt agent templates may lack it). A 403 names the missing token permission
// instead of letting the agent guess or give up with "I cannot see this".
function buildGithubCiReadingLines() {
    return [
        '## Reading CI / pipeline status',
        'You can read GitHub Actions runs, jobs, logs and commit statuses of this repository with curl ' +
            '(add -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" to every call). ' +
            'If `command -v gh` succeeds you may use `gh run list` / `gh run view <id> --log-failed` instead; it is authenticated via $GH_TOKEN.',
        '- Latest workflow runs: curl -sS "$GH_API/repos/$GH_REPO/actions/runs?per_page=10" (add &branch=<branch> or &head_sha=<sha> to narrow it).',
        '- Jobs and steps of one run: curl -sS "$GH_API/repos/$GH_REPO/actions/runs/<run_id>/jobs".',
        '- Log of one job: curl -sSL "$GH_API/repos/$GH_REPO/actions/jobs/<job_id>/logs" | tail -n 200 (it redirects to the log file).',
        '- Combined commit status (preview deploys and other external checks): curl -sS "$GH_API/repos/$GH_REPO/commits/<sha or branch>/status".',
        '- A pull request\'s head commit: curl -sS "$GH_API/repos/$GH_REPO/pulls/<number>" (field head.sha), then query its runs and status as above.',
        'If GitHub answers 403 "Resource not accessible by personal access token" (or 404 for a run you can see on github.com), the token lacks a permission. ' +
            'Do not guess the result: say exactly which permission is missing (Actions: read for runs, jobs and logs; Commit statuses: read for statuses) ' +
            'and that the user can add it by editing the token on GitHub (Settings → Developer settings → Personal access tokens); the token value stays the same, so nothing needs reconnecting in Alldone.',
    ]
}

// GitLab CI reads and explicitly requested mutations through the REST API. glab may be absent.
function buildGitlabCiReadingLines() {
    return [
        '## Reading CI / pipeline status (GitLab)',
        'You can read pipelines, jobs, job logs and merge requests of this repository with curl ' +
            '(add -H "PRIVATE-TOKEN: $GITLAB_TOKEN" to every call). $GITLAB_API is the API base and $GITLAB_PROJECT the URL-encoded project path.',
        '- Latest pipelines: curl -sS "$GITLAB_API/projects/$GITLAB_PROJECT/pipelines?per_page=10" (add &ref=<branch> or &sha=<sha> to narrow it).',
        '- Jobs of one pipeline: curl -sS "$GITLAB_API/projects/$GITLAB_PROJECT/pipelines/<pipeline_id>/jobs".',
        '- Log of one job: curl -sS "$GITLAB_API/projects/$GITLAB_PROJECT/jobs/<job_id>/trace" | tail -n 200.',
        '- Retrying a failed job, ONLY when the objective explicitly asks to deploy again or retry it: ' +
            'first resolve the requested environment, ref and job from the latest relevant pipelines. For a deployment, verify the failed job is on the current deployment ref and that no newer or active deployment already covers the change. ' +
            'Retry the specific failed job with curl --fail-with-body -sS -X POST "$GITLAB_API/projects/$GITLAB_PROJECT/jobs/<job_id>/retry" -H "PRIVATE-TOKEN: $GITLAB_TOKEN". ' +
            'Poll the returned job ID and any dependent deploy jobs to verify the result. If the request times out, re-read the pipeline jobs before trying again. ' +
            'On failure, report the job URL and the GitLab error without exposing credentials.',
        '- One merge request: curl -sS "$GITLAB_API/projects/$GITLAB_PROJECT/merge_requests/<iid>" (fields state, sha, detailed_merge_status, head_pipeline, merge_commit_sha).',
        '- Merging, ONLY when the objective explicitly asks to merge that merge request: ' +
            'curl -sS -X PUT "$GITLAB_API/projects/$GITLAB_PROJECT/merge_requests/<iid>/merge" -H "PRIVATE-TOKEN: $GITLAB_TOKEN" --data "sha=<the head sha you checked>" ' +
            '(add --data "auto_merge=true" to merge once its pipeline succeeds; older GitLab versions call it merge_when_pipeline_succeeds). ' +
            'The sha guard makes GitLab refuse the merge if the branch moved after you checked it. Never skip a failed pipeline.',
        'If GitLab answers 401 or 403, the token lacks access: do not guess the result. Say that it needs the "api" scope (and at least the Developer role; merging into a protected branch needs a role that may merge there) ' +
            'and that the user can create a new token with that scope and reconnect the repository in the project settings.',
    ]
}

// The prompt section for a run that has API access to the connected repository but no checkout.
function buildRepoApiPromptLines(repoApiContext) {
    const leftoverCheckout =
        `A checkout from an earlier run may still be at ${REPO_DIR}, but git fetch and git push are not authenticated in this run: ` +
        'use the REST API instead, and do not try to read the token from git.'
    if (repoApiContext.provider === 'gitlab') {
        return [
            '',
            '# Connected GitLab repository (API access, no checkout)',
            `The project is connected to the GitLab repository ${repoApiContext.repoPath || repoApiContext.repoUrl} ` +
                `(base branch "${repoApiContext.baseBranch}"). This task type gets no checkout and no git push credentials, ` +
                "but you can use the repository through the GitLab REST API v4 with the requesting user's token: " +
                '$GITLAB_TOKEN, the API base $GITLAB_API and the URL-encoded project path $GITLAB_PROJECT are in the environment.',
            'Use it to read what the objective needs: pipeline and deploy status, merge requests, issues, commits, files ' +
                '(e.g. curl -sS "$GITLAB_API/projects/$GITLAB_PROJECT/repository/files/<url-encoded path>/raw?ref=<branch>" -H "PRIVATE-TOKEN: $GITLAB_TOKEN"). ' +
                'Do NOT change anything in the repository (no pushes, comments, approvals, merges, pipeline retries or new pipelines) unless the objective explicitly asks for that exact action. ' +
                'Code changes belong in a coding task, which works in a checkout and opens a Merge Request.',
            leftoverCheckout,
            'NEVER print, echo, log, or persist the token.',
            '',
            ...buildGitlabCiReadingLines(),
        ]
    }
    return [
        '',
        '# Connected GitHub repository (API access, no checkout)',
        `The project is connected to the GitHub repository ${repoApiContext.repoSlug || repoApiContext.repoUrl} ` +
            `(base branch "${repoApiContext.baseBranch}"). This task type gets no checkout and no git push credentials, ` +
            "but you can READ the repository through the GitHub REST API with the requesting user's token: " +
            '$GITHUB_TOKEN (also $GH_TOKEN), the API base $GH_API and the repository $GH_REPO are in the environment.',
        'Use it to read what the objective needs: pipeline and deploy status, pull requests, issues, commits, files ' +
            '(e.g. curl -sS "$GH_API/repos/$GH_REPO/contents/<path>?ref=<branch>" -H "Accept: application/vnd.github.raw+json" -H "Authorization: Bearer $GITHUB_TOKEN"). ' +
            'Do NOT change anything in the repository (no pushes, comments, reviews, merges, re-runs or workflow dispatches) unless the objective explicitly asks for that exact action. ' +
            'Code changes belong in a coding task, which works in a checkout and opens a Pull Request.',
        leftoverCheckout,
        'NEVER print, echo, log, or persist the token.',
        '',
        ...buildGithubCiReadingLines(),
    ]
}

function getGitProviderName(gitContext) {
    return gitContext.provider === 'github' ? 'GitHub' : 'GitLab'
}

// Clone (or refresh, on resume) the repo and configure git auth before the agent runs.
// Throws a user-facing error on failure so the job fails+refunds instead of running blind.
async function setupGitRepo(sandbox, gitContext, correlationId, { preserveWorktree = false } = {}) {
    await sandbox.files.write('/home/user/git-setup.sh', GIT_SETUP_SCRIPT)
    let stderr = ''
    let stdout = ''
    try {
        await sandbox.commands.run('bash /home/user/git-setup.sh', {
            envs: {
                ...buildGitEnv(gitContext),
                GIT_PRESERVE_WORKTREE: preserveWorktree ? 'true' : 'false',
            },
            timeoutMs: 5 * 60 * 1000,
            onStdout: d => {
                stdout += d
            },
            onStderr: d => {
                stderr += d
            },
        })
    } catch (err) {
        const providerName = getGitProviderName(gitContext)
        if (stderr.includes(GIT_UNRELATED_HISTORY_MARKER)) {
            throw new Error(
                `This thread belongs to a repository the project was connected to before. Its branch has no common history with "${gitContext.baseBranch}" in the ${providerName} repository that is connected now, so the run was stopped before anything could be pushed there. ` +
                    'Please start a new thread for work in the connected repository. The files in this VM were not changed.'
            )
        }
        // git error text won't contain the token (the credential helper output is not echoed).
        const detail = (stderr || err.message || '').substring(0, 300)
        throw new Error(`Could not prepare the connected ${providerName} repository. ${detail}`)
    }
    const setupResult = (stdout || '').match(/GIT_SETUP_OK branch=(\S+) head=(\S+) base=(\S+) preserve=(\S+)/)
    console.log('🖥️ VM JOB: git repo ready', {
        correlationId,
        branch: setupResult?.[1] || null,
        head: setupResult?.[2] || null,
        base: setupResult?.[3] || null,
        preserveWorktree: setupResult?.[4] === 'true',
    })
}

// Read the requesting user's connected Google Cloud project (if any) and mint a short-lived,
// read-only access token for this run. Best-effort: any failure just means the task runs without
// GCP access (it never blocks the job). Applies to every task type, not just coding. The token
// (~1h TTL) is minted fresh each run and injected per-command via envs — it is never written to
// disk or captured in the paused-session snapshot, exactly like the git token.
async function loadGcpContext(vmJob) {
    try {
        const userId = vmJob.requestUserId
        if (!userId || !vmJob.projectId) return null
        const snap = await admin.firestore().doc(`users/${userId}/private/gcpAuth_${vmJob.projectId}`).get()
        if (!snap.exists) return null
        const data = snap.data() || {}
        if (!data.serviceAccountKey) return null
        const { mintGcpAccessToken, parseServiceAccountKey } = require('../Gcp/gcpConnect')
        const sa = parseServiceAccountKey(data.serviceAccountKey)
        const { accessToken, expiresAtMs } = await mintGcpAccessToken(sa)
        snap.ref.set({ lastUsed: Date.now() }, { merge: true }).catch(() => {})
        return {
            enabled: true,
            gcpProjectId: data.gcpProjectId || sa.project_id || '',
            accessToken,
            expiresAtMs,
            capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
        }
    } catch (error) {
        console.warn('🖥️ VM JOB: failed loading GCP context', {
            correlationId: vmJob.correlationId,
            error: error.message,
        })
        return null
    }
}

// The per-command env carrying the short-lived read-only GCP token into the sandbox. Standard
// names so both raw curl (referenced in the prompt) and the gcloud CLI (if present) pick it up.
function buildGcpEnv(gcpContext) {
    return {
        GCP_ACCESS_TOKEN: gcpContext.accessToken,
        CLOUDSDK_AUTH_ACCESS_TOKEN: gcpContext.accessToken,
        GOOGLE_CLOUD_PROJECT: gcpContext.gcpProjectId,
        CLOUDSDK_CORE_PROJECT: gcpContext.gcpProjectId,
    }
}

/**
 * Update the single live status comment in place (created when the job started).
 * Falls back to creating a new comment if no commentId was recorded.
 */
async function writeStatusComment(
    pendingWebhook,
    text,
    {
        isFinal = false,
        output = null,
        mediaContext = null,
        assistantRunStatus = null,
        interaction = null,
        failureReason = null,
        goalNotReached = false,
    } = {}
) {
    const { projectId, objectType = 'tasks', objectId, assistantId, statusCommentId } = pendingWebhook
    const db = admin.firestore()
    const commentPathBase = `chatComments/${projectId}/${objectType}/${objectId}/comments`

    const commentId = statusCommentId || Date.now().toString() + '-' + Math.random().toString(36).substring(2, 10)
    const runStatus = assistantRunStatus || (isFinal ? 'completed' : 'running')
    const runIsActive =
        runStatus === 'running' || runStatus === 'awaiting_user' || runStatus === VM_JOB_CANCEL_REQUESTED_STATUS
    const commentPayload = {
        // A legacy job may be missing assistant identity in both persisted records. An existing
        // status comment already has its creator, so merge the result without replacing it. Never
        // guess a default assistant merely to make the callback writable.
        ...(assistantId ? { creatorId: assistantId } : {}),
        commentText: text,
        originalContent: text,
        commentType: 'STAYWARD_COMMENT',
        lastChangeDate: Timestamp.now(),
        fromAssistant: true,
        isLoading: runIsActive,
        isThinking: false,
        assistantRun: {
            kind: 'vm_job',
            runId: pendingWebhook.correlationId,
            requestUserId: pendingWebhook.userId,
            status: runStatus,
            ...(interaction ? { interaction } : {}),
        },
    }
    if (runStatus === VM_JOB_CANCELLED_STATUS) commentPayload.assistantRun.cancelledAt = Date.now()
    if (runStatus === VM_JOB_INTERRUPTED_STATUS) commentPayload.assistantRun.interruptedAt = Date.now()
    if (runStatus === 'failed') commentPayload.assistantRun.failedAt = Date.now()
    if (runStatus === 'completed') commentPayload.assistantRun.completedAt = Date.now()
    if (Array.isArray(mediaContext) && mediaContext.length) {
        commentPayload.mediaContext = mediaContext
    }
    if (isFinal && output != null) {
        commentPayload.webhookData = { output, correlationId: pendingWebhook.correlationId, kind: 'vm_job' }
        // The live VM status comment is created before the assistant's "started" reply.
        // When it becomes the final answer, move it to completion time so chronological
        // chat views show: user request -> VM started confirmation -> VM result.
        commentPayload.created = Date.now()
    } else if (runStatus === 'awaiting_user') {
        // AT-3240: a question, plan review or approval reuses the live status comment, which is
        // dated when the VM started. Left there, the question card appeared among older messages
        // (above the handoff reply and anything said while the VM worked). Date it at the moment
        // the question was asked so it is the newest message on every device and after reload;
        // later messages still follow it. Using the interaction's own timestamp keeps a retried
        // write idempotent. Plain progress writes keep their date so edits never reorder the chat.
        commentPayload.created = Number(interaction?.createdAt) || Date.now()
    }

    if (!statusCommentId && !assistantId) {
        console.warn('🖥️ VM JOB: Cannot create fallback status comment without originating assistant', {
            correlationId: pendingWebhook.correlationId,
        })
        return false
    }

    try {
        if (statusCommentId) {
            await db.doc(`${commentPathBase}/${commentId}`).set(commentPayload, { merge: true })
        } else {
            commentPayload.created = Date.now()
            await db.doc(`${commentPathBase}/${commentId}`).set(commentPayload)
        }
    } catch (error) {
        console.warn('🖥️ VM JOB: Failed writing status comment', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
        return false
    }

    // Keep the chat object / parent object comment preview in sync and emit the
    // same unread/notification metadata as a normal assistant message. A failed or
    // cancelled run is also a settled result that users should see in the task list.
    // The idempotency marker on the comment prevents retries from incrementing twice.
    const isSettled =
        isFinal ||
        runStatus === 'failed' ||
        runStatus === VM_JOB_CANCELLED_STATUS ||
        runStatus === VM_JOB_INTERRUPTED_STATUS
    const settledUnfinished =
        runStatus === 'failed' || runStatus === VM_JOB_CANCELLED_STATUS || runStatus === VM_JOB_INTERRUPTED_STATUS
    if (isSettled) {
        try {
            await applyVmCompletionMetadata(pendingWebhook, commentId, text, {
                // A successful task VM hands the thread back to its selected assistant.
                // Failed and cancelled runs still settle the status/comment metadata above,
                // but must not opt the user back into assistant replies.
                activateTaskAssistant: objectType === 'tasks' && isFinal && runStatus === 'completed',
                // ...and they hand the task itself to the user who asked for the run, so the
                // unfinished work is visible and actionable instead of parked on the assistant.
                // So does a run that ended cleanly but missed its goal: its workflow step stays.
                failureHoldUserId: settledUnfinished || goalNotReached ? pendingWebhook.userId : null,
                failureReason: settledUnfinished
                    ? failureReason || runStatus
                    : goalNotReached
                      ? GOAL_NOT_REACHED_FAILURE_REASON
                      : null,
            })
        } catch (error) {
            console.warn('🖥️ VM JOB: Failed applying completion metadata', {
                correlationId: pendingWebhook.correlationId,
                error: error.message,
            })
        }
    } else {
        try {
            await syncVmStatusCommentPreview(pendingWebhook, text)
        } catch (error) {
            console.warn('🖥️ VM JOB: Failed syncing live status preview', {
                correlationId: pendingWebhook.correlationId,
                error: error.message,
            })
        }
    }
    return true
}

/**
 * Build the prompt fed to Claude Code inside the sandbox.
 */
/**
 * The prompt section for the project's assistant tools (vmMcpProxy). Names the apps so the agent
 * knows what is there before it lists the tools, and says how they authenticate, so it never tries
 * to reach those services with credentials of its own (AM-1317).
 */
function buildProjectToolsPromptLines(projectToolsContext) {
    const serverName = projectToolsContext.serverName || 'project_tools'
    const apps = (Array.isArray(projectToolsContext.apps) ? projectToolsContext.apps : []).map(
        app =>
            `- ${app.name} (${app.toolCount} tool${app.toolCount === 1 ? '' : 's'})${
                app.summary ? `: ${app.summary}` : ''
            }`
    )
    return [
        "# Project tools (the project's assistants)",
        `The MCP server "${serverName}" gives you the tools of this project's assistants, for example an alldone.team specialist's app:`,
        ...apps,
        'Every call runs as the user who started this task, with their own accounts, data and permissions, and some actions cost them Gold. ' +
            'Use these tools when the objective needs them; do not call them just to explore, and do not repeat a paid action without a reason.',
        `The "${serverName}" server is already signed in. Never try to reach these services (for example alldone.team) directly ` +
            'or with credentials of your own: there are none in this VM, and the MCP server is the only way in.',
    ]
}

/**
 * The browsing rules every VM run gets (AT-3141). Three cases, kept apart because one blanket
 * "do not start an unshared browser" blocked a local headless check of a merge request:
 *
 *   - local browser tests of the run's own build against localhost or an isolated emulator/test
 *     environment with synthetic data: allowed, with the guard rails that keep them from reaching
 *     real services (a local app can still be wired to production);
 *   - reading public web pages without signing in, typing or submitting: allowed with a headless
 *     browser in the VM (the reviewer's choice on AT-3141);
 *   - interactive work on the real web (sign-ins, real accounts, forms, production data): only in
 *     the shared Alldone browser the user can watch and take over, and only named when its tools
 *     really reach this run (`projectToolsContext.sharedBrowser`, see vmMcpProxy
 *     findSharedBrowserTools) and the run has a task to bind the session to. Otherwise the agent
 *     reports the limitation; there is no unshared fallback.
 */
function buildBrowsingPromptLines(vmJob, projectToolsContext = null) {
    const taskId = (vmJob.objectType || 'tasks') === 'tasks' && vmJob.objectId ? String(vmJob.objectId) : ''
    const browserToolNames =
        projectToolsContext && projectToolsContext.enabled && projectToolsContext.sharedBrowser
            ? projectToolsContext.sharedBrowser.toolNames || []
            : []
    const serverName = (projectToolsContext && projectToolsContext.serverName) || 'project_tools'
    const sharedBrowserAvailable = !!taskId && browserToolNames.length > 0

    const lines = [
        '# Browsers and browser tests',
        '1. Local browser tests are allowed. You may run a headless browser (e.g. Playwright or Puppeteer) in this VM against an app you started yourself ' +
            'on localhost, or against an isolated emulator or test environment, using only synthetic test data. Conditions: no real credentials or ' +
            'user accounts, no production Firebase project, no production APIs or production data, and none of the tokens in this VM ' +
            '(repository, Google Cloud or proxy tokens) in the app under test. A local app can still talk to real services: before you start it, ' +
            'check its configuration (env files, Firebase config, API base URLs, third-party keys) and point it at local emulators or a dedicated ' +
            'test project, or block or stub those calls. Such tests are not risk-free. If you cannot rule out that a test signs in to a real ' +
            'account, writes real data, sends email or messages, charges money or triggers another external side effect, do not run it; say why ' +
            'in your final message. Report what you tested and how.',
        '2. Reading public web pages is allowed with a headless browser in this VM only for reading: no signing in, no cookies or credentials ' +
            'of real accounts, no typing into fields, and nothing that submits, books, buys, posts, sends, deletes or otherwise changes something. ' +
            'Plain HTTP reads (web search, fetching documentation, downloading packages) are not browsing and stay allowed.',
    ]
    if (sharedBrowserAvailable) {
        lines.push(
            '3. Interactive browsing on the real web (signing in, real accounts, forms, submitting anything, or production data in a browser) ' +
                `happens only in the shared Alldone browser: the tools ${browserToolNames.join(', ')} of the MCP server "${serverName}". ` +
                `Pass taskId ${taskId} on every call, so the user can see that session and take control of it. ` +
                'Do not do this work in a browser you start inside the VM or with any other browser tool.'
        )
    } else {
        lines.push(
            '3. Interactive browsing on the real web (signing in, real accounts, forms, submitting anything, or production data in a browser) ' +
                `is not possible in this run: ${
                    taskId
                        ? 'the shared Alldone browser, which the user can watch and take over, is not connected to it'
                        : 'it has no Alldone task to bind the shared Alldone browser to, so the user could not watch or take over that session'
                }. ` +
                'Do not do it with a browser you start inside the VM, with another MCP or browser tool, or with scripted HTTP sign-ins. ' +
                'If the objective needs it, do everything else, then say clearly in your final message which step needed interactive browsing ' +
                'and that the shared browser was not available, so the user can do that step or connect the shared browser.'
        )
    }
    return lines
}

function buildAgentPrompt(
    vmJob,
    gitContext = null,
    gcpContext = null,
    repoApiContext = null,
    projectToolsContext = null
) {
    const profile = TASK_TYPE_PROFILES[vmJob.taskType] || TASK_TYPE_PROFILES.research
    const parts = [profile, '', `# Objective`, vmJob.objective]
    if (vmJob.deliverable) {
        parts.push('', `# Expected deliverable`, vmJob.deliverable)
    }
    if (vmJob.packagedContext) {
        parts.push(
            '',
            `# Background context (provided from the app — also written to /home/user/context.md)`,
            vmJob.packagedContext
        )
    }
    if (vmJob.threadContext) {
        parts.push(
            '',
            '# Originating chat thread context (also written to /home/user/context.md)',
            'Context from the Alldone chat thread this task was created in — who the user is, the project, ' +
                'your assistant persona, the conversation so far, files shared in the thread, and the ' +
                "user's date/time and language. Use it to ground your work and match the intent and language " +
                'already established; do not ask for details already provided here.',
            vmJob.threadContext
        )
    }
    if (gitContext && gitContext.enabled) {
        const base = gitContext.baseBranch
        const isGithub = gitContext.provider === 'github'
        const providerName = getGitProviderName(gitContext)
        const reqName = isGithub ? 'Pull Request' : 'Merge Request'
        parts.push(
            '',
            '# Connected Git repository',
            `You are working inside a Git checkout of the project's connected ${providerName} repository at ${REPO_DIR} ` +
                `(already cloned and authenticated, with the base branch "${base}" checked out). This is your working directory — make your code changes there.`,
            `Only deliver the work as a ${providerName} ${reqName} when you actually changed repository files. Do NOT push to the base branch directly:`,
            `1. Create a new branch off "${base}": git checkout -b ai/<short-descriptive-slug>`,
            '2. Make your edits.',
            '3. Before committing, run git status --short and/or git diff --quiet. If there is no repository diff, do NOT commit, push, or open a Pull/Merge Request; just explain the answer or why no code change was needed in your final message.',
            '4. If there are actual repository changes, commit them with clear, conventional commit messages.',
            `Repository dependencies may already be pre-installed at ${REPO_DIR}/node_modules — this project seeds cold VMs from a pre-baked environment when one is available. Before installing: if ${REPO_DIR}/node_modules already exists and the lockfile is unchanged, skip installation entirely. Only install when the requested change or a necessary lint/test/build verification actually requires it, and never for explanation-only work. When you do install and ${REPO_DIR}/node_modules is already present, use the INCREMENTAL installer (npm install / yarn install / pnpm install) — do NOT run a clean install (npm ci, or --frozen-lockfile variants that wipe node_modules), which throws away the pre-baked modules and cache and makes the run far slower.`
        )
        if (isGithub) {
            parts.push(
                '5. Push the branch: git push -u origin HEAD',
                `6. Open the Pull Request with the GitHub CLI (already authenticated via $GH_TOKEN): gh pr create --base ${base} --head <your-branch> --title "<concise title>" --body "<summary of the change>"`,
                '   The gh command prints the Pull Request URL. If gh is not installed, instead POST to the GitHub REST API with curl: ' +
                    `curl -sS -X POST "$GH_API/repos/$GH_REPO/pulls" -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" -d '{"title":"<title>","head":"<your-branch>","base":"${base}","body":"<summary>"}'  (read the "html_url" field from the JSON response).`,
                '7. Copy the Pull Request URL into your final message so the user can review it.',
                '',
                ...buildGithubCiReadingLines()
            )
        } else {
            parts.push(
                '5. Push the branch AND open the Merge Request in a single command:',
                `   git push -u origin HEAD -o merge_request.create -o merge_request.target=${base} -o merge_request.title="<concise title>" -o merge_request.remove_source_branch`,
                '6. GitLab prints the Merge Request URL on stderr right after the push — copy that URL into your final message so the user can review it.'
            )
            if (gitContext.apiBase && gitContext.repoPath) {
                parts.push('', ...buildGitlabCiReadingLines())
            }
        }
        parts.push(
            'If git push, gh pr create, or the REST API call fails with a transient network or DNS error, wait briefly and retry before reporting failure.',
            'Authentication is already configured via a git credential helper. Do NOT change git remotes, credentials, or config, and never print, echo, or commit any tokens. ' +
                `If a direct push to the base branch is rejected because it is protected, that is expected — open a ${reqName} instead.`,
            `If you made repository changes, your final message MUST include the ${reqName} URL (or, if you genuinely could not open one, a clear explanation of why). If you made no repository changes, your final message MUST say that no ${reqName} was opened because no code change was needed.`
        )
    }
    if (repoApiContext && repoApiContext.enabled && !(gitContext && gitContext.enabled)) {
        parts.push(...buildRepoApiPromptLines(repoApiContext))
    }
    if (gitContext && gitContext.repoTokenMismatch) {
        parts.push(
            '',
            '# Connected Git repository (not available)',
            "The project's connected repository is not the repository the requesting user's access token was validated for, " +
                'so no repository was cloned and no repository credentials are available in this run. If the task needs the ' +
                'repository, say so in your final message and ask the user to reconnect the repository (with their token) in the project settings.'
        )
    }
    if (gcpContext && gcpContext.enabled) {
        const caps = []
        if (gcpContext.capabilities.includes('firestore.read')) caps.push('Firestore (documents & queries)')
        if (gcpContext.capabilities.includes('logging.read'))
            caps.push('Cloud Logging (e.g. Cloud Functions / Cloud Run logs)')
        if (gcpContext.capabilities.includes('bigquery.read')) caps.push('BigQuery (datasets & read-only SQL queries)')
        if (gcpContext.capabilities.includes('monitoring.read'))
            caps.push('Cloud Monitoring (metric descriptors & time series)')
        parts.push(
            '',
            '# Connected Google Cloud project (read-only)',
            `You have READ-ONLY access to the user's Google Cloud project "${gcpContext.gcpProjectId}"${
                caps.length ? ` — available: ${caps.join('; ')}` : ''
            }. A short-lived read-only access token is in the environment as $GCP_ACCESS_TOKEN (also exported as ` +
                '$CLOUDSDK_AUTH_ACCESS_TOKEN for the gcloud CLI), and the project id as $GOOGLE_CLOUD_PROJECT.',
            'The token is read-only and expires shortly after this task. NEVER print, echo, log, or persist it. ' +
                'Only read what the task actually needs; any write/delete call will fail by design.',
            'Prefer the REST APIs with curl (gcloud may not be installed in this sandbox):',
            '- Read one Firestore document:',
            '    curl -sS "https://firestore.googleapis.com/v1/projects/$GOOGLE_CLOUD_PROJECT/databases/(default)/documents/<collection>/<docId>" -H "Authorization: Bearer $GCP_ACCESS_TOKEN"',
            '- List / page a Firestore collection (nested paths use collection/doc/collection, e.g. goldStats/daily/days):',
            '    curl -sS "https://firestore.googleapis.com/v1/projects/$GOOGLE_CLOUD_PROJECT/databases/(default)/documents/<collectionPath>?pageSize=100" -H "Authorization: Bearer $GCP_ACCESS_TOKEN"',
            '- Structured query: POST to ".../documents:runQuery" with the same Authorization header and a JSON body ' +
                'like {"structuredQuery":{"from":[{"collectionId":"<collection>"}],"limit":50}}.',
            '- Read recent logs: POST to "https://logging.googleapis.com/v2/entries:list" with the same Authorization ' +
                'header and a JSON body like {"resourceNames":["projects/$GOOGLE_CLOUD_PROJECT"],"filter":"resource.type=\\"cloud_run_revision\\"","orderBy":"timestamp desc","pageSize":50} ' +
                '(resource.type="cloud_run_revision" targets 2nd-gen Cloud Functions / Cloud Run; substitute the real project id for $GOOGLE_CLOUD_PROJECT inside the JSON).',
            '- BigQuery (datasets & read-only SQL, e.g. billing exports): GET "https://bigquery.googleapis.com/bigquery/v2/projects/$GOOGLE_CLOUD_PROJECT/datasets" or POST to ' +
                '"https://bigquery.googleapis.com/bigquery/v2/projects/$GOOGLE_CLOUD_PROJECT/queries" with the same Authorization header and a JSON body like ' +
                '{"query":"SELECT ... LIMIT 100","useLegacySql":false} (set "location":"EU" if the dataset lives in EU; requires BigQuery dataViewer + jobUser IAM roles on the connected service account).',
            '- Cloud Monitoring (metrics & time series): GET "https://monitoring.googleapis.com/v3/projects/$GOOGLE_CLOUD_PROJECT/metricDescriptors?pageSize=50" or ' +
                'GET "https://monitoring.googleapis.com/v3/projects/$GOOGLE_CLOUD_PROJECT/timeSeries" with URL-encoded filter, interval.startTime, and interval.endTime query params ' +
                '(or POST MQL to ".../timeSeries:query"; requires Monitoring Viewer IAM role on the connected service account).'
        )
    }
    if (projectToolsContext && projectToolsContext.enabled) {
        parts.push('', ...buildProjectToolsPromptLines(projectToolsContext))
    }
    parts.push('', ...buildBrowsingPromptLines(vmJob, projectToolsContext))
    parts.push(
        '',
        'Work autonomously to completion. Your final message will be delivered verbatim to the user as the result, so make it a complete, self-contained answer.',
        'The VM host owns all task-thread delivery and attributes it to the invoking assistant. Do not use an Alldone app, MCP tool, API, or task-update/comment tool to post your result, progress, status, or questions into the originating task/thread yourself; that would create a duplicate user-authored comment. Return normal output in your final message. In interactive mode, ask through the native interaction mechanism so the host can present the question with the correct assistant identity.',
        'IMPORTANT: Do not create an output file just to return a normal text/chat answer. Put the answer directly in your final message unless the user asked for a file or you genuinely produced an artifact.',
        'If you produce deliverable files (documents, HTML, spreadsheets, images, datasets, etc.) outside the repository, SAVE them into /home/user/output/ using an absolute path. The host publishes each deliverable once as a project artifact and adds its user-facing link automatically. Do not repeat file links, storage URLs, local output paths, attachment listings, or claims that a file is attached in your final answer. Do not paste file contents or base64; return your findings and let the host present the artifact.',
        'A folder in /home/user/output/ containing index.html becomes one web artifact (relative links keep working, give the page a <title>); every other file becomes its own artifact. To revise an earlier deliverable, write to the same output path. Changed content becomes a new version; unchanged output is reused. Do not recreate a file merely to inspect, download, or attach it elsewhere.',
        ...buildGoalOutcomePromptLines(vmJob)
    )
    return parts.join('\n')
}

// --- Generated-file (artifact) return ---

const ARTIFACT_DIR = '/home/user/output'
const MAX_ARTIFACTS = 10
const MAX_ARTIFACT_BYTES = 20 * 1024 * 1024 // 20 MB per file
const MAX_ARTIFACTS_TOTAL_BYTES = 40 * 1024 * 1024 // 40 MB total

// Chat attachment token — mirrors ATTACHMENT_TRIGGER in components/Feeds/Utils/HelperFunctions.js.
// Embedding `${T}{url}${T}{name}${T}false` as a space-delimited word in the comment text makes the
// chat render an inline, downloadable FileDownloadableTag. (The mediaContext array alone does NOT
// produce the inline download; without a token a bare filename gets auto-linkified to a bogus URL.)
const ATTACHMENT_TRIGGER = 'EbDsQTD14ahtSR5'

// Build the space-delimited attachment tokens for the comment text from uploaded files.
function buildAttachmentTokens(mediaContext) {
    return mediaContext
        .map(m => {
            const name = (m.fileName || 'file').replace(/\s+/g, '_') // tokens must be whitespace-free
            return `${ATTACHMENT_TRIGGER}${m.storageUrl}${ATTACHMENT_TRIGGER}${name}${ATTACHMENT_TRIGGER}false`
        })
        .join(' ')
}

function buildVmFinalCommentText(output, mediaContext) {
    const message = String(output || '').trim()
    if (!Array.isArray(mediaContext) || !mediaContext.length) return message

    return `${buildAttachmentTokens(mediaContext)}\n\n${message}`
}

const MIME_BY_EXT = {
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    json: 'application/json',
    txt: 'text/plain',
    md: 'text/markdown',
    csv: 'text/csv',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    webp: 'image/webp',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    zip: 'application/zip',
}

function mimeForFile(name) {
    const ext = (name.split('.').pop() || '').toLowerCase()
    return MIME_BY_EXT[ext] || 'application/octet-stream'
}

// Pull deliverable files the agent wrote to /home/user/output out of the sandbox.
// Best-effort: returns [] on any failure so a file hiccup never fails the whole job.
async function collectArtifacts(sandbox, correlationId, sinceMs = 0) {
    try {
        let entries
        try {
            entries = await sandbox.files.list(ARTIFACT_DIR, { depth: 5 })
        } catch (_) {
            return [] // dir missing / empty
        }
        // On a resumed session, only collect files written/modified during THIS run, so we
        // don't re-attach deliverables from previous runs that are still in /home/user/output.
        const skewMs = 5000
        const files = (entries || []).filter(e => {
            if (!((e.type === 'file' || e.type === undefined) && e.size > 0)) return false
            if (!sinceMs) return true
            const mt = e.modifiedTime ? new Date(e.modifiedTime).getTime() : 0
            return mt === 0 || mt >= sinceMs - skewMs
        })
        const artifacts = []
        let totalBytes = 0
        for (const entry of files) {
            if (artifacts.length >= MAX_ARTIFACTS) break
            if (entry.size > MAX_ARTIFACT_BYTES) {
                console.warn('🖥️ VM JOB: skipping oversized artifact', {
                    correlationId,
                    name: entry.name,
                    size: entry.size,
                })
                continue
            }
            if (totalBytes + entry.size > MAX_ARTIFACTS_TOTAL_BYTES) break
            try {
                const data = await sandbox.files.read(entry.path, { format: 'bytes' })
                const buffer = Buffer.from(data)
                totalBytes += buffer.length
                artifacts.push({
                    fileName: entry.name,
                    relativePath:
                        typeof entry.path === 'string' && entry.path.startsWith(`${ARTIFACT_DIR}/`)
                            ? entry.path.slice(ARTIFACT_DIR.length + 1)
                            : entry.name,
                    mimeType: mimeForFile(entry.name),
                    bytes: buffer,
                })
            } catch (error) {
                console.warn('🖥️ VM JOB: failed reading artifact', {
                    correlationId,
                    name: entry.name,
                    error: error.message,
                })
            }
        }
        if (artifacts.length) {
            console.log('🖥️ VM JOB: collected artifacts', {
                correlationId,
                count: artifacts.length,
                names: artifacts.map(a => a.fileName),
            })
        }
        return artifacts
    } catch (error) {
        console.warn('🖥️ VM JOB: collectArtifacts failed', { correlationId, error: error.message })
        return []
    }
}

// Group this run's deliverables into project artifacts and read the bytes they need while the
// sandbox is still alive (see Artifacts/vmArtifactPublisher.js). A touched web bundle is published
// whole, so its unchanged files are read too; files already read for the chat attachments are
// reused. Best effort: returns [] on any failure, the chat attachments are unaffected.
async function collectOutputArtifactGroups(sandbox, correlationId, sinceMs = 0, collected = []) {
    try {
        const { planVmOutputArtifacts } = require('../Artifacts/vmArtifactPublisher')
        let entries
        try {
            entries = await sandbox.files.list(ARTIFACT_DIR, { depth: 5 })
        } catch (_) {
            return []
        }
        const groups = planVmOutputArtifacts(entries, { outputDir: ARTIFACT_DIR, sinceMs })
        const known = new Map((collected || []).map(file => [file.relativePath, file.bytes]))
        const withBytes = []
        for (const group of groups) {
            try {
                const files = []
                for (const file of group.files) {
                    let bytes = known.get(file.relativePath)
                    if (!bytes) {
                        bytes = Buffer.from(
                            await sandbox.files.read(`${ARTIFACT_DIR}/${file.relativePath}`, { format: 'bytes' })
                        )
                    }
                    files.push({ ...file, bytes })
                }
                withBytes.push({ ...group, files })
            } catch (error) {
                console.warn('🖥️ VM JOB: could not read an output for its artifact', {
                    correlationId,
                    outputPath: group.outputPath,
                    error: error.message,
                })
            }
        }
        return withBytes
    } catch (error) {
        console.warn('🖥️ VM JOB: collectOutputArtifactGroups failed', { correlationId, error: error.message })
        return []
    }
}

// Publish the collected groups as artifacts in the host thread's project, for the requesting user.
async function publishVmOutputs(pendingWebhook, vmJob, groups) {
    if (!Array.isArray(groups) || groups.length === 0) return []
    try {
        const { publishVmOutputArtifacts } = require('../Artifacts/vmArtifactPublisher')
        const bytesByPath = new Map()
        groups.forEach(group => group.files.forEach(file => bytesByPath.set(file.relativePath, file.bytes)))
        return await publishVmOutputArtifacts({
            job: {
                projectId: pendingWebhook.projectId,
                objectType: pendingWebhook.objectType,
                objectId: pendingWebhook.objectId,
                requestUserId: vmJob.requestUserId || pendingWebhook.userId,
                assistantId: pendingWebhook.assistantId,
                correlationId: pendingWebhook.correlationId,
            },
            groups,
            readFile: async relativePath => bytesByPath.get(relativePath),
        })
    } catch (error) {
        console.warn('🖥️ VM JOB: publishing outputs as artifacts failed', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
        return []
    }
}

// --- Live activity feed from agent stream events ---

const MAX_ACTIVITY_LINES = 15

// Tool metadata can contain very large implementation details (for example a full patch in a
// shell command), so keep those labels compact. Provider-authored progress text is handled
// separately and must remain verbatim so the chat never silently cuts an agent update short.
function summarizeToolDetail(value, n) {
    const s = String(value || '')
        .replace(/\s+/g, ' ')
        .trim()
    return s.length > n ? s.substring(0, n) + '…' : s
}

function formatActivityText(value) {
    return stripVmGoalMarker(value).trim()
}

// Map a Claude Code tool_use block to a friendly, human-readable activity line.
function claudeToolLabel(name, input) {
    const i = input || {}
    switch (name) {
        case 'WebSearch':
            return `🔍 Searching the web${i.query ? `: "${summarizeToolDetail(i.query, 80)}"` : '…'}`
        case 'WebFetch':
            return `🌐 Reading ${summarizeToolDetail(i.url || '', 80)}`
        case 'Bash':
            return `💻 ${summarizeToolDetail(i.command || 'running a command', 100)}`
        case 'Read':
            return `📄 Reading ${summarizeToolDetail(i.file_path || i.path || '', 80)}`
        case 'Write':
            return `✍️ Writing ${summarizeToolDetail(i.file_path || i.path || '', 80)}`
        case 'Edit':
        case 'MultiEdit':
            return `✏️ Editing ${summarizeToolDetail(i.file_path || i.path || '', 80)}`
        case 'Glob':
        case 'Grep':
            return `🔎 Searching files${i.pattern ? `: ${summarizeToolDetail(i.pattern, 60)}` : '…'}`
        case 'TodoWrite':
            return '🗒️ Planning the work…'
        default:
            return `🔧 ${name || 'tool'}`
    }
}

// Claude Code stream-json event → mutate state { activity[], finalResult, assistantText }.
// Final answer comes from the terminal `result` event.
function appendClaudeActivity(evt, state) {
    if (!evt || typeof evt !== 'object') return
    if (evt.type === 'result') {
        if (typeof evt.result === 'string') state.finalResult = evt.result
        if (evt.usage) {
            const u = evt.usage
            const cache = (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
            const input = u.input_tokens || 0
            const output = u.output_tokens || 0
            state.usage = {
                inputTokens: input,
                outputTokens: output,
                cacheTokens: cache,
                totalTokens: input + output + cache,
                costUsd: typeof evt.total_cost_usd === 'number' ? evt.total_cost_usd : null,
            }
        }
        return
    }
    if (evt.type === 'assistant' && evt.message && Array.isArray(evt.message.content)) {
        for (const b of evt.message.content) {
            if (b && b.type === 'text' && b.text) {
                state.assistantText += b.text
                const activityText = formatActivityText(b.text)
                if (activityText) state.activity.push(`💬 ${activityText}`)
            } else if (b && b.type === 'tool_use') {
                state.activity.push(claudeToolLabel(b.name, b.input))
            }
        }
    }
}

// OpenAI Codex `exec --json` event → mutate state. There is no `result` event; the
// final answer is the last `agent_message` item's text.
function appendCodexActivity(evt, state) {
    if (!evt || typeof evt !== 'object') return
    if (evt.type === 'error') {
        state.activity.push(`⚠️ ${formatActivityText(evt.message || evt.error || 'error')}`)
        return
    }
    if (evt.type === 'turn.completed') {
        const u = evt.usage || {}
        const input = u.input_tokens || 0
        const output = u.output_tokens || 0
        const cache = u.cached_input_tokens || 0
        state.usage = {
            inputTokens: input,
            outputTokens: output,
            cacheTokens: cache,
            totalTokens: u.total_tokens || input + output,
            costUsd: null,
        }
        return
    }
    const item = evt.item
    if (!item || typeof item !== 'object') return
    const completed = evt.type === 'item.completed' || evt.type === 'item.done'
    switch (item.type) {
        case 'agent_message':
            if (typeof item.text === 'string' && item.text) {
                state.assistantText = item.text // last agent message is the final answer
                const activityText = formatActivityText(item.text)
                if (completed && activityText) state.activity.push(`💬 ${activityText}`)
            }
            break
        case 'reasoning':
            if (completed && item.text) state.activity.push(`💭 ${formatActivityText(item.text)}`)
            break
        case 'command_execution':
            if (completed) state.activity.push(`💻 ${summarizeToolDetail(item.command || 'command', 100)}`)
            break
        case 'web_search':
            if (completed)
                state.activity.push(`🔍 Searching${item.query ? `: "${summarizeToolDetail(item.query, 80)}"` : '…'}`)
            break
        case 'file_change':
            if (completed) state.activity.push('✏️ Editing files')
            break
        case 'mcp_tool_call':
            if (completed) state.activity.push(`🔧 ${summarizeToolDetail(item.tool || item.name || 'tool', 60)}`)
            break
        case 'todo_list':
        case 'plan_update':
            if (completed) state.activity.push('🗒️ Planning the work…')
            break
        default:
            break
    }
}

// Resolve the model + effort the agent will actually run with, applying the same per-agent
// defaults the worker uses to build the CLI command. Kept here so the status header shows the
// real values even when the assistant omitted agentModel / agentReasoningEffort on the tool call.
function resolveAgentRunDetails(vmJob) {
    const agent = (vmJob && vmJob.agent) || DEFAULT_AGENT
    const savedModel = (vmJob && vmJob.agentModel) || (agent === 'codex' ? DEFAULT_CODEX_MODEL : DEFAULT_CLAUDE_MODEL)
    const model = agent === 'codex' ? replaceSupersededCodexModel(savedModel) : savedModel
    const savedEffort =
        (vmJob && vmJob.agentReasoningEffort) ||
        (agent === 'codex' ? DEFAULT_CODEX_REASONING_EFFORT : DEFAULT_CLAUDE_EFFORT_LEVEL)
    const effort = agent === 'codex' && savedEffort === 'none' ? 'high' : savedEffort
    const persistedResolvedModel = vmJob?.resolvedAgentModel
    const resolvedModel =
        typeof persistedResolvedModel === 'string' &&
        persistedResolvedModel.startsWith('claude-') &&
        RUNTIME_MODEL_SAFE_PATTERN.test(persistedResolvedModel)
            ? persistedResolvedModel
            : null
    return { model, effort, ...(resolvedModel ? { resolvedModel } : {}) }
}

// Claude Code and the Agent SDK both emit a system/init event whose model is the
// concrete ID selected for an alias. A primary assistant response carries the actual
// API model too, which confirms the init value and covers older streams without init.
function resolveRuntimeAgentModel(evt, agent) {
    if (agent !== 'claude' || !evt || typeof evt !== 'object') return null

    let model = null
    if (evt.type === 'system' && evt.subtype === 'init') {
        model = evt.model
    } else if (evt.type === 'assistant' && (evt.parent_tool_use_id === null || evt.parent_tool_use_id === undefined)) {
        model = evt.message?.model
    }

    return typeof model === 'string' && RUNTIME_MODEL_SAFE_PATTERN.test(model) && model.startsWith('claude-')
        ? model
        : null
}

function applyRuntimeAgentModel(evt, agent, runDetails) {
    const resolvedModel = resolveRuntimeAgentModel(evt, agent)
    if (!resolvedModel || !runDetails || resolvedModel === runDetails.resolvedModel) return null
    runDetails.resolvedModel = resolvedModel
    return resolvedModel
}

// `credentialLabel` names the key slot rather than the harness, so an OpenRouter run driven by the
// Codex agent says "your personal OpenRouter API key". Deliberately does NOT pass agentModel /
// tokensPerGold: the Alldone-Gold rate note belongs to the launch comment, which quotes the rate
// frozen on the job — re-deriving it here could print a number different from the one being billed.
function renderVmWorkingHeader(agentLabel, runDetails, credentialMode, credentialLabel = '') {
    const displayModel = runDetails?.resolvedModel || runDetails?.model
    const suffix = runDetails ? formatAgentRunSuffix(displayModel, runDetails.effort) : ''
    const header = `🖥️ Working with ${agentLabel}${suffix} in a VM…`
    return credentialMode !== undefined
        ? `${header}\n\n${formatVmBillingStatus(agentLabel, credentialMode, '', 0, credentialLabel)}`
        : header
}

function renderActivityLog(lines, agentLabel, runDetails, credentialMode, credentialLabel = '') {
    return `${renderVmWorkingHeader(agentLabel, runDetails, credentialMode, credentialLabel)}\n\n${lines
        .slice(-MAX_ACTIVITY_LINES)
        .join('\n')}`
}

function renderVmInteractionStatus(interaction, agentLabel) {
    if (interaction?.kind === 'plan_review') return `🗒️ ${agentLabel} prepared a plan. Review it before execution.`
    if (interaction?.kind === 'tool_approval') return `🔐 ${agentLabel} needs your approval before continuing.`
    return `💬 ${agentLabel} needs your input before continuing.`
}

// Per-agent configuration. The assistant picks the agent per task; we map it to the
// matching E2B prebuilt template, API key, sandbox env, headless command, and parser.
// E2B_*_TEMPLATE env vars are optional overrides — they default to E2B's prebuilt names.
function buildClaudeRunCommand(isResume, agentModel, agentReasoningEffort, mcpConfigPath = '') {
    const resumeFlag = isResume ? '--continue ' : ''
    const modelFlag = agentModel ? `--model ${agentModel} ` : ''
    const effortFlag = agentReasoningEffort ? `--effort ${agentReasoningEffort} ` : ''
    const disallowedFlag = `--disallowedTools ${shellQuoteArg(VM_CLAUDE_DISALLOWED_TOOLS.join(','))} `
    const mcpFlag = mcpConfigPath ? `--mcp-config ${shellQuoteArg(mcpConfigPath)} ` : ''
    return `claude ${resumeFlag}${modelFlag}${effortFlag}${disallowedFlag}${mcpFlag}-p "$(cat /home/user/prompt.txt)" --output-format stream-json --verbose --dangerously-skip-permissions </dev/null`
}

const CODEX_VM_PROXY_PROVIDER = 'alldone_vm_proxy'

// Project tools (vmMcpProxy). The per-job token reaches Codex through this variable and Claude
// through its MCP config file, which lives outside every working directory (never in a checkout).
const VM_MCP_TOKEN_ENV = 'ALLDONE_VM_MCP_TOKEN'
const VM_MCP_CONFIG_PATH = '/home/user/.alldone/mcp/claude-mcp.json'
// Story Builder exports and similar tools can take minutes; the proxy function allows 600 s.
const VM_MCP_TOOL_TIMEOUT_MS = 9 * 60 * 1000

/** Claude's `mcpServers` entry for the project tools server (CLI config file and Agent SDK alike). */
function buildClaudeMcpServers(mcpAccess) {
    if (!mcpAccess || !mcpAccess.url || !mcpAccess.token) return {}
    return {
        [mcpAccess.serverName || 'project_tools']: {
            type: 'http',
            url: mcpAccess.url,
            headers: { Authorization: `Bearer ${mcpAccess.token}` },
        },
    }
}

/** Write Claude Code's MCP config (it carries the per-job token) readable only by the sandbox user. */
async function writeClaudeMcpConfig(sandbox, mcpAccess) {
    const dir = path.posix.dirname(VM_MCP_CONFIG_PATH)
    await sandbox.commands.run(`mkdir -p ${shellQuoteArg(dir)} && chmod 700 ${shellQuoteArg(dir)}`)
    await sandbox.files.write(VM_MCP_CONFIG_PATH, JSON.stringify({ mcpServers: buildClaudeMcpServers(mcpAccess) }))
    await sandbox.commands.run(`chmod 600 ${shellQuoteArg(VM_MCP_CONFIG_PATH)}`)
}

/** Environment for the agent process when the run has project tools. */
function buildVmMcpEnv(mcpAccess) {
    if (!mcpAccess || !mcpAccess.token) return null
    return {
        [VM_MCP_TOKEN_ENV]: mcpAccess.token,
        // Claude Code's own MCP limits (ms): server start-up and a single tool call.
        MCP_TIMEOUT: '30000',
        MCP_TOOL_TIMEOUT: String(VM_MCP_TOOL_TIMEOUT_MS),
    }
}

function shellQuoteArg(value) {
    return `'${String(value).replace(/'/g, `'\\''`)}'`
}

/**
 * Build the proxy base URL for one upstream route. Shared by the config overrides and the
 * sandbox env so the two can never disagree about where Codex is pointed.
 */
function buildCodexProxyRouteUrl(proxyBaseUrl, route) {
    let parsed
    try {
        parsed = new URL(proxyBaseUrl)
    } catch (_) {
        throw new Error('Codex VM proxy base URL is invalid.')
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Codex VM proxy base URL must use HTTP or HTTPS.')
    }
    if (parsed.search || parsed.hash) {
        throw new Error('Codex VM proxy base URL must not contain a query string or fragment.')
    }

    parsed.pathname = `${parsed.pathname.replace(/\/+$/, '')}${route}`
    return parsed.toString().replace(/\/$/, '')
}

/**
 * Codex provider config for a run.
 *
 * The OpenRouter route (AT-2230) differs from the OpenAI one only in its path: `/openrouter/v1`
 * instead of `/openai/v1`, so the proxy swaps in the OpenRouter key. Both routes speak
 * `wire_api = "responses"`. OpenRouter originally forced `chat` here (its Responses API did not
 * exist yet), but the Codex CLI removed the `chat` wire API entirely in February 2026 — a current
 * CLI refuses to boot on it ("`wire_api = \"chat\"` is no longer supported", exit 13,
 * https://github.com/openai/codex/discussions/7782) — and OpenRouter's Responses API
 * (`POST /api/v1/responses`) is GA since July 2026, so the proxy forwards it unchanged.
 * Do not reintroduce `chat`: the runner always installs the latest Codex CLI at run start, so
 * there is no CLI version left that accepts it.
 */
function buildCodexProxyConfigOverrides(proxyBaseUrl, { openRouter = false } = {}) {
    const routeUrl = buildCodexProxyRouteUrl(proxyBaseUrl, openRouter ? '/openrouter/v1' : '/openai/v1')

    // Codex's built-in OpenAI provider may use the Responses WebSocket transport. Our
    // Cloud Function proxy is HTTP-only, so use an explicit custom provider and disable
    // WebSockets instead of relying on the legacy OPENAI_BASE_URL environment override.
    return [
        `model_provider=${JSON.stringify(CODEX_VM_PROXY_PROVIDER)}`,
        `model_providers.${CODEX_VM_PROXY_PROVIDER}.name=${JSON.stringify(
            openRouter ? 'Alldone VM LLM proxy (OpenRouter)' : 'Alldone VM LLM proxy'
        )}`,
        `model_providers.${CODEX_VM_PROXY_PROVIDER}.base_url=${JSON.stringify(routeUrl)}`,
        `model_providers.${CODEX_VM_PROXY_PROVIDER}.env_key=${JSON.stringify('OPENAI_API_KEY')}`,
        `model_providers.${CODEX_VM_PROXY_PROVIDER}.wire_api=${JSON.stringify('responses')}`,
        `model_providers.${CODEX_VM_PROXY_PROVIDER}.supports_websockets=false`,
    ]
}

function normalizeAdditionalWritableRoots(additionalWritableRoots = []) {
    return Array.from(
        new Set(
            (Array.isArray(additionalWritableRoots) ? additionalWritableRoots : [])
                .filter(root => typeof root === 'string')
                .map(root => root.trim())
                .filter(Boolean)
        )
    )
}

function buildCodexSandboxConfigOverrides(additionalWritableRoots = []) {
    const writableRoots = normalizeAdditionalWritableRoots(additionalWritableRoots)
    return [
        // A personal ChatGPT subscription can expose the user's connected apps to Codex. Those
        // app calls are authenticated only as the human user and carry no Alldone VM/assistant
        // identity, so an agent calling update_task(comment=...) would create a second comment
        // attributed to that user. VM output and interactions have dedicated host-owned delivery
        // paths below; keep personal apps out of both automatic exec and app-server bridge runs.
        'features.apps=false',
        'sandbox_mode="workspace-write"',
        `sandbox_workspace_write.writable_roots=${JSON.stringify(writableRoots)}`,
        'sandbox_workspace_write.network_access=true',
    ]
}

/**
 * Codex config for the project tools server (vmMcpProxy). The token is read from the environment
 * (`bearer_token_env_var`), never written into a config flag. Only documented keys: Codex refuses to
 * start on an unknown key in an `mcp_servers` entry.
 */
function buildCodexMcpConfigOverrides(mcpAccess) {
    if (!mcpAccess || !mcpAccess.url) return []
    const name = mcpAccess.serverName || 'project_tools'
    return [
        `mcp_servers.${name}.url=${JSON.stringify(mcpAccess.url)}`,
        `mcp_servers.${name}.bearer_token_env_var=${JSON.stringify(VM_MCP_TOKEN_ENV)}`,
        `mcp_servers.${name}.startup_timeout_sec=30`,
        `mcp_servers.${name}.tool_timeout_sec=${Math.round(VM_MCP_TOOL_TIMEOUT_MS / 1000)}`,
    ]
}

function buildCodexRunCommand(
    isResume,
    agentModel,
    agentReasoningEffort,
    proxyBaseUrl,
    subscriptionUsed = false,
    additionalWritableRoots = [],
    mcpAccess = null
) {
    const resumePart = isResume ? 'exec resume --last' : 'exec'
    // `route.model` is the bare provider id — the `openrouter:` prefix is Alldone's routing marker
    // and must never reach the CLI. Quoted because an OpenRouter id contains `/` and may contain `:`.
    const route = resolveModelRoute('codex', agentModel)
    const modelFlag = route.model ? ` --model ${shellQuoteArg(route.model)}` : ''
    const effortFlag = agentReasoningEffort ? ` -c model_reasoning_effort=${agentReasoningEffort}` : ''
    const sandboxFlags = buildCodexSandboxConfigOverrides(additionalWritableRoots)
        .map(override => ` -c ${shellQuoteArg(override)}`)
        .join('')
    const providerFlags = subscriptionUsed
        ? ''
        : buildCodexProxyConfigOverrides(proxyBaseUrl, { openRouter: route.source === 'openrouter' })
              .map(override => ` -c ${shellQuoteArg(override)}`)
              .join('')
    const mcpFlags = buildCodexMcpConfigOverrides(mcpAccess)
        .map(override => ` -c ${shellQuoteArg(override)}`)
        .join('')
    return `codex ${resumePart}${sandboxFlags} --skip-git-repo-check${modelFlag}${effortFlag}${providerFlags}${mcpFlags} --json "$(cat /home/user/prompt.txt)" </dev/null`
}

function buildLatestAgentCliInstallCommand(packageName, binaryName, options = {}) {
    const prefix = options.prefix || AGENT_CLI_NPM_PREFIX
    const binaryPath = `${prefix}/bin/${binaryName}`
    const lockPath = options.lockPath || `/tmp/alldone-${binaryName}-cli-install.lock`

    // Managed E2B templates can already contain a CLI launcher at the same path npm uses
    // for its global link. Check the working CLI first, then move only that known launcher
    // out of npm's way for an actual install/upgrade. The lock makes this safe when two
    // initializations briefly target the same resumed sandbox.
    return [
        `export PATH=${shellQuoteArg(`${prefix}/bin`)}:$PATH`,
        `cli_prefix=${shellQuoteArg(prefix)}`,
        `binary_name=${shellQuoteArg(binaryName)}`,
        `binary_path=${shellQuoteArg(binaryPath)}`,
        `package_name=${shellQuoteArg(packageName)}`,
        `lock_path=${shellQuoteArg(lockPath)}`,
        `command -v flock >/dev/null 2>&1 || { printf 'Agent CLI bootstrap requires flock.\\n' >&2; exit 1; }`,
        `mkdir -p "$cli_prefix/bin"`,
        `exec 9>"$lock_path"`,
        `flock -w 300 9 || { printf 'Timed out waiting for the agent CLI installation lock.\\n' >&2; exit 1; }`,
        `latest_version="$(npm view "$package_name" version --silent)"`,
        `npm_view_status=$?`,
        `if [ "$npm_view_status" -ne 0 ]; then exit "$npm_view_status"; fi`,
        `[ -n "$latest_version" ] || { printf 'npm returned no latest version for %s.\\n' "$package_name" >&2; exit 1; }`,
        `active_binary="$(command -v "$binary_name" 2>/dev/null || true)"`,
        `installed_output=''`,
        `installed_version=''`,
        `if [ -n "$active_binary" ] && installed_output="$("$active_binary" --version 2>/dev/null)"; then`,
        `    installed_version="$(printf '%s\\n' "$installed_output" | sed -n 's/^[^0-9]*\\([0-9][0-9]*\\.[0-9][0-9]*\\.[0-9][0-9]*[-+A-Za-z0-9.]*\\).*/\\1/p' | head -n 1)"`,
        `fi`,
        `if [ "$installed_version" = "$latest_version" ]; then`,
        `    printf 'AGENT_CLI_READY existing %s\\n' "$installed_version"`,
        `    exit 0`,
        `fi`,
        `printf 'AGENT_CLI_INSTALLING from=%s to=%s\\n' "\${installed_version:-missing-or-invalid}" "$latest_version"`,
        `backup_path=''`,
        `if [ -e "$binary_path" ] || [ -L "$binary_path" ]; then`,
        `    if [ -d "$binary_path" ] && [ ! -L "$binary_path" ]; then`,
        `        printf 'Refusing to replace directory at agent CLI path: %s\\n' "$binary_path" >&2`,
        `        exit 1`,
        `    fi`,
        `    backup_path="\${binary_path}.alldone-backup.$$"`,
        `    mv -- "$binary_path" "$backup_path"`,
        `fi`,
        `npm install -g --prefix "$cli_prefix" "$package_name@$latest_version"`,
        `npm_status=$?`,
        `if [ "$npm_status" -ne 0 ]; then`,
        `    if [ -e "$binary_path" ] || [ -L "$binary_path" ]; then rm -f -- "$binary_path"; fi`,
        `    if [ -n "$backup_path" ]; then mv -- "$backup_path" "$binary_path"; fi`,
        `    exit "$npm_status"`,
        `fi`,
        `installed_output="$("$binary_path" --version 2>/dev/null || true)"`,
        `installed_version="$(printf '%s\\n' "$installed_output" | sed -n 's/^[^0-9]*\\([0-9][0-9]*\\.[0-9][0-9]*\\.[0-9][0-9]*[-+A-Za-z0-9.]*\\).*/\\1/p' | head -n 1)"`,
        `if [ "$installed_version" != "$latest_version" ]; then`,
        `    printf 'Installed %s CLI failed validation (expected %s, got %s).\\n' "$binary_name" "$latest_version" "\${installed_version:-unreadable}" >&2`,
        `    if [ -e "$binary_path" ] || [ -L "$binary_path" ]; then rm -f -- "$binary_path"; fi`,
        `    if [ -n "$backup_path" ]; then mv -- "$backup_path" "$binary_path"; fi`,
        `    exit 1`,
        `fi`,
        `if [ -n "$backup_path" ]; then rm -f -- "$backup_path"; fi`,
        `printf 'AGENT_CLI_READY installed %s\\n' "$installed_version"`,
    ].join('\n')
}

function buildClaudeInstallGuard(options) {
    return buildLatestAgentCliInstallCommand('@anthropic-ai/claude-code', 'claude', options)
}

function buildCodexInstallGuard(options) {
    return buildLatestAgentCliInstallCommand('@openai/codex', 'codex', options)
}

function sanitizeVmErrorText(value, maxLength = 1200) {
    const sanitized = String(value || '')
        .replace(/(authorization:\s*(?:bearer|basic)\s+)[^\s]+/gi, '$1[REDACTED]')
        .replace(/\b(?:sk-ant-|sk-|glpat-|ghp_|github_pat_|npm_|ya29\.)[A-Za-z0-9_.-]+/gi, '[REDACTED]')
        .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
        .replace(/([A-Z][A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)\s*=\s*)[^\s]+/g, '$1[REDACTED]')
        .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
        .replace(/\s+/g, ' ')
        .trim()
    return sanitized.length > maxLength ? `${sanitized.substring(0, maxLength)}…` : sanitized
}

function buildStageError(stage, error, stdout = '', stderr = '') {
    const cleanStdout = String(stdout || '')
        .replace(/^AGENT_CLI_(?:INSTALLING|READY)[^\n]*\s*$/gm, '')
        .trim()
    const diagnostics = [cleanStdout ? `stdout: ${cleanStdout}` : '', stderr ? `stderr: ${stderr}` : '']
        .filter(Boolean)
        .join('\n')
    const exitCode = error?.exitCode ?? error?.code
    const rawDetail = [diagnostics, error?.message].filter(Boolean).join('\n')
    if (
        Number(exitCode) === VM_DISK_FULL_EXIT_STATUS ||
        /\bENOSPC\b|no space left on device|exit status 228\b/i.test(rawDetail)
    ) {
        return new Error(`${stage} failed. The VM ran out of temporary storage (ENOSPC).`)
    }
    const detail = sanitizeVmErrorText(diagnostics || error?.message || '')
    return new Error(`${stage} failed.${detail ? ` ${detail}` : ''}`)
}

// Node prints process warnings (deprecations, SDK notices such as
// CLAUDE_SDK_CAN_USE_TOOL_SHADOWED) to stderr. They are never the reason a run failed, but
// appended to a failure message they read like one, so they are left out of it.
function stripNodeProcessWarnings(text) {
    return String(text || '')
        .split('\n')
        .filter(line => !/^\s*\(node:\d+\)\s.*warning/i.test(line) && !/^\s*\(Use `node --trace-/.test(line))
        .join('\n')
}

function buildAgentExitError(agentLabel, result, state, stderr = '', fallbackError = null) {
    const exitCode = result?.exitCode ?? fallbackError?.exitCode ?? fallbackError?.code
    const output = (state?.finalResult || state?.assistantText || '').trim()
    const bridgeError = sanitizeVmErrorText(state?.bridgeError || '')
    const transportError = sanitizeVmErrorText(fallbackError?.message || '')
    const cleanStderr = sanitizeVmErrorText(stripNodeProcessWarnings(stderr))
    const partialOutput = sanitizeVmErrorText(output)
    // A transport failure can arrive after many minutes of valid assistant output. Keep that
    // partial output as diagnostics, but lead with the actual failure so truncation cannot erase
    // the only actionable error (the production AT-2450 incident did exactly that).
    const detail = fallbackError
        ? [bridgeError, transportError, cleanStderr].filter(Boolean).join(' ')
        : [bridgeError, partialOutput, cleanStderr].filter(Boolean).join(' ')
    const status = exitCode !== undefined && exitCode !== null ? ` with exit status ${exitCode}` : ''
    const error = new Error(`${agentLabel} exited${status}.${detail ? ` ${detail}` : ''}`)
    error.vmExitCode = exitCode ?? null
    error.vmBridgeError = bridgeError || null
    error.vmTransportError = transportError || null
    error.vmPartialOutput = partialOutput || null
    return error
}

function hasRecoverableVmAgentTerminalState(state) {
    return !!state && !state.bridgeError && !!(state.bridgeCompleted || state.providerCompleted || state.interaction)
}

function isVmSubscriptionAuthError(error, provider) {
    const text = String(error?.message || error || '').toLowerCase()
    if (!text) return false
    if (provider === 'codex') {
        return [
            'refresh_token_reused',
            'invalid_refresh_token',
            'refresh token has already been used',
            'refresh token was already used',
            'access token could not be refreshed',
            'failed to refresh token',
            'invalid_grant',
        ].some(pattern => text.includes(pattern))
    }
    if (provider === 'claude') {
        return [
            'oauth token has expired',
            'oauth token expired',
            'oauth token has been revoked',
            'oauth token revoked',
            'not logged in',
            'authentication_error',
            'invalid oauth token',
            'please run /login',
            'please log in',
        ].some(pattern => text.includes(pattern))
    }
    return false
}

function markSafeVmSubscriptionAuthRetry(error, provider, state) {
    if (!isVmSubscriptionAuthError(error, provider)) return error
    const usage = state?.usage || {}
    const hasUsage = ['inputTokens', 'outputTokens', 'cacheTokens', 'totalTokens', 'costUsd'].some(
        key => Number(usage[key]) > 0
    )
    const hasAgentWork = !!(
        state?.finalResult ||
        state?.assistantText ||
        hasUsage ||
        state?.interaction ||
        state?.providerState
    )
    const hasNonAuthActivity = (state?.activity || []).some(activity => {
        const text = String(activity || '').trim()
        if (!text || text.startsWith('⚠️')) return false
        return !isVmSubscriptionAuthError(text, provider)
    })
    error.vmAuthRetrySafe = !hasAgentWork && !hasNonAuthActivity
    return error
}

function buildAgentExitErrorWithAuthRetry(
    agentLabel,
    result,
    state,
    stderr = '',
    provider = null,
    fallbackError = null
) {
    return markSafeVmSubscriptionAuthRetry(
        buildAgentExitError(agentLabel, result, state, stderr, fallbackError),
        provider,
        state
    )
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitForVmSubscriptionAuthChange(
    userId,
    provider,
    previousCredentialVersion,
    {
        timeoutMs = VM_AUTH_RECOVERY_WAIT_MS,
        pollMs = VM_AUTH_RECOVERY_POLL_MS,
        loadAuth = require('./vmSubscriptionAuth').loadVmSubscriptionAuth,
        wait = sleep,
        now = Date.now,
    } = {}
) {
    const deadline = now() + timeoutMs
    while (true) {
        const currentAuth = await loadAuth(userId, provider, { markUsed: false }).catch(() => null)
        if (currentAuth?.credentialVersion && currentAuth.credentialVersion !== previousCredentialVersion) {
            return currentAuth
        }
        const remainingMs = deadline - now()
        if (remainingMs <= 0) return null
        await wait(Math.min(pollMs, remainingMs))
    }
}

function buildVmSubscriptionAuthWaitingText(agentLabel) {
    return `🔐 ${agentLabel} needs a refreshed subscription login. I’ll retry automatically when the connection updates. If this remains here, reconnect ${agentLabel} in Settings → Integrations.`
}

function buildVmSubscriptionAuthFailureText(agentLabel) {
    return `❌ The VM task could not continue because the ${agentLabel} subscription login needs to be refreshed. Reconnect it in Settings → Integrations, then try again.`
}

async function markRejectedVmSubscriptionAuth(userId, subscriptionAuth, correlationId, { markInvalid } = {}) {
    if (!userId || !subscriptionAuth?.provider || !subscriptionAuth?.credentialVersion) return false
    const persistInvalid = markInvalid || require('./vmSubscriptionAuth').markVmSubscriptionAuthInvalid
    try {
        return await persistInvalid(userId, subscriptionAuth.provider, subscriptionAuth.credentialVersion)
    } catch (error) {
        console.warn('🖥️ VM JOB RUNNER: could not mark rejected subscription login', {
            correlationId,
            provider: subscriptionAuth.provider,
            error: error.message,
        })
        return false
    }
}

function renderAgentCliCheckStatus(agentLabel, isResume) {
    return isResume
        ? `🔄 Resuming VM and checking ${agentLabel} for updates…`
        : `🆕 Starting a fresh VM and checking ${agentLabel}…`
}

function parseAgentCliInstallingMarker(output) {
    const match = String(output || '').match(/AGENT_CLI_INSTALLING from=(\S+) to=(\S+)/)
    return match ? { fromVersion: match[1], toVersion: match[2] } : null
}

function renderAgentCliChangeStatus(agentLabel, marker) {
    if (!marker || marker.fromVersion === 'missing-or-invalid') return `📦 Installing ${agentLabel}…`
    return `⬆️ Updating ${agentLabel} from ${marker.fromVersion} to ${marker.toVersion}…`
}

async function ensureAgentCliAvailable(sandbox, config, agentLabel, onActivity, header, { isResume = false } = {}) {
    const command = typeof config.installGuard === 'function' ? config.installGuard() : config.installGuard
    if (!command) return

    let stdout = ''
    let stderr = ''
    let cliChange = null
    if (typeof onActivity === 'function') {
        onActivity(`${header}\n\n${renderAgentCliCheckStatus(agentLabel, isResume)}`)
    }
    const appendDiagnostic = (current, data) => `${current}${data}`.slice(-MAX_BOOTSTRAP_DIAGNOSTIC_CHARS)
    const handleStdout = data => {
        stdout = appendDiagnostic(stdout, data)
        if (!cliChange) {
            cliChange = parseAgentCliInstallingMarker(stdout)
            if (cliChange && typeof onActivity === 'function') {
                onActivity(`${header}\n\n${renderAgentCliChangeStatus(agentLabel, cliChange)}`)
            }
        }
    }

    console.log('🖥️ VM JOB: checking agent CLI for updates', { agent: agentLabel, version: 'latest', isResume })
    try {
        await sandbox.commands.run(`bash -lc '${command.replace(/'/g, `'\\''`)}'`, {
            envs: buildSandboxCommandEnv(),
            timeoutMs: 5 * 60 * 1000,
            onStdout: handleStdout,
            onStderr: data => {
                stderr = appendDiagnostic(stderr, data)
            },
        })
    } catch (error) {
        const stage = cliChange
            ? `${agentLabel} ${cliChange.fromVersion === 'missing-or-invalid' ? 'installation' : 'update'}`
            : `${agentLabel} update check`
        const stageError = buildStageError(stage, error, stdout, stderr)
        console.error('🖥️ VM JOB: agent CLI bootstrap failed', {
            agent: agentLabel,
            stage,
            error: stageError.message,
        })
        throw stageError
    }
    console.log('🖥️ VM JOB: agent CLI ready', {
        agent: agentLabel,
        version: 'latest',
    })
}

async function prepareVmAgentBridge(sandbox, agent, onActivity, header) {
    const bridgeFile = agent === 'codex' ? 'codex-app-server.mjs' : 'claude-agent-sdk.mjs'
    const localPath = path.join(__dirname, 'vm-agent-bridge', bridgeFile)
    const remotePath = `${VM_AGENT_BRIDGE_DIR}/${bridgeFile}`
    await sandbox.commands.run(`mkdir -p ${shellQuoteArg(VM_AGENT_BRIDGE_DIR)}`)
    await sandbox.files.write(remotePath, fs.readFileSync(localPath, 'utf8'))
    if (agent === 'claude') {
        await sandbox.files.write(
            `${VM_AGENT_BRIDGE_DIR}/approval-policy.cjs`,
            fs.readFileSync(path.join(__dirname, 'vmAgentApprovalPolicy.js'), 'utf8')
        )
    }

    if (agent !== 'claude') return remotePath

    if (typeof onActivity === 'function') onActivity(`${header}\n\n📦 Preparing the Claude Agent SDK…`)
    const installCommand = [
        `export PATH=${shellQuoteArg(`${AGENT_CLI_NPM_PREFIX}/bin`)}:$PATH`,
        `mkdir -p ${shellQuoteArg(VM_AGENT_BRIDGE_DIR)}`,
        `test -f ${shellQuoteArg(
            `${VM_AGENT_BRIDGE_DIR}/node_modules/@anthropic-ai/claude-agent-sdk/package.json`
        )} || npm install --prefix ${shellQuoteArg(
            VM_AGENT_BRIDGE_DIR
        )} --no-audit --no-fund @anthropic-ai/claude-agent-sdk@latest`,
    ].join(' && ')
    await sandbox.commands.run(`bash -lc ${shellQuoteArg(installCommand)}`, {
        envs: buildSandboxCommandEnv(),
        timeoutMs: 5 * 60 * 1000,
    })
    return remotePath
}

function buildVmAgentBridgeInput({
    vmJob,
    pendingWebhook,
    workdir,
    prompt,
    runDetails,
    agentCredentials,
    additionalWritableRoots = [],
    gitContext = null,
    mcpAccess = null,
}) {
    const executionMode = vmJob.executionMode || 'automatic'
    const phase = resolveVmInteractionPhase(executionMode, pendingWebhook)
    const answeredInteraction = pendingWebhook?.answeredInteraction || null
    const interactionResponse = pendingWebhook?.interactionResponse || null
    const providerState = pendingWebhook?.interactionProviderState || null
    const writableRoots = normalizeAdditionalWritableRoots(additionalWritableRoots)
    // The bridge drives the provider CLIs directly, so it gets the bare provider model id with the
    // `openrouter:` routing marker stripped (see resolveModelRoute).
    const modelRoute = resolveModelRoute(vmJob.agent || DEFAULT_AGENT, runDetails.model)
    const input = {
        cwd: workdir,
        model: modelRoute.model,
        effort: runDetails.effort,
        phase,
        prompt: buildVmBridgeTurnPrompt(prompt, pendingWebhook, phase),
        providerState,
    }
    if (answeredInteraction?.kind === 'tool_approval' && interactionResponse) {
        input.approvedTool = {
            toolName: answeredInteraction.toolName,
            command: answeredInteraction.command || '',
            action: interactionResponse.action,
        }
    }

    if ((vmJob.agent || DEFAULT_AGENT) === 'claude') {
        input.permissionMode =
            phase === 'planning' ? 'plan' : executionMode === 'plan_first' ? 'bypassPermissions' : 'default'
        input.additionalDirectories = writableRoots
        input.settingSources = ['user', 'project', 'local']
        input.disallowedTools = [...VM_CLAUDE_DISALLOWED_TOOLS]
        // Approval strictness + the context the policy needs to tell a feature-branch push apart
        // from a push that lands on the protected base branch. The allowlist carries the user's
        // "Allow for this run" grants and is reset whenever a new job starts.
        input.approvalPolicy = vmJob.approvalPolicy || DEFAULT_APPROVAL_POLICY_LEVEL
        input.baseBranch = gitContext?.enabled ? gitContext.baseBranch || '' : ''
        input.approvalAllowlist = Array.isArray(pendingWebhook?.approvalAllowlist)
            ? pendingWebhook.approvalAllowlist
            : []
        if (mcpAccess) input.mcpServers = buildClaudeMcpServers(mcpAccess)
    } else {
        input.approvalPolicy = phase === 'executing' && executionMode === 'plan_first' ? 'never' : 'on-request'
        input.approvalsReviewer = executionMode === 'interactive' ? 'auto_review' : 'user'
        const sandboxArgs = buildCodexSandboxConfigOverrides(writableRoots).flatMap(override => ['-c', override])
        const providerArgs =
            agentCredentials.mode === 'subscription'
                ? []
                : buildCodexProxyConfigOverrides(agentCredentials.baseUrl, {
                      openRouter: modelRoute.source === 'openrouter',
                  }).flatMap(override => ['-c', override])
        const mcpArgs = buildCodexMcpConfigOverrides(mcpAccess).flatMap(override => ['-c', override])
        input.codexArgs = [...sandboxArgs, ...providerArgs, ...mcpArgs]
    }
    return input
}

async function clearConsumedVmInteractionResponse(pendingRef, pendingWebhook) {
    if (!pendingRef || !pendingWebhook?.answeredInteractionRequestId) return
    await Promise.all([
        pendingRef.set({ interactionResponse: null }, { merge: true }),
        admin
            .firestore()
            .doc(
                `vmJobInteractions/${pendingWebhook.correlationId}/requests/${pendingWebhook.answeredInteractionRequestId}`
            )
            .set({ response: null, responseConsumedAt: Date.now() }, { merge: true }),
    ]).catch(error => {
        console.warn('🖥️ VM JOB: failed clearing consumed interaction response', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
    })
}

const AGENT_CONFIGS = {
    claude: {
        label: 'Claude Code',
        displayName: 'Claude',
        templates: VM_AGENT_TEMPLATES.claude,
        apiKeyField: 'ANTHROPIC_API_KEY',
        installGuard: buildClaudeInstallGuard,
        // On resume, `--continue` continues the most recent session in the working dir.
        buildRun: (isResume, { agentModel, agentReasoningEffort, mcpConfigPath } = {}) =>
            buildClaudeRunCommand(isResume, agentModel, agentReasoningEffort, mcpConfigPath),
        // `apiKey` is a short-lived per-job proxy token. Claude Code is pointed at the proxy,
        // and the real key stays server-side (see vmLlmProxy.js).
        sandboxEnv: ({ apiKey, baseUrl, mode, credential }) => ({
            ...(mode === 'subscription'
                ? { CLAUDE_CODE_OAUTH_TOKEN: credential }
                : {
                      ANTHROPIC_API_KEY: apiKey,
                      ...(baseUrl ? { ANTHROPIC_BASE_URL: `${baseUrl}/anthropic` } : {}),
                  }),
            CI: 'true',
            DISABLE_AUTOUPDATER: '1',
            DISABLE_TELEMETRY: '1',
            DISABLE_ERROR_REPORTING: '1',
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        }),
        handleEvent: appendClaudeActivity,
    },
    codex: {
        label: 'Codex',
        displayName: 'Codex',
        templates: VM_AGENT_TEMPLATES.codex,
        apiKeyField: 'OPEN_AI_KEY', // reuse the existing OpenAI key
        installGuard: buildCodexInstallGuard,
        // On resume, `codex exec resume --last` continues the most recent thread.
        // `codex exec` is already non-interactive (it never prompts for approval), so we do NOT
        // pass `--ask-for-approval` — newer Codex CLIs reject that flag on `exec` (exit status 2:
        // "unexpected argument '--ask-for-approval' found"). Codex has its own command sandbox
        // inside the E2B sandbox; configure sandbox_mode instead of using --sandbox because
        // current `codex exec resume` rejects that flag. Workspace-write still needs explicit
        // network access for package installs, git push, and PR creation.
        buildRun: (
            isResume,
            {
                agentModel,
                agentReasoningEffort,
                proxyBaseUrl,
                subscriptionUsed,
                additionalWritableRoots,
                mcpAccess,
            } = {}
        ) =>
            buildCodexRunCommand(
                isResume,
                agentModel,
                agentReasoningEffort,
                proxyBaseUrl,
                subscriptionUsed,
                additionalWritableRoots,
                mcpAccess
            ),
        // `apiKey` is a short-lived per-job proxy token. The run command selects an explicit
        // HTTP-only custom provider; OPENAI_BASE_URL remains for older Codex CLI compatibility.
        // The legacy OPENAI_BASE_URL must follow the same route as the explicit provider config
        // above, or an older Codex CLI that honours the env var would talk to the wrong upstream
        // with a token minted for this job and get a confusing 404 instead of a model.
        sandboxEnv: ({ apiKey, baseUrl, mode, agentModel }) =>
            mode === 'subscription'
                ? { CODEX_HOME: CODEX_AUTH_DIR, CI: 'true' }
                : {
                      CODEX_API_KEY: apiKey,
                      OPENAI_API_KEY: apiKey,
                      ...(baseUrl
                          ? {
                                OPENAI_BASE_URL: `${baseUrl}/${
                                    isOpenRouterRun('codex', agentModel) ? 'openrouter' : 'openai'
                                }/v1`,
                            }
                          : {}),
                      CI: 'true',
                  },
        handleEvent: appendCodexActivity,
    },
}

const DEFAULT_AGENT = 'claude'

class VmGoldExhaustedError extends Error {
    constructor(message = VM_GOLD_EXHAUSTED_TEXT, runtimeGoldCharged = 0) {
        super(message)
        this.name = 'VmGoldExhaustedError'
        this.code = VM_GOLD_EXHAUSTED_FAILURE_REASON
        this.runtimeGoldCharged = runtimeGoldCharged
    }
}

function isVmGoldExhaustedError(error) {
    return error && error.code === VM_GOLD_EXHAUSTED_FAILURE_REASON
}

class VmJobCancelledError extends Error {
    constructor(message = VM_JOB_CANCELLED_TEXT, runtimeGoldCharged = 0) {
        super(message)
        this.name = 'VmJobCancelledError'
        this.code = 'vm_job_cancelled'
        this.runtimeGoldCharged = runtimeGoldCharged
    }
}

function isVmJobCancelledError(error) {
    return error && error.code === 'vm_job_cancelled'
}

// Thrown by the runner when it starts but the thread's sandbox is held by another live job (the
// rare dispatch/claim race). The job has already been re-queued to the front of the thread queue;
// the top-level handler treats this as a clean deferral (no failure, no refund) and the current
// owner relaunches it when it drains.
class VmThreadBusyError extends Error {
    constructor(message = 'VM thread is busy; job re-queued') {
        super(message)
        this.name = 'VmThreadBusyError'
        this.code = 'vm_thread_busy'
    }
}

function isVmThreadBusyError(error) {
    return error && error.code === 'vm_thread_busy'
}

async function isVmJobCancellationRequested(pendingRef) {
    if (!pendingRef) return false
    try {
        const snap = await pendingRef.get()
        const data = snap.exists ? snap.data() || {} : {}
        return data.status === VM_JOB_CANCEL_REQUESTED_STATUS || data.status === VM_JOB_CANCELLED_STATUS
    } catch (error) {
        console.warn('🖥️ VM JOB: failed checking cancellation', { error: error.message })
        return false
    }
}

async function throwIfVmJobCancelled(pendingRef, runtimeGoldCharged = 0) {
    if (await isVmJobCancellationRequested(pendingRef)) {
        throw new VmJobCancelledError(VM_JOB_CANCELLED_TEXT, runtimeGoldCharged)
    }
}

function calculateAccruedRuntimeGold(runtimeMs) {
    const elapsedMinutes = Math.floor(Math.max(0, Number(runtimeMs) || 0) / 60000)
    return elapsedMinutes * VM_GOLD_PER_MINUTE
}

/**
 * Final Gold settlement for a finished run.
 *
 * `tokensPerGold` / `agentModel` are the run's persisted pricing state and only affect the *token*
 * charge: they select the researched tokens-per-Gold rate for the concrete model, relative to the
 * 100-token Sol baseline. Runtime minutes are unaffected — they pay for the E2B
 * sandbox, which costs the same whichever model the agent talks to.
 *
 * The token line is a settlement, not a fresh charge: the proxy has already billed
 * `proxyTokenGoldCharged` incrementally while the run streamed. Both sides resolve the rate through
 * the same `resolveEffectiveTokensPerGold` from the same persisted state, which is the whole point of
 * routing it through vmTokenPricing — if the two disagreed, a higher rate here would silently
 * overcharge and a lower one would clamp to zero and hide the discrepancy entirely.
 */
function calculateCompletionGoldCharges({
    runtimeMs,
    usage,
    runtimeGoldCharged = 0,
    proxyTokenGoldCharged = 0,
    subscriptionUsed = false,
    agentModel = '',
    tokensPerGold: persistedTokensPerGold = 0,
    proxyTokenUsage = {},
}) {
    const minutes = Math.max(1, Math.ceil(Math.max(0, Number(runtimeMs) || 0) / 60000))
    // The proxy sees all requests across turns/resumes, while CLI usage may cover only the last turn.
    const totalTokens = Math.max(Number(usage?.totalTokens) || 0, Number(proxyTokenUsage.totalTokens) || 0)
    // Job-rate-equivalent tokens the proxy banked for requests on a dearer model than the job's own
    // (security audit 2026-11, vmProxyModelBinding.js) — settled at the same rate as the rest.
    const premiumTokens = Math.max(0, Number(proxyTokenUsage.premiumTokens) || 0)
    const runtimeGoldTotal = minutes * VM_GOLD_PER_MINUTE
    const runtimeGoldRemaining = Math.max(0, runtimeGoldTotal - (Number(runtimeGoldCharged) || 0))
    const tokensPerGold = resolveEffectiveTokensPerGold({ tokensPerGold: persistedTokensPerGold, agentModel })
    const tokenGoldTotal = subscriptionUsed
        ? 0
        : isSolPricedModel(agentModel) && proxyTokenUsage.solPricedTokens > 0
          ? calculateSolUsageGold(
                proxyTokenUsage.solCostUsd,
                tokensPerGold,
                Math.max(0, totalTokens - proxyTokenUsage.solPricedTokens) + premiumTokens
            )
          : calculateTokenGold(totalTokens + premiumTokens, tokensPerGold)
    const tokenGold = Math.max(0, tokenGoldTotal - (Number(proxyTokenGoldCharged) || 0))
    return {
        minutes,
        totalTokens,
        tokensPerGold,
        runtimeGoldTotal,
        runtimeGoldRemaining,
        runtimeGoldCharged: Number(runtimeGoldCharged) || 0,
        proxyTokenGoldCharged: Number(proxyTokenGoldCharged) || 0,
        subscriptionUsed: !!subscriptionUsed,
        tokenGoldTotal,
        tokenGold,
        topup: runtimeGoldRemaining + tokenGold,
    }
}

async function getUserGoldBalance(userId) {
    try {
        const snap = await admin.firestore().doc(`users/${userId}`).get()
        if (!snap.exists) return 0
        return Number(snap.data()?.gold) || 0
    } catch (error) {
        console.warn('🖥️ VM JOB: failed reading user Gold balance', { userId, error: error.message })
        throw error
    }
}

function buildVmGoldContext(pendingWebhook, vmJob, note) {
    return {
        source: VM_JOB_GOLD_SOURCE,
        channel: 'assistant',
        projectId: pendingWebhook.projectId,
        objectId: pendingWebhook.objectId,
        objectType: pendingWebhook.objectType,
        // Billing dimensions (AT-2487). Read from `pendingWebhook` first because the runner
        // re-asserts credentialMode/tokenBillingExempt onto it once the credential route is
        // resolved, so it is the fresher of the two documents; `vmJob` supplies the model for
        // a legacy job whose pending doc predates the field.
        ...buildVmGoldBillingDimensions({ ...vmJob, ...pendingWebhook }),
        note: note || `VM ${vmJob.agent || 'claude'} runtime`,
    }
}

async function killCommandForGold(commandHandle, runtimeGoldCharged) {
    const error = new VmGoldExhaustedError(VM_GOLD_EXHAUSTED_TEXT, runtimeGoldCharged)
    if (commandHandle && typeof commandHandle.kill === 'function') {
        commandHandle.kill().catch(killError => {
            console.warn('🖥️ VM JOB: failed killing command after Gold exhaustion', { error: killError.message })
        })
    }
    throw error
}

async function checkAndChargeVmRuntimeGold({
    pendingWebhook,
    pendingRef,
    commandHandle,
    runStartMs,
    runtimeGoldCharged = 0,
    vmJob,
    activeRuntimeOffsetMs = 0,
    now = Date.now,
    getCurrentGold = getUserGoldBalance,
    deductGoldFn = null,
}) {
    const currentGold = await getCurrentGold(pendingWebhook.userId)
    if (currentGold <= 0) {
        console.warn('🖥️ VM JOB: runtime Gold monitor found empty balance', {
            correlationId: pendingWebhook.correlationId,
            userId: pendingWebhook.userId,
            runtimeGoldCharged,
        })
        await killCommandForGold(commandHandle, runtimeGoldCharged)
    }

    const accruedGold = calculateAccruedRuntimeGold(activeRuntimeOffsetMs + now() - runStartMs)
    const chargeDue = Math.max(0, accruedGold - runtimeGoldCharged)
    console.log('🖥️ VM JOB: runtime Gold monitor tick', {
        correlationId: pendingWebhook.correlationId,
        userId: pendingWebhook.userId,
        currentGold,
        accruedGold,
        runtimeGoldCharged,
        chargeDue,
    })
    if (chargeDue <= 0) return runtimeGoldCharged

    const amountToCharge = Math.min(chargeDue, currentGold)
    const deductGold = deductGoldFn || require('../Gold/goldHelper').deductGold
    const context = buildVmGoldContext(
        pendingWebhook,
        vmJob,
        `VM ${vmJob.agent || 'claude'} runtime charge (${accruedGold} accrued Gold)`
    )

    let charged = 0
    let balanceAfter = currentGold
    let result
    try {
        result = await deductGold(pendingWebhook.userId, amountToCharge, context)
    } catch (error) {
        error.runtimeGoldCharged = runtimeGoldCharged
        throw error
    }
    if (result && result.success) {
        charged = Number(result.amount) || amountToCharge
        balanceAfter = typeof result.newBalance === 'number' ? result.newBalance : currentGold - charged
    } else if (result && typeof result.currentGold === 'number' && result.currentGold > 0) {
        const fallbackAmount = Math.min(chargeDue, result.currentGold)
        let fallback
        try {
            fallback = await deductGold(pendingWebhook.userId, fallbackAmount, context)
        } catch (error) {
            error.runtimeGoldCharged = runtimeGoldCharged
            throw error
        }
        if (fallback && fallback.success) {
            charged = Number(fallback.amount) || fallbackAmount
            balanceAfter = typeof fallback.newBalance === 'number' ? fallback.newBalance : result.currentGold - charged
        }
    }

    const updatedRuntimeGoldCharged = runtimeGoldCharged + charged
    if (charged > 0 && pendingRef && typeof pendingRef.update === 'function') {
        await pendingRef.update({ runtimeGoldCharged: updatedRuntimeGoldCharged }).catch(() => {})
        console.log('🖥️ VM JOB: runtime Gold charged', {
            correlationId: pendingWebhook.correlationId,
            userId: pendingWebhook.userId,
            charged,
            balanceAfter,
            runtimeGoldCharged: updatedRuntimeGoldCharged,
        })
    }

    if (charged < chargeDue || balanceAfter <= 0) {
        console.warn('🖥️ VM JOB: runtime Gold monitor stopping command', {
            correlationId: pendingWebhook.correlationId,
            userId: pendingWebhook.userId,
            charged,
            chargeDue,
            balanceAfter,
            runtimeGoldCharged: updatedRuntimeGoldCharged,
        })
        await killCommandForGold(commandHandle, updatedRuntimeGoldCharged)
    }

    return updatedRuntimeGoldCharged
}

function startVmRuntimeGoldMonitor({
    pendingWebhook,
    pendingRef,
    commandHandle,
    getCommandHandle,
    runStartMs,
    vmJob,
    activeRuntimeOffsetMs = 0,
    initialRuntimeGoldCharged = 0,
    intervalMs = VM_GOLD_MONITOR_INTERVAL_MS,
}) {
    let runtimeGoldCharged = Number(initialRuntimeGoldCharged) || 0
    let stopped = false
    let checking = false
    let timer = null
    let rejectMonitor
    const promise = new Promise((_, reject) => {
        rejectMonitor = reject
    })

    console.log('🖥️ VM JOB: runtime Gold monitor started', {
        correlationId: pendingWebhook.correlationId,
        userId: pendingWebhook.userId,
        intervalMs,
        initialRuntimeGoldCharged: runtimeGoldCharged,
    })

    const tick = async () => {
        if (stopped || checking) return
        checking = true
        try {
            const nextRuntimeGoldCharged = await checkAndChargeVmRuntimeGold({
                pendingWebhook,
                pendingRef,
                commandHandle: typeof getCommandHandle === 'function' ? getCommandHandle() : commandHandle,
                runStartMs,
                runtimeGoldCharged,
                vmJob,
                activeRuntimeOffsetMs,
            })
            if (!stopped) runtimeGoldCharged = nextRuntimeGoldCharged
        } catch (error) {
            if (stopped) return
            stopped = true
            if (timer) clearInterval(timer)
            if (typeof error.runtimeGoldCharged !== 'number') error.runtimeGoldCharged = runtimeGoldCharged
            rejectMonitor(error)
        } finally {
            checking = false
        }
    }

    timer = setInterval(tick, intervalMs)
    return {
        promise,
        stop: () => {
            stopped = true
            if (timer) clearInterval(timer)
        },
        getRuntimeGoldCharged: () => runtimeGoldCharged,
    }
}

function startVmCancellationMonitor({
    pendingRef,
    commandHandle,
    getCommandHandle,
    getRuntimeGoldCharged,
    intervalMs = 2000,
    correlationId = '',
}) {
    let stopped = false
    let checking = false
    let timer = null
    let rejectMonitor
    const promise = new Promise((_, reject) => {
        rejectMonitor = reject
    })

    const tick = async () => {
        if (stopped || checking) return
        checking = true
        try {
            if (await isVmJobCancellationRequested(pendingRef)) {
                stopped = true
                if (timer) clearInterval(timer)
                const runtimeGoldCharged = typeof getRuntimeGoldCharged === 'function' ? getRuntimeGoldCharged() : 0
                const activeCommandHandle = typeof getCommandHandle === 'function' ? getCommandHandle() : commandHandle
                if (activeCommandHandle && typeof activeCommandHandle.kill === 'function') {
                    await activeCommandHandle.kill().catch(error => {
                        console.warn('🖥️ VM JOB: failed killing command after cancellation', {
                            correlationId,
                            error: error.message,
                        })
                    })
                }
                rejectMonitor(new VmJobCancelledError(VM_JOB_CANCELLED_TEXT, runtimeGoldCharged))
            }
        } catch (error) {
            if (!stopped) {
                stopped = true
                if (timer) clearInterval(timer)
                rejectMonitor(error)
            }
        } finally {
            checking = false
        }
    }

    timer = setInterval(tick, intervalMs)
    tick().catch(() => {})
    return {
        promise,
        stop: () => {
            stopped = true
            if (timer) clearInterval(timer)
        },
    }
}

// One persistent VM session per chat thread.
function vmSessionDocId(vmJob) {
    return `${vmJob.projectId}__${vmJob.objectId}`
}

// Pause an E2B sandbox via the REST API (e2b@1.x exposes no pause() method). The paused
// sandbox keeps its full state and is resumable later via Sandbox.connect(sandboxId).
//
// `requireHealthyGuest` makes E2B check that the sandbox's guest agent (envd) answers before it
// snapshots. Without it, a pause of a busy sandbox records the unresponsive agent in the
// snapshot and the snapshot can no longer be restored with its memory (see resumeE2bSandbox).
// With it, E2B refuses with 503 and leaves the sandbox running, so the caller can retry.
async function pauseE2bSandbox(sandboxId, e2bApiKey, { requireHealthyGuest = false } = {}) {
    const resp = await fetch(`${E2B_API_BASE}/sandboxes/${sandboxId}/pause`, {
        method: 'POST',
        headers: { 'X-API-KEY': e2bApiKey, 'Content-Type': 'application/json' },
        ...(requireHealthyGuest ? { body: JSON.stringify({ requireHealthyGuest: true }) } : {}),
    })
    if (!resp.ok) {
        const body = await resp.text().catch(() => '')
        if (resp.status === 409 && /already paused/i.test(body)) return false
        const error = new Error(`E2B pause ${resp.status}: ${body.substring(0, 200)}`)
        error.status = resp.status
        throw error
    }
}

// E2B's answer to a plain resume of a snapshot taken while the guest agent was not answering.
// Restoring that memory would bring the dead agent back, so E2B only allows a resume without
// memory: a cold boot from the sandbox's disk.
const E2B_GUEST_AGENT_UNRESPONSIVE_ERROR_CODE = 'sandbox_snapshot_guest_agent_unresponsive'
// resumeE2bSandbox's return value when the sandbox had to be cold-booted from disk. Truthy and
// not `false`, so callers that only distinguish "resumed" from "already running" keep working.
const E2B_RESUME_REBOOTED = 'rebooted'

function readE2bErrorCode(body) {
    try {
        return JSON.parse(body)?.error_code || null
    } catch (_) {
        return null
    }
}

async function postE2bResume(sandboxId, e2bApiKey, payload) {
    return fetch(`${E2B_API_BASE}/sandboxes/${sandboxId}/resume`, {
        method: 'POST',
        headers: { 'X-API-KEY': e2bApiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    })
}

function buildE2bResumeError(status, body, errorCode = null) {
    const error = new Error(`E2B resume ${status}: ${body.substring(0, 200)}`)
    error.status = status
    if (errorCode) error.e2bErrorCode = errorCode
    return error
}

// Resume a PAUSED sandbox back to running. e2b@1.x's Sandbox.connect only attaches to a
// RUNNING sandbox — it does NOT auto-resume a paused one (operations 404 otherwise), so a
// paused session must be resumed via this REST call first. `timeout` is the new TTL (seconds).
//
// Returns true for a normal resume, false when the sandbox was already running, and
// E2B_RESUME_REBOOTED when its snapshot could only be resumed without memory. A reboot keeps
// the disk (crash-recovery semantics: writes not flushed before the pause may be lost) but no
// running process, so a caller that left an agent running inside must treat it as stopped.
async function resumeE2bSandbox(sandboxId, e2bApiKey, timeoutSec) {
    const resp = await postE2bResume(sandboxId, e2bApiKey, { timeout: timeoutSec, autoPause: false })
    if (!resp.ok) {
        const body = await resp.text().catch(() => '')
        // Firestore can lag the E2B lifecycle briefly. If E2B says the sandbox is already running,
        // connecting to it is exactly the desired continuation behavior.
        if (resp.status === 409 && /already running/i.test(body)) return false
        const errorCode = readE2bErrorCode(body)
        if (resp.status === 409 && errorCode === E2B_GUEST_AGENT_UNRESPONSIVE_ERROR_CODE) {
            // The production incident on 2026-11-11 discarded a sandbox — and an hour of the
            // agent's work on its disk — because this answer was treated as fatal.
            const rebootResp = await postE2bResume(sandboxId, e2bApiKey, {
                timeout: timeoutSec,
                autoPause: false,
                memory: false,
            })
            if (rebootResp.ok) return E2B_RESUME_REBOOTED
            const rebootBody = await rebootResp.text().catch(() => '')
            throw buildE2bResumeError(rebootResp.status, rebootBody, readE2bErrorCode(rebootBody) || errorCode)
        }
        throw buildE2bResumeError(resp.status, body, errorCode)
    }
    return true
}

// Ask E2B when this sandbox actually expires instead of assuming the runner's own
// `setTimeout()` decided it. E2B pins the expiry to the start of the sandbox's current
// session (create or resume) and a later `setTimeout()` does not move it, so a warm sandbox
// reused inside the keep-alive window holds only the REMAINDER of that hour. Assuming a full
// hour is what schedules the protective lease rotation after the sandbox is already dead.
// Every failure path falls back to the caller's assumption: a missing/failing `getInfo` must
// never break a run, it only costs the accuracy this read is meant to add.
async function readSandboxLeaseDeadlineMs(sandbox, fallbackDeadlineMs) {
    if (!sandbox || typeof sandbox.getInfo !== 'function') return fallbackDeadlineMs
    try {
        // Bounded: this sits on the run's startup path, and a hung control-plane request must
        // cost the accuracy, never the run.
        const info = await sandbox.getInfo({ requestTimeoutMs: SANDBOX_INFO_REQUEST_TIMEOUT_MS })
        const endAtMs = new Date(info?.endAt).getTime()
        return Number.isFinite(endAtMs) ? endAtMs : fallbackDeadlineMs
    } catch (error) {
        return fallbackDeadlineMs
    }
}

// Reuse a thread's sandbox on a FRESH lease — every time, whatever state it was left in.
//
// E2B pins a sandbox's expiry to the start of its current session and `setTimeout()` cannot
// move it afterwards, so the only way to give a reused sandbox the full hour is to start a
// new session. A paused sandbox gets one from the resume it needs anyway; a still-running
// keep-alive sandbox has to be paused first. Both paths therefore end in the same REST
// resume, and every run starts on the same predictable 60 minutes instead of inheriting an
// unknown remainder of somebody else's hour.
//
// Pausing costs a few seconds of startup latency on a warm reuse. That is the deliberate
// trade: a keep-alive reuse used to start instantly and then die mid-run once the inherited
// lease ran out, which is far more expensive than the pause.
async function resumeVmSessionWithFreshLease({
    Sandbox,
    sandboxId,
    e2bApiKey,
    wasPaused,
    pauseSandbox = pauseE2bSandbox,
    resumeSandbox = resumeE2bSandbox,
    readLeaseDeadline = readSandboxLeaseDeadlineMs,
    probeSandbox = probeResumedVmSandbox,
}) {
    let pauseError = null
    if (!wasPaused) {
        // Pausing is what ENDS the running session; the resume below then starts a new one.
        try {
            await pauseSandbox(sandboxId, e2bApiKey)
        } catch (error) {
            // A pause that lost a race — the idle pauser got there first, or the sandbox is
            // already gone — must not fail the run; the resume decides. If it really is still
            // running, resume answers 409 and we continue on the inherited lease, degraded but
            // correctly budgeted, because the deadline below is measured rather than assumed.
            pauseError = error
        }
    }
    const resumeOutcome = await resumeSandbox(sandboxId, e2bApiKey, Math.ceil(E2B_SANDBOX_TIMEOUT_MS / 1000))
    const sessionRestarted = resumeOutcome !== false
    const sandbox = await Sandbox.connect(sandboxId, { apiKey: e2bApiKey, allowInternetAccess: true })
    await sandbox.setTimeout(E2B_SANDBOX_TIMEOUT_MS)
    // Verify the command channel actually executes before we commit to it. connect() and
    // setTimeout() both succeed on a resume that came back with a dead envd (E2B #884); this
    // trivial command hangs instead, so the caller can discard the zombie and fall through to
    // a fresh sandbox rather than hanging the first real command for its full budget.
    await probeSandbox(sandbox)
    return {
        sandbox,
        // A genuine resume really does start a full hour, so this should be `now + timeout` —
        // read it anyway so a lost pause race or a change in E2B's semantics shows up as a
        // shorter budgeted run instead of a sandbox that dies under a running agent.
        leaseDeadlineMs: await readLeaseDeadline(sandbox, Date.now() + E2B_SANDBOX_TIMEOUT_MS),
        sessionRestarted,
        // Nothing runs in a session between runs, so a cold boot from disk loses nothing a run
        // relies on; it is reported so the log shows why the resume took longer.
        rebootedFromDisk: resumeOutcome === E2B_RESUME_REBOOTED,
        pauseError,
    }
}

function startVmSliceTimer(runtimeMs) {
    let timer = null
    const promise = new Promise(resolve => {
        timer = setTimeout(() => resolve({ type: 'slice_elapsed' }), Math.max(0, runtimeMs))
    })
    return {
        promise,
        stop: () => {
            if (timer) clearTimeout(timer)
            timer = null
        },
    }
}

// Pausing at a slice boundary snapshots a sandbox with the agent still running in it, often while
// it is busy. A snapshot taken while E2B's guest agent does not answer cannot be restored with its
// memory, which stops the agent mid-run. So the rotation flushes the disk first (a cold boot from
// disk then keeps those writes) and asks E2B to pause only while the guest answers, retrying
// briefly. The lease still has a few minutes left at the boundary, which bounds this budget.
const SLICE_ROTATION_SYNC_TIMEOUT_MS = 15 * 1000
const SLICE_ROTATION_HEALTHY_PAUSE_ATTEMPTS = 6
const SLICE_ROTATION_HEALTHY_PAUSE_RETRY_MS = 15 * 1000

const sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms))

async function pauseSandboxForSliceRotation({ sandbox, sandboxId, e2bApiKey, pauseSandbox, sleep = sleepMs }) {
    if (sandbox?.commands && typeof sandbox.commands.run === 'function') {
        await sandbox.commands.run('sync', { timeoutMs: SLICE_ROTATION_SYNC_TIMEOUT_MS }).catch(() => {})
    }
    let lastRefusal = null
    for (let attempt = 1; attempt <= SLICE_ROTATION_HEALTHY_PAUSE_ATTEMPTS; attempt += 1) {
        try {
            await pauseSandbox(sandboxId, e2bApiKey, { requireHealthyGuest: true })
            return { healthy: true, attempts: attempt }
        } catch (error) {
            // 503 = "cannot pause right now" (guest not answering, node busy); the sandbox keeps
            // running. Anything else is a real failure the plain pause below would hit too.
            if (Number(error?.status) !== 503) throw error
            lastRefusal = error
            if (attempt < SLICE_ROTATION_HEALTHY_PAUSE_ATTEMPTS) await sleep(SLICE_ROTATION_HEALTHY_PAUSE_RETRY_MS)
        }
    }
    // The guest never answered in time. Pausing anyway is still better than letting the lease run
    // out under the agent: if the snapshot cannot be restored, the resume reboots from disk.
    console.warn('🖥️ VM JOB: sandbox guest did not answer before the slice pause; pausing anyway', {
        sandboxId,
        attempts: SLICE_ROTATION_HEALTHY_PAUSE_ATTEMPTS,
        error: lastRefusal?.message || null,
    })
    await pauseSandbox(sandboxId, e2bApiKey)
    return { healthy: false, attempts: SLICE_ROTATION_HEALTHY_PAUSE_ATTEMPTS + 1 }
}

// The slice resume had to cold-boot the sandbox from disk, which ended the agent process. The disk
// (repository checkout, agent session files, output) is kept, so the session must stay reusable.
class VmSandboxRebootedError extends Error {
    constructor(sandboxId = null) {
        super(
            'The VM had to restart from its disk while its runtime was being extended, which stopped the agent mid-run.'
        )
        this.name = 'VmSandboxRebootedError'
        this.code = VM_SANDBOX_REBOOTED_FAILURE_REASON
        this.vmSandboxRebooted = true
        this.sandboxId = sandboxId
    }
}

async function superviseVmCommand({
    Sandbox,
    sandbox,
    commandHandle,
    e2bApiKey,
    sandboxLeaseDeadlineMs,
    onStdout,
    onStderr,
    monitor = null,
    cancellationMonitor = null,
    onCommandHandleChange = null,
    onSliceRotated = null,
    getCompletedResult = null,
    pauseSandbox = pauseE2bSandbox,
    resumeSandbox = resumeE2bSandbox,
    resolveSliceRuntime = resolveVmAgentSliceRuntimeMs,
    readLeaseDeadline = readSandboxLeaseDeadlineMs,
    now = Date.now,
    sleep = sleepMs,
}) {
    let activeSandbox = sandbox
    let activeCommandHandle = commandHandle
    let leaseDeadlineMs = sandboxLeaseDeadlineMs
    let sliceCount = 1
    let activeRuntimeMs = 0
    const commandPid = commandHandle.pid
    let unexpectedReconnectAttempts = 0
    let firstTransportError = null
    const stopUnobservedCommand = async () => {
        try {
            await activeCommandHandle.kill()
            firstTransportError.vmUnobservedCommandStopped = true
        } catch (error) {
            const terminationError = sanitizeVmErrorText(error?.message || '')
            firstTransportError.vmUnobservedCommandStopped = false
            firstTransportError.vmCommandTerminationError = terminationError || null
            // A missing process is already stopped. Any other failed stop leaves its continued
            // execution uncertain, so the outer cleanup discards the sandbox instead of reusing it.
            firstTransportError.vmCommandTerminationUncertain =
                !/not found|doesn'?t exist|already (?:stopped|exited)/i.test(terminationError)
        }
    }

    while (true) {
        const currentTimeMs = now()
        const totalRuntimeDeadlineMs = currentTimeMs + Math.max(0, MAX_VM_RUNTIME_MS - activeRuntimeMs)
        const sliceRuntimeMs = resolveSliceRuntime(leaseDeadlineMs, totalRuntimeDeadlineMs, currentTimeMs)
        if (sliceRuntimeMs <= 0) {
            await activeCommandHandle.kill().catch(() => {})
            throw new VmRuntimeTimeoutError(MAX_VM_RUNTIME_MS)
        }
        const finalSlice = activeRuntimeMs + sliceRuntimeMs >= MAX_VM_RUNTIME_MS
        const sliceTimer = startVmSliceTimer(sliceRuntimeMs)
        const commandPromise = activeCommandHandle.wait()
        let outcome
        try {
            outcome = await Promise.race([
                commandPromise.then(
                    result => ({ type: 'command_completed', result }),
                    error => ({ type: 'command_failed', error })
                ),
                sliceTimer.promise,
                monitor ? monitor.promise : new Promise(() => {}),
                cancellationMonitor ? cancellationMonitor.promise : new Promise(() => {}),
            ])
        } finally {
            sliceTimer.stop()
        }

        if (outcome.type === 'command_completed') {
            return { result: outcome.result, sandbox: activeSandbox, commandHandle: activeCommandHandle, sliceCount }
        }
        if (outcome.type === 'command_failed') {
            const transportError =
                outcome.error instanceof Error ? outcome.error : new Error(String(outcome.error || 'Command failed.'))
            firstTransportError = firstTransportError || transportError
            const completedResult =
                typeof getCompletedResult === 'function' ? await getCompletedResult(activeSandbox) : null
            if (completedResult) {
                return {
                    result: completedResult,
                    sandbox: activeSandbox,
                    commandHandle: activeCommandHandle,
                    sliceCount,
                }
            }

            // Reconnect to the existing process exactly once. This does not repeat any agent or
            // tool action; it only repairs the observer channel after an E2B transport failure.
            if (unexpectedReconnectAttempts >= 1 || commandPid == null) {
                await stopUnobservedCommand()
                firstTransportError.vmCommandObservationFailed = true
                firstTransportError.vmCommandReconnectAttempts = unexpectedReconnectAttempts
                throw firstTransportError
            }
            unexpectedReconnectAttempts += 1
            try {
                activeCommandHandle = await activeSandbox.commands.connect(commandPid, {
                    timeoutMs: E2B_COMMAND_CONNECTION_TIMEOUT_MS,
                    onStdout,
                    onStderr,
                })
                if (typeof onCommandHandleChange === 'function') onCommandHandleChange(activeCommandHandle)
                continue
            } catch (reconnectError) {
                const completedAfterReconnectFailure =
                    typeof getCompletedResult === 'function' ? await getCompletedResult(activeSandbox) : null
                if (completedAfterReconnectFailure) {
                    return {
                        result: completedAfterReconnectFailure,
                        sandbox: activeSandbox,
                        commandHandle: activeCommandHandle,
                        sliceCount,
                    }
                }
                await stopUnobservedCommand()
                firstTransportError.vmCommandObservationFailed = true
                firstTransportError.vmCommandReconnectAttempts = unexpectedReconnectAttempts
                firstTransportError.vmCommandReconnectError = sanitizeVmErrorText(reconnectError?.message || '')
                throw firstTransportError
            }
        }
        activeRuntimeMs += sliceRuntimeMs
        if (finalSlice) {
            await activeCommandHandle.kill().catch(() => {})
            await commandPromise.catch(() => {})
            throw new VmRuntimeTimeoutError(MAX_VM_RUNTIME_MS)
        }

        commandPromise.catch(() => {})
        await activeCommandHandle.disconnect()
        const completedBeforePause =
            typeof getCompletedResult === 'function' ? await getCompletedResult(activeSandbox) : null
        if (completedBeforePause) {
            return {
                result: completedBeforePause,
                sandbox: activeSandbox,
                commandHandle: activeCommandHandle,
                sliceCount,
            }
        }
        const sandboxId = activeSandbox.sandboxId || activeSandbox.id
        await pauseSandboxForSliceRotation({ sandbox: activeSandbox, sandboxId, e2bApiKey, pauseSandbox, sleep })
        const completedSliceCount = sliceCount
        if (typeof onSliceRotated === 'function') {
            await onSliceRotated({ completedSliceCount, activeRuntimeMs })
        }
        const resumeOutcome = await resumeSandbox(sandboxId, e2bApiKey, Math.floor(E2B_SANDBOX_TIMEOUT_MS / 1000))
        activeSandbox = await Sandbox.connect(sandboxId, { apiKey: e2bApiKey, allowInternetAccess: true })
        await activeSandbox.setTimeout(E2B_SANDBOX_TIMEOUT_MS)
        // The resume above genuinely re-arms E2B's clock, so `now + timeout` is right here —
        // but read the reported expiry anyway (falling back to it) so the next slice is
        // budgeted against what E2B will actually enforce rather than what we asked for.
        leaseDeadlineMs = await readLeaseDeadline(activeSandbox, now() + E2B_SANDBOX_TIMEOUT_MS)
        sliceCount += 1
        if (resumeOutcome === E2B_RESUME_REBOOTED) {
            // A cold boot ran no process forward, so the agent is gone. It may still have
            // finished just before the pause; its durable output on disk says so.
            const completedAfterReboot =
                typeof getCompletedResult === 'function' ? await getCompletedResult(activeSandbox) : null
            if (completedAfterReboot) {
                return {
                    result: completedAfterReboot,
                    sandbox: activeSandbox,
                    commandHandle: activeCommandHandle,
                    sliceCount,
                }
            }
            const rebootError = new VmSandboxRebootedError(sandboxId)
            // The runner's own handle still points at the pre-pause connection; reading the
            // durable output and keeping the session alive must use this one.
            rebootError.vmActiveSandbox = activeSandbox
            throw rebootError
        }
        try {
            activeCommandHandle = await activeSandbox.commands.connect(commandPid, {
                timeoutMs: E2B_COMMAND_CONNECTION_TIMEOUT_MS,
                onStdout,
                onStderr,
            })
        } catch (error) {
            const completedResult =
                typeof getCompletedResult === 'function' ? await getCompletedResult(activeSandbox) : null
            if (completedResult) {
                return {
                    result: completedResult,
                    sandbox: activeSandbox,
                    commandHandle: activeCommandHandle,
                    sliceCount,
                }
            }
            throw error
        }
        if (typeof onCommandHandleChange === 'function') onCommandHandleChange(activeCommandHandle)
    }
}

// Remove a dead sandbox from a session without deleting the session document itself. The document
// also owns the per-thread FIFO queue, so deleting it here strands every queued pendingWebhooks
// record. Lease/sandbox guards keep a late cleanup from clearing a newer run that already reused
// the thread.
async function clearDeadVmSessionSandbox(
    sessionRef,
    {
        sandboxId = null,
        leaseOwner = null,
        sessionData = {},
        sandboxMissing = false,
        releaseLease = true,
        now = Date.now(),
    } = {}
) {
    return admin.firestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(sessionRef)
        if (!snapshot.exists) return false
        const session = snapshot.data() || {}
        if (sandboxId && session.sandboxId && session.sandboxId !== sandboxId) return false

        const activeLeaseLive = !!session.activeLeaseOwner && Number(session.activeLeaseExpiresAt || 0) > now
        if (leaseOwner ? session.activeLeaseOwner !== leaseOwner : activeLeaseLive) return false

        if (!sandboxMissing) {
            recordVmSandboxDeletion(transaction, admin.firestore(), sandboxId || session.sandboxId, sessionRef.id, now)
        }

        transaction.set(
            sessionRef,
            {
                ...sessionData,
                sandboxId: null,
                status: 'failed',
                ...(releaseLease
                    ? { activeLeaseOwner: null, activeLeaseExpiresAt: null, activeCorrelationId: null }
                    : {}),
                deadSandboxAt: now,
            },
            { merge: true }
        )
        return true
    })
}

// After a run, KEEP the sandbox running for the keep-alive grace window (so back-to-back
// tasks hit a live VM) and record whether the latest run completed or failed. The scheduled
// pauser pauses it once idle. If keep-alive can't be set, fall back to pausing now; if that
// also fails, kill.
async function keepVmSessionAlive(sessionRef, sandbox, vmJob, e2bApiKey, leaseOwner, lastRunStatus = 'completed') {
    const sandboxId = sandbox.sandboxId || sandbox.id
    const baseDoc = {
        sandboxId,
        agent: vmJob.agent || DEFAULT_AGENT,
        template: vmJob.vmTemplate || '',
        projectId: vmJob.projectId,
        objectId: vmJob.objectId,
        objectType: vmJob.objectType || 'tasks',
        lastUsedAt: Date.now(),
        lastRunStatus,
        lastRunAt: Date.now(),
        // What the last run was about, so an assistant looking for a thread to continue can
        // recognize it without joining back to vmJobs (which would need a composite index).
        lastObjective: summarizeVmObjectiveForSession(vmJob.objective),
    }
    try {
        await sandbox.setTimeout(KEEP_ALIVE_KILL_MS) // stays alive ~15 min unless reused/paused
        const stored = await admin.firestore().runTransaction(async transaction => {
            const snapshot = await transaction.get(sessionRef)
            const session = snapshot.exists ? snapshot.data() || {} : {}
            if (leaseOwner && session.activeLeaseOwner !== leaseOwner) return false
            transaction.set(
                sessionRef,
                {
                    ...baseDoc,
                    status: 'idle_running',
                    activeLeaseOwner: null,
                    activeLeaseExpiresAt: null,
                    activeCorrelationId: null,
                },
                { merge: true }
            )
            return true
        })
        if (!stored) {
            console.warn('🖥️ VM JOB: sandbox lease lost before keep-alive; killing detached sandbox', {
                correlationId: vmJob.correlationId,
                sandboxId,
            })
            await sandbox.kill().catch(() => {})
            return false
        }
        console.log('🖥️ VM JOB: session kept alive (running)', {
            correlationId: vmJob.correlationId,
            sandboxId,
            graceMs: KEEP_ALIVE_GRACE_MS,
        })
        return true
    } catch (error) {
        console.warn('🖥️ VM JOB: keep-alive failed — pausing instead', {
            correlationId: vmJob.correlationId,
            error: error.message,
        })
        try {
            await pauseE2bSandbox(sandboxId, e2bApiKey)
            await sessionRef.set(
                {
                    ...baseDoc,
                    status: 'paused',
                    activeLeaseOwner: null,
                    activeLeaseExpiresAt: null,
                    activeCorrelationId: null,
                },
                { merge: true }
            )
            return true
        } catch (e2) {
            try {
                await sandbox.kill()
            } catch (_) {}
            await clearDeadVmSessionSandbox(sessionRef, {
                sandboxId,
                leaseOwner,
                sessionData: baseDoc,
            }).catch(() => {})
            return false
        }
    }
}

async function pauseVmSessionForInteraction(sessionRef, sandbox, vmJob, e2bApiKey, leaseOwner) {
    const sandboxId = sandbox.sandboxId || sandbox.id
    await pauseE2bSandbox(sandboxId, e2bApiKey)
    return admin.firestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(sessionRef)
        const session = snapshot.exists ? snapshot.data() || {} : {}
        if (leaseOwner && session.activeLeaseOwner !== leaseOwner) return false
        transaction.set(
            sessionRef,
            {
                sandboxId,
                agent: vmJob.agent || DEFAULT_AGENT,
                template: vmJob.vmTemplate || '',
                projectId: vmJob.projectId,
                objectId: vmJob.objectId,
                objectType: vmJob.objectType || 'tasks',
                status: 'paused',
                lastUsedAt: Date.now(),
                lastRunStatus: 'awaiting_user',
                lastRunAt: Date.now(),
                activeLeaseOwner: null,
                activeLeaseExpiresAt: null,
                activeCorrelationId: vmJob.correlationId,
            },
            { merge: true }
        )
        return true
    })
}

// Scheduled pauser: pause running sandboxes that have been idle past the keep-alive window,
// so we stop paying compute while preserving state for a later resume.
async function pauseIdleVmSessions() {
    const e2bApiKey = getEnvFunctions().E2B_API_KEY
    if (!e2bApiKey) return
    const cutoff = Date.now() - KEEP_ALIVE_GRACE_MS
    // Single-field query (no composite index); filter to running in code.
    const snap = await admin.firestore().collection('vmSessions').where('lastUsedAt', '<', cutoff).get()
    const running = snap.docs.filter(d => {
        const session = d.data()
        const status = session.status || 'paused'
        const hasActiveLease = session.activeLeaseOwner && Number(session.activeLeaseExpiresAt) > Date.now()
        return ['running', 'idle_running'].includes(status) && !hasActiveLease && session.sandboxId
    })
    console.log('💤 VM SESSIONS PAUSER: idle running sessions', { count: running.length })
    for (const doc of running) {
        const s = doc.data()
        try {
            await pauseE2bSandbox(s.sandboxId, e2bApiKey)
            await markVmSessionPausedIfIdle(doc.ref, s.sandboxId, cutoff)
            console.log('💤 VM SESSIONS PAUSER: paused', { sandboxId: s.sandboxId })
        } catch (error) {
            // Only a confirmed 404 proves the sandbox is gone. Keep the pointer on transient
            // errors so the next scheduled run retries rather than orphaning a live snapshot.
            console.warn('💤 VM SESSIONS PAUSER: pause failed', {
                sandboxId: s.sandboxId,
                error: error.message,
            })
            if (error.status === 404) {
                await clearDeadVmSessionSandbox(doc.ref, { sandboxId: s.sandboxId, sandboxMissing: true })
            }
        }
    }
}

async function markVmSessionPausedIfIdle(sessionRef, sandboxId, cutoff, now = Date.now()) {
    return admin.firestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(sessionRef)
        if (!snapshot.exists) return false
        const session = snapshot.data() || {}
        if (
            session.sandboxId !== sandboxId ||
            Number(session.lastUsedAt || 0) >= cutoff ||
            (session.activeLeaseOwner && Number(session.activeLeaseExpiresAt || 0) > now)
        )
            return false
        transaction.set(sessionRef, { status: 'paused', pausedAt: now }, { merge: true })
        return true
    })
}

async function deleteIdleVmSessionIfUnoccupied(sessionRef, cutoff, now = Date.now()) {
    return admin.firestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(sessionRef)
        if (!snapshot.exists) return null
        const session = snapshot.data() || {}
        const queue = Array.isArray(session.queue) ? session.queue : []
        const activeLeaseLive = !!session.activeLeaseOwner && Number(session.activeLeaseExpiresAt || 0) > now
        if (
            Number(session.lastUsedAt || 0) >= cutoff ||
            queue.length > 0 ||
            Number(session.queueLength || 0) > 0 ||
            session.blockedByCorrelationId ||
            activeLeaseLive
        ) {
            return null
        }

        recordVmSandboxDeletion(transaction, admin.firestore(), session.sandboxId, sessionRef.id, now)
        transaction.delete(sessionRef)
        return session
    })
}

// Scheduled cleanup: delete paused sandboxes (and their session docs) idle longer than the TTL.
async function cleanupIdleVmSessions() {
    const e2bApiKey = getEnvFunctions().E2B_API_KEY
    if (!e2bApiKey) throw new Error('E2B_API_KEY is required for VM cleanup')
    const { Sandbox } = require('e2b')
    const db = admin.firestore()
    const cutoff = Date.now() - SESSION_TTL_MS
    const snap = await db.collection('vmSessions').where('lastUsedAt', '<', cutoff).get()
    console.log('🧹 VM SESSIONS CLEANUP: idle sessions found', { count: snap.size })
    for (const doc of snap.docs) {
        // Atomic detach + deletion outbox preserves the queue race guarantees and also
        // survives a failed kill or a process crash between the database and provider calls.
        await deleteIdleVmSessionIfUnoccupied(doc.ref, cutoff)
    }
    const result = await drainVmSandboxDeletions({ db, apiKey: e2bApiKey, killSandbox: Sandbox.kill.bind(Sandbox) })
    console.log('🧹 VM SESSIONS CLEANUP: deletion outbox processed', result)
    return result
}

async function prepareSubscriptionCredential(sandbox, subscriptionAuth) {
    if (!subscriptionAuth || subscriptionAuth.mode !== 'subscription' || subscriptionAuth.provider !== 'codex') return
    await sandbox.commands.run(`mkdir -p ${CODEX_AUTH_DIR} && chmod 700 ${CODEX_AUTH_DIR}`)
    await sandbox.files.write(CODEX_AUTH_PATH, subscriptionAuth.credential)
    await sandbox.commands.run(`chmod 600 ${CODEX_AUTH_PATH}`)
}

async function persistAndRemoveSubscriptionCredential(sandbox, subscriptionAuth, userId) {
    if (!subscriptionAuth || subscriptionAuth.mode !== 'subscription' || subscriptionAuth.provider !== 'codex') return
    try {
        const refreshedAuthJson = await sandbox.files.read(CODEX_AUTH_PATH)
        const { persistRefreshedCodexAuth } = require('./vmSubscriptionAuth')
        await persistRefreshedCodexAuth(userId, refreshedAuthJson, subscriptionAuth.credentialVersion)
    } catch (error) {
        console.warn('🖥️ VM JOB: could not persist refreshed Codex subscription auth', {
            userId,
            error: error.message,
        })
    } finally {
        await sandbox.commands.run(`rm -f ${CODEX_AUTH_PATH}`).catch(() => {})
    }
}

/**
 * After a job that owned the thread finishes (success or failure), hand the thread to the next
 * queued job and launch it. The launched job resumes the same sandbox (kept alive / paused) so the
 * user's follow-up runs with prior files + conversation. Best-effort: a drain failure never breaks
 * the finishing job's own settlement (the stalled-queue sweeper is the backstop).
 */
async function drainThreadAfterRun(sessionRef) {
    try {
        const next = await advanceVmThreadQueue(sessionRef)
        if (!next) return
        console.log('🖥️ VM JOB: draining thread queue → launching next job', { next })
        await require('./vmJob').launchQueuedVmJob(next)
    } catch (error) {
        console.warn('🖥️ VM JOB: drain-after-run failed', { error: error.message })
    }
}

/**
 * Run the selected agent (Claude Code or Codex) headless in an E2B sandbox and return its
 * final output. Resumes the chat thread's paused sandbox if one exists (so the agent
 * continues with prior files + conversation), else starts fresh. Parses the agent's JSON
 * event stream to surface live activity via onActivity(text), and pauses the sandbox on
 * completion so the session can be resumed later.
 */
async function runAgentInSandbox(
    vmJob,
    config,
    apiKey,
    e2bApiKey,
    onActivity,
    gitContext = null,
    gcpContext = null,
    pendingWebhook = null,
    pendingRef = null,
    subscriptionAuth = null,
    allowAuthRecovery = true,
    sharedRunDetails = null,
    repoApiContext = null,
    projectToolsContext = null
) {
    const { Sandbox } = require('e2b')
    const agentLabel = config.displayName || config.label || getAgentLabel(vmJob.agent || DEFAULT_AGENT)
    // Model + effort the agent runs with, surfaced in the live status header.
    const runDetails = sharedRunDetails || resolveAgentRunDetails(vmJob)
    const credentialMode = subscriptionAuth ? 'subscription' : vmJob.credentialMode === 'byok' ? 'byok' : 'api'
    // The key slot, which for an OpenRouter model is not the agent (AT-2230 BYOK).
    const credentialProvider = resolveJobCredentialProvider(vmJob)
    const credentialLabel = credentialProvider === 'openrouter' ? OPENROUTER_LABEL : agentLabel
    // Start from the agent's sized template (managed CLI image + 4 GB, see vmTemplates.js). A
    // session is reused only when it was started from this template, so threads still parked on
    // a smaller one move to the sized template on their next job.
    const template = config.templates.sized
    vmJob.vmTemplate = template
    const sessionRef = admin.firestore().doc(`vmSessions/${vmSessionDocId(vmJob)}`)
    const sessionLeaseOwner = `${vmJob.correlationId}-${crypto.randomUUID()}`

    // Resume the thread's paused sandbox (same agent) if there is one; else create fresh.
    let sandbox = null
    let sandboxLeaseDeadlineMs = null
    let isResume = false
    let ownsSessionLease = false
    let sessionHeartbeat = null
    let subscriptionCredentialPrepared = false
    let threadHeldByOther = false
    let runtimeGoldCharged = Number(pendingWebhook?.runtimeGoldCharged) || 0
    try {
        const sessionClaim = await claimVmSessionLease(sessionRef, sessionLeaseOwner, vmJob.correlationId, {
            projectId: vmJob.projectId,
            objectId: vmJob.objectId,
            objectType: vmJob.objectType || 'tasks',
        })
        ownsSessionLease = sessionClaim.claimed
        if (ownsSessionLease) sessionHeartbeat = startVmSessionHeartbeat(sessionRef, sessionLeaseOwner)
        const sess = sessionClaim.session
        const selectedAgent = vmJob.agent || DEFAULT_AGENT
        const sessionMatchesAgent = sess && sess.agent === selectedAgent
        const sessionMatchesTemplate = sess && sess.template === template
        if (!ownsSessionLease) {
            // Another live job holds the thread's sandbox (rare dispatch/claim race). Don't run on a
            // throwaway isolated sandbox — flag so we re-queue below and let the current owner
            // relaunch this job (on the same sandbox) when it drains.
            threadHeldByOther = true
            console.warn('🖥️ VM JOB: thread sandbox is busy at run start; re-queueing job', {
                correlationId: vmJob.correlationId,
                activeCorrelationId: sess?.activeCorrelationId || null,
            })
        } else if (sess && sess.sandboxId && (!sessionMatchesAgent || !sessionMatchesTemplate)) {
            console.log('🖥️ VM JOB: discarding incompatible session', {
                correlationId: vmJob.correlationId,
                sandboxId: sess.sandboxId,
                previousAgent: sess.agent || null,
                previousTemplate: sess.template || null,
                selectedAgent,
                selectedTemplate: template,
            })
            await Sandbox.kill(sess.sandboxId, { apiKey: e2bApiKey }).catch(() => {})
            await clearDeadVmSessionSandbox(sessionRef, {
                sandboxId: sess.sandboxId,
                leaseOwner: sessionLeaseOwner,
                releaseLease: false,
            })
        } else if (
            sess &&
            sess.sandboxId &&
            sessionMatchesAgent &&
            sessionMatchesTemplate &&
            isReusableVmSession(sess)
        ) {
            try {
                // Every reuse starts a NEW E2B session, so the run always gets the full hour:
                // a paused sandbox from the resume it needs anyway, a still-running keep-alive
                // one by being paused first. `setTimeout()` cannot do this — it reports success
                // and leaves the expiry pinned to the session that is already running.
                const wasPaused = shouldResumeVmSession(sess)
                const lease = await resumeVmSessionWithFreshLease({
                    Sandbox,
                    sandboxId: sess.sandboxId,
                    e2bApiKey,
                    wasPaused,
                })
                sandboxLeaseDeadlineMs = lease.leaseDeadlineMs
                sandbox = lease.sandbox
                isResume = true
                if (lease.pauseError) {
                    console.warn('🖥️ VM JOB: could not pause a running session before reuse', {
                        correlationId: vmJob.correlationId,
                        sandboxId: sess.sandboxId,
                        error: lease.pauseError.message,
                    })
                }
                console.log('🖥️ VM JOB: resumed session', {
                    correlationId: vmJob.correlationId,
                    sandboxId: sess.sandboxId,
                    wasPaused,
                    sessionRestarted: lease.sessionRestarted,
                    rebootedFromDisk: lease.rebootedFromDisk === true,
                    leaseRemainingMs: sandboxLeaseDeadlineMs - Date.now(),
                })
            } catch (error) {
                console.warn('🖥️ VM JOB: resume failed, starting fresh', {
                    correlationId: vmJob.correlationId,
                    error: error.message,
                })
                await Sandbox.kill(sess.sandboxId, { apiKey: e2bApiKey }).catch(() => {})
                await clearDeadVmSessionSandbox(sessionRef, {
                    sandboxId: sess.sandboxId,
                    leaseOwner: sessionLeaseOwner,
                    releaseLease: false,
                })
            }
        } else if (sess && sess.sandboxId) {
            // `running` is the legacy state used before sessions had an exclusive lease.
            // It may still contain an agent or child process from an interrupted run, so it
            // is deliberately not reused. New idle warm sessions use `idle_running`.
            console.warn('🖥️ VM JOB: discarding unleased legacy session', {
                correlationId: vmJob.correlationId,
                sandboxId: sess.sandboxId,
                status: sess.status || null,
            })
            await Sandbox.kill(sess.sandboxId, { apiKey: e2bApiKey }).catch(() => {})
            await clearDeadVmSessionSandbox(sessionRef, {
                sandboxId: sess.sandboxId,
                leaseOwner: sessionLeaseOwner,
                releaseLease: false,
            })
        }
    } catch (error) {
        console.warn('🖥️ VM JOB: session lookup failed', { correlationId: vmJob.correlationId, error: error.message })
        if (sessionHeartbeat) sessionHeartbeat.stop()
        throw error
    }

    if (threadHeldByOther) {
        // Put this job back at the front of the thread queue and bail cleanly. The current owner
        // relaunches it (resuming the same sandbox) when it finishes; VmThreadBusyError is handled
        // by the top-level runner as a deferral — no failure comment, no refund.
        await requeueVmJobToThreadFront(sessionRef, vmJob.correlationId).catch(() => {})
        throw new VmThreadBusyError()
    }

    if (!sandbox) {
        const createOpts = { apiKey: e2bApiKey, timeoutMs: E2B_SANDBOX_TIMEOUT_MS, allowInternetAccess: true }
        // Seed a repo-backed cold job from the project's golden snapshot (repo + node_modules +
        // package-manager cache pre-baked) when one is ready; fall back to the agent's template.
        // The session sandbox is still recorded under `template`, so per-thread resume matching
        // stays stable across golden rebuilds. Non-repo tasks always start from the agent template.
        let goldenSnapshotId = null
        if (gitContext && gitContext.enabled) {
            goldenSnapshotId = require('./vmGolden').resolveGoldenTemplate({ vmGolden: gitContext.vmGolden })
        }
        const sandboxCreateStartedAt = Date.now()
        try {
            console.log('🖥️ VM JOB: creating sandbox', {
                correlationId: vmJob.correlationId,
                agent: config.label,
                template: goldenSnapshotId || template,
                fromGolden: !!goldenSnapshotId,
                timeoutMs: E2B_SANDBOX_TIMEOUT_MS,
            })
            if (goldenSnapshotId) {
                sandbox = await Sandbox.create(goldenSnapshotId, createOpts)
            } else {
                const created = await createAgentSandbox(Sandbox, config.templates, createOpts)
                sandbox = created.sandbox
                vmJob.vmTemplate = created.template
            }
        } catch (error) {
            if (!goldenSnapshotId) throw error
            // The golden snapshot is unusable (deleted/expired/corrupt). Fall back to the managed
            // template and force a fresh rebuild so the next cold job is warm again.
            console.warn('🖥️ VM JOB: golden snapshot create failed, using managed template', {
                correlationId: vmJob.correlationId,
                snapshotId: goldenSnapshotId,
                error: error.message,
            })
            require('./vmGolden')
                .maybeTriggerGoldenRebuild({
                    projectId: vmJob.projectId,
                    requestUserId: vmJob.requestUserId,
                    project: { vmGolden: gitContext.vmGolden },
                    currentLockfileHash: null,
                    force: true,
                })
                .catch(() => {})
            goldenSnapshotId = null
            const created = await createAgentSandbox(Sandbox, config.templates, createOpts)
            sandbox = created.sandbox
            vmJob.vmTemplate = created.template
        }
        // Record that a valid golden was actually seeded (drives the unused-TTL cleanup).
        if (goldenSnapshotId) require('./vmGolden').touchGoldenUsage(vmJob.projectId)
        // A fresh create really does start a full lease, so the computed value is already
        // correct here; read E2B's own expiry anyway so every path downstream reasons about a
        // measured deadline rather than an assumed one, and falls back to the assumption.
        sandboxLeaseDeadlineMs = await readSandboxLeaseDeadlineMs(
            sandbox,
            sandboxCreateStartedAt + E2B_SANDBOX_TIMEOUT_MS
        )
    }
    console.log('🖥️ VM JOB: sandbox ready', {
        correlationId: vmJob.correlationId,
        sandboxId: sandbox.sandboxId || sandbox.id || null,
        resume: isResume,
    })

    try {
        await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)
        await prepareVmRuntimeDirectories(sandbox)
        await ensureVmNodeRuntime(sandbox)
        await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)
        const executionMode = vmJob.executionMode || 'automatic'
        const usesAgentBridge = VM_INTERACTIVE_EXECUTION_MODES.includes(executionMode)
        if (usesAgentBridge && !isInteractiveVmExecutionEnabled(process.env, vmJob.requestUserId)) {
            throw new Error(
                `VM execution mode "${executionMode}" is not enabled. Set VM_INTERACTIVE_EXECUTION_ENABLED=true to enable Agent SDK/App Server runs.`
            )
        }
        const interactionPhase = usesAgentBridge ? resolveVmInteractionPhase(executionMode, pendingWebhook || {}) : null
        if (interactionPhase) {
            await pendingRef?.set({ interactionPhase }, { merge: true }).catch(() => {})
        }
        // Project tools only when the proxy can be configured: the prompt must not promise a server the
        // agent will not get.
        const mcpAccess =
            projectToolsContext && projectToolsContext.enabled
                ? require('./vmMcpProxy').buildVmMcpAccess({
                      vmJob,
                      ttlMs: MAX_VM_RUNTIME_MS + VM_JOB_FINALIZATION_HEADROOM_MS,
                  })
                : null
        const prompt = buildAgentPrompt(
            vmJob,
            gitContext,
            gcpContext,
            repoApiContext,
            mcpAccess ? projectToolsContext : null
        )
        await sandbox.files.write('/home/user/prompt.txt', prompt)
        const contextFileContent = [vmJob.packagedContext, vmJob.threadContext].filter(Boolean).join('\n\n---\n\n')
        await sandbox.files.write('/home/user/context.md', contextFileContent)
        // A resumed sandbox must never retain an auth cache from an interrupted earlier run.
        await sandbox.commands.run(`rm -f ${CODEX_AUTH_PATH}`).catch(() => {})
        await prepareSubscriptionCredential(sandbox, subscriptionAuth)
        subscriptionCredentialPrepared = !!subscriptionAuth && subscriptionAuth.provider === 'codex'
        await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)

        // Mount the assistant's enabled skills so the agent's native skill discovery
        // (Claude: ~/.claude/skills, Codex: ~/.agents/skills) picks them up. The mount
        // dir is wiped first so a resumed session drops skills disabled since last run.
        const { loadEnabledSkillsForAssistant, mountSkillsInSandbox } = require('./assistantSkills')
        const enabledSkills = await loadEnabledSkillsForAssistant(vmJob.projectId, vmJob.assistantId).catch(error => {
            console.warn('🖥️ VM JOB: loading skills failed — continuing without skills', {
                correlationId: vmJob.correlationId,
                error: error.message,
            })
            return []
        })
        await mountSkillsInSandbox(sandbox, enabledSkills, vmJob.agent || DEFAULT_AGENT, vmJob.correlationId)
        await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)

        // Clone/refresh the connected repo and configure auth before the agent runs.
        if (gitContext && gitContext.enabled) {
            if (typeof onActivity === 'function') {
                onActivity(
                    `${renderVmWorkingHeader(agentLabel, runDetails, credentialMode, credentialLabel)}\n\n📥 ${
                        isResume ? 'Refreshing' : 'Cloning'
                    } the connected repository…`
                )
            }
            await setupGitRepo(sandbox, gitContext, vmJob.correlationId, { preserveWorktree: isResume })
            await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)

            // Self-healing golden refresh (#2): now that the repo is checked out, hash its
            // lockfile and, if it drifted from the baked golden (or none exists), enqueue exactly
            // one background rebuild. Best-effort and non-blocking — this job runs on whatever it
            // already has; the NEXT cold job lands on the fresh golden.
            try {
                const golden = require('./vmGolden')
                const { lockfileHash } = await golden.readGoldenLockfileHash(sandbox)
                await golden.maybeTriggerGoldenRebuild({
                    projectId: vmJob.projectId,
                    requestUserId: vmJob.requestUserId,
                    project: { vmGolden: gitContext.vmGolden },
                    currentLockfileHash: lockfileHash,
                })
            } catch (error) {
                console.warn('🌱 GOLDEN: drift check skipped', {
                    correlationId: vmJob.correlationId,
                    error: error.message,
                })
            }
        }

        // Managed templates usually already contain the selected CLI. Keep startup fast and
        // resilient by installing only when it is missing, in a separately logged stage whose
        // sanitized error can be returned without swallowing npm diagnostics.
        await ensureAgentCliAvailable(
            sandbox,
            config,
            agentLabel,
            onActivity,
            renderVmWorkingHeader(agentLabel, runDetails, !!subscriptionAuth, credentialLabel),
            { isResume }
        )
        await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)

        const bridgePath = usesAgentBridge
            ? await prepareVmAgentBridge(
                  sandbox,
                  vmJob.agent || DEFAULT_AGENT,
                  onActivity,
                  renderVmWorkingHeader(agentLabel, runDetails, !!subscriptionAuth, credentialLabel)
              )
            : null
        await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)

        const state = {
            activity: [],
            finalResult: '',
            assistantText: '',
            usage: null,
            interaction: null,
            providerState: null,
            bridgeError: null,
            bridgeCompleted: false,
            providerCompleted: false,
            resolvedModelUpdatePromise: null,
        }
        let stdoutBuf = ''
        let stderr = ''

        // The agent emits one JSON event per line. Parse complete lines, let the
        // agent-specific handler update activity + capture the final answer, and push
        // a fresh activity log to the chat whenever a new line is added.
        const handleLine = (rawLine, publishActivity = true) => {
            const line = rawLine.trim()
            if (!line) return
            let evt
            try {
                evt = JSON.parse(line)
            } catch (_) {
                return // non-JSON noise (e.g. stray install output) — ignore
            }
            const resolvedModel = applyRuntimeAgentModel(evt, vmJob.agent || DEFAULT_AGENT, runDetails)
            if (resolvedModel) {
                vmJob.resolvedAgentModel = resolvedModel
                const resolvedModelUpdate = {
                    resolvedAgentModel: resolvedModel,
                    resolvedAgentModelAt: Date.now(),
                }
                const previousUpdate = state.resolvedModelUpdatePromise || Promise.resolve()
                state.resolvedModelUpdatePromise = previousUpdate
                    .then(() => {
                        const persistResolvedModel = Promise.all([
                            pendingRef?.set(resolvedModelUpdate, { merge: true }),
                            admin
                                .firestore()
                                .doc(`vmJobs/${vmJob.correlationId}`)
                                .set(resolvedModelUpdate, { merge: true }),
                        ])
                        const publishResolvedModel =
                            publishActivity && typeof onActivity === 'function'
                                ? onActivity(
                                      renderVmWorkingHeader(agentLabel, runDetails, credentialMode, credentialLabel),
                                      {
                                          force: true,
                                      }
                                  )
                                : null
                        return Promise.all([persistResolvedModel, publishResolvedModel])
                    })
                    .catch(error => {
                        console.warn('🖥️ VM JOB: failed publishing runtime-resolved model', {
                            correlationId: vmJob.correlationId,
                            resolvedModel,
                            error: error.message,
                        })
                    })
            }
            if (evt.type === 'alldone.interaction') {
                state.interaction = evt.interaction || null
                state.providerState = evt.interaction?.providerState || null
                return
            }
            if (evt.type === 'alldone.completed') {
                state.bridgeCompleted = true
                state.finalResult = typeof evt.output === 'string' ? evt.output : state.finalResult
                state.usage = evt.usage || state.usage
                state.providerState = evt.providerState || null
                return
            }
            if (evt.type === 'alldone.bridge_error') {
                state.bridgeError = evt.message || 'Agent bridge failed.'
                state.providerState = evt.providerState || null
                return
            }
            if (evt.type === 'result' || evt.type === 'turn.completed') state.providerCompleted = true
            const before = state.activity.length
            config.handleEvent(evt, state)
            if (publishActivity && state.activity.length > before && typeof onActivity === 'function') {
                onActivity(renderActivityLog(state.activity, agentLabel, runDetails, credentialMode, credentialLabel))
            }
        }
        const handleStdout = data => {
            stdoutBuf += data
            let idx
            while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
                handleLine(stdoutBuf.slice(0, idx))
                stdoutBuf = stdoutBuf.slice(idx + 1)
            }
        }
        const handleStderr = data => {
            stderr += data
        }

        // Run the agent headless. The prompt is passed as a positional argument (NOT piped
        // via stdin — reading stdin can hang non-interactively), and stdin is from /dev/null
        // so any unexpected interactive read gets EOF instead of blocking until the timeout.
        // For a git-enabled coding task the working dir is the cloned repo; deliverable files
        // still go to the absolute /home/user/output. Git credentials are injected per-command
        // via envs (never persisted to disk).
        const workdir = gitContext && gitContext.enabled ? REPO_DIR : '/home/user'
        // API-billed jobs keep the real platform key behind the short-lived proxy. Personal
        // subscription jobs use the requesting user's explicit Claude OAuth / Codex auth cache.
        const agentCredentials = subscriptionAuth
            ? { ...subscriptionAuth, mode: 'subscription' }
            : require('./vmLlmProxy').buildVmAgentCredentials({
                  vmJob,
                  agent: vmJob.agent || DEFAULT_AGENT,
                  realApiKey: apiKey,
                  credentialMode,
                  // Scopes the minted token to this run's key slot, so it can only ever be spent on
                  // the matching proxy route (see mintProxyToken).
                  credentialProvider,
                  ttlMs: MAX_VM_RUNTIME_MS + VM_JOB_FINALIZATION_HEADROOM_MS,
              })
        console.log('🖥️ VM JOB: agent credential mode', {
            correlationId: vmJob.correlationId,
            mode: agentCredentials.mode,
        })
        const agentEnv = config.sandboxEnv({ ...agentCredentials, agentModel: runDetails.model })
        const additionalWritableRoots = buildVmAdditionalWritableRoots(gitContext)
        const runEnvs = buildSandboxCommandEnv(
            agentEnv,
            gitContext && gitContext.enabled ? buildGitEnv(gitContext) : null,
            gcpContext && gcpContext.enabled ? buildGcpEnv(gcpContext) : null,
            repoApiContext && repoApiContext.enabled && !(gitContext && gitContext.enabled)
                ? buildRepoApiEnv(repoApiContext)
                : null,
            buildVmMcpEnv(mcpAccess)
        )
        const usesClaudeMcpConfigFile = !!mcpAccess && !usesAgentBridge && (vmJob.agent || DEFAULT_AGENT) === 'claude'
        if (usesClaudeMcpConfigFile) {
            await writeClaudeMcpConfig(sandbox, mcpAccess)
        }
        let agentCommand
        if (usesAgentBridge) {
            const bridgeInput = buildVmAgentBridgeInput({
                vmJob,
                pendingWebhook,
                workdir,
                prompt,
                runDetails,
                agentCredentials,
                additionalWritableRoots,
                gitContext,
                mcpAccess,
            })
            await sandbox.files.write(VM_AGENT_BRIDGE_INPUT_PATH, JSON.stringify(bridgeInput))
            agentCommand = `node ${shellQuoteArg(bridgePath)} ${shellQuoteArg(
                VM_AGENT_BRIDGE_INPUT_PATH
            )}; bridge_exit=$?; rm -f ${shellQuoteArg(VM_AGENT_BRIDGE_INPUT_PATH)}; exit "$bridge_exit"`
        } else {
            agentCommand = config.buildRun(isResume, {
                agentModel: runDetails.model,
                agentReasoningEffort: runDetails.effort,
                proxyBaseUrl: agentCredentials.baseUrl,
                subscriptionUsed: !!subscriptionAuth,
                additionalWritableRoots,
                mcpAccess,
                mcpConfigPath: usesClaudeMcpConfigFile ? VM_MCP_CONFIG_PATH : '',
            })
        }
        const command = `export PATH=${AGENT_CLI_NPM_PREFIX}/bin:$PATH && mkdir -p /home/user/output && cd ${workdir} && ${agentCommand}`

        const runStartMs = Date.now()
        const commandTimeoutMs = E2B_COMMAND_CONNECTION_TIMEOUT_MS
        const runStatePaths = buildVmRunStatePaths(vmJob.correlationId)
        const durableCommand = buildDurableVmCommand(command, runStatePaths)
        const reloadDurableAgentOutput = async () => {
            try {
                const [durableStdout, durableStderr] = await Promise.all([
                    sandbox.files.read(runStatePaths.stdoutPath),
                    sandbox.files.read(runStatePaths.stderrPath),
                ])
                state.activity.length = 0
                state.finalResult = ''
                state.assistantText = ''
                state.usage = null
                state.interaction = null
                state.providerState = null
                state.bridgeError = null
                state.bridgeCompleted = false
                state.providerCompleted = false
                String(durableStdout)
                    .split('\n')
                    .forEach(line => handleLine(line, false))
                stdoutBuf = ''
                stderr = String(durableStderr)
                return true
            } catch (error) {
                console.warn('🖥️ VM JOB: could not reload durable command output', {
                    correlationId: vmJob.correlationId,
                    error: error.message,
                })
                if (stdoutBuf.trim()) handleLine(stdoutBuf)
                return false
            }
        }
        console.log('🖥️ VM JOB: running agent command', {
            correlationId: vmJob.correlationId,
            agent: config.label,
            resume: isResume,
            agentRuntimeMs: MAX_VM_RUNTIME_MS,
            sliceRuntimeMs: E2B_SANDBOX_SLICE_MS,
            commandTimeoutMs,
        })
        let result
        try {
            let activeCommandHandle = await sandbox.commands.run(`bash -lc ${shellQuoteArg(durableCommand)}`, {
                envs: runEnvs,
                timeoutMs: commandTimeoutMs,
                background: true,
                onStdout: handleStdout,
                onStderr: handleStderr,
            })
            const monitor =
                pendingWebhook && pendingRef
                    ? startVmRuntimeGoldMonitor({
                          pendingWebhook,
                          pendingRef,
                          getCommandHandle: () => activeCommandHandle,
                          runStartMs,
                          vmJob,
                          activeRuntimeOffsetMs: Number(pendingWebhook?.vmActiveRuntimeMs) || 0,
                          initialRuntimeGoldCharged: runtimeGoldCharged,
                      })
                    : null
            const cancellationMonitor = pendingRef
                ? startVmCancellationMonitor({
                      pendingRef,
                      getCommandHandle: () => activeCommandHandle,
                      getRuntimeGoldCharged: () => (monitor ? monitor.getRuntimeGoldCharged() : runtimeGoldCharged),
                      correlationId: vmJob.correlationId,
                  })
                : null

            try {
                const supervision = await superviseVmCommand({
                    Sandbox,
                    sandbox,
                    commandHandle: activeCommandHandle,
                    e2bApiKey,
                    sandboxLeaseDeadlineMs,
                    onStdout: handleStdout,
                    onStderr: handleStderr,
                    monitor,
                    cancellationMonitor,
                    getCompletedResult: resumedSandbox => readVmCommandCompletion(resumedSandbox, runStatePaths),
                    onCommandHandleChange: commandHandle => {
                        activeCommandHandle = commandHandle
                    },
                    onSliceRotated: async ({ completedSliceCount, activeRuntimeMs }) => {
                        await pendingRef
                            ?.update({
                                vmSliceCount: completedSliceCount,
                                vmActiveRuntimeMs: (Number(pendingWebhook?.vmActiveRuntimeMs) || 0) + activeRuntimeMs,
                                lastVmSliceRotatedAt: Date.now(),
                            })
                            .catch(() => {})
                        if (typeof onActivity === 'function') {
                            onActivity(
                                `${renderVmWorkingHeader(
                                    agentLabel,
                                    runDetails,
                                    credentialMode,
                                    credentialLabel
                                )}\n\n⏸️ Extending VM runtime after slice ${completedSliceCount}…`
                            )
                        }
                    },
                })
                result = supervision.result
                sandbox = supervision.sandbox
                activeCommandHandle = supervision.commandHandle
            } catch (error) {
                if (isVmGoldExhaustedError(error) || isVmJobCancelledError(error) || isVmRuntimeTimeoutError(error)) {
                    runtimeGoldCharged = error.runtimeGoldCharged || runtimeGoldCharged
                }
                throw error
            } finally {
                if (monitor) {
                    monitor.stop()
                    runtimeGoldCharged = monitor.getRuntimeGoldCharged()
                }
                if (cancellationMonitor) cancellationMonitor.stop()
            }
        } catch (runError) {
            // A slice rotation that cold-booted the sandbox hands back its new connection; the old
            // one predates the pause, and everything below (output reload, keep-alive) needs this.
            if (runError?.vmActiveSandbox) sandbox = runError.vmActiveSandbox
            await reloadDurableAgentOutput()
            if (state.resolvedModelUpdatePromise) await state.resolvedModelUpdatePromise
            if (isVmGoldExhaustedError(runError) || isVmJobCancelledError(runError)) throw runError
            if (runError.vmCommandObservationFailed && hasRecoverableVmAgentTerminalState(state)) {
                result = { exitCode: 0, recoveredFromDurableAgentState: true }
                console.warn('🖥️ VM JOB: recovered terminal agent state after command-channel failure', {
                    correlationId: vmJob.correlationId,
                    agent: config.label,
                    bridgeCompleted: state.bridgeCompleted,
                    providerCompleted: state.providerCompleted,
                    interaction: !!state.interaction,
                    transportError: sanitizeVmErrorText(runError.message),
                })
            } else {
                // The command was killed (e.g. timeout) before returning — log whatever it
                // produced so we can see where the agent got stuck, then rethrow.
                const detailedError = buildAgentExitError(agentLabel, null, state, stderr, runError)
                detailedError.vmCommandReconnectAttempts = runError.vmCommandReconnectAttempts || 0
                detailedError.vmCommandReconnectError = runError.vmCommandReconnectError || null
                detailedError.vmUnobservedCommandStopped = runError.vmUnobservedCommandStopped === true
                detailedError.vmCommandTerminationError = runError.vmCommandTerminationError || null
                detailedError.vmCommandTerminationUncertain = runError.vmCommandTerminationUncertain === true
                console.error('🖥️ VM JOB: command errored/terminated', {
                    correlationId: vmJob.correlationId,
                    agent: config.label,
                    error: detailedError.message,
                    events: state.activity.length,
                    lastActivity: state.activity.slice(-3).map(line => sanitizeVmErrorText(line)),
                    stdoutBufLen: stdoutBuf.length,
                    stderrLen: stderr.length,
                    stderrPreview: sanitizeVmErrorText(stderr, 800),
                    bridgeError: detailedError.vmBridgeError,
                    transportError: detailedError.vmTransportError,
                    exitCode: detailedError.vmExitCode,
                    partialOutput: detailedError.vmPartialOutput,
                    reconnectAttempts: runError.vmCommandReconnectAttempts || 0,
                    reconnectError: runError.vmCommandReconnectError || null,
                    unobservedCommandStopped: runError.vmUnobservedCommandStopped === true,
                    terminationError: runError.vmCommandTerminationError || null,
                    terminationUncertain: runError.vmCommandTerminationUncertain === true,
                    runtimeGoldCharged,
                })
                const errorToThrow = markSafeVmSubscriptionAuthRetry(
                    selectVmCommandError(runError, detailedError),
                    subscriptionAuth?.provider,
                    state
                )
                if (
                    runError.vmCommandObservationFailed &&
                    !state.bridgeError &&
                    !isVmRuntimeTimeoutError(errorToThrow)
                ) {
                    errorToThrow.vmExecutionInterrupted = true
                }
                if (runError.vmSandboxRebooted) {
                    // The agent was stopped by the reboot, not by anything it did: report it as
                    // an interruption and keep the session (its disk holds the agent's work).
                    errorToThrow.vmExecutionInterrupted = true
                    errorToThrow.vmSandboxRebooted = true
                }
                if (typeof errorToThrow.runtimeGoldCharged !== 'number') {
                    errorToThrow.runtimeGoldCharged =
                        typeof runError.runtimeGoldCharged === 'number'
                            ? runError.runtimeGoldCharged
                            : runtimeGoldCharged
                }
                throw errorToThrow
            }
        }
        // Rebuild the parser state from the in-VM log. This captures output emitted while
        // E2B's command stream was disconnected for a pause/resume handoff.
        await reloadDurableAgentOutput()
        await throwIfVmJobCancelled(pendingRef, runtimeGoldCharged)
        if (state.resolvedModelUpdatePromise) await state.resolvedModelUpdatePromise
        console.log('🖥️ VM JOB: command finished', {
            correlationId: vmJob.correlationId,
            agent: config.label,
            exitCode: result?.exitCode,
            events: state.activity.length,
            finalResultLen: (state.finalResult || state.assistantText).length,
            stderrLen: stderr.length,
            stderrPreview: sanitizeVmErrorText(stderr, 300),
        })

        const output = (state.finalResult || state.assistantText || '').trim()
        if (result?.exitCode !== undefined && result.exitCode !== 0) {
            throw buildAgentExitErrorWithAuthRetry(agentLabel, result, state, stderr, subscriptionAuth?.provider)
        }
        if (state.bridgeError) {
            throw new Error(`${agentLabel} interactive bridge failed: ${state.bridgeError}`)
        }
        if (usesAgentBridge) await clearConsumedVmInteractionResponse(pendingRef, pendingWebhook)
        if (state.interaction) {
            if (subscriptionCredentialPrepared) {
                await persistAndRemoveSubscriptionCredential(sandbox, subscriptionAuth, vmJob.requestUserId)
                subscriptionCredentialPrepared = false
            }
            if (sessionHeartbeat) {
                sessionHeartbeat.stop()
                sessionHeartbeat = null
            }
            const paused = ownsSessionLease
                ? await pauseVmSessionForInteraction(sessionRef, sandbox, vmJob, e2bApiKey, sessionLeaseOwner)
                : false
            if (!paused) throw new Error('Could not preserve the VM session while waiting for the user.')

            const attemptRuntimeMs = Date.now() - runStartMs
            const activeRuntimeMs = (Number(pendingWebhook?.vmActiveRuntimeMs) || 0) + attemptRuntimeMs
            await pendingRef?.set({ vmActiveRuntimeMs: activeRuntimeMs }, { merge: true }).catch(() => {})
            const { createVmInteractionRequest } = require('./vmInteraction')
            const sanitizedInteraction = await createVmInteractionRequest({
                db: admin.firestore(),
                pendingRef,
                sessionRef,
                correlationId: vmJob.correlationId,
                userId: vmJob.requestUserId,
                kind: state.interaction.kind,
                provider: vmJob.agent || DEFAULT_AGENT,
                providerRequestId: state.interaction.providerRequestId || '',
                payload: state.interaction.payload || {},
                providerState: state.interaction.providerState || state.providerState || {},
            })
            return {
                awaitingInteraction: true,
                interaction: sanitizedInteraction,
                runtimeGoldCharged,
                activeRuntimeMs,
            }
        }
        if (!output) {
            throw buildAgentExitErrorWithAuthRetry(
                agentLabel,
                result,
                state,
                stderr,
                subscriptionAuth?.provider,
                new Error('Agent produced no output.')
            )
        }
        // Collect deliverable files written during THIS run (while the sandbox is still alive).
        const artifacts = await collectArtifacts(sandbox, vmJob.correlationId, runStartMs)
        const outputArtifactGroups = await collectOutputArtifactGroups(
            sandbox,
            vmJob.correlationId,
            runStartMs,
            artifacts
        )
        if (subscriptionCredentialPrepared) {
            await persistAndRemoveSubscriptionCredential(sandbox, subscriptionAuth, vmJob.requestUserId)
            subscriptionCredentialPrepared = false
        }
        // Keep the sandbox alive (grace window) + record the session so the thread can resume it.
        if (ownsSessionLease) {
            await keepVmSessionAlive(sessionRef, sandbox, vmJob, e2bApiKey, sessionLeaseOwner)
        } else {
            await sandbox.kill().catch(() => {})
        }
        if (sessionHeartbeat) sessionHeartbeat.stop()
        // Hand the thread to the next queued follow-up (runs on this same sandbox).
        if (ownsSessionLease) await drainThreadAfterRun(sessionRef)
        return {
            output,
            usage: state.usage,
            artifacts,
            outputArtifactGroups,
            runtimeGoldCharged,
            attemptRuntimeMs: Date.now() - runStartMs,
            activeRuntimeMs: (Number(pendingWebhook?.vmActiveRuntimeMs) || 0) + (Date.now() - runStartMs),
        }
    } catch (err) {
        if (!allowAuthRecovery) err.vmAuthRetrySafe = false
        if (subscriptionCredentialPrepared) {
            await persistAndRemoveSubscriptionCredential(sandbox, subscriptionAuth, vmJob.requestUserId)
            subscriptionCredentialPrepared = false
        }
        if (ownsSessionLease && !isUnhealthyVmSessionError(err)) {
            // Preserve normal agent failures, but never reuse a VM whose command channel
            // timed out or whose agent was forcibly terminated: those sessions can retain
            // orphaned child processes and caused the Git setup hang this guards against.
            await keepVmSessionAlive(
                sessionRef,
                sandbox,
                vmJob,
                e2bApiKey,
                sessionLeaseOwner,
                err.vmExecutionInterrupted ? VM_JOB_INTERRUPTED_STATUS : 'failed'
            ).catch(() => {})
        } else {
            await sandbox?.kill().catch(() => {})
            if (ownsSessionLease) {
                // Discard the unhealthy sandbox but KEEP the session doc so a queued follow-up isn't
                // lost — clear the sandbox + our runtime lease so the next job starts cold. The drain
                // below (which reads the surviving queue) hands off to the next job.
                await admin
                    .firestore()
                    .runTransaction(async transaction => {
                        const snapshot = await transaction.get(sessionRef)
                        const session = snapshot.exists ? snapshot.data() || {} : {}
                        if (session.activeLeaseOwner !== sessionLeaseOwner) return
                        recordVmSandboxDeletion(
                            transaction,
                            admin.firestore(),
                            sandbox?.sandboxId || sandbox?.id || session.sandboxId,
                            sessionRef.id
                        )
                        transaction.set(
                            sessionRef,
                            {
                                sandboxId: null,
                                activeLeaseOwner: null,
                                activeLeaseExpiresAt: null,
                                activeCorrelationId: null,
                            },
                            { merge: true }
                        )
                    })
                    .catch(() => {})
            }
        }
        if (sessionHeartbeat) sessionHeartbeat.stop()
        // Hand the thread to the next queued follow-up even though this run failed — "done running"
        // includes failures. The next job resumes (normal failure) or starts cold (unhealthy).
        if (ownsSessionLease && !err.vmAuthRetrySafe) await drainThreadAfterRun(sessionRef)
        if (typeof err.runtimeGoldCharged !== 'number') err.runtimeGoldCharged = runtimeGoldCharged
        throw err
    }
}

/**
 * Refund the Gold charged for a job that failed before producing a result.
 */
async function refundVmJob(pendingWebhook, reason, extraGold = 0) {
    const amount = (Number(pendingWebhook.goldCharged) || 0) + (Number(extraGold) || 0)
    if (!amount) return
    try {
        const { refundGold } = require('../Gold/goldHelper')
        await refundGold(pendingWebhook.userId, amount, {
            source: VM_JOB_GOLD_REFUND_SOURCE,
            idempotencyKey: `vm_job_refund:${pendingWebhook.correlationId}`,
            channel: 'assistant',
            projectId: pendingWebhook.projectId,
            objectId: pendingWebhook.objectId,
            objectType: pendingWebhook.objectType,
            ...buildVmGoldBillingDimensions(pendingWebhook),
            note: reason || 'VM task failed',
        })
    } catch (error) {
        console.error('🖥️ VM JOB: Failed to refund Gold', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
    }
}

/**
 * Upload the agent's generated files to Firebase Storage and build the `mediaContext`
 * array the chat uses for attachments (same shape as user-uploaded chat files).
 */
async function uploadArtifacts(pendingWebhook, artifacts) {
    if (!Array.isArray(artifacts) || !artifacts.length) return []
    const { v4: uuidv4 } = require('uuid')
    const bucket = admin.storage().bucket()
    const commentId = pendingWebhook.statusCommentId || pendingWebhook.correlationId
    const mediaContext = []
    for (const artifact of artifacts) {
        try {
            const token = uuidv4()
            const storagePath = `attachments/${commentId}/${artifact.fileName}`
            await bucket.file(storagePath).save(artifact.bytes, {
                resumable: false,
                contentType: artifact.mimeType,
                metadata: { metadata: { firebaseStorageDownloadTokens: token } },
            })
            const storageUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(
                storagePath
            )}?alt=media&token=${token}`
            const isImage = artifact.mimeType.startsWith('image/')
            mediaContext.push({
                kind: isImage ? 'image' : 'file',
                fileName: artifact.fileName,
                mimeType: artifact.mimeType,
                storageUrl,
                previewUrl: isImage ? storageUrl : '',
                extractedText: '',
                extractionStatus: '',
            })
        } catch (error) {
            console.warn('🖥️ VM JOB: failed uploading artifact', {
                correlationId: pendingWebhook.correlationId,
                name: artifact.fileName,
                error: error.message,
            })
        }
    }
    return mediaContext
}

/**
 * Charge the metered Gold top-up after a successful run: per-minute (E2B compute) +
 * per-token (LLM usage). The base reserve was already charged up-front in startVmJob.
 * If the user can't cover the full amount, charge whatever balance remains.
 */
async function chargeVmTopup(
    pendingWebhook,
    vmJob,
    {
        topup,
        minutes,
        totalTokens,
        costUsd,
        runtimeGoldAlreadyCharged = 0,
        runtimeGoldRemaining = 0,
        tokenGold = 0,
        proxyTokenGoldCharged = 0,
        subscriptionUsed = false,
        credentialMode = subscriptionUsed ? 'subscription' : 'api',
    }
) {
    if (!topup || topup <= 0) return
    const { deductGold } = require('../Gold/goldHelper')
    const note =
        `VM ${vmJob.agent || 'claude'} metered: ${minutes} min ` +
        `(${runtimeGoldAlreadyCharged} runtime Gold already charged, ${runtimeGoldRemaining} runtime Gold remaining) ` +
        `+ ${totalTokens} tokens (${
            credentialMode === 'byok'
                ? 'personal API key, provider-billed, 0 Gold'
                : subscriptionUsed
                  ? 'personal subscription, 0 Gold'
                  : `${proxyTokenGoldCharged} proxy token Gold already charged, ${tokenGold} token Gold remaining`
        })` +
        (typeof costUsd === 'number' ? ` (~$${costUsd.toFixed(2)})` : '')
    const ctx = {
        source: VM_JOB_GOLD_SOURCE,
        channel: 'assistant',
        projectId: pendingWebhook.projectId,
        objectId: pendingWebhook.objectId,
        objectType: pendingWebhook.objectType,
        ...buildVmGoldBillingDimensions({ ...vmJob, ...pendingWebhook }),
        note,
    }
    const result = await deductGold(pendingWebhook.userId, topup, ctx).catch(() => null)
    // Run already completed — if the user lacks enough Gold, take what's left.
    if (result && result.success === false && typeof result.currentGold === 'number' && result.currentGold > 0) {
        await deductGold(pendingWebhook.userId, result.currentGold, ctx).catch(() => {})
    }
}

function isWhatsAppTriggeredVmJob(pendingWebhook) {
    return (
        pendingWebhook?.triggerChannel === 'whatsapp' &&
        typeof pendingWebhook?.whatsappTo === 'string' &&
        pendingWebhook.whatsappTo.trim().length > 0
    )
}

// ---------------------------------------------------------------------------
// Result notices outside the task thread (AT-3074)
// ---------------------------------------------------------------------------
// The detailed result (report, MR details, artifact links, attachments) is posted only into the
// host task thread by writeStatusComment. Every other place the user hears about the run (the
// conversation the job was delegated from, WhatsApp, and the daily WhatsApp topic mirror) gets one
// short notice: a status line, Anna's one- or two-sentence summary, and the link to the task
// thread. It never carries a copy of the report: when no summary can be written, the notice is the
// status line and the link only.

const VM_NOTICE_REASON_MAX = 300

// The fixed words are in the requesting user's app language (noticeLanguage.js, AT-3082).
function getVmNoticeStatus(notificationType) {
    if (notificationType === 'completed') return { icon: '✅', verbKey: 'vmResult.completed' }
    if (notificationType === 'cancelled') return { icon: '🛑', verbKey: 'vmResult.cancelled' }
    if (notificationType === VM_JOB_INTERRUPTED_STATUS) return { icon: '⚠️', verbKey: 'vmResult.interrupted' }
    return { icon: '❌', verbKey: 'vmResult.failed' }
}

function buildVmNoticeTaskLabel(task, language = 'en') {
    const name = String(task?.extendedName || task?.name || '').trim()
    if (!name) return ''
    const { quoteNotice } = require('./noticeLanguage')
    const quoted = quoteNotice(language, name)
    return task.humanReadableId ? `${task.humanReadableId} ${quoted}` : quoted
}

function buildVmResultNoticeText({
    notificationType = 'completed',
    taskLabel = '',
    summary = '',
    link = '',
    language = 'en',
} = {}) {
    const { noticeText: translateNotice } = require('./noticeLanguage')
    const { icon, verbKey } = getVmNoticeStatus(notificationType)
    const subject = taskLabel
        ? translateNotice(language, 'vmResult.subject', { label: taskLabel })
        : translateNotice(language, 'vmResult.subjectGeneric')
    const status = `${icon} ${subject} ${translateNotice(language, verbKey)}.`
    return [status, String(summary || '').trim(), link].filter(Boolean).join('\n\n')
}

// A failed, cancelled or interrupted run carries the runner's own status line (no report exists),
// so it is shown as the reason, on one line and clipped.
function buildVmFailureReason(text) {
    const reason = cleanTextMetaData(removeFormatTagsFromText(String(text || '')), true)
        .replace(/^\s*(?:❌|🛑|⚠️|✅)\s*/u, '')
        .trim()
    if (!reason || /^stopped\.?$/i.test(reason)) return ''
    return shrinkTagText(reason, VM_NOTICE_REASON_MAX)
}

async function loadVmHostTask(pendingWebhook) {
    if ((pendingWebhook?.objectType || 'tasks') !== 'tasks' || !pendingWebhook?.projectId || !pendingWebhook?.objectId)
        return null
    try {
        const snapshot = await admin
            .firestore()
            .doc(`items/${pendingWebhook.projectId}/tasks/${pendingWebhook.objectId}`)
            .get()
        return snapshot.exists ? { ...(snapshot.data() || {}), id: pendingWebhook.objectId } : null
    } catch (error) {
        console.warn('🖥️ VM JOB: Could not read the host task for the result notice', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
        return null
    }
}

function getVmOriginConversation(pendingWebhook) {
    const originProjectId = typeof pendingWebhook?.originProjectId === 'string' ? pendingWebhook.originProjectId : ''
    const originObjectId = typeof pendingWebhook?.originObjectId === 'string' ? pendingWebhook.originObjectId : ''
    const originObjectType =
        typeof pendingWebhook?.originObjectType === 'string' && pendingWebhook.originObjectType
            ? pendingWebhook.originObjectType
            : 'topics'
    const originAssistantId =
        typeof pendingWebhook?.originAssistantId === 'string' ? pendingWebhook.originAssistantId : ''
    if (!originProjectId || !originObjectId || !originAssistantId) return null
    // Don't double-post if the origin conversation is the host thread itself.
    if (originProjectId === pendingWebhook.projectId && originObjectId === pendingWebhook.objectId) return null
    return { originProjectId, originObjectType, originObjectId, originAssistantId }
}

// A delegated workflow task whose AI step this run completes moves on to its owner's review step,
// and delegationReviewNotice then announces it in the same origin conversation with the summary,
// the next step and the link. Posting the completion note as well put two messages with the same
// content into the daily chat for every run, so the review notice is the only one in that case.
// Any doubt (unreadable task or workflow, a different origin, a next step that is not the owner's)
// keeps the completion note: one message too many beats none.
async function willDelegationReviewNoticeFollow(pendingWebhook, task, origin) {
    if (!task || task.done || task.parentId) return false
    try {
        const { isDelegatedWorkflowTask } = require('../shared/delegatedTaskWorkflow')
        if (!isDelegatedWorkflowTask(task)) return false
        const db = admin.firestore()
        const { loadDelegatedTaskOrigin } = require('./annaTaskDelegation')
        const receipt = await loadDelegatedTaskOrigin(db, pendingWebhook.projectId, task)
        if (receipt.originProjectId !== origin.originProjectId || receipt.originObjectId !== origin.originObjectId)
            return false
        const { describeTaskWorkflow, getTaskPosition, loadTaskWorkflow } = require('../Tasks/workflowStepMove')
        const { isAiWorkflowStep } = require('../Tasks/workflowStepHelper')
        const workflow = await loadTaskWorkflow(db, pendingWebhook.projectId, task)
        if (!isAiWorkflowStep(workflow[getTaskPosition(task)])) return false
        const next = describeTaskWorkflow(task, workflow, task.userId)?.next
        return !!(next && next.handledBy === 'you' && workflow[next.id])
    } catch (error) {
        console.warn('🖥️ VM JOB: Could not tell whether a review notice follows; posting the note', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
        return false
    }
}

// Anna's summary for a completed run, or the runner's reason line for any other outcome.
async function buildVmNoticeSummary(pendingWebhook, text, notificationType, taskLabel) {
    if (notificationType !== 'completed') return buildVmFailureReason(text)
    const { summarizeVmResultForChat } = require('./vmResultSummary')
    return summarizeVmResultForChat({
        resultText: text,
        userId: pendingWebhook.userId,
        projectId: pendingWebhook.projectId,
        objectId: pendingWebhook.objectId,
        objectType: pendingWebhook.objectType || 'tasks',
        taskLabel,
    })
}

// Mirror a WhatsApp-delivered VM result into the user's daily WhatsApp topic, so the next
// WhatsApp message ("did it open the MR?") is answered by an assistant that can see the
// result the user just read (AT-2387). The host task thread is a different conversation
// from the one WhatsApp follow-ups land in. Idempotent on the correlationId + notification
// type, so a runner retry or a reconciliation pass cannot post it twice, and skipped when
// postVmOriginConversationNote is already going to write into that same topic.
async function mirrorVmResultToWhatsAppDailyTopic(pendingWebhook, message, notificationType) {
    try {
        const { mirrorAssistantResultToWhatsAppDailyTopic } = require('../WhatsApp/whatsAppResultMirror')
        await mirrorAssistantResultToWhatsAppDailyTopic({
            userId: pendingWebhook.userId,
            assistantId: pendingWebhook.assistantId || pendingWebhook.originAssistantId || '',
            resultText: message,
            sourceProjectId: pendingWebhook.projectId,
            sourceObjectId: pendingWebhook.objectId,
            sourceObjectType: pendingWebhook.objectType || 'tasks',
            sourceLabel: 'From your VM task',
            sourceCommentId: `vmJob:${pendingWebhook.correlationId}:${notificationType}`,
            alreadyDeliveredTo: [
                {
                    projectId: pendingWebhook.originProjectId || '',
                    objectId: pendingWebhook.originObjectId || '',
                },
            ],
        })
    } catch (error) {
        console.warn('🖥️ VM JOB: Failed mirroring WhatsApp result into the daily topic', {
            correlationId: pendingWebhook?.correlationId,
            error: error?.message || String(error),
        })
    }
}

// `noticeText` is the finished short notice (buildVmResultNoticeText), never the report: the
// report, its artifact links and its files stay in the task thread the notice links to (AT-3074).
async function sendWhatsAppVmResultNotification(
    pendingWebhook,
    noticeText,
    { pendingRef = null, notificationType = 'completed' } = {}
) {
    if (!isWhatsAppTriggeredVmJob(pendingWebhook)) return null

    const attemptedAt = Date.now()
    const baseLog = {
        correlationId: pendingWebhook.correlationId,
        projectId: pendingWebhook.projectId,
        objectId: pendingWebhook.objectId,
        objectType: pendingWebhook.objectType || 'tasks',
        notificationType,
    }

    try {
        const TwilioWhatsAppService = require('../Services/TwilioWhatsAppService')
        const whatsappService = new TwilioWhatsAppService()
        const message = String(noticeText || '').trim() || buildVmResultNoticeText({ notificationType })
        const result = await whatsappService.sendWhatsAppMessageWithConversationLink(
            pendingWebhook.whatsappTo,
            message,
            {
                projectId: pendingWebhook.projectId,
                objectId: pendingWebhook.objectId,
                objectType: pendingWebhook.objectType || 'tasks',
            }
        )

        const notificationData = {
            type: notificationType,
            attemptedAt,
            success: result?.success === true,
            sid: result?.sid || null,
            status: result?.status || null,
            error: result?.success === true ? null : result?.error || result?.message || 'WhatsApp send failed',
        }
        if (pendingRef) {
            await pendingRef.update({ whatsappNotification: notificationData }).catch(() => {})
        }

        if (notificationData.success) {
            console.log('🖥️ VM JOB: WhatsApp result notification sent', {
                ...baseLog,
                sid: notificationData.sid,
            })
            await mirrorVmResultToWhatsAppDailyTopic(pendingWebhook, message, notificationType)
        } else {
            console.warn('🖥️ VM JOB: WhatsApp result notification failed', {
                ...baseLog,
                error: notificationData.error,
            })
        }
        return notificationData
    } catch (error) {
        const notificationData = {
            type: notificationType,
            attemptedAt,
            success: false,
            sid: null,
            status: null,
            error: error.message,
        }
        if (pendingRef) {
            await pendingRef.update({ whatsappNotification: notificationData }).catch(() => {})
        }
        console.warn('🖥️ VM JOB: WhatsApp result notification errored', {
            ...baseLog,
            error: error.message,
        })
        return notificationData
    }
}

// Post the short result notice back into the conversation the job was delegated from (e.g. the
// daily Anna chat or the WhatsApp daily topic), so the user hears the outcome where they are
// actually talking. `noticeText` is built by notifyVmResultChannels; the report itself stays in the
// host task thread (AT-3074). No-op when there is no distinct origin conversation on the job.
async function postVmOriginConversationNote(pendingWebhook, noticeText) {
    const origin = getVmOriginConversation(pendingWebhook)
    if (!origin) return null
    const note = String(noticeText || '').trim()
    if (!note) return null

    try {
        const { createInitialStatusMessage } = require('./assistantStatusHelper')
        const { sourceObjectFields } = require('./noticeSourceObject')
        await createInitialStatusMessage(
            origin.originProjectId,
            origin.originObjectType,
            origin.originObjectId,
            origin.originAssistantId,
            note,
            [pendingWebhook.userId],
            [],
            [pendingWebhook.userId],
            // AT-3395: the origin chat shows whose project the work belongs to.
            sourceObjectFields({
                projectId: pendingWebhook.projectId,
                objectType: pendingWebhook.objectType || 'tasks',
                objectId: pendingWebhook.objectId,
            })
        )
        console.log('🖥️ VM JOB: Posted completion note to origin conversation', {
            correlationId: pendingWebhook.correlationId,
            originProjectId: origin.originProjectId,
            originObjectId: origin.originObjectId,
        })
        return true
    } catch (error) {
        console.warn('🖥️ VM JOB: Failed posting origin conversation note', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
        return false
    }
}

// The mail a run answers. A delegated task's result is mailed by its review notice; a run that ended
// without one leaves the task on its AI step, so the mail about that comes from here.
async function resolveVmEmailReply(pendingWebhook, task, { notificationType, goalNotReached = false }) {
    if (pendingWebhook?.emailReply) return pendingWebhook.emailReply
    const unfinished = goalNotReached || !['completed', 'cancelled'].includes(notificationType)
    if (!task || !unfinished) return null
    try {
        const { loadDelegatedEmailReply } = require('./annaTaskDelegation')
        return await loadDelegatedEmailReply(admin.firestore(), pendingWebhook.projectId, task)
    } catch (error) {
        console.warn('🖥️ VM JOB: Could not read where the delegated task was asked for', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
        return null
    }
}

// Fan a settled VM job's outcome out to the channels the request came through: a direct WhatsApp
// message (when WhatsApp-triggered) and a note in the origin conversation (when delegated from
// another thread). Both get the same short notice: status line, Anna's summary, link to the task
// thread. `text` is the full result (or the runner's failure line) and is only ever summarized,
// never forwarded. Best-effort and independent.
async function notifyVmResultChannels(pendingWebhook, text, opts = {}) {
    const notificationType = opts.notificationType || 'completed'
    const wantsWhatsApp = isWhatsAppTriggeredVmJob(pendingWebhook)
    const origin = getVmOriginConversation(pendingWebhook)
    const task = await loadVmHostTask(pendingWebhook)
    const emailReply = await resolveVmEmailReply(pendingWebhook, task, {
        notificationType,
        goalNotReached: opts.goalNotReached,
    })
    if (!wantsWhatsApp && !origin && !emailReply) return

    const postOriginNote =
        !!origin &&
        !(
            notificationType === 'completed' &&
            // The step stays where it is, so no review notice will tell the origin.
            !opts.goalNotReached &&
            (await willDelegationReviewNoticeFollow(pendingWebhook, task, origin))
        )
    if (origin && !postOriginNote) {
        console.log('🖥️ VM JOB: Origin note left to the delegated task review notice', {
            correlationId: pendingWebhook.correlationId,
            originObjectId: origin.originObjectId,
        })
    }
    if (!wantsWhatsApp && !postOriginNote && !emailReply) return

    const { loadNoticeLanguage } = require('./noticeLanguage')
    const language = await loadNoticeLanguage(admin.firestore(), pendingWebhook.userId)
    const taskLabel = buildVmNoticeTaskLabel(task, language)
    const summary = await buildVmNoticeSummary(pendingWebhook, text, notificationType, taskLabel)
    const noticeText = buildVmResultNoticeText({
        notificationType,
        taskLabel,
        summary,
        language,
        link: buildVmChatLink(pendingWebhook.projectId, pendingWebhook.objectType || 'tasks', pendingWebhook.objectId),
    })

    await sendWhatsAppVmResultNotification(pendingWebhook, noticeText, {
        pendingRef: opts.pendingRef || null,
        notificationType,
    })
    if (postOriginNote) await postVmOriginConversationNote(pendingWebhook, noticeText)
    if (emailReply) {
        const { sendEmailResultNotice } = require('../Email/emailResultNotice')
        const mail = await sendEmailResultNotice({
            userId: pendingWebhook.userId,
            route: emailReply,
            text: noticeText,
            heldBy: [
                { projectId: pendingWebhook.projectId, objectId: pendingWebhook.objectId },
                ...(postOriginNote ? [{ projectId: origin.originProjectId, objectId: origin.originObjectId }] : []),
            ],
        })
        if (opts.pendingRef) {
            await opts.pendingRef
                .update({
                    emailNotification: {
                        type: notificationType,
                        attemptedAt: Date.now(),
                        success: mail?.success === true,
                        error: mail?.success === true ? null : mail?.reason || 'not_sent',
                    },
                })
                .catch(() => {})
        }
    }
}

// A workflow step parked on this VM can move as soon as all of the job's own finalization has
// finished. Read the authoritative status back first: a failed status write must leave the workflow
// parked for the minute poller's recovery path, not advance on an in-memory assumption.
async function resolveWorkflowAfterVmJobSettlement(pendingRef, pendingWebhook) {
    try {
        const snapshot = await pendingRef.get()
        if (!snapshot.exists) return 0

        // pendingWebhook was already restored from the immutable vmJobs snapshot at runner start;
        // pass it as the authoritative callback context rather than letting a mutable status record
        // override routing fields during this final read.
        const settledJob = {
            ...pendingWebhook,
            ...resolveVmCallbackContext(snapshot.data() || {}, pendingWebhook),
        }
        const { resolveWorkflowRunsForSettledVmJob } = require('../Tasks/workflowAiStep')
        return await resolveWorkflowRunsForSettledVmJob(settledJob)
    } catch (error) {
        console.warn('🖥️ VM JOB: Immediate workflow completion failed; poller will retry', {
            correlationId: pendingWebhook.correlationId,
            error: error.message,
        })
        return 0
    }
}

/**
 * Worker entry point: run a queued VM job to completion and post the result back
 * into the conversation. Invoked by the runVmJob onTaskDispatched function.
 */
async function runVmJobByCorrelationId(correlationId) {
    console.log('🖥️ VM JOB RUNNER: Starting', { correlationId })
    const db = admin.firestore()
    const pendingRef = db.doc(`pendingWebhooks/${correlationId}`)

    const [pendingDoc, jobDoc] = await Promise.all([pendingRef.get(), db.doc(`vmJobs/${correlationId}`).get()])
    if (!pendingDoc.exists || !jobDoc.exists) {
        console.error('🖥️ VM JOB RUNNER: Job records missing', { correlationId })
        return
    }
    let pendingWebhook = pendingDoc.data()
    const vmJob = jobDoc.data()
    pendingWebhook = resolveVmCallbackContext(pendingWebhook, vmJob)
    // Thread session doc — used to hand off to queued follow-ups when this job settles.
    const threadSessionRef = db.doc(`vmSessions/${vmSessionDocId(vmJob)}`)

    // Idempotency: don't re-run a job that already settled.
    if (
        pendingWebhook.status === 'completed' ||
        pendingWebhook.status === 'failed' ||
        pendingWebhook.status === 'cancelled' ||
        pendingWebhook.status === VM_JOB_INTERRUPTED_STATUS
    ) {
        console.warn('🖥️ VM JOB RUNNER: Already settled, skipping', { correlationId, status: pendingWebhook.status })
        return
    }

    if (pendingWebhook.status === VM_JOB_CANCEL_REQUESTED_STATUS) {
        await writeStatusComment(pendingWebhook, VM_JOB_CANCELLED_TEXT, { assistantRunStatus: VM_JOB_CANCELLED_STATUS })
        await pendingRef
            .update({
                status: VM_JOB_CANCELLED_STATUS,
                cancelledAt: Date.now(),
            })
            .catch(() => {})
        await refundVmJob(pendingWebhook, 'VM task stopped before execution')
        // This job held the thread's dispatch lease; hand off to any queued follow-up.
        await drainThreadAfterRun(threadSessionRef)
        await resolveWorkflowAfterVmJobSettlement(pendingRef, pendingWebhook)
        return
    }

    const lease = await claimVmJobLease(pendingRef, correlationId)
    if (!lease.claimed) {
        console.warn('🖥️ VM JOB RUNNER: Active lease or settled job, skipping', { correlationId })
        return
    }
    const heartbeat = startVmJobHeartbeat(pendingRef, lease.leaseOwner)

    // AT-2196: a previous run on this task may have failed and parked the task with the user so they
    // could see it. Work is starting again, so give the step back to the reviewer that failure
    // displaced — if this run fails too, the hold is simply re-applied when it settles. An
    // interaction hold is never touched here; it releases through its own answer/cancel path.
    // The reviewer the task ends up with is also the only one this run may claim back on failure:
    // anything else means a human took the task over while the VM was working, and that wins.
    const failureHoldState = await prepareVmFailureHoldForRun(db, pendingWebhook).catch(error => {
        console.warn('🖥️ VM JOB RUNNER: Failed releasing previous failure hold', {
            correlationId,
            error: error.message,
        })
        return null
    })
    pendingWebhook.taskReviewerAtRunStart = failureHoldState ? failureHoldState.reviewerAtRunStart : null

    const env = getEnvFunctions()
    const e2bApiKey = env.E2B_API_KEY
    // Resolve the agent the assistant chose (defaults to Claude) and its config.
    const config = AGENT_CONFIGS[vmJob.agent] || AGENT_CONFIGS[DEFAULT_AGENT]
    const agentLabel = config.displayName || config.label || getAgentLabel(vmJob.agent || DEFAULT_AGENT)
    const runDetails = resolveAgentRunDetails(vmJob)
    const wantsSubscription = vmJob.credentialMode === 'subscription'
    const wantsByok = vmJob.credentialMode === 'byok'
    // The key slot this run authenticates with — 'openrouter' for an OpenRouter model, otherwise the
    // agent. Read from the job (falling back to a derivation for pre-AT-2230 docs) so the runner and
    // the proxy answer the credential question identically.
    const credentialProvider = resolveJobCredentialProvider(vmJob)
    const credentialProviderLabel = credentialProvider === 'openrouter' ? OPENROUTER_LABEL : agentLabel
    let subscriptionAuth = wantsSubscription
        ? await require('./vmSubscriptionAuth').loadVmSubscriptionAuth(
              vmJob.requestUserId,
              vmJob.agent || DEFAULT_AGENT
          )
        : null
    const subscriptionAuthRejected = wantsSubscription && subscriptionAuth?.authInvalid === true
    const byokStatus = wantsByok
        ? await require('./vmApiKeyAuth')
              .getVmApiKeyStatus(vmJob.requestUserId)
              .catch(() => null)
        : null
    const byokAvailable = !!byokStatus?.[credentialProvider]?.connected
    // An OpenRouter run is platform-billed against the OpenRouter key, not the OpenAI one the Codex
    // agent config names. Checking the agent's key here would pass on a missing OpenRouter key and
    // fail later inside the proxy, mid-run, after Gold had been spent.
    const apiKey = credentialProvider === 'openrouter' ? env.OPENROUTER_API_KEY : env[config.apiKeyField]
    if (
        (wantsSubscription && (!subscriptionAuth || subscriptionAuthRejected)) ||
        (wantsByok && !byokAvailable) ||
        (!wantsSubscription && !wantsByok && !apiKey) ||
        !e2bApiKey
    ) {
        const message = wantsSubscription
            ? subscriptionAuthRejected
                ? `VM task could not run: your ${agentLabel} subscription login needs to be refreshed. Reconnect it in Settings → Integrations.`
                : `VM task could not run: your ${agentLabel} subscription connection is missing. Reconnect it in Settings → Integrations.`
            : wantsByok
              ? `VM task could not run: your personal ${credentialProviderLabel} API key is missing. Add or replace it in Settings → Integrations.`
              : credentialProvider === 'openrouter' && !apiKey
                ? `VM task could not run: OpenRouter is not configured for Alldone Gold on this environment (OPENROUTER_API_KEY is missing). Add your own OpenRouter API key in Settings → Integrations, or choose an OpenAI model.`
                : `VM task could not run: ${config.label} sandbox credentials are not configured.`
        const failureText = `❌ ${message}`
        await writeStatusComment(pendingWebhook, failureText, { assistantRunStatus: 'failed' })
        await notifyVmResultChannels(pendingWebhook, failureText, {
            pendingRef,
            notificationType: 'failed',
        })
        await pendingRef.update({ status: 'failed', error: message, failedAt: Date.now() }).catch(() => {})
        await refundVmJob(pendingWebhook, 'Missing sandbox credentials')
        heartbeat.stop()
        // This job held the thread's dispatch lease (it never reached runAgentInSandbox); hand off.
        await drainThreadAfterRun(threadSessionRef)
        await resolveWorkflowAfterVmJobSettlement(pendingRef, pendingWebhook)
        return
    }

    // Throttled live-activity updates to the single status comment. The worker passes
    // a fully-rendered activity log; we just rate-limit the Firestore writes.
    let lastProgressAt = 0
    const onActivity = (text, { force = false } = {}) => {
        const now = Date.now()
        if (!force && now - lastProgressAt < PROGRESS_UPDATE_INTERVAL_MS) return
        lastProgressAt = now
        return writeStatusComment(pendingWebhook, text).catch(() => {})
    }

    // For a coding ("prototype") task, surface the project's connected repo (GitHub or GitLab)
    // so the agent works inside it and opens a Pull/Merge Request. Other task types get no
    // checkout, but access to a connected GitHub or GitLab repository through its REST API
    // (AM-1304), e.g. to check the pipeline status or merge a reviewed merge request.
    let gitContext = null
    let repoApiContext = null
    if (vmJob.taskType !== 'prototype') {
        repoApiContext = buildRepoApiContext(await loadRepoContext(vmJob))
        if (repoApiContext) {
            console.log('🖥️ VM JOB RUNNER: repo API access for non-coding task', {
                correlationId,
                provider: repoApiContext.provider,
                taskType: vmJob.taskType,
            })
        }
    } else {
        gitContext = await loadRepoContext(vmJob)
        if (gitContext && gitContext.enabled) {
            console.log('🖥️ VM JOB RUNNER: repo connected for coding task', {
                correlationId,
                provider: gitContext.provider,
                baseBranch: gitContext.baseBranch,
            })
        } else if (gitContext && gitContext.repoConnectedButNoToken) {
            console.log('🖥️ VM JOB RUNNER: repo connected but requesting user has no token', {
                correlationId,
            })
        }
    }

    // Read-only Google Cloud access is useful for any task type (not just coding), so load it
    // unconditionally. Best-effort: a null result just means the task runs without GCP access.
    const gcpContext = await loadGcpContext(vmJob)
    if (gcpContext && gcpContext.enabled) {
        console.log('🖥️ VM JOB RUNNER: GCP project connected', {
            correlationId,
            gcpProjectId: gcpContext.gcpProjectId,
            capabilities: gcpContext.capabilities,
        })
    }

    // The project's assistant tools through vmMcpProxy (AM-1317). Best-effort: null means a run
    // without them.
    const projectToolsContext = await require('./vmMcpProxy').describeVmProjectTools({
        projectId: vmJob.projectId,
        assistantId: vmJob.assistantId,
        requestUserId: vmJob.requestUserId,
    })
    if (projectToolsContext) {
        console.log('🖥️ VM JOB RUNNER: project tools available', {
            correlationId,
            toolCount: projectToolsContext.toolCount,
            apps: projectToolsContext.apps.map(app => app.name),
        })
    }

    try {
        const credentialMode = subscriptionAuth ? 'subscription' : wantsByok ? 'byok' : 'api'
        const tokenBillingExempt = credentialMode !== 'api'
        await throwIfVmJobCancelled(pendingRef)
        await pendingRef
            .update({
                credentialMode,
                // Re-asserted (not changed) so the doc the proxy reads always carries both halves of
                // the billing route, including for a job launched before this field existed.
                credentialProvider,
                subscriptionUsed: credentialMode === 'subscription',
                personalApiKeyUsed: credentialMode === 'byok',
                tokenBillingExempt,
            })
            .catch(() => {})
        await writeStatusComment(
            pendingWebhook,
            renderVmWorkingHeader(agentLabel, runDetails, credentialMode, credentialProviderLabel)
        )
        const runAgent = (allowAuthRecovery = true) =>
            runAgentInSandbox(
                vmJob,
                config,
                apiKey,
                e2bApiKey,
                onActivity,
                gitContext && gitContext.enabled ? gitContext : null,
                gcpContext && gcpContext.enabled ? gcpContext : null,
                pendingWebhook,
                pendingRef,
                subscriptionAuth,
                allowAuthRecovery,
                runDetails,
                repoApiContext,
                projectToolsContext
            )
        let agentResult
        try {
            agentResult = await runAgent()
        } catch (error) {
            if (!subscriptionAuth || !error.vmAuthRetrySafe) throw error
            console.warn('🖥️ VM JOB RUNNER: subscription auth failed before work; waiting for refresh', {
                correlationId,
                provider: subscriptionAuth.provider,
            })
            let retryStarted = false
            try {
                // Surface the reconnect state while this job is waiting, not only after its
                // recovery deadline. The marker is credential-version guarded, so a concurrent
                // VM that already rotated the token cannot poison the newer stored login.
                await markRejectedVmSubscriptionAuth(vmJob.requestUserId, subscriptionAuth, correlationId)
                const waitingText = buildVmSubscriptionAuthWaitingText(agentLabel)
                await pendingRef
                    .set(
                        {
                            status: 'waiting_for_auth_refresh',
                            authRecoveryProvider: subscriptionAuth.provider,
                            authRecoveryAttempt: 1,
                            authRecoveryStartedAt: Date.now(),
                        },
                        { merge: true }
                    )
                    .catch(() => {})
                await writeStatusComment(pendingWebhook, waitingText)

                const refreshedAuth = await waitForVmSubscriptionAuthChange(
                    vmJob.requestUserId,
                    subscriptionAuth.provider,
                    subscriptionAuth.credentialVersion
                )
                if (!refreshedAuth) {
                    console.warn('🖥️ VM JOB RUNNER: subscription auth did not change before retry deadline', {
                        correlationId,
                        provider: subscriptionAuth.provider,
                    })
                    const authError = new Error(buildVmSubscriptionAuthFailureText(agentLabel).replace(/^❌\s*/, ''))
                    authError.failureReason = VM_SUBSCRIPTION_AUTH_FAILURE_REASON
                    authError.runtimeGoldCharged = Number(error.runtimeGoldCharged) || 0
                    throw authError
                }

                subscriptionAuth = refreshedAuth
                console.log('🖥️ VM JOB RUNNER: refreshed subscription auth found; retrying once', {
                    correlationId,
                    provider: subscriptionAuth.provider,
                })
                await throwIfVmJobCancelled(pendingRef, Number(error.runtimeGoldCharged) || 0)
                const refreshedPendingSnapshot = await pendingRef.get().catch(() => null)
                if (refreshedPendingSnapshot?.exists) {
                    pendingWebhook = resolveVmCallbackContext(
                        { ...pendingWebhook, ...(refreshedPendingSnapshot.data() || {}) },
                        vmJob
                    )
                }
                await pendingRef
                    .set(
                        {
                            status: 'running',
                            authRecoveryRetriedAt: Date.now(),
                        },
                        { merge: true }
                    )
                    .catch(() => {})
                await writeStatusComment(
                    pendingWebhook,
                    `${renderVmWorkingHeader(
                        agentLabel,
                        runDetails,
                        credentialMode,
                        credentialProviderLabel
                    )}\n\n🔄 Subscription login refreshed; retrying automatically…`
                )
                retryStarted = true
                try {
                    agentResult = await runAgent(false)
                } catch (retryError) {
                    // One retry per credential version. Let the normal failure path settle the job.
                    retryError.vmAuthRetrySafe = false
                    throw retryError
                }
            } catch (recoveryError) {
                if (!retryStarted) await drainThreadAfterRun(threadSessionRef)
                throw recoveryError
            }
        }
        if (agentResult.awaitingInteraction) {
            await writeStatusComment(pendingWebhook, renderVmInteractionStatus(agentResult.interaction, agentLabel), {
                assistantRunStatus: 'awaiting_user',
                interaction: agentResult.interaction,
            })
            // The task chat alone is easy to miss when the user talks to Anna elsewhere (AT-3065).
            const { notifyVmInputNeededInOrigin } = require('./vmInputNotice')
            await notifyVmInputNeededInOrigin({
                pendingRef,
                pendingWebhook,
                interaction: agentResult.interaction,
                agentLabel,
            })
            console.log('🖥️ VM JOB RUNNER: Waiting for user interaction', {
                correlationId,
                kind: agentResult.interaction?.kind,
                requestId: agentResult.interaction?.requestId,
                activeRuntimeMs: agentResult.activeRuntimeMs,
            })
            return
        }
        const {
            output: agentOutput,
            usage,
            artifacts,
            outputArtifactGroups = [],
            runtimeGoldCharged = 0,
            attemptRuntimeMs = 0,
            activeRuntimeMs = 0,
        } = agentResult
        // A run can end cleanly without reaching its goal ("not merged: conflict"). The agent says so
        // in a marker line, which is for the workflow and not for the reader (vmGoalOutcome.js).
        const { output, goalNotReached, reason: goalNotReachedReason } = extractVmGoalOutcome(agentOutput)

        // Publish deliverables once. Only files that failed artifact publication need a
        // downloadable chat attachment as a fallback.
        const { appendVmArtifactLinks, unpublishedVmFiles } = require('../Artifacts/vmArtifactPublisher')
        const publishedArtifacts = await publishVmOutputs(pendingWebhook, vmJob, outputArtifactGroups)
        const mediaContext = await uploadArtifacts(pendingWebhook, unpublishedVmFiles(artifacts, publishedArtifacts))
        const finalText = appendVmArtifactLinks(buildVmFinalCommentText(output, mediaContext), publishedArtifacts)

        // Coding agents already return the MR/PR URL in their final result. Associate that
        // provider-validated URL with the host task and fetch its initial status server-side.
        // Status lookup is best-effort and must never turn otherwise successful VM work into
        // a failed run.
        if (gitContext && gitContext.enabled) {
            const { associateVmMergeRequestWithTask } = require('../Repositories/mergeStatus')
            await associateVmMergeRequestWithTask({ vmJob, gitContext, output }).catch(error => {
                console.warn('🖥️ VM JOB: failed associating merge request with task', {
                    correlationId,
                    error: error.message,
                })
            })
        }

        // Auto-presentation: the agent's final message (+ attachments) becomes the comment.
        await writeStatusComment(pendingWebhook, finalText, {
            isFinal: true,
            output: finalText,
            mediaContext,
            goalNotReached,
        })
        // Outside the thread only Anna's summary and the thread link go out (AT-3074); the report is
        // passed in to be summarized, not forwarded.
        await notifyVmResultChannels(pendingWebhook, appendVmArtifactLinks(output, publishedArtifacts), {
            pendingRef,
            notificationType: 'completed',
            goalNotReached,
        })

        // Metered Gold top-up from actual usage: per-minute (VM compute) + per-token (LLM).
        const latestPendingSnap = await pendingRef.get().catch(() => null)
        const latestPendingData = latestPendingSnap && latestPendingSnap.exists ? latestPendingSnap.data() || {} : {}
        const runtimeMs = activeRuntimeMs || (Number(latestPendingData.vmActiveRuntimeMs) || 0) + attemptRuntimeMs
        const proxyTokenGoldCharged = Number(latestPendingData.proxyTokenGoldCharged) || 0
        const { minutes, totalTokens, tokensPerGold, runtimeGoldRemaining, tokenGold, tokenGoldTotal, topup } =
            calculateCompletionGoldCharges({
                runtimeMs,
                usage,
                runtimeGoldCharged,
                proxyTokenGoldCharged,
                subscriptionUsed: tokenBillingExempt,
                agentModel: vmJob.agentModel,
                // The rate frozen at launch. Read from the job doc, which is also where the proxy's
                // mirror of it came from, so settlement and the incremental charges are the same rate
                // by construction rather than by two matching derivations.
                tokensPerGold: vmJob.tokensPerGold,
                proxyTokenUsage: latestPendingData.proxyTokenUsage,
            })
        await chargeVmTopup(pendingWebhook, vmJob, {
            topup,
            minutes,
            totalTokens,
            costUsd: usage?.costUsd,
            runtimeGoldAlreadyCharged: runtimeGoldCharged,
            runtimeGoldRemaining,
            tokenGold,
            proxyTokenGoldCharged,
            subscriptionUsed: tokenBillingExempt,
            credentialMode,
        })

        await pendingRef
            .update({
                status: 'completed',
                completedAt: Date.now(),
                // Read by the workflow step this job belongs to: true keeps the task on the step.
                goalNotReached,
                ...(goalNotReached ? { goalNotReachedReason } : {}),
                runtimeMs,
                vmActiveRuntimeMs: runtimeMs,
                usage: usage || null,
                goldTopup: runtimeGoldCharged + proxyTokenGoldCharged + topup,
                runtimeGoldCharged,
                proxyTokenGoldCharged,
                credentialMode,
                subscriptionUsed: credentialMode === 'subscription',
                personalApiKeyUsed: credentialMode === 'byok',
                tokenBillingExempt,
                artifactCount: mediaContext.length,
                resultArtifacts: publishedArtifacts.map(artifact => ({
                    ...artifact,
                    projectId: pendingWebhook.projectId,
                })),
            })
            .catch(() => {})
        console.log('🖥️ VM JOB RUNNER: Completed', {
            correlationId,
            outputLength: output.length,
            goalNotReached,
            artifacts: mediaContext.length,
            minutes,
            totalTokens,
            runtimeGoldCharged,
            runtimeGoldRemaining,
            proxyTokenGoldCharged,
            subscriptionUsed: credentialMode === 'subscription',
            personalApiKeyUsed: credentialMode === 'byok',
            tokenBillingExempt,
            tokenGoldTotal,
            tokenGold,
            tokensPerGold,
            topup,
            costUsd: usage?.costUsd ?? null,
        })
    } catch (error) {
        // Thread was busy at run start (rare dispatch/claim race): the job has already been
        // re-queued to the front of the thread queue. Defer cleanly — no failure comment, no refund,
        // no drain (this job did NOT own the thread). The current owner relaunches it on drain.
        if (isVmThreadBusyError(error)) {
            console.warn('🖥️ VM JOB RUNNER: thread busy at run start; job re-queued', { correlationId })
            await pendingRef.set({ status: 'queued', requeuedAt: Date.now() }, { merge: true }).catch(() => {})
            // This deferral produces no failure comment and no settlement, so nothing would re-apply
            // the earlier failure hold this run released at start. Put it back (AT-2196).
            if (failureHoldState?.releasedHold) {
                await restoreVmFailureWorkflowHold(db, pendingWebhook, failureHoldState.releasedHold).catch(() => {})
            }
            return
        }
        console.error('🖥️ VM JOB RUNNER: Failed', { correlationId, error: error.message, stack: error.stack })
        const runtimeGoldCharged = Number(error.runtimeGoldCharged) || 0
        const latestPendingSnap = await pendingRef.get().catch(() => null)
        const latestPendingData = latestPendingSnap && latestPendingSnap.exists ? latestPendingSnap.data() || {} : {}
        const proxyTokenGoldCharged = Number(latestPendingData.proxyTokenGoldCharged) || 0
        if (isVmGoldExhaustedError(error) || latestPendingData.failureReason === VM_GOLD_EXHAUSTED_FAILURE_REASON) {
            await writeStatusComment(pendingWebhook, VM_GOLD_EXHAUSTED_TEXT, {
                assistantRunStatus: 'failed',
                failureReason: VM_GOLD_EXHAUSTED_FAILURE_REASON,
            })
            await notifyVmResultChannels(pendingWebhook, VM_GOLD_EXHAUSTED_TEXT, {
                pendingRef,
                notificationType: 'failed',
            })
            await pendingRef
                .update({
                    status: 'failed',
                    error: VM_GOLD_EXHAUSTED_TEXT,
                    failureReason: VM_GOLD_EXHAUSTED_FAILURE_REASON,
                    interruptedAt: Date.now(),
                    runtimeGoldCharged,
                    proxyTokenGoldCharged,
                })
                .catch(() => {})
            return
        }

        if (isVmJobCancelledError(error) || latestPendingData.status === VM_JOB_CANCEL_REQUESTED_STATUS) {
            await writeStatusComment(pendingWebhook, VM_JOB_CANCELLED_TEXT, {
                assistantRunStatus: VM_JOB_CANCELLED_STATUS,
            })
            await notifyVmResultChannels(pendingWebhook, VM_JOB_CANCELLED_TEXT, {
                pendingRef,
                notificationType: 'failed',
            })
            await pendingRef
                .update({
                    status: VM_JOB_CANCELLED_STATUS,
                    cancelledAt: Date.now(),
                    runtimeGoldCharged,
                    proxyTokenGoldCharged,
                })
                .catch(() => {})
            await refundVmJob(pendingWebhook, 'VM task stopped')
            return
        }

        if (isVmRuntimeTimeoutError(error)) {
            const timeoutText = buildVmRuntimeTimeoutText(error.runtimeMs || MAX_VM_RUNTIME_MS)
            await writeStatusComment(pendingWebhook, timeoutText, {
                assistantRunStatus: 'failed',
                failureReason: VM_RUNTIME_TIMEOUT_FAILURE_REASON,
            })
            await notifyVmResultChannels(pendingWebhook, timeoutText, {
                pendingRef,
                notificationType: 'failed',
            })
            await pendingRef
                .update({
                    status: 'failed',
                    error: error.message,
                    failureReason: VM_RUNTIME_TIMEOUT_FAILURE_REASON,
                    timedOutAt: Date.now(),
                    runtimeGoldCharged,
                    proxyTokenGoldCharged,
                })
                .catch(() => {})
            await refundVmJob(
                pendingWebhook,
                'VM task exceeded its execution time limit',
                runtimeGoldCharged + proxyTokenGoldCharged
            )
            return
        }

        const subscriptionAuthFailure =
            error.failureReason === VM_SUBSCRIPTION_AUTH_FAILURE_REASON ||
            (wantsSubscription && isVmSubscriptionAuthError(error, vmJob.agent || DEFAULT_AGENT))
        if (subscriptionAuthFailure) {
            await markRejectedVmSubscriptionAuth(vmJob.requestUserId, subscriptionAuth, correlationId)
        }
        if (error.vmExecutionInterrupted && !subscriptionAuthFailure) {
            const interruptedText = error.vmSandboxRebooted
                ? buildVmSandboxRebootedText(agentLabel)
                : buildVmExecutionInterruptedText(agentLabel)
            await writeStatusComment(pendingWebhook, interruptedText, {
                assistantRunStatus: VM_JOB_INTERRUPTED_STATUS,
                failureReason: VM_JOB_INTERRUPTED_FAILURE_REASON,
            })
            await notifyVmResultChannels(pendingWebhook, interruptedText, {
                pendingRef,
                notificationType: VM_JOB_INTERRUPTED_STATUS,
            })
            await pendingRef
                .update({
                    status: VM_JOB_INTERRUPTED_STATUS,
                    error: sanitizeVmErrorText(error.message),
                    failureReason: VM_JOB_INTERRUPTED_FAILURE_REASON,
                    interruptedAt: Date.now(),
                    runtimeGoldCharged,
                    proxyTokenGoldCharged,
                    diagnostics: {
                        bridgeError: error.vmBridgeError || null,
                        transportError: error.vmTransportError || null,
                        exitCode: error.vmExitCode ?? null,
                        partialOutput: error.vmPartialOutput || null,
                        reconnectAttempts: error.vmCommandReconnectAttempts || 0,
                        reconnectError: error.vmCommandReconnectError || null,
                        unobservedCommandStopped: error.vmUnobservedCommandStopped === true,
                        terminationError: error.vmCommandTerminationError || null,
                        terminationUncertain: error.vmCommandTerminationUncertain === true,
                        sandboxRebooted: error.vmSandboxRebooted === true,
                    },
                })
                .catch(() => {})
            await refundVmJob(
                pendingWebhook,
                'VM task execution was interrupted',
                runtimeGoldCharged + proxyTokenGoldCharged
            )
            return
        }
        const message = subscriptionAuthFailure
            ? buildVmSubscriptionAuthFailureText(agentLabel).replace(/^❌\s*/, '')
            : `The VM task could not be completed: ${error.message}`
        const failureText = `❌ ${message}`
        await writeStatusComment(pendingWebhook, failureText, {
            assistantRunStatus: 'failed',
            ...(subscriptionAuthFailure ? { failureReason: VM_SUBSCRIPTION_AUTH_FAILURE_REASON } : {}),
        })
        await notifyVmResultChannels(pendingWebhook, failureText, {
            pendingRef,
            notificationType: 'failed',
        })
        await pendingRef
            .update({
                status: 'failed',
                error: error.message,
                ...(subscriptionAuthFailure ? { failureReason: VM_SUBSCRIPTION_AUTH_FAILURE_REASON } : {}),
                failedAt: Date.now(),
                runtimeGoldCharged,
                proxyTokenGoldCharged,
            })
            .catch(() => {})
        await refundVmJob(pendingWebhook, 'VM task failed during execution', runtimeGoldCharged + proxyTokenGoldCharged)
    } finally {
        heartbeat.stop()
        await resolveWorkflowAfterVmJobSettlement(pendingRef, pendingWebhook)
        // This run took the task back from the user when it started. If the step that had missed its
        // goal is still not done, the task must not stay with the assistant, where nobody sees it.
        const releasedHold = failureHoldState?.releasedHold
        if (releasedHold?.failureReason === GOAL_NOT_REACHED_FAILURE_REASON) {
            await restoreVmFailureWorkflowHold(db, pendingWebhook, releasedHold, { onlyOnSameStep: true }).catch(
                () => {}
            )
        }
    }
}

module.exports = {
    runVmJobByCorrelationId,
    pauseIdleVmSessions,
    cleanupIdleVmSessions,
    MAX_VM_RUNTIME_MS,
    __private__: {
        buildAgentPrompt,
        collectArtifacts,
        collectOutputArtifactGroups,
        publishVmOutputs,
        GIT_SETUP_SCRIPT,
        buildGitEnv,
        buildGithubApiEnv,
        buildGitlabApiEnv,
        buildRepoApiEnv,
        buildRepoApiContext,
        setupGitRepo,
        loadRepoContext,
        loadGcpContext,
        buildGcpEnv,
        buildCodexProxyConfigOverrides,
        buildCodexRunCommand,
        buildCodexMcpConfigOverrides,
        buildClaudeMcpServers,
        buildVmMcpEnv,
        buildProjectToolsPromptLines,
        buildBrowsingPromptLines,
        VM_MCP_TOKEN_ENV,
        VM_MCP_CONFIG_PATH,
        AGENT_CONFIGS,
        buildClaudeRunCommand,
        isInteractiveVmExecutionEnabled,
        resolveVmInteractionPhase,
        formatVmInteractionAnswers,
        buildVmBridgeTurnPrompt,
        buildVmAgentBridgeInput,
        VM_CLAUDE_DISALLOWED_TOOLS,
        renderVmInteractionStatus,
        buildSandboxCommandEnv,
        buildVmRuntimeSetupCommand,
        prepareVmRuntimeDirectories,
        buildVmAdditionalWritableRoots,
        buildClaudeInstallGuard,
        buildCodexInstallGuard,
        sanitizeVmErrorText,
        buildStageError,
        buildAgentExitError,
        hasRecoverableVmAgentTerminalState,
        isVmSubscriptionAuthError,
        markSafeVmSubscriptionAuthRetry,
        buildAgentExitErrorWithAuthRetry,
        waitForVmSubscriptionAuthChange,
        buildVmSubscriptionAuthWaitingText,
        buildVmSubscriptionAuthFailureText,
        markRejectedVmSubscriptionAuth,
        ensureAgentCliAvailable,
        renderAgentCliCheckStatus,
        parseAgentCliInstallingMarker,
        renderAgentCliChangeStatus,
        appendClaudeActivity,
        appendCodexActivity,
        renderActivityLog,
        renderVmWorkingHeader,
        resolveAgentRunDetails,
        resolveRuntimeAgentModel,
        applyRuntimeAgentModel,
        calculateAccruedRuntimeGold,
        calculateCompletionGoldCharges,
        checkAndChargeVmRuntimeGold,
        refundVmJob,
        VmGoldExhaustedError,
        isVmGoldExhaustedError,
        VmJobCancelledError,
        isVmJobCancelledError,
        isVmJobCancellationRequested,
        startVmCancellationMonitor,
        VmRuntimeTimeoutError,
        isE2bSandboxTimeout,
        isVmRuntimeTimeoutError,
        normalizeVmCommandError,
        selectVmCommandError,
        resolveVmAgentSliceRuntimeMs,
        startVmRuntimeTimeout,
        buildVmRunStatePaths,
        buildDurableVmCommand,
        readVmCommandCompletion,
        superviseVmCommand,
        claimVmJobLease,
        startVmJobHeartbeat,
        claimVmSessionLease,
        startVmSessionHeartbeat,
        clearDeadVmSessionSandbox,
        deleteIdleVmSessionIfUnoccupied,
        markVmSessionPausedIfIdle,
        pauseE2bSandbox,
        keepVmSessionAlive,
        isReusableVmSession,
        shouldResumeVmSession,
        resumeE2bSandbox,
        isUnhealthyVmSessionError,
        isE2bSandboxMissing,
        readSandboxLeaseDeadlineMs,
        resumeVmSessionWithFreshLease,
        probeResumedVmSandbox,
        RESUME_HEALTHCHECK_TIMEOUT_MS,
        formatVmRuntimeDuration,
        buildVmRuntimeTimeoutText,
        buildVmResultNoticeText,
        buildVmFailureReason,
        buildVmNoticeTaskLabel,
        willDelegationReviewNoticeFollow,
        isWhatsAppTriggeredVmJob,
        sendWhatsAppVmResultNotification,
        postVmOriginConversationNote,
        notifyVmResultChannels,
        resolveWorkflowAfterVmJobSettlement,
        writeStatusComment,
        buildAttachmentTokens,
        buildVmFinalCommentText,
        applyVmCompletionMetadata,
        resolveVmCompletionFollowers,
        resolveVmCallbackContext,
    },
}
