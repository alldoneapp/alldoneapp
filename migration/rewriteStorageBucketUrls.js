#!/usr/bin/env node

// Rewrites stored Cloud Storage URLs (firebasestorage.googleapis.com, storage.googleapis.com, gs://)
// and explicit bucket-name fields across all Firestore documents & subcollections when moving a
// project's default Storage bucket to a new EU bucket (e.g. alldonestaging.appspot.com ->
// alldonestaging-media-eu).
//
// Usage:
//   node migration/rewriteStorageBucketUrls.js --project=<projectId> --from-bucket=<old> --to-bucket=<new>            (dry run)
//   node migration/rewriteStorageBucketUrls.js --project=<projectId> --from-bucket=<old> --to-bucket=<new> --execute  (apply)

const BUCKET_FIELD_NAMES = new Set(['storageBucket', 'bucket', 'bucketName'])

function getArgument(name) {
    const prefix = `--${name}=`
    const argument = process.argv.find(value => value.startsWith(prefix))
    return argument ? argument.slice(prefix.length) : null
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildUrlRewriter(fromBucket, toBucket) {
    const escaped = escapeRegExp(fromBucket)
    const patterns = [
        {
            regex: new RegExp(`(https://firebasestorage\\.googleapis\\.com/v0/b/)${escaped}(/o/)`, 'g'),
            replacement: `$1${toBucket}$2`,
        },
        {
            regex: new RegExp(`(https://storage\\.googleapis\\.com/)${escaped}(/)`, 'g'),
            replacement: `$1${toBucket}$2`,
        },
        {
            regex: new RegExp(`(gs://)${escaped}(/)`, 'g'),
            replacement: `$1${toBucket}$2`,
        },
    ]

    return (str, fieldName = '') => {
        if (typeof str !== 'string') return { changed: false, value: str }
        if (BUCKET_FIELD_NAMES.has(fieldName) && str === fromBucket) {
            return { changed: true, value: toBucket }
        }
        if (!str.includes(fromBucket)) return { changed: false, value: str }

        let next = str
        for (const { regex, replacement } of patterns) {
            next = next.replace(regex, replacement)
        }
        return { changed: next !== str, value: next }
    }
}

function isPlainObject(value) {
    if (!value || typeof value !== 'object') return false
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

function rewriteValue(value, rewriteString, fieldName = '') {
    if (typeof value === 'string') {
        return rewriteString(value, fieldName)
    }
    if (Array.isArray(value)) {
        let changed = false
        const next = value.map(item => {
            const res = rewriteValue(item, rewriteString, '')
            if (res.changed) changed = true
            return res.value
        })
        return { changed, value: changed ? next : value }
    }
    if (isPlainObject(value)) {
        let changed = false
        const next = {}
        for (const [key, entry] of Object.entries(value)) {
            const res = rewriteValue(entry, rewriteString, key)
            if (res.changed) changed = true
            next[key] = res.value
        }
        return { changed, value: changed ? next : value }
    }
    return { changed: false, value }
}

function computeDocPatch(docData, rewriteString) {
    const patch = {}
    let changedFields = 0
    for (const [key, value] of Object.entries(docData || {})) {
        const res = rewriteValue(value, rewriteString, key)
        if (res.changed) {
            patch[key] = res.value
            changedFields++
        }
    }
    return { patch, changedFields }
}

const ROOT_COLLECTIONS = [
    'users',
    'projects',
    'subscriptions',
    'subscriptionsPaidByOtherUser',
    'payments',
    'browserRuns',
    'browserSessions',
    'browserApprovals',
    'emailNotifications',
    'pushNotifications',
    'mcpAppViews',
    'workflowAiRuns',
    'assistantSkillImports',
    'assistantSkillImportJobs',
    'vmSessions',
    'info',
    'stickyNotesData',
]

const COLLECTION_GROUPS = [
    'tasks',
    'notes',
    'artifacts',
    'versions',
    'history',
    'chats',
    'comments',
    'contacts',
    'items',
    'projectOkrs',
    'preConfigTasks',
    'all',
    'followed',
    'feeds',
    'pages',
    'revisions',
    'documents',
    'invitations',
    'milestonesItems',
    'workstreams',
    'private',
]

// Root collections whose direct children are phantom parents (projectId) with dynamic subcollection
// names (e.g. date keys or userIds or objectTypes) that cannot be targeted by a fixed collectionGroup.
const DYNAMIC_PARENT_ROOTS = ['projectsFeeds', 'invoiceData', 'feedsObjectsLastStates', 'oldFeeds']

async function scanQueryStream(label, query, rewriteString, { dryRun, writer, stats, samplePaths, perCollection }) {
    let scanned = 0
    let changed = 0
    for await (const doc of query.stream()) {
        scanned++
        stats.docsScanned++
        const { patch, changedFields } = computeDocPatch(doc.data(), rewriteString)
        if (changedFields > 0) {
            changed++
            stats.docsChanged++
            stats.fieldsChanged += changedFields
            if (samplePaths.length < 30) samplePaths.push(doc.ref.path)
            if (!dryRun) {
                writer.update(doc.ref, patch)
            }
        }
    }
    if (scanned > 0 || changed > 0) {
        perCollection[label] = { scanned, changed }
        console.log(`  [${label}] scanned=${scanned} changed=${changed}`)
    }
}

async function scanDynamicParentRoot(db, rootName, rewriteString, ctx) {
    const parents = await db.collection(rootName).listDocuments()
    const concurrency = 20
    let idx = 0
    let totalScanned = 0
    let totalChanged = 0

    async function worker() {
        while (idx < parents.length) {
            const parent = parents[idx++]
            const subcols = await parent.listCollections()
            for (const sub of subcols) {
                for await (const doc of sub.stream()) {
                    totalScanned++
                    ctx.stats.docsScanned++
                    const { patch, changedFields } = computeDocPatch(doc.data(), rewriteString)
                    if (changedFields > 0) {
                        totalChanged++
                        ctx.stats.docsChanged++
                        ctx.stats.fieldsChanged += changedFields
                        if (ctx.samplePaths.length < 30) ctx.samplePaths.push(doc.ref.path)
                        if (!ctx.dryRun) {
                            ctx.writer.update(doc.ref, patch)
                        }
                    }
                }
            }
        }
    }

    console.log(`  [dynamic:${rootName}] scanning ${parents.length} parents...`)
    await Promise.all(Array.from({ length: Math.min(concurrency, parents.length || 1) }, worker))
    if (totalScanned > 0 || totalChanged > 0) {
        ctx.perCollection[`dynamic:${rootName}`] = { scanned: totalScanned, changed: totalChanged }
        console.log(`  [dynamic:${rootName}] scanned=${totalScanned} changed=${totalChanged}`)
    }
}

async function main() {
    const projectId = getArgument('project')
    const fromBucket = getArgument('from-bucket')
    const toBucket = getArgument('to-bucket')
    const dryRun = !process.argv.includes('--execute')

    if (!projectId || !fromBucket || !toBucket) {
        console.error(
            'Usage: node migration/rewriteStorageBucketUrls.js --project=<id> --from-bucket=<old> --to-bucket=<new> [--execute]'
        )
        process.exit(1)
    }

    const admin = require('../functions/node_modules/firebase-admin')
    admin.initializeApp({ projectId })
    const db = admin.firestore()
    const rewriteString = buildUrlRewriter(fromBucket, toBucket)
    const writer = dryRun ? null : db.bulkWriter()
    if (writer) {
        writer.onWriteError(error => {
            if (error.failedAttempts < 3) return true
            console.error('[rewriteStorageBucketUrls] write failed:', error.documentRef.path, error.message)
            return false
        })
    }

    const stats = { docsScanned: 0, docsChanged: 0, fieldsChanged: 0 }
    const samplePaths = []
    const perCollection = {}
    const ctx = { dryRun, writer, stats, samplePaths, perCollection }

    console.log(`${dryRun ? 'DRY RUN' : 'EXECUTE'}: ${projectId} (${fromBucket} -> ${toBucket})`)

    for (const rootName of ROOT_COLLECTIONS) {
        await scanQueryStream(`root:${rootName}`, db.collection(rootName), rewriteString, ctx)
    }
    for (const groupName of COLLECTION_GROUPS) {
        await scanQueryStream(`group:${groupName}`, db.collectionGroup(groupName), rewriteString, ctx)
    }
    for (const rootName of DYNAMIC_PARENT_ROOTS) {
        await scanDynamicParentRoot(db, rootName, rewriteString, ctx)
    }

    if (writer) await writer.close()

    console.log(JSON.stringify({ ...stats, perCollection, samplePaths }, null, 2))
    if (dryRun) console.log('Dry run complete. Pass --execute to apply changes.')
}

if (require.main === module) {
    main().catch(error => {
        console.error(error)
        process.exit(1)
    })
}

module.exports = {
    buildUrlRewriter,
    rewriteValue,
    computeDocPatch,
}
