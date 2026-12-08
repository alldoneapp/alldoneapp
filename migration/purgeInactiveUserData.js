#!/usr/bin/env node

// One-time inactivity data purge: deletes workspace data (projects, subcollections, notes/media
// storage, and user workspace docs) for users inactive >= N days (default 365), while KEEPING:
//   - all real Firebase Auth accounts & Brevo contacts (so they can still receive emails and get
//     a fresh workspace automatically if they ever sign in again),
//   - all active users, Premium/subscribed users, and the administrator,
//   - all projects with >= 1 active/protected member and all template projects,
//   - all GoBD billing/invoice data (`Invoice/`, `invoiceData`, `subscriptions`, `payments`).
//
// Also purges stale anonymous Firebase Auth accounts (> N days inactive) when `--purge-anon-auth`
// is passed.
//
// Usage:
//   node migration/purgeInactiveUserData.js --project=alldonestaging                         (dry run)
//   node migration/purgeInactiveUserData.js --project=alldonestaging --execute --purge-anon-auth
//
// Optional flags:
//   --inactive-days=365
//   --notes-bucket=<bucket>    (auto-detected: notescontentprod / notescontentdev)
//   --media-bucket=<bucket>    (auto-detected: alldonealeph-media-eu / alldonestaging-media-eu)
//   --skip-typesense           (skip per-project Typesense deletes when doing a full reindex later)
//   --no-tombstones            (omit deletedProjects tombstones)
//   --concurrency=10

const path = require('path')
const functionsNodeModules = path.join(__dirname, '../functions/node_modules')
const admin = require(require.resolve('firebase-admin', { paths: [functionsNodeModules] }))
const { FieldValue } = require(require.resolve('firebase-admin/firestore', { paths: [functionsNodeModules] }))
const {
    INACTIVITY_PURGE_DAYS,
    classifyInactiveUsersAndProjects,
    purgeProjectDataWithoutInvoices,
    purgeUserWorkspaceData,
} = require('../functions/Users/inactiveUserDataCleanup')

function getArg(name) {
    const prefix = `--${name}=`
    const found = process.argv.find(arg => arg.startsWith(prefix))
    return found ? found.slice(prefix.length) : null
}

async function listAllAuthUsers(auth) {
    const map = new Map()
    let nextPageToken
    do {
        const res = await auth.listUsers(1000, nextPageToken)
        for (const u of res.users) map.set(u.uid, u)
        nextPageToken = res.pageToken
    } while (nextPageToken)
    return map
}

async function getActiveSubscriberIds(db) {
    const active = new Set()
    const [subsSnap, paidByOtherSnap] = await Promise.all([
        db.collection('subscriptions').get(),
        db.collection('subscriptionsPaidByOtherUser').get(),
    ])
    for (const doc of subsSnap.docs) {
        const d = doc.data() || {}
        const status = String(d.status || '').toLowerCase()
        if (status === 'active' || status === 'trialing' || status === 'past_due') {
            active.add(doc.id)
            ;(d.activePaidUsersIds || []).forEach(uid => uid && active.add(uid))
            ;(d.paidUsersIds || []).forEach(uid => uid && active.add(uid))
        }
    }
    for (const doc of paidByOtherSnap.docs) {
        const d = doc.data() || {}
        if (d.userPayingId && active.has(d.userPayingId)) active.add(doc.id)
    }
    return active
}

async function runPool(items, concurrency, workerFn) {
    let idx = 0
    let done = 0
    let errors = 0
    async function worker() {
        while (idx < items.length) {
            const item = items[idx++]
            try {
                await workerFn(item)
                done++
            } catch (error) {
                errors++
                console.error('  ERROR:', typeof item === 'string' ? item : item.uid, error.message)
            }
            if ((done + errors) % 100 === 0 || done + errors === items.length) {
                console.log(`  progress: ${done + errors}/${items.length} (ok=${done}, errors=${errors})`)
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length || 1) }, worker))
    return { done, errors }
}

async function main() {
    const projectId = getArg('project')
    if (!projectId) {
        console.error('Missing --project=<gcp-project-id>')
        process.exit(1)
    }

    const execute = process.argv.includes('--execute')
    const purgeAnonAuth = process.argv.includes('--purge-anon-auth')
    const skipTypesense = process.argv.includes('--skip-typesense')
    const writeTombstone = !process.argv.includes('--no-tombstones')
    const inactiveDays = Number(getArg('inactive-days') || INACTIVITY_PURGE_DAYS)
    const concurrency = Number(getArg('concurrency') || 10)
    const notesBucketName =
        getArg('notes-bucket') || (projectId === 'alldonealeph' ? 'notescontentprod' : 'notescontentdev')
    const mediaBucketName =
        getArg('media-bucket') || (projectId === 'alldonealeph' ? 'alldoneprod-media-eu' : 'alldonestaging-media-eu')

    admin.initializeApp({ projectId })
    const db = admin.firestore()
    const auth = admin.auth()
    const storage = admin.storage()

    console.log(
        `${execute ? 'EXECUTE' : 'DRY RUN'} | project=${projectId} | inactiveDays=${inactiveDays} | notesBucket=${notesBucketName} | mediaBucket=${mediaBucketName} | purgeAnonAuth=${purgeAnonAuth} | skipTypesense=${skipTypesense}`
    )

    const [usersSnap, projectsSnap, authUsersById, activeSubscriberIds, adminRoleDoc] = await Promise.all([
        db
            .collection('users')
            .select(
                'lastLogin',
                'lastEditionDate',
                'email',
                'displayName',
                'language',
                'premium',
                'projectIds',
                'archivedProjectIds',
                'guideProjectIds',
                'templateProjectIds',
                'defaultProjectId'
            )
            .get(),
        db.collection('projects').select('userIds', 'isTemplate', 'parentTemplateId', 'templateCreatorId').get(),
        listAllAuthUsers(auth),
        getActiveSubscriberIds(db),
        db
            .doc('roles/administrator')
            .get()
            .catch(() => null),
    ])

    const administratorId =
        adminRoleDoc?.exists && typeof adminRoleDoc.data()?.userId === 'string' ? adminRoleDoc.data().userId : ''

    const users = usersSnap.docs.map(doc => ({ uid: doc.id, ...(doc.data() || {}) }))
    const projects = projectsSnap.docs.map(doc => ({ id: doc.id, ...(doc.data() || {}) }))

    const plan = classifyInactiveUsersAndProjects({
        users,
        authUsersById,
        projects,
        administratorId,
        activeSubscriberIds,
        now: Date.now(),
        purgeDays: inactiveDays,
        requireWarning: false,
    })

    const fullResetUsers = plan.usersToPurge.filter(u => u.mode === 'full_reset')
    const pruneOnlyUsers = plan.usersToPurge.filter(u => u.mode === 'prune_inactive_projects_only')

    console.log(
        JSON.stringify(
            {
                totalUsers: users.length,
                totalAuthUsers: authUsersById.size,
                totalProjects: projects.length,
                keptProjects: plan.keptProjectIds.size,
                projectsToDelete: plan.readyToDeleteProjectIds.length,
                usersFullWorkspaceReset: fullResetUsers.length,
                usersPruneInactiveProjectsOnly: pruneOnlyUsers.length,
                staleAnonAuthToDelete: plan.staleAnonAuthUids.length,
                realAuthAccountsPreserved: authUsersById.size - plan.staleAnonAuthUids.length,
                activeSubscriberIdsProtected: activeSubscriberIds.size,
                administratorIdProtected: administratorId || null,
            },
            null,
            2
        )
    )

    if (!execute) {
        console.log('Dry run complete. Re-run with --execute to apply.')
        return
    }

    const projectMap = new Map(projects.map(p => [p.id, p]))
    console.log(`\n1/3 Purging ${plan.readyToDeleteProjectIds.length} inactive projects...`)
    const projRes = await runPool(plan.readyToDeleteProjectIds, concurrency, projectIdToDelete => {
        const proj = projectMap.get(projectIdToDelete) || {}
        return purgeProjectDataWithoutInvoices({
            db,
            FieldValue,
            storage,
            notesBucketName,
            mediaBucketName,
            projectId: projectIdToDelete,
            parentTemplateId: proj.parentTemplateId || null,
            administratorId,
            templateCreatorId: proj.templateCreatorId || '',
            writeTombstone,
            removeSearchRecords: !skipTypesense,
        })
    })

    console.log(`\n2/3 Purging workspace data for ${plan.usersToPurge.length} inactive users (keeping Auth)...`)
    const deletedSet = new Set(plan.readyToDeleteProjectIds)
    const userRes = await runPool(plan.usersToPurge, concurrency, userItem =>
        purgeUserWorkspaceData({
            db,
            FieldValue,
            userId: userItem.uid,
            mode: userItem.mode,
            deletedProjectIds: userItem.deletableProjectIds.filter(pid => deletedSet.has(pid)),
            detachFromKeptGuideProjectIds: userItem.detachFromKeptGuideProjectIds || [],
            removeSearchRecords: !skipTypesense,
        })
    )

    let anonDeleted = 0
    let anonErrors = 0
    if (purgeAnonAuth && plan.staleAnonAuthUids.length > 0) {
        console.log(`\n3/3 Deleting ${plan.staleAnonAuthUids.length} stale anonymous Auth accounts...`)
        for (let i = 0; i < plan.staleAnonAuthUids.length; i += 1000) {
            const chunk = plan.staleAnonAuthUids.slice(i, i + 1000)
            const res = await auth.deleteUsers(chunk)
            anonDeleted += res.successCount || 0
            anonErrors += res.failureCount || 0
            console.log(
                `  anon auth progress: ${Math.min(i + 1000, plan.staleAnonAuthUids.length)}/${plan.staleAnonAuthUids.length}`
            )
        }
    }

    console.log('\n=== PURGE COMPLETE ===')
    console.log(JSON.stringify({ projects: projRes, users: userRes, anonAuth: { anonDeleted, anonErrors } }, null, 2))
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
