'use strict'

// Compact semantic embeddings for Typesense hybrid search on Notes, Wiki, Artifacts, Chats,
// Contacts and Goals (everything except `dev_tasks`). Kept completely independent of
// `Assistant/assistantHelper.js` so Firestore triggers stay outside the assistant deploy graph
// (see docs/claude/assistant-models-and-tools.md).
//
// RAM & cost budget:
// - Model: OpenAI `text-embedding-3-small` with Matryoshka `dimensions: 512` (2 KB per vector,
//   ~2.2 KB incl. HNSW overhead in Typesense RAM — ~15-25 MB total for the entire Notes + Wiki
//   corpus, avoiding any Typesense Cloud cluster upgrade and any in-cluster ONNX CPU/RAM load).
// - Every call is guaranteed no-throw and bounded by a short timeout: when `OPEN_AI_KEY` is unset
//   (emulators, unit tests) or OpenAI is transiently unavailable, callers silently keep pure lexical
//   search.

const OpenAI = require('openai')
const { getEnvFunctions } = require('../envFunctionsHelper')

const EMBEDDING_MODEL = 'text-embedding-3-small'
const EMBEDDING_DIMENSIONS = 512
const EMBEDDING_MAX_INPUT_CHARS = 6000
const EMBEDDING_BATCH_SIZE = 64
const DEFAULT_TIMEOUT_MS = 4000
const QUERY_CACHE_MAX_ENTRIES = 200
const QUERY_CACHE_TTL_MS = 5 * 60 * 1000

const HYBRID_COLLECTIONS = new Set([
    'dev_notes',
    'dev_wiki',
    'dev_artifacts',
    'dev_updates',
    'dev_contacts',
    'dev_goals',
])

const PLACEHOLDER_PATTERN = /^(your_.*_here|replace_.*|placeholder|example_.*|test_.*|dummy_.*)$/i

let cachedOpenAiClient = null
let cachedApiKey = ''
const queryEmbeddingCache = new Map()
const inFlightQueryEmbeddings = new Map()

function resolveOpenAiApiKey() {
    const key = String(getEnvFunctions()?.OPEN_AI_KEY || '').trim()
    if (!key || PLACEHOLDER_PATTERN.test(key)) return ''
    return key
}

function isEmbeddingConfigured() {
    return !!resolveOpenAiApiKey()
}

function getEmbeddingClient(createClient = null) {
    if (typeof createClient === 'function') return createClient()
    const apiKey = resolveOpenAiApiKey()
    if (!apiKey) return null
    if (!cachedOpenAiClient || cachedApiKey !== apiKey) {
        cachedOpenAiClient = new OpenAI({ apiKey })
        cachedApiKey = apiKey
    }
    return cachedOpenAiClient
}

function buildEmbeddingInput(parts = [], maxChars = EMBEDDING_MAX_INPUT_CHARS) {
    const list = Array.isArray(parts) ? parts : [parts]
    const joined = list
        .map(part => (typeof part === 'string' ? part : ''))
        .map(part => part.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n')
    return joined.length > maxChars ? joined.slice(0, maxChars) : joined
}

function buildDocumentEmbeddingText(collectionName, doc = {}) {
    if (collectionName === 'dev_notes') {
        return buildEmbeddingInput([doc.title, doc.content])
    }
    if (collectionName === 'dev_wiki') {
        return buildEmbeddingInput([doc.title, doc.summary, doc.content])
    }
    if (collectionName === 'dev_artifacts') {
        return buildEmbeddingInput([doc.title, doc.description, doc.content])
    }
    if (collectionName === 'dev_updates') {
        return buildEmbeddingInput([doc.cleanName, doc.cleanComments || doc.cleanLastComment])
    }
    if (collectionName === 'dev_contacts') {
        return buildEmbeddingInput([doc.displayName, doc.role, doc.company, doc.cleanDescription])
    }
    if (collectionName === 'dev_goals') {
        return buildEmbeddingInput([doc.name, doc.description])
    }
    return ''
}

function isValidEmbeddingVector(vector) {
    return (
        Array.isArray(vector) &&
        vector.length === EMBEDDING_DIMENSIONS &&
        vector.every(value => typeof value === 'number' && Number.isFinite(value))
    )
}

function getCachedQueryEmbedding(key, now = Date.now()) {
    const entry = queryEmbeddingCache.get(key)
    if (!entry) return null
    if (entry.expiresAt <= now) {
        queryEmbeddingCache.delete(key)
        return null
    }
    // Refresh LRU order.
    queryEmbeddingCache.delete(key)
    queryEmbeddingCache.set(key, entry)
    return entry.vector
}

function setCachedQueryEmbedding(key, vector, now = Date.now()) {
    queryEmbeddingCache.delete(key)
    if (queryEmbeddingCache.size >= QUERY_CACHE_MAX_ENTRIES) {
        const oldestKey = queryEmbeddingCache.keys().next().value
        if (oldestKey !== undefined) queryEmbeddingCache.delete(oldestKey)
    }
    queryEmbeddingCache.set(key, { vector, expiresAt: now + QUERY_CACHE_TTL_MS })
}

async function generateSearchEmbedding(
    text,
    { cacheQuery = false, timeoutMs = DEFAULT_TIMEOUT_MS, createClient } = {}
) {
    const input = buildEmbeddingInput([text])
    if (!input) return null

    const cacheKey = cacheQuery ? input.toLowerCase() : ''
    if (cacheQuery) {
        const cached = getCachedQueryEmbedding(cacheKey)
        if (cached) return cached
        const inFlight = inFlightQueryEmbeddings.get(cacheKey)
        if (inFlight) return inFlight
    }

    const client = getEmbeddingClient(createClient)
    if (!client) return null

    const run = (async () => {
        try {
            const response = await client.embeddings.create(
                {
                    model: EMBEDDING_MODEL,
                    input,
                    dimensions: EMBEDDING_DIMENSIONS,
                },
                { timeout: timeoutMs }
            )
            const vector = response?.data?.[0]?.embedding
            if (!isValidEmbeddingVector(vector)) return null
            if (cacheQuery) setCachedQueryEmbedding(cacheKey, vector)
            return vector
        } catch (error) {
            console.warn('[searchEmbeddings] Embedding generation failed; continuing without vector:', error?.message)
            return null
        } finally {
            if (cacheQuery) inFlightQueryEmbeddings.delete(cacheKey)
        }
    })()

    if (cacheQuery) inFlightQueryEmbeddings.set(cacheKey, run)
    return run
}

async function generateSearchEmbeddingsBatch(texts = [], { timeoutMs = 15000, createClient } = {}) {
    if (!Array.isArray(texts) || texts.length === 0) return []
    const normalized = texts.map(text => buildEmbeddingInput([text]))
    const results = new Array(texts.length).fill(null)
    const client = getEmbeddingClient(createClient)
    if (!client) return results

    const indexedInputs = []
    normalized.forEach((input, index) => {
        if (input) indexedInputs.push({ index, input })
    })
    if (indexedInputs.length === 0) return results

    for (let start = 0; start < indexedInputs.length; start += EMBEDDING_BATCH_SIZE) {
        const chunk = indexedInputs.slice(start, start + EMBEDDING_BATCH_SIZE)
        try {
            const response = await client.embeddings.create(
                {
                    model: EMBEDDING_MODEL,
                    input: chunk.map(item => item.input),
                    dimensions: EMBEDDING_DIMENSIONS,
                },
                { timeout: timeoutMs }
            )
            const data = Array.isArray(response?.data) ? response.data : []
            data.forEach(item => {
                const target = chunk[item?.index]
                if (target && isValidEmbeddingVector(item.embedding)) {
                    results[target.index] = item.embedding
                }
            })
        } catch (error) {
            console.warn(
                '[searchEmbeddings] Batch embedding failed; continuing without vectors for chunk:',
                error?.message
            )
        }
    }
    return results
}

function __resetEmbeddingCachesForTests() {
    cachedOpenAiClient = null
    cachedApiKey = ''
    queryEmbeddingCache.clear()
    inFlightQueryEmbeddings.clear()
}

module.exports = {
    EMBEDDING_MODEL,
    EMBEDDING_DIMENSIONS,
    EMBEDDING_MAX_INPUT_CHARS,
    EMBEDDING_BATCH_SIZE,
    HYBRID_COLLECTIONS,
    isEmbeddingConfigured,
    buildEmbeddingInput,
    buildDocumentEmbeddingText,
    isValidEmbeddingVector,
    generateSearchEmbedding,
    generateSearchEmbeddingsBatch,
    __resetEmbeddingCachesForTests,
}
