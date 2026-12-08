// Cloud Run keeps warm instances alive for ~5–15 minutes of idle time. Rate-limit warmup pings
// to at most once every 4 minutes so typing/focusing wakes a cold container without spamming calls.
export const ASSISTANT_WARMUP_COOLDOWN_MS = 4 * 60 * 1000

let lastWarmupAt = 0
let warmupRunner = null
let typesenseCredentialsPrimer = null

// Registered once by `utils/backends/firestore.js` so composer components can trigger warmup
// with zero extra module dependencies (no `redux/store`, no Firestore client in leaf UI trees).
export function registerAssistantWarmupRunner(runner) {
    warmupRunner = typeof runner === 'function' ? runner : null
}

// Registered once by `utils/typesenseSearch.js` so the combined backend warmup call can also
// prime the browser's Typesense scoped search credentials without circular imports.
export function registerTypesenseCredentialsPrimer(primer) {
    typesenseCredentialsPrimer = typeof primer === 'function' ? primer : null
}

export function primeTypesenseSearchCredentialsFromWarmup(credentials) {
    if (typeof typesenseCredentialsPrimer !== 'function') return false
    return Boolean(typesenseCredentialsPrimer(credentials))
}

export function resetAssistantWarmupForTests() {
    lastWarmupAt = 0
    warmupRunner = null
    typesenseCredentialsPrimer = null
}

/**
 * Best-effort, fire-and-forget warmup ping for the assistant chat backend while the user focuses
 * or starts typing in a composer. Costs zero idle Cloud Run spend and hides container boot +
 * module require behind human typing time.
 */
export function warmAssistantChatBackend(now = Date.now()) {
    if (typeof warmupRunner !== 'function') return false
    if (now - lastWarmupAt < ASSISTANT_WARMUP_COOLDOWN_MS) return false
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false

    lastWarmupAt = now
    Promise.resolve()
        .then(() => warmupRunner())
        .catch(() => {})
    return true
}
