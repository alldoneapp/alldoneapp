'use strict'
// Default-off debug logging for Cloud Functions (AT-3234).
//
// Every console.log line from a function lands in Cloud Logging, where ingestion is billed per GiB.
// Diagnostic traces that run on every poll or every document write ("task not due yet", "markdown
// line 7 -> plain text") are useful while chasing a bug and pure cost the rest of the time. Put
// those behind debugLog(namespace, ...) instead of deleting them, and switch a namespace back on
// when it is needed:
//
//     ALLDONE_DEBUG_LOGS=recurringTasks,markdownToYjs   (a comma-separated list of namespaces)
//     ALLDONE_DEBUG_LOGS=*                              (everything)
//
// The flag is read from process.env at call time, so it can be set on one Cloud Run service
// (`gcloud run services update <service> --update-env-vars ALLDONE_DEBUG_LOGS=...`, reset by the
// next deploy) or for a deploy through functions/.env.<projectId>. The emulator logs every
// namespace unless ALLDONE_DEBUG_LOGS=off, so local debugging is unchanged.
//
// Never route errors, warnings, audit/security events, Gold accounting or one-line-per-run
// summaries through this helper: those stay on console.error / console.warn / console.log.

const ENV_FLAG = 'ALLDONE_DEBUG_LOGS'
const OFF_VALUES = new Set(['', '0', 'false', 'off', 'none'])

function isDebugLogEnabled(namespace) {
    const raw = String(process.env[ENV_FLAG] || '')
        .trim()
        .toLowerCase()
    if (!raw) return !!process.env.FUNCTIONS_EMULATOR
    if (OFF_VALUES.has(raw)) return false
    const enabled = raw
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
    if (enabled.includes('*') || enabled.includes('all') || enabled.includes('1') || enabled.includes('true')) {
        return true
    }
    return enabled.includes(String(namespace || '').toLowerCase())
}

function debugLog(namespace, ...args) {
    if (!isDebugLogEnabled(namespace)) return
    console.log(...args)
}

module.exports = { debugLog, isDebugLogEnabled, DEBUG_LOGS_ENV_FLAG: ENV_FLAG }
