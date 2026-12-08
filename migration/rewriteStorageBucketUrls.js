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

async function getWithRetry(query, maxAttempts = 4) {
    let lastError
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await query.get()
        } catch (error) {
            lastError = error
            if (attempt < maxAttempts) {
                await new Promise(resolve => setTimeout(resolve, 1000 * attempt))
            }
        }
    }
    throw lastError
}

function processDoc(doc, rewriteString, { dryRun, writer, stats, samplePaths }) {
    stats.docsScanned++
    const { patch, changedFields } = computeDocPatch(doc.data(), rewriteString)
    if (changedFields > 0) {
        stats.docsChanged++
        stats.fieldsChanged += changedFields
        if (samplePaths.length < 30) samplePaths.push(doc.ref.path)
        if (!dryRun) {
            writer.update(doc.ref, patch)
        }
        return true
    }
    return false
}

async function scanPaginatedQuery(baseQuery, startAtArgs, rewriteString, ctx, pageSize = 1000, onPage = null) {
    let scanned = 0
    let changed = 0
    let pageQuery = startAtArgs ? baseQuery.startAt(...startAtArgs).limit(pageSize) : baseQuery.limit(pageSize)
    while (true) {
        const snap = await getWithRetry(pageQuery)
        if (snap.empty) break
        for (const doc of snap.docs) {
            scanned++
            if (processDoc(doc, rewriteString, ctx)) changed++
        }
        if (onPage) onPage(snap.size)
        if (snap.size < pageSize) break
        pageQuery = baseQuery.startAfter(snap.docs[snap.docs.length - 1]).limit(pageSize)
    }
    return { scanned, changed }
}

async function scanQueryStream(label, query, rewriteString, ctx, FieldPath) {
    const baseQuery = query.orderBy(FieldPath.documentId())
    const { scanned, changed } = await scanPaginatedQuery(baseQuery, null, rewriteString, ctx)
    if (scanned > 0 || changed > 0) {
        ctx.perCollection[label] = { scanned, changed }
        console.log(`  [${label}] scanned=${scanned} changed=${changed}`)
    }
}

async function scanCollectionGroupParallel(
    label,
    collectionGroup,
    rewriteString,
    ctx,
    FieldPath,
    desiredPartitions = 64,
    concurrency = 20
) {
    const partitions = []
    for await (const partition of collectionGroup.getPartitions(desiredPartitions)) {
        partitions.push(partition)
    }
    let idx = 0
    let totalScanned = 0
    let totalChanged = 0
    let nextLogAt = 50000

    async function worker() {
        while (idx < partitions.length) {
            const partition = partitions[idx++]
            let baseQuery = collectionGroup.orderBy(FieldPath.documentId())
            if (partition.endBefore) baseQuery = baseQuery.endBefore(...partition.endBefore)
            const { scanned, changed } = await scanPaginatedQuery(
                baseQuery,
                partition.startAt || null,
                rewriteString,
                ctx,
                1000,
                pageCount => {
                    totalScanned += pageCount
                    if (totalScanned >= nextLogAt) {
                        nextLogAt += 50000
                        console.log(
                            `  [${label}] ...scanned=${totalScanned} changed=${totalChanged} (partitions=${partitions.length})`
                        )
                    }
                }
            )
            totalChanged += changed
            void scanned
        }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, partitions.length || 1) }, worker))
    if (totalScanned > 0 || totalChanged > 0) {
        ctx.perCollection[label] = { scanned: totalScanned, changed: totalChanged }
        console.log(`  [${label}] scanned=${totalScanned} changed=${totalChanged} (partitions=${partitions.length})`)
    }
}

async function scanDynamicParentRoot(db, rootName, rewriteString, ctx, FieldPath) {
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
                const { scanned, changed } = await scanPaginatedQuery(
                    sub.orderBy(FieldPath.documentId()),
                    null,
                    rewriteString,
                    ctx
                )
                totalScanned += scanned
                totalChanged += changed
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

    const path = require('path')
    const functionsNodeModules = path.join(__dirname, '../functions/node_modules')
    const admin = require(require.resolve('firebase-admin', { paths: [functionsNodeModules] }))
    const { FieldPath } = require(require.resolve('firebase-admin/firestore', { paths: [functionsNodeModules] }))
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
        await scanQueryStream(`root:${rootName}`, db.collection(rootName), rewriteString, ctx, FieldPath)
    }
    for (const groupName of COLLECTION_GROUPS) {
        await scanCollectionGroupParallel(
            `group:${groupName}`,
            db.collectionGroup(groupName),
            rewriteString,
            ctx,
            FieldPath
        )
    }
    for (const rootName of DYNAMIC_PARENT_ROOTS) {
        await scanDynamicParentRoot(db, rootName, rewriteString, ctx, FieldPath)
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
