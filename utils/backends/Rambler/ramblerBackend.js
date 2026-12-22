import { runHttpsCallableFunction } from '../firestore'

// Long audio + LLM cleanup can exceed the SDK's ~70s default; the function itself allows 300s.
const PROCESS_RAMBLE_TIMEOUT_MS = 180000
const SCRIBE_SESSION_TIMEOUT_MS = 20000

export function processRamble({
    projectId,
    audio,
    mimeType,
    targetKind,
    currentText,
    durationSeconds,
    language,
    liveTranscription,
}) {
    return runHttpsCallableFunction(
        'processRambleSecondGen',
        {
            projectId,
            audio,
            mimeType,
            targetKind,
            currentText,
            durationSeconds,
            language,
            ...(liveTranscription ? { liveTranscription } : {}),
        },
        { timeout: PROCESS_RAMBLE_TIMEOUT_MS }
    )
}

// Scribe v3 Live (functions/Assistant/scribeRealtime.js): a single-use token for the live
// transcription socket, plus the session id the dictation is later billed against. Served by
// processRambleSecondGen itself (2026-12-22), the function the recording start already warms up,
// so the live session does not wait for a second cold function.
export function createScribeRealtimeSession() {
    return runHttpsCallableFunction(
        'processRambleSecondGen',
        { scribeSession: true },
        { timeout: SCRIBE_SESSION_TIMEOUT_MS }
    )
}

export { PROCESS_RAMBLE_TIMEOUT_MS }
