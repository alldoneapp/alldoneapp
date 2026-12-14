'use strict'

// Storage links that outlived their bucket (AT-3231, EU migration 2026-12-08).
//
// The migration copied every object of the production default bucket `alldonealeph.appspot.com`
// into `alldoneprod-media-eu` (same paths, same `firebaseStorageDownloadTokens`) and deleted the
// old bucket. Links are stored as full download URLs in comment text, task descriptions, chat
// messages, note bodies (Yjs) and photo fields, so every link written before that day named a
// bucket that no longer exists and Firebase Storage answers it with a bare 404.
//
// Rewriting those strings in place would touch every collection and every Yjs note body. Instead
// each place that shows, opens or fetches a stored link resolves it here first: only the bucket
// segment changes, the path and the token stay exactly as stored. A link of any other bucket or
// host, and anything that is not a string, comes back unchanged.
//
// Dependency-free CommonJS on purpose: the web client imports this same file (like
// `functions/Artifacts/artifactModel.js`), so the mapping lives in one place.

const LEGACY_STORAGE_BUCKETS = Object.freeze({
    'alldonealeph.appspot.com': 'alldoneprod-media-eu',
})

// `https://firebasestorage.googleapis.com/v0/b/<bucket>/o/...` (Firebase download URL) and
// `https://storage.googleapis.com/<bucket>/...` (public GCS URL, e.g. contact photos).
const LEADING_URL_PATTERN =
    /^(\s*https:\/\/(?:firebasestorage\.googleapis\.com\/v0\/b\/|storage\.googleapis\.com\/))([^/?#\s]+)(?=[/?#]|$)/i

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const IN_TEXT_PATTERN = new RegExp(
    `(https:\\/\\/(?:firebasestorage\\.googleapis\\.com\\/v0\\/b\\/|storage\\.googleapis\\.com\\/))(${Object.keys(
        LEGACY_STORAGE_BUCKETS
    )
        .map(escapeRegExp)
        .join('|')})(?=[/?#])`,
    'gi'
)

function getCurrentBucketForLegacyBucket(bucketName) {
    if (typeof bucketName !== 'string') return null
    return LEGACY_STORAGE_BUCKETS[bucketName.toLowerCase()] || null
}

/** The link with a retired bucket replaced by the bucket its objects moved to; else unchanged. */
function resolveLegacyStorageUrl(value) {
    if (typeof value !== 'string') return value
    const match = LEADING_URL_PATTERN.exec(value)
    if (!match) return value
    const currentBucket = getCurrentBucketForLegacyBucket(match[2])
    if (!currentBucket) return value
    return match[1] + currentBucket + value.slice(match[0].length)
}

/** Every legacy link inside a longer text (comment tokens, note text), resolved in place. */
function resolveLegacyStorageUrlsInText(text) {
    if (typeof text !== 'string' || !text) return text
    return text.replace(IN_TEXT_PATTERN, (whole, prefix, bucket) => {
        const currentBucket = getCurrentBucketForLegacyBucket(bucket)
        return currentBucket ? prefix + currentBucket : whole
    })
}

module.exports = {
    LEGACY_STORAGE_BUCKETS,
    getCurrentBucketForLegacyBucket,
    resolveLegacyStorageUrl,
    resolveLegacyStorageUrlsInText,
}
