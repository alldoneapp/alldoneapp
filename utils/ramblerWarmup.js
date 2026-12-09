// Cloud Run keeps warm instances alive for ~5–15 minutes of idle time, and `processRambleSecondGen`
// caches per-(user, project) vocabulary and cleanup context in RAM for 3 minutes. Rate-limit
// warmup pings per project to at most once every 3 minutes (with a short global gap so rapid
// toggles never spam calls), hiding container boot + module loading + Firestore preload behind
// the user's speaking time at zero idle Cloud Run cost.
export const RAMBLER_WARMUP_COOLDOWN_MS = 3 * 60 * 1000
export const RAMBLER_WARMUP_MIN_GAP_MS = 5 * 1000

let lastWarmupAt = 0
let lastWarmupByProject = new Map()
let warmupRunner = null

// Registered once by `utils/backends/firestore.js` so dictation UI components can trigger warmup
// with zero extra module dependencies (no `redux/store`, no Firestore client in leaf UI trees).
export function registerRamblerWarmupRunner(runner) {
    warmupRunner = typeof runner === 'function' ? runner : null
}

export function resetRamblerWarmupForTests() {
    lastWarmupAt = 0
    lastWarmupByProject = new Map()
    warmupRunner = null
}

/**
 * Best-effort, fire-and-forget warmup ping for `processRambleSecondGen` as soon as the user
 * starts recording. Costs zero idle Cloud Run spend and overlaps container cold start, module
 * requires, vocabulary lookup/rebuild, and context pre-fetching with human speaking time.
 */
export function warmRambleBackend(projectId = '', now = Date.now()) {
    if (typeof warmupRunner !== 'function') return false
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false

    const projectKey = typeof projectId === 'string' ? projectId.trim() : ''
    const lastProjectWarmupAt = lastWarmupByProject.get(projectKey) || 0
    if (now - lastProjectWarmupAt < RAMBLER_WARMUP_COOLDOWN_MS) return false
    if (lastWarmupAt > 0 && now - lastWarmupAt < RAMBLER_WARMUP_MIN_GAP_MS) return false

    lastWarmupAt = now
    lastWarmupByProject.set(projectKey, now)
    Promise.resolve()
        .then(() => warmupRunner(projectKey || undefined))
        .catch(() => {})
    return true
}
