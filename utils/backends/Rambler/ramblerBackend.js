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

// Scribe v2 Realtime (functions/Assistant/scribeRealtime.js): a single-use token for the live
// transcription socket, plus the session id the dictation is later billed against.
export function createScribeRealtimeSession() {
    return runHttpsCallableFunction('createScribeRealtimeSessionSecondGen', {}, { timeout: SCRIBE_SESSION_TIMEOUT_MS })
}

export { PROCESS_RAMBLE_TIMEOUT_MS }
