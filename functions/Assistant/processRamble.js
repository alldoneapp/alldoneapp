'use strict'

/**
 * Rambler dictation callable: audio → Deepgram transcript → assistant-context LLM cleanup → one Gold
 * charge, one response. The client records a single mic-only clip (max 5 minutes) and inserts the
 * returned text at the cursor.
 *
 * Billing is charged AFTER success (the email draft-reply convention, not transcribeMeeting's
 * charge-before): the deduct is the last step, so no refund path is needed. A cheap balance
 * pre-check bounds the API spend a broke account can trigger.
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https')
const admin = require('firebase-admin')

// ~9M base64 chars ≈ 6.75MB of raw audio, safely under the ~10MB callable payload cap while
// allowing a 5-minute Safari AAC recording. The client guards at 8MB of blob before encoding.
const MAX_AUDIO_BASE64_LENGTH = 9 * 1024 * 1024

// Matches the meeting-transcription rate: 0.2 Gold per 10s chunk = 0.02 Gold per second.
const TRANSCRIPTION_GOLD_PER_SECOND = 0.02

// Billing fallback when a model key has no tokensPerGold entry — getTokensPerGold returns undefined
// for unknown keys, and undefined must never turn the charge into NaN (or silently into 0).
const FALLBACK_TOKENS_PER_GOLD = 100

const VALID_TARGET_KINDS = ['title', 'description', 'comment', 'note', 'generic']

const RAMBLER_GOLD_SOURCE = 'rambler'

// How long the response will wait for an in-flight vocabulary rebuild to land in the cache. The
// rebuild started before transcription, so it has already had the whole transcription + cleanup
// window to finish; this is only the tail. Bounded because a slow workspace must delay the cache,
// never the user's text.
const VOCABULARY_REBUILD_DRAIN_MS = 2000

// Warmup during recording primes the user's vocabulary and cleanup context in RAM so the real
// submission pays zero extra Firestore reads for them. Kept short so edits to project/assistant
// descriptions take effect promptly, and NEVER used to cache auth, membership or Gold balance.
const WARM_CACHE_TTL_MS = 3 * 60 * 1000
const MAX_WARM_CACHE_ENTRIES = 50
const WARMUP_REBUILD_WAIT_MS = 4000
const TLS_PREWARM_TIMEOUT_MS = 1500
const TLS_PREWARM_URLS = ['https://api.eu.deepgram.com', 'https://api.openai.com/v1/models']

const warmVocabularyCache = new Map()
const warmContextCache = new Map()
// Tracks in-flight warmup preloads so a short dictation that stops just before warmup finishes
// shares the already-running Firestore reads instead of issuing duplicates and missing the cache.
const inFlightWarmVocabulary = new Map()
const inFlightWarmContext = new Map()

function readWarmCache(cache, key, now = Date.now()) {
    const entry = cache.get(key)
    if (!entry) return null
    if (now - entry.timestamp > WARM_CACHE_TTL_MS) {
        cache.delete(key)
        return null
    }
    return entry.value
}

function writeWarmCache(cache, key, value, now = Date.now()) {
    if (cache.has(key)) cache.delete(key)
    cache.set(key, { value, timestamp: now })
    while (cache.size > MAX_WARM_CACHE_ENTRIES) {
        const oldestKey = cache.keys().next().value
        cache.delete(oldestKey)
    }
}

function clearRambleWarmCachesForTests() {
    warmVocabularyCache.clear()
    warmContextCache.clear()
    inFlightWarmVocabulary.clear()
    inFlightWarmContext.clear()
}

// Pre-establish DNS + TCP + TLS 1.3 sockets in Node's shared undici pool while the user speaks so
// the first real Deepgram EU and OpenAI requests avoid cold handshake latency (~200–350ms each).
function prewarmExternalConnections() {
    if (typeof fetch !== 'function') return Promise.resolve()
    return Promise.all(
        TLS_PREWARM_URLS.map(url => {
            const controller = typeof AbortController === 'function' ? new AbortController() : null
            const timer = controller ? setTimeout(() => controller.abort(), TLS_PREWARM_TIMEOUT_MS) : null
            return fetch(url, {
                method: 'HEAD',
                ...(controller ? { signal: controller.signal } : {}),
            })
                .then(response => {
                    // Drain body if any so the socket returns cleanly to the keep-alive pool.
                    if (response?.body?.cancel) return response.body.cancel().catch(() => {})
                    return undefined
                })
                .catch(() => {})
                .finally(() => {
                    if (timer) clearTimeout(timer)
                })
        })
    )
}

function normalizeTargetKind(targetKind) {
    return VALID_TARGET_KINDS.includes(targetKind) ? targetKind : 'generic'
}

async function fetchUserAndProjectDocs(db, userId, projectId) {
    const userRef = db.doc(`users/${userId}`)
    const projectRef = db.doc(`projects/${projectId}`)
    if (typeof db.getAll === 'function') {
        return db.getAll(userRef, projectRef)
    }
    return Promise.all([userRef.get(), projectRef.get()])
}

function preloadRambleRuntimeModules() {
    const deepgramTranscribe = require('../Notes/deepgramTranscribe')
    const ramblerCleanup = require('./ramblerCleanup')
    const assistantModelRuntime = require('./assistantModelRuntime')
    const classifierModelClient = require('./classifierModelClient')
    const ramblerContext = require('./ramblerContext')
    const userVoiceVocabulary = require('../shared/userVoiceVocabulary')
    const transcriptionVocabulary = require('../shared/transcriptionVocabulary')
    const goldHelper = require('../Gold/goldHelper')

    // Prime SDK clients/dispatchers best-effort so the first real request reuses them.
    try {
        const env = assistantModelRuntime.getCachedEnvFunctions()
        if (env?.DEEPGRAM_API_KEY) deepgramTranscribe.getDeepgramClient(env.DEEPGRAM_API_KEY)
        if (env?.OPEN_AI_KEY) assistantModelRuntime.getOpenAIClient(env.OPEN_AI_KEY)
    } catch (_) {}

    return {
        deepgramTranscribe,
        ramblerCleanup,
        assistantModelRuntime,
        classifierModelClient,
        ramblerContext,
        userVoiceVocabulary,
        transcriptionVocabulary,
        goldHelper,
    }
}

// Context makes the cleanup better but is never worth failing the ramble over: ANY error here —
// including an unexpected synchronous one — degrades to an uncontextualized cleanup.
async function loadCleanupContext({ db, userData, projectData, projectId, userId }) {
    try {
        const { loadRambleCleanupContext } = require('./ramblerContext')
        return await loadRambleCleanupContext({ db, userData, projectData, projectId, userId })
    } catch (error) {
        console.error('[processRamble] Context loading failed, cleaning without context:', error)
        return { assistant: null, projectContext: '', userContext: '' }
    }
}

// `durationSeconds` is Deepgram audio (0 when Deepgram did not run); `scribeSeconds` is the server-
// measured length of a consumed Scribe realtime session, billed at its own, higher rate.
function calculateRambleGoldCost({ durationSeconds, totalTokens, modelKey, scribeSeconds = 0 }) {
    const { getTokensPerGold } = require('./assistantModelRuntime')
    const { SCRIBE_GOLD_PER_SECOND } = require('./scribeRealtime')
    const tokensPerGold = getTokensPerGold(modelKey)
    const effectiveRate = tokensPerGold > 0 ? tokensPerGold : FALLBACK_TOKENS_PER_GOLD
    const transcriptionGold =
        (durationSeconds > 0 ? durationSeconds : 0) * TRANSCRIPTION_GOLD_PER_SECOND +
        (scribeSeconds > 0 ? scribeSeconds : 0) * SCRIBE_GOLD_PER_SECOND
    const tokenGold = (totalTokens > 0 ? totalTokens : 0) / effectiveRate
    return Math.max(1, Math.round(transcriptionGold + tokenGold))
}

async function handleRambleWarmup({ auth, projectId }) {
    const startedAt = Date.now()
    const db = admin.firestore()

    // Start network I/O (Firestore docs + external TLS handshakes) BEFORE synchronous module
    // requires so trans-Atlantic/TLS round-trips overlap with cold-start JS module loading.
    const docsPromise =
        projectId && typeof projectId === 'string'
            ? fetchUserAndProjectDocs(db, auth.uid, projectId).catch(() => null)
            : Promise.resolve(null)
    const tlsPromise = prewarmExternalConnections()

    const { userVoiceVocabulary, transcriptionVocabulary } = preloadRambleRuntimeModules()
    let projectWarmed = false
    let vocabularyCacheState = null

    if (projectId && typeof projectId === 'string') {
        try {
            const docs = await docsPromise
            const [userDoc, projectDoc] = Array.isArray(docs) ? docs : [null, null]
            const userData = userDoc?.exists ? userDoc.data() || {} : null
            const projectData = projectDoc?.exists ? projectDoc.data() || {} : null
            const projectUserIds = Array.isArray(projectData?.userIds) ? projectData.userIds : []

            if (userData && projectData && projectUserIds.includes(auth.uid)) {
                const contextKey = `${auth.uid}:${projectId}`
                const vocabPromise = (async () => {
                    const vocab = await userVoiceVocabulary.getUserVocabularyTerms({
                        db,
                        userId: auth.uid,
                        userData,
                        excludeTerms: transcriptionVocabulary.PRODUCT_KEYTERMS,
                    })
                    if (vocab.pendingRebuild) {
                        const rebuilt = await Promise.race([
                            vocab.pendingRebuild,
                            new Promise(resolve => setTimeout(() => resolve(null), WARMUP_REBUILD_WAIT_MS)),
                        ])
                        if (rebuilt?.terms) {
                            return { terms: rebuilt.terms, cacheState: 'fresh', pendingRebuild: null }
                        }
                    }
                    return vocab
                })()
                    .catch(() => null)
                    .finally(() => {
                        if (inFlightWarmVocabulary.get(auth.uid) === vocabPromise) {
                            inFlightWarmVocabulary.delete(auth.uid)
                        }
                    })

                const contextPromise = loadCleanupContext({
                    db,
                    userData,
                    projectData,
                    projectId,
                    userId: auth.uid,
                }).finally(() => {
                    if (inFlightWarmContext.get(contextKey) === contextPromise) {
                        inFlightWarmContext.delete(contextKey)
                    }
                })

                inFlightWarmVocabulary.set(auth.uid, vocabPromise)
                inFlightWarmContext.set(contextKey, contextPromise)

                const [vocabResult, context] = await Promise.all([vocabPromise, contextPromise])

                if (vocabResult) {
                    vocabularyCacheState = vocabResult.cacheState
                    if (vocabResult.cacheState === 'fresh' || vocabResult.cacheState === 'cold') {
                        writeWarmCache(warmVocabularyCache, auth.uid, {
                            terms: vocabResult.terms,
                            cacheState: vocabResult.cacheState,
                        })
                    }
                }
                if (context) {
                    writeWarmCache(warmContextCache, contextKey, context)
                }
                projectWarmed = true
            }
        } catch (error) {
            console.warn('[processRamble] Warmup preload failed (best-effort):', error?.message || error)
        }
    }

    await tlsPromise
    const warmupMs = Date.now() - startedAt
    console.log('[processRamble] warmup', { warmupMs, projectWarmed, vocabularyCacheState })
    return { warmed: true, warmupMs, projectWarmed }
}

const processRambleSecondGen = onCall(
    {
        timeoutSeconds: 300,
        memory: '1GiB',
        region: 'europe-west1',
        cors: true,
    },
    async request => {
        const { data, auth } = request
        if (!auth) {
            throw new HttpsError('permission-denied', 'Authentication required')
        }

        if (data?.warmup === true) {
            return handleRambleWarmup({ auth, projectId: data?.projectId })
        }

        // Scribe v3 Live (2026-12-22): the single-use token for the live socket comes from this
        // function, not a callable of its own, so the one instance the recording start warms up also
        // serves the token and a cold second function can no longer delay the live session.
        if (data?.scribeSession === true) {
            const { createScribeRealtimeSession } = require('./scribeRealtime')
            return createScribeRealtimeSession({ auth })
        }

        const { projectId, audio, targetKind, currentText, language, mimeType, durationSeconds } = data || {}
        if (!projectId || typeof projectId !== 'string') {
            throw new HttpsError('invalid-argument', 'projectId is required')
        }
        if (!audio || typeof audio !== 'string') {
            throw new HttpsError('invalid-argument', 'audio is required')
        }
        if (audio.length > MAX_AUDIO_BASE64_LENGTH) {
            throw new HttpsError('invalid-argument', 'Audio recording is too large')
        }

        const startedAt = Date.now()
        const timings = {}
        const db = admin.firestore()

        const accessStartedAt = Date.now()
        const [userDoc, projectDoc] = await fetchUserAndProjectDocs(db, auth.uid, projectId)
        timings.accessMs = Date.now() - accessStartedAt
        if (!userDoc.exists) {
            throw new HttpsError('permission-denied', 'User not found')
        }
        const userData = userDoc.data() || {}
        const projectData = projectDoc.exists ? projectDoc.data() || {} : null
        const projectUserIds = Array.isArray(projectData?.userIds) ? projectData.userIds : []
        if (!projectUserIds.includes(auth.uid)) {
            throw new HttpsError('permission-denied', 'No access to project')
        }
        // Pre-check bounds API spend for empty accounts; the deduct below stays the real gate. Only
        // a numeric balance rejects, so legacy docs without the field behave as before.
        if (typeof userData.gold === 'number' && userData.gold <= 0) {
            throw new HttpsError('resource-exhausted', 'Insufficient Gold to process dictation.')
        }

        const normalizedTargetKind = normalizeTargetKind(targetKind)

        const {
            transcribeAudioBase64,
            resolveDictationLanguageHint,
            resolveDeepgramLanguage,
        } = require('../Notes/deepgramTranscribe')
        // The app language the client already sends (AT-3333 found it never reached Deepgram). The
        // cleanup prompt and the acoustic side read the SAME value, so they cannot disagree.
        const appLanguage = typeof language === 'string' ? language : userData.language || ''
        // 2026-12-21: en/de/es dictation asks for the monolingual Nova-3 model of that language.
        // Anything else keeps `multi`, and only then does the AT-3335 `language_hint` apply (Deepgram
        // reads the hint only under `multi`; today the two allowlists are the same three languages).
        const deepgramLanguage = resolveDeepgramLanguage(appLanguage)
        const languageHint = deepgramLanguage === 'multi' ? resolveDictationLanguageHint(appLanguage) : null
        const { saveDictationSampleBounded, shouldKeepDictationSample } = require('./dictationSamples')
        const { parseLiveTranscription } = require('./scribeRealtime')
        const liveTranscription = parseLiveTranscription(data?.liveTranscription)
        const sampleParams = {
            userId: auth.uid,
            projectId,
            audioBase64: audio,
            mimeType,
            clientDurationSeconds: durationSeconds,
            targetKind: normalizedTargetKind,
            appLanguage,
        }
        const contextCacheKey = `${auth.uid}:${projectId}`
        const cachedContext = readWarmCache(warmContextCache, contextCacheKey)
        const pendingWarmContext = !cachedContext ? inFlightWarmContext.get(contextCacheKey) : null
        const contextCacheHit = !!(cachedContext || pendingWarmContext)
        // Context loading never rejects (see loadCleanupContext), so a failure here is transcription.
        const contextPromise = cachedContext
            ? Promise.resolve(cachedContext)
            : pendingWarmContext
              ? pendingWarmContext.then(
                    loaded => loaded || loadCleanupContext({ db, userData, projectData, projectId, userId: auth.uid })
                )
              : loadCleanupContext({ db, userData, projectData, projectId, userId: auth.uid }).then(loaded => {
                    if (loaded) writeWarmCache(warmContextCache, contextCacheKey, loaded)
                    return loaded
                })

        // The per-user dictation vocabulary (PT-4648). Warmup during recording primes this in RAM
        // (or shares its in-flight promise if a short take finishes right before warmup completes)
        // so the common path pays ~0ms here; on a cold miss it is ONE cached Firestore document read.
        // It has to resolve BEFORE the Deepgram call, because keyterms are a request parameter.
        // It never rejects: any failure returns an empty dynamic list and the static glossary alone.
        const vocabularyStartedAt = Date.now()
        let userVocabulary = { terms: [], cacheState: 'unavailable', pendingRebuild: null }
        let keyterms = []
        let vocabularyCacheHit = false
        try {
            const { getTranscriptionKeyterms, PRODUCT_KEYTERMS } = require('../shared/transcriptionVocabulary')
            const cachedVocab = readWarmCache(warmVocabularyCache, auth.uid)
            const pendingWarmVocab = !cachedVocab ? inFlightWarmVocabulary.get(auth.uid) : null
            if (cachedVocab) {
                vocabularyCacheHit = true
                userVocabulary = {
                    terms: cachedVocab.terms,
                    cacheState: cachedVocab.cacheState,
                    pendingRebuild: null,
                }
            } else if (pendingWarmVocab) {
                const resolvedWarmVocab = await pendingWarmVocab
                if (resolvedWarmVocab) {
                    vocabularyCacheHit = true
                    userVocabulary = {
                        terms: resolvedWarmVocab.terms,
                        cacheState: resolvedWarmVocab.cacheState,
                        pendingRebuild: resolvedWarmVocab.pendingRebuild || null,
                    }
                }
            }
            if (!vocabularyCacheHit) {
                const { getUserVocabularyTerms } = require('../shared/userVoiceVocabulary')
                userVocabulary = await getUserVocabularyTerms({
                    db,
                    userId: auth.uid,
                    userData,
                    excludeTerms: PRODUCT_KEYTERMS,
                })
                if (userVocabulary.cacheState === 'fresh' || userVocabulary.cacheState === 'cold') {
                    writeWarmCache(warmVocabularyCache, auth.uid, {
                        terms: userVocabulary.terms,
                        cacheState: userVocabulary.cacheState,
                    })
                }
            }
            // The single final list, shared verbatim by the acoustic layer and the cleanup layer.
            keyterms = getTranscriptionKeyterms(userVocabulary.terms)
        } catch (error) {
            console.error('[processRamble] Vocabulary unavailable, dictating without it:', error)
        }
        timings.vocabularyMs = Date.now() - vocabularyStartedAt

        // A stale or cold rebuild runs alongside transcription and cleanup, so by the time this is
        // called it is almost always already done. It still has to be AWAITED: Cloud Run may freeze
        // the container once the response is returned, and a rebuild that never finishes is a cache
        // that stays cold forever — the user would get the static glossary on every dictation and
        // nothing would ever say why. Bounded, because finishing the response matters more.
        //
        // Idempotent, and reached from the failure paths too. The one that matters is
        // EMPTY_TRANSCRIPT: per AT-2357 that is the documented symptom of a silent microphone, so
        // it repeats for the same user many times in a row — and each attempt would otherwise pay
        // for a full workspace scan, have it killed by the freeze, and re-pay the cold-build wait
        // on the next try, indefinitely.
        let rebuildDrained = false
        const drainVocabularyRebuild = async () => {
            if (rebuildDrained || !userVocabulary.pendingRebuild) return
            rebuildDrained = true
            const rebuildStartedAt = Date.now()
            await Promise.race([
                userVocabulary.pendingRebuild,
                new Promise(resolve => setTimeout(resolve, VOCABULARY_REBUILD_DRAIN_MS)),
            ])
            timings.vocabularyRebuildWaitMs = Date.now() - rebuildStartedAt
        }
        const failAfterDraining = async (code, message) => {
            await drainVocabularyRebuild()
            throw new HttpsError(code, message)
        }

        let transcription
        // Measured from here, so the vocabulary lookup above is not billed to Deepgram. Sharing
        // `startedAt` made `transcriptionMs` silently include `vocabularyMs` — up to a four-second
        // cold build attributed to the wrong subsystem, with `vocabularyMs` sitting next to it
        // looking like an independent measurement.
        const transcriptionStartedAt = Date.now()
        const runDeepgram = () =>
            transcribeAudioBase64(audio, {
                ...(keyterms.length ? { keyterms } : {}),
                ...(languageHint ? { languageHint } : {}),
                retryEmptyTranscript: true,
                language: deepgramLanguage,
            })

        // Scribe realtime (scribeRealtime.js): the browser already has the transcript. The session is
        // consumed once and its server-measured length billed; an invalid session or an empty live
        // text falls through to Deepgram on the uploaded audio, as if Scribe had not been selected.
        let scribeSeconds = 0
        let comparisonPromise = null
        if (liveTranscription) {
            try {
                const { consumeScribeSession, SCRIBE_MODEL_ID } = require('./scribeRealtime')
                const consumed = await consumeScribeSession({
                    db,
                    userId: auth.uid,
                    sessionId: liveTranscription.sessionId,
                })
                if (consumed.valid) {
                    scribeSeconds = consumed.billedSeconds
                    if (liveTranscription.text) {
                        transcription = {
                            transcript: liveTranscription.text,
                            durationSeconds: 0,
                            provider: 'scribe',
                            model: SCRIBE_MODEL_ID,
                            language: liveTranscription.languageCode || '',
                            detectedLanguages: [],
                            confidence: null,
                            keytermCount: liveTranscription.keytermCount || 0,
                            keytermFallback: false,
                            emptyTranscriptRetried: false,
                            scribeSessionId: liveTranscription.sessionId,
                            scribeSeconds,
                        }
                        // For the kept samples only: the same audio through Deepgram, unbilled, so the
                        // two engines can be compared on identical takes. Runs beside the cleanup.
                        if (shouldKeepDictationSample(auth.uid)) {
                            comparisonPromise = runDeepgram().catch(error => {
                                console.error('[processRamble] Comparison transcription failed:', error?.message)
                                return null
                            })
                        }
                    }
                } else {
                    console.warn('[processRamble] Scribe session rejected, using Deepgram', {
                        reason: consumed.reason,
                    })
                }
            } catch (error) {
                console.error('[processRamble] Scribe session check failed, using Deepgram:', error)
            }
        }

        if (!transcription) {
            try {
                transcription = { ...(await runDeepgram()), provider: 'deepgram' }
            } catch (error) {
                console.error('[processRamble] Transcription failed:', error)
                await failAfterDraining('internal', 'Failed to transcribe audio')
            }
        }
        timings.transcriptionMs = Date.now() - transcriptionStartedAt
        const contextWaitStartedAt = Date.now()
        const context = await contextPromise
        // Context loads in parallel with transcription; this is only the tail not hidden behind it.
        timings.contextExtraMs = Date.now() - contextWaitStartedAt

        const transcript = transcription.transcript
        if (!transcript) {
            console.warn('[processRamble] No speech after transcription', {
                ...timings,
                payloadChars: audio.length,
                audioSeconds: transcription.durationSeconds,
                emptyTranscriptRetried: transcription.emptyTranscriptRetried === true,
                deepgramLanguage,
            })
            // Kept too: an empty result is exactly the audio worth re-running on another model.
            await saveDictationSampleBounded({ ...sampleParams, transcription, transcript: '', text: '', timings })
            await failAfterDraining('failed-precondition', 'EMPTY_TRANSCRIPT')
        }

        const { cleanupRamble } = require('./ramblerCleanup')
        const cleanupStartedAt = Date.now()
        let text = transcript
        let totalTokens = 0
        let modelKey = null
        let cleanupFailed = false
        try {
            const cleaned = await cleanupRamble({
                transcript,
                targetKind: normalizedTargetKind,
                assistant: context.assistant,
                userData,
                projectContext: context.projectContext,
                userContext: context.userContext,
                currentText: typeof currentText === 'string' ? currentText : '',
                appLanguage,
                cacheScope: `${auth.uid}:${projectId}`,
                vocabularyTerms: keyterms,
            })
            if (cleaned.text) {
                text = cleaned.text
                totalTokens = cleaned.totalTokens
                modelKey = cleaned.modelKey
            } else {
                cleanupFailed = true
            }
        } catch (error) {
            // The transcript is still valuable — return it raw rather than failing the whole ramble.
            console.error('[processRamble] Cleanup failed, falling back to raw transcript:', error)
            cleanupFailed = true
        }

        timings.cleanupMs = Date.now() - cleanupStartedAt

        const goldCost = calculateRambleGoldCost({
            durationSeconds: transcription.durationSeconds,
            totalTokens,
            modelKey,
            scribeSeconds,
        })
        const billingStartedAt = Date.now()
        // Transcription and cleanup are already paid for upstream, so this settles: the full cost,
        // even when it takes the balance below 0 (AT-2978). The text is delivered, and the gold <= 0
        // check above refuses the next dictation until the user tops up. A short balance used to
        // charge nothing, then only what was left, so a dictation could be repeated nearly for free.
        const { settleUsageGold } = require('../Gold/goldHelper')
        const [goldResult] = await Promise.all([
            settleUsageGold(auth.uid, goldCost, {
                source: RAMBLER_GOLD_SOURCE,
                channel: normalizedTargetKind,
                projectId,
                // Cleanup model the token half of the ramble price came from (AT-2487).
                model: modelKey || '',
            }),
            // Overlap any pending vocabulary rebuild drain with the Gold transaction so it adds
            // no extra tail latency after settlement finishes.
            drainVocabularyRebuild(),
            // Only for the accounts in dictationSamples.js; resolves immediately for everyone else.
            // Bounded and never throws, so it cannot cost the user the text they paid for.
            saveDictationSampleBounded({
                ...sampleParams,
                transcription,
                transcript,
                text,
                cleanupModelKey: modelKey,
                cleanupFailed,
                timings: { ...timings },
                // A promise: the bounded save waits for it, so a slow comparison cannot hold the reply.
                comparisonTranscription: comparisonPromise,
            }),
        ])
        if (!goldResult?.success) {
            await failAfterDraining('resource-exhausted', 'Insufficient Gold to process dictation.')
        }
        timings.billingMs = Date.now() - billingStartedAt
        timings.totalMs = Date.now() - startedAt

        // Raw-vs-cleaned comparison for the dictation vocabulary (PT-4648). This logs COUNTS ONLY —
        // never a word the user dictated — so it is safe to leave on in production. It is the only
        // way to tell the two layers apart: a brand hit already present in `raw` means Deepgram's
        // keyterm prompting caught it, a hit that appears only in `cleaned` means the LLM fixed it,
        // and a confusable form that grows from raw to cleaned means the cleanup introduced the
        // mirror-image error ("all done" rewritten to the brand where it did not belong).
        //
        // Guarded, and the guard matters more here than anywhere else in this file: this runs AFTER
        // `deductGold`, so an exception would charge the user and then hand them an `internal` error
        // instead of the text they just paid for.
        let vocabulary = { terms: {}, confusable: {}, dynamic: null }
        try {
            const { summarizeVocabularyUsage } = require('../shared/transcriptionVocabulary')
            vocabulary = summarizeVocabularyUsage(transcript, text, keyterms)
        } catch (error) {
            console.error('[processRamble] Vocabulary summary failed:', error)
        }

        console.log('[processRamble] timing', {
            ...timings,
            warmCacheHits: { vocabulary: vocabularyCacheHit, context: contextCacheHit },
            audioSeconds: transcription.durationSeconds,
            payloadChars: audio.length,
            transcriptChars: transcript.length,
            cleanedChars: text.length,
            totalTokens,
            modelKey,
            targetKind: normalizedTargetKind,
            projectId,
            assistantId: context.assistant?.uid || null,
            assistantModel: context.assistant?.model || null,
            // How many keyterms Deepgram actually accepted. A `keytermFallback: true` means the
            // request was rejected and retried without them — the transcript is fine, but the
            // acoustic half of the vocabulary silently did nothing, which is otherwise invisible.
            keytermCount: transcription.keytermCount ?? 0,
            keytermFallback: transcription.keytermFallback === true,
            emptyTranscriptRetried: transcription.emptyTranscriptRetried === true,
            // Which languages the Nova-3 multilingual model actually detected. `language: 'multi'`
            // covers ten languages; this is how a user dictating outside them becomes visible
            // instead of just quietly getting a worse transcript. Tags only, never content.
            detectedLanguages: transcription.detectedLanguages || [],
            // AT-3335. `languageHintRequested` is what the app language resolved to,
            // `languageHint` what the final transcript was produced with (null after a rejection
            // or when there was none), and `languagesHinted` what Deepgram says it applied. A
            // requested hint with an empty `languagesHinted` means the endpoint ignored it.
            languageHintRequested: languageHint,
            languageHint: transcription.languageHint ?? null,
            languageHintFallback: transcription.languageHintFallback === true,
            languagesHinted: transcription.languagesHinted ?? null,
            // The Deepgram language actually requested: the app language for en/de/es, else multi.
            deepgramLanguage,
            transcriptionProvider: transcription.provider || 'deepgram',
            scribeSeconds,
            transcriptConfidence: transcription.confidence ?? null,
            vocabularyTerms: vocabulary.terms,
            vocabularyConfusable: vocabulary.confusable,
            // The per-user half (PT-4648). `cacheState` says which path this dictation took —
            // `fresh` is the steady state, a persistent `cold`/`unavailable` means the rebuild
            // never lands and the personalization is silently doing nothing. `dynamic` is COUNTS
            // ONLY: these terms are contact names and must never be logged by name.
            vocabularyCacheState: userVocabulary.cacheState,
            vocabularyDynamicCount: userVocabulary.terms.length,
            vocabularyDynamic: vocabulary.dynamic,
        })

        return {
            text,
            transcript,
            goldCharged: goldCost,
            timings,
            ...(cleanupFailed ? { cleanupFailed: true } : {}),
        }
    }
)

module.exports = {
    processRambleSecondGen,
    calculateRambleGoldCost,
    normalizeTargetKind,
    clearRambleWarmCachesForTests,
    MAX_AUDIO_BASE64_LENGTH,
    TRANSCRIPTION_GOLD_PER_SECOND,
    RAMBLER_GOLD_SOURCE,
    VALID_TARGET_KINDS,
    WARM_CACHE_TTL_MS,
}
