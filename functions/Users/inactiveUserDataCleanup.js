'use strict'

const DAY_MS = 24 * 60 * 60 * 1000
const INACTIVITY_PURGE_DAYS = 365
const INACTIVITY_WARNING_LEAD_DAYS = 30
const INACTIVITY_WARNING_DAYS = INACTIVITY_PURGE_DAYS - INACTIVITY_WARNING_LEAD_DAYS

const DEFAULT_MAX_WARNINGS_PER_RUN = 100
const DEFAULT_MAX_PURGES_PER_RUN = 50
const DEFAULT_MAX_ANON_AUTH_DELETES_PER_RUN = 500
const PROTECTED_SYSTEM_PROJECT_IDS = new Set(['globalProject'])

// Mirrors onDeleteProjectFunctions.js EXCEPT `invoiceData`, which is intentionally retained for
// statutory GoBD / tax invoice retention even after a user's workspace data is purged.
const PROJECT_DATA_ROOTS_EXCLUDING_INVOICES = [
    'artifactItems',
    'assistantTasks',
    'assistants',
    'chatComments',
    'chatNotifications',
    'chatObjects',
    'events',
    'feedsCount',
    'feedsObjectsLastStates',
    'feedsStore',
    'followers',
    'goals',
    'goalsMilestones',
    'items',
    'noteItems',
    'noteItemsDailyVersions',
    'noteItemsVersions',
    'projectsContacts',
    'projectsFeeds',
    'projectsInnerFeeds',
    'projectsInvitation',
    'projectsWorkstreams',
    'skills',
    'skillsDefaultPrivacy',
    'statistics',
    'tagsColors',
    'usersFollowing',
    'artifactUploadIndex',
    'assistantSkillImports',
    'assistantSkills',
    'chatFollowers',
    'firestoreAccessProjectionJobs',
    'knowledgeBases',
    'notesCollab',
    'okrs',
    'oldFeeds',
    'projectHappiness',
    'vmGoldens',
    'workstreams',
]

// User-keyed roots removed on full workspace reset. Billing/invoice collections
// (`subscriptions`, `subscriptionsPaidByOtherUser`, `payments`, `invoiceNumbers`) are kept.
const USER_PRIVATE_DOC_ROOTS = [
    'userSecrets',
    'assistantProfiles',
    'notifications',
    'karmaPoints',
    'xpPoints',
    'userForceReloads',
    'phoneCallCodes',
    'phoneCallPins',
]

const USER_PROJECT_ARRAY_FIELDS = [
    'projectIds',
    'archivedProjectIds',
    'templateProjectIds',
    'guideProjectIds',
    'copyProjectIds',
    'invitedProjectIds',
]

const USER_PROJECT_MAP_FIELDS = [
    'workflow',
    'workstreams',
    'lastVisitBoard',
    'lastVisitBoardInGoals',
    'quotaWarnings',
    'statisticsSelectedUsersIds',
    'apisConnected',
    'noteIdsByProject',
    'unlockedKeysByGuides',
    'commentsData',
    'lastAssistantCommentData',
]

function toMillis(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (value && typeof value.toMillis === 'function') return value.toMillis()
    if (typeof value === 'string' && value.trim()) {
        const parsed = Date.parse(value)
        return Number.isFinite(parsed) ? parsed : 0
    }
    return 0
}

function resolveLastActiveMs(userData = {}, authUser = null) {
    const fsLogin = toMillis(userData.lastLogin)
    const fsEdition = toMillis(userData.lastEditionDate)
    const authSignIn = toMillis(authUser?.metadata?.lastSignInTime)
    const authRefresh = toMillis(authUser?.metadata?.lastRefreshTime)
    return Math.max(fsLogin, fsEdition, authSignIn, authRefresh, 0)
}

function isAnonymousAuthUser(authUser) {
    if (!authUser) return false
    const hasEmail = typeof authUser.email === 'string' && authUser.email.trim().length > 0
    const hasProviders = Array.isArray(authUser.providerData) && authUser.providerData.length > 0
    return !hasEmail && !hasProviders
}

function isProtectedFromInactivityCleanup(userId, userData = {}, { administratorId = '', activeSubscriberIds } = {}) {
    if (!userId) return true
    if (administratorId && userId === administratorId) return true
    if (userData?.premium?.status === 'premium') return true
    if (activeSubscriberIds && activeSubscriberIds.has(userId)) return true
    return false
}

function resolveEmailLanguage(language) {
    const normalized = String(language || '')
        .trim()
        .toLowerCase()
    if (normalized.startsWith('de') || normalized.includes('german')) return 'de'
    if (normalized.startsWith('es') || normalized.includes('span')) return 'es'
    return 'en'
}

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

function formatDateForLanguage(timestampMs, lang) {
    const locale = lang === 'de' ? 'de-DE' : lang === 'es' ? 'es-ES' : 'en-US'
    return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(timestampMs))
}

function buildInactivityWarningEmail({
    displayName = '',
    language = 'en',
    appUrl = 'https://my.alldone.app/',
    purgeDateMs,
}) {
    const lang = resolveEmailLanguage(language)
    const safeName = escapeHtml(displayName.trim())
    const cleanUrl = String(appUrl || 'https://my.alldone.app/').replace(/\/+$/, '')
    const formattedDate = formatDateForLanguage(purgeDateMs, lang)

    const copy = {
        en: {
            subject: 'Alldone.app – Your workspace data will be deleted in 30 days due to inactivity',
            greeting: safeName ? `Hi ${safeName},` : 'Hi,',
            intro: 'You haven’t signed in to Alldone for almost a year. To keep your data lean and privacy-friendly, we automatically remove workspace data (projects, tasks, notes, chats, and attachments) after 12 months of inactivity.',
            scheduled: `Scheduled deletion date: <strong>${formattedDate}</strong> (in 30 days).`,
            keep: 'Want to keep your data? Simply sign in to Alldone before that date — your workspace will remain untouched.',
            accountNote:
                'Even if your old workspace data is deleted, your Alldone account stays active and you can sign in anytime later to start with a fresh workspace.',
            cta: 'Sign in to keep my data',
            footer: 'You received this service notice because you have an Alldone.app account.',
        },
        de: {
            subject: 'Alldone.app – Deine Workspace-Daten werden in 30 Tagen wegen Inaktivität gelöscht',
            greeting: safeName ? `Hallo ${safeName},` : 'Hallo,',
            intro: 'du hast dich seit fast einem Jahr nicht mehr bei Alldone angemeldet. Aus Datenschutzgründen löschen wir inaktive Workspace-Daten (Projekte, Aufgaben, Notizen, Chats und Anhänge) automatisch nach 12 Monaten Inaktivität.',
            scheduled: `Geplantes Löschdatum: <strong>${formattedDate}</strong> (in 30 Tagen).`,
            keep: 'Du möchtest deine Daten behalten? Melde dich einfach vor diesem Datum kurz bei Alldone an — dann bleibt alles unverändert erhalten.',
            accountNote:
                'Auch nach der Datenlöschung bleibt dein Alldone-Konto bestehen: Du kannst dich jederzeit später wieder anmelden und mit einem frischen Workspace starten.',
            cta: 'Anmelden & Daten behalten',
            footer: 'Du erhältst diese Systembenachrichtigung, weil du ein Alldone.app-Konto besitzt.',
        },
        es: {
            subject: 'Alldone.app – Tus datos del espacio de trabajo se eliminarán en 30 días por inactividad',
            greeting: safeName ? `Hola ${safeName},` : 'Hola,',
            intro: 'Hace casi un año que no inicias sesión en Alldone. Por motivos de privacidad, eliminamos automáticamente los datos de espacios inactivos (proyectos, tareas, notas, chats y archivos adjuntos) tras 12 meses de inactividad.',
            scheduled: `Fecha prevista de eliminación: <strong>${formattedDate}</strong> (en 30 días).`,
            keep: '¿Quieres conservar tus datos? Solo tienes que iniciar sesión en Alldone antes de esa fecha y tu espacio permanecerá intacto.',
            accountNote:
                'Aunque se eliminen los datos antiguos, tu cuenta de Alldone seguirá activa y podrás iniciar sesión más adelante con un espacio nuevo.',
            cta: 'Iniciar sesión y conservar datos',
            footer: 'Recibes este aviso de servicio porque tienes una cuenta en Alldone.app.',
        },
    }[lang]

    const htmlContent = `<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#f5f7fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:10px;padding:32px;border:1px solid #e5e7eb;">
    <h2 style="margin:0 0 16px;font-size:20px;color:#0d55cf;">Alldone.app</h2>
    <p style="margin:0 0 14px;line-height:1.6;">${copy.greeting}</p>
    <p style="margin:0 0 14px;line-height:1.6;">${copy.intro}</p>
    <p style="margin:0 0 14px;line-height:1.6;">${copy.scheduled}</p>
    <p style="margin:0 0 22px;line-height:1.6;">${copy.keep}</p>
    <p style="margin:0 0 24px;">
      <a href="${cleanUrl}" style="display:inline-block;background:#0d55cf;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:600;">${copy.cta}</a>
    </p>
    <p style="margin:0 0 20px;font-size:13px;color:#4b5563;line-height:1.5;">${copy.accountNote}</p>
    <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;" />
    <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.5;">
      ${copy.footer}<br />
      <a href="https://alldone.app/impressum" style="color:#6b7280;">Impressum</a>
    </p>
  </div>
</body>
</html>`

    return {
        language: lang,
        subject: copy.subject,
        htmlContent,
    }
}

async function sendInactivityWarningEmail({ email, displayName, language, appUrl, purgeDateMs }) {
    const cleanEmail = String(email || '').trim()
    if (!cleanEmail || cleanEmail === 'alldoneapp@exdream.com') return { sent: false, reason: 'skipped_email' }

    const { getEnvFunctions } = require('../envFunctionsHelper')
    const { SIB_API_KEY } = getEnvFunctions()
    if (!SIB_API_KEY) {
        console.warn('[inactiveUserDataCleanup] SIB_API_KEY missing, skipping warning email', { email: cleanEmail })
        return { sent: false, reason: 'missing_api_key' }
    }

    const SibApiV3Sdk = require('sib-api-v3-sdk')
    const defaultClient = SibApiV3Sdk.ApiClient.instance
    defaultClient.authentications['api-key'].apiKey = SIB_API_KEY
    const api = new SibApiV3Sdk.TransactionalEmailsApi()

    const {
        subject,
        htmlContent,
        language: resolvedLang,
    } = buildInactivityWarningEmail({
        displayName,
        language,
        appUrl,
        purgeDateMs,
    })

    await api.sendTransacEmail({
        sender: { email: 'noreply@alldone.app', name: 'Alldone.app' },
        to: [{ email: cleanEmail }],
        subject,
        htmlContent,
        headers: { Connection: 'keep-alive' },
    })

    return { sent: true, language: resolvedLang }
}

/**
 * Pure classification of users, projects, and anonymous Auth accounts.
 *
 * - A project is KEPT if `isTemplate === true` OR at least one member in `userIds` is active
 *   within `purgeDays` (or is protected: admin / active subscriber).
 * - A project is DELETABLE if it is NOT a template and has zero active/protected members.
 * - For ongoing scheduled cleanup (`requireWarning: true`):
 *   - Users inactive >= `purgeDays - warningLeadDays` without a current warning get warned.
 *   - Users who logged in after a warning get their warning flags cleared.
 *   - Users are purged ONLY if inactive >= `purgeDays` AND a warning was sent >= `warningLeadDays`
 *     ago AND they did not log in after the warning.
 * - For one-time cleanup (`requireWarning: false`):
 *   - Users inactive >= `purgeDays` (and not protected) are directly eligible for purge.
 */
function classifyInactiveUsersAndProjects({
    users = [],
    authUsersById = new Map(),
    projects = [],
    administratorId = '',
    activeSubscriberIds = new Set(),
    now = Date.now(),
    purgeDays = INACTIVITY_PURGE_DAYS,
    warningLeadDays = INACTIVITY_WARNING_LEAD_DAYS,
    requireWarning = true,
}) {
    const purgeCutoffMs = now - purgeDays * DAY_MS
    const warningDays = Math.max(1, purgeDays - warningLeadDays)
    const warningCutoffMs = now - warningDays * DAY_MS
    const warningLeadMs = warningLeadDays * DAY_MS

    const userById = new Map()
    const activeOrProtectedUserIds = new Set()
    const recentlyActiveOrProtectedForWarnIds = new Set()

    for (const user of users) {
        const uid = user.uid || user.id
        if (!uid) continue
        const authUser = authUsersById.get(uid) || null
        const lastActiveMs = resolveLastActiveMs(user, authUser)
        const protectedUser = isProtectedFromInactivityCleanup(uid, user, { administratorId, activeSubscriberIds })
        const isActiveForPurge = lastActiveMs >= purgeCutoffMs
        const isActiveForWarn = lastActiveMs >= warningCutoffMs
        if (protectedUser || isActiveForPurge) {
            activeOrProtectedUserIds.add(uid)
        }
        if (protectedUser || isActiveForWarn) {
            recentlyActiveOrProtectedForWarnIds.add(uid)
        }
        userById.set(uid, {
            uid,
            data: user,
            authUser,
            lastActiveMs,
            protectedUser,
            isActive: isActiveForPurge,
        })
    }

    const keptProjectIds = new Set()
    const deletableProjectIds = new Set()
    // Non-template, non-guide active shared projects protect an inactive collaborator's `users/{uid}`
    // doc so teammates' task assignments/avatars stay intact. Guide copies (`parentTemplateId`) and
    // templates (`isTemplate`) do NOT prevent `full_reset`: the inactive user is simply removed from
    // their `userIds` array (and automatically re-joins Alldone Guide if they ever sign in again).
    const keptCollaborativeProjectsByUser = new Map()
    const keptTemplateOrGuideProjectsByUser = new Map()
    const deletableProjectsByUser = new Map()
    const warnableProjectsByUser = new Map()

    for (const project of projects) {
        const projectId = project.id
        if (!projectId) continue
        const userIds = Array.isArray(project.userIds) ? project.userIds : []
        const isTemplate = project.isTemplate === true
        const isSystemProject = PROTECTED_SYSTEM_PROJECT_IDS.has(projectId)
        const isGuideCopy = Boolean(project.parentTemplateId)
        const templateCreatorId = project.templateCreatorId || ''

        // Mirrors deleteUserAccount.isLastProjectUser: for a guide copy (`parentTemplateId`),
        // the admin and template creator are present on every shard and do not count as active
        // regular collaborators keeping an abandoned shard alive.
        const effectiveMembers = isGuideCopy
            ? userIds.filter(uid => uid !== administratorId && (!templateCreatorId || uid !== templateCreatorId))
            : userIds

        const hasActiveOrProtectedMember = effectiveMembers.some(uid => activeOrProtectedUserIds.has(uid))

        if (isTemplate || isSystemProject || hasActiveOrProtectedMember) {
            keptProjectIds.add(projectId)
            const targetMap =
                isTemplate || isSystemProject || isGuideCopy
                    ? keptTemplateOrGuideProjectsByUser
                    : keptCollaborativeProjectsByUser
            for (const uid of userIds) {
                if (!targetMap.has(uid)) targetMap.set(uid, [])
                targetMap.get(uid).push(projectId)
            }
        } else {
            deletableProjectIds.add(projectId)
            for (const uid of effectiveMembers) {
                if (!deletableProjectsByUser.has(uid)) deletableProjectsByUser.set(uid, [])
                deletableProjectsByUser.get(uid).push(projectId)
            }
        }

        // A project will become deletable in <= 30 days if it's not a template/system project and
        // has NO effective member active within `warningCutoffMs` (335d) or protected.
        if (
            !isTemplate &&
            !isSystemProject &&
            !effectiveMembers.some(uid => recentlyActiveOrProtectedForWarnIds.has(uid))
        ) {
            for (const uid of effectiveMembers) {
                if (!warnableProjectsByUser.has(uid)) warnableProjectsByUser.set(uid, [])
                warnableProjectsByUser.get(uid).push(projectId)
            }
        }
    }

    const usersToResetWarning = []
    const usersToWarn = []
    const usersToPurge = []

    for (const entry of userById.values()) {
        const { uid, data, authUser, lastActiveMs, protectedUser } = entry
        const warningSentAt = toMillis(data.inactivityWarningSentAt)

        // User became active again (or became protected) after a warning was sent -> clear warning.
        if (warningSentAt > 0 && (protectedUser || lastActiveMs > warningSentAt || lastActiveMs >= warningCutoffMs)) {
            usersToResetWarning.push({ uid, lastActiveMs, warningSentAt })
            continue
        }

        if (protectedUser) continue

        const userKeptCollabProjects = keptCollaborativeProjectsByUser.get(uid) || []
        const userKeptGuideProjects = keptTemplateOrGuideProjectsByUser.get(uid) || []
        const userDeletableProjects = deletableProjectsByUser.get(uid) || []
        const userWarnableProjects = warnableProjectsByUser.get(uid) || []
        const mode = userKeptCollabProjects.length === 0 ? 'full_reset' : 'prune_inactive_projects_only'

        const pastPurgeCutoff = lastActiveMs < purgeCutoffMs
        const pastWarningCutoff = lastActiveMs < warningCutoffMs
        const warningMatured =
            warningSentAt > 0 && now - warningSentAt >= warningLeadMs && lastActiveMs <= warningSentAt

        if (pastPurgeCutoff && (!requireWarning || warningMatured)) {
            if (mode === 'prune_inactive_projects_only' && userDeletableProjects.length === 0) {
                continue
            }
            usersToPurge.push({
                uid,
                email: data.email || authUser?.email || '',
                lastActiveMs,
                mode,
                deletableProjectIds: userDeletableProjects,
                keptProjectIds: userKeptCollabProjects,
                detachFromKeptGuideProjectIds: mode === 'full_reset' ? userKeptGuideProjects : [],
            })
        } else if (requireWarning && pastWarningCutoff && warningSentAt === 0) {
            const hasOtherActiveSharedProject = userKeptCollabProjects.some(pid => !userWarnableProjects.includes(pid))
            if (hasOtherActiveSharedProject && userWarnableProjects.length === 0) {
                continue
            }
            const email = String(data.email || authUser?.email || '').trim()
            if (email) {
                usersToWarn.push({
                    uid,
                    email,
                    displayName: data.displayName || authUser?.displayName || '',
                    language: data.language || 'en',
                    lastActiveMs,
                    mode: hasOtherActiveSharedProject ? 'prune_inactive_projects_only' : 'full_reset',
                    deletableProjectIds: userWarnableProjects,
                })
            }
        }
    }

    // Only delete anonymous Auth accounts that have no Firestore user doc and are past the cutoff.
    const staleAnonAuthUids = []
    for (const [uid, authUser] of authUsersById.entries()) {
        if (userById.has(uid)) continue
        if (!isAnonymousAuthUser(authUser)) continue
        const lastActiveMs = resolveLastActiveMs({}, authUser)
        if (lastActiveMs < purgeCutoffMs) {
            staleAnonAuthUids.push(uid)
        }
    }

    // Projects whose members are all ready to purge (for scheduled mode where warning maturity is per-user)
    // OR empty/orphaned projects with zero members.
    const purgedUserIdSet = new Set(usersToPurge.map(u => u.uid))
    const readyToDeleteProjectIds = []
    for (const project of projects) {
        const projectId = project.id
        if (!deletableProjectIds.has(projectId)) continue
        const userIds = Array.isArray(project.userIds) ? project.userIds : []
        const isGuideCopy = Boolean(project.parentTemplateId)
        const templateCreatorId = project.templateCreatorId || ''
        const effectiveMembers = isGuideCopy
            ? userIds.filter(uid => uid !== administratorId && (!templateCreatorId || uid !== templateCreatorId))
            : userIds
        if (!requireWarning) {
            readyToDeleteProjectIds.push(projectId)
        } else {
            // In scheduled mode, only delete a project once every remaining Firestore user in it is being purged
            // (or if it has no remaining Firestore user docs at all).
            const allMembersPurgingOrMissing = effectiveMembers.every(
                uid => !userById.has(uid) || purgedUserIdSet.has(uid)
            )
            if (allMembersPurgingOrMissing) {
                readyToDeleteProjectIds.push(projectId)
            }
        }
    }

    return {
        keptProjectIds,
        deletableProjectIds,
        readyToDeleteProjectIds,
        usersToResetWarning,
        usersToWarn,
        usersToPurge,
        staleAnonAuthUids,
    }
}

async function listAllAuthUsers(auth) {
    const map = new Map()
    let nextPageToken
    do {
        const res = await auth.listUsers(1000, nextPageToken)
        for (const u of res.users) {
            map.set(u.uid, u)
        }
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
            if (Array.isArray(d.activePaidUsersIds)) {
                d.activePaidUsersIds.forEach(uid => uid && active.add(uid))
            }
            if (Array.isArray(d.paidUsersIds)) {
                d.paidUsersIds.forEach(uid => uid && active.add(uid))
            }
        }
    }
    for (const doc of paidByOtherSnap.docs) {
        const d = doc.data() || {}
        if (d.userPayingId && active.has(d.userPayingId)) {
            active.add(doc.id)
        }
    }
    return active
}

async function recursiveDeleteDoc(db, docPath) {
    const ref = db.doc(docPath)
    if (typeof db.recursiveDelete === 'function') {
        await db.recursiveDelete(ref)
        return
    }
    const { recursiveDeleteHelper } = require('../Utils/HelperFunctionsCloud')
    await recursiveDeleteHelper(docPath)
}

async function purgeProjectDataWithoutInvoices({
    db,
    FieldValue,
    storage,
    notesBucketName,
    mediaBucketName,
    projectId,
    parentTemplateId = null,
    administratorId = '',
    templateCreatorId = '',
    writeTombstone = true,
    removeSearchRecords = true,
}) {
    if (PROTECTED_SYSTEM_PROJECT_IDS.has(projectId)) {
        throw new Error(`Refusing to purge protected system project: ${projectId}`)
    }

    if (writeTombstone) {
        await db
            .collection('deletedProjects')
            .doc(projectId)
            .set({ projectId, deletedAt: Date.now(), reason: 'inactivity_purge' }, { merge: true })
    }

    // Delete all project-keyed Firestore roots except `invoiceData` (retained for GoBD).
    const concurrency = 10
    for (let i = 0; i < PROJECT_DATA_ROOTS_EXCLUDING_INVOICES.length; i += concurrency) {
        const batch = PROJECT_DATA_ROOTS_EXCLUDING_INVOICES.slice(i, i + concurrency)
        await Promise.all(batch.map(root => recursiveDeleteDoc(db, `${root}/${projectId}`)))
    }

    // Delete project-scoped docs in flat root collections.
    const [notesDeletedDocs, stickyNotesDocs, vmSessionDocs, heartbeatDocs] = await Promise.all([
        db.collection('notesDeleted').where('projectId', '==', projectId).get(),
        db.collection('stickyNotesData').where('projectId', '==', projectId).get(),
        db.collection('vmSessions').where('projectId', '==', projectId).get(),
        db.collection('assistantHeartbeatSchedules').where('projectId', '==', projectId).get(),
    ])
    const flatDeletes = [
        ...notesDeletedDocs.docs,
        ...stickyNotesDocs.docs,
        ...vmSessionDocs.docs,
        ...heartbeatDocs.docs,
    ]
    if (flatDeletes.length > 0) {
        const writer = db.bulkWriter()
        flatDeletes.forEach(doc => writer.delete(doc.ref))
        await writer.close()
    }

    // If this was a guide copy, clean up its reference on the parent template and admin/templateCreator.
    if (parentTemplateId && FieldValue) {
        await db
            .doc(`projects/${parentTemplateId}`)
            .update({ guideProjectIds: FieldValue.arrayRemove(projectId) })
            .catch(() => {})
        const guideOwners = [administratorId, templateCreatorId].filter(Boolean)
        await Promise.all(
            guideOwners.map(ownerId =>
                db
                    .doc(`users/${ownerId}`)
                    .update({
                        guideProjectIds: FieldValue.arrayRemove(projectId),
                        projectIds: FieldValue.arrayRemove(projectId),
                    })
                    .catch(() => {})
            )
        )
    }

    // Delete project doc itself.
    await db.doc(`projects/${projectId}`).delete()

    // Best-effort Storage cleanup (never touch `Invoice/` or `invoiceLogos/`).
    if (storage) {
        if (notesBucketName) {
            await storage
                .bucket(notesBucketName)
                .deleteFiles({ prefix: `notesData/${projectId}/` })
                .catch(error =>
                    console.warn('[inactiveUserDataCleanup] notes bucket cleanup failed', {
                        projectId,
                        error: error.message,
                    })
                )
        }
        if (mediaBucketName) {
            const mediaBucket = storage.bucket(mediaBucketName)
            const prefixes = [
                `projectsContacts/${projectId}/`,
                `assistants/${projectId}/`,
                `artifacts/${projectId}/`,
                `assistantSkills/${projectId}/`,
            ]
            await Promise.all(
                prefixes.map(prefix =>
                    mediaBucket.deleteFiles({ prefix }).catch(error =>
                        console.warn('[inactiveUserDataCleanup] media bucket cleanup failed', {
                            projectId,
                            prefix,
                            error: error.message,
                        })
                    )
                )
            )
        }
    }

    if (removeSearchRecords) {
        const { removeAlgoliaRecordsInProject } = require('../AlgoliaGlobalSearchHelper')
        await removeAlgoliaRecordsInProject(projectId, { alsoRemoveFromTypesense: true }).catch(error =>
            console.warn('[inactiveUserDataCleanup] search cleanup failed', { projectId, error: error.message })
        )
    }
}

async function purgeUserWorkspaceData({
    db,
    FieldValue,
    userId,
    mode,
    deletedProjectIds = [],
    detachFromKeptGuideProjectIds = [],
    removeSearchRecords = true,
}) {
    if (mode === 'prune_inactive_projects_only') {
        const userRef = db.doc(`users/${userId}`)
        const snap = await userRef.get()
        if (!snap.exists) return
        const userData = snap.data() || {}
        const update = {
            inactivityWarningSentAt: FieldValue.delete(),
            inactivityScheduledPurgeAt: FieldValue.delete(),
        }
        for (const projectId of deletedProjectIds) {
            for (const field of USER_PROJECT_ARRAY_FIELDS) {
                if (Array.isArray(userData[field]) && userData[field].includes(projectId)) {
                    update[field] = FieldValue.arrayRemove(projectId)
                }
            }
            for (const field of USER_PROJECT_MAP_FIELDS) {
                if (userData[field] && typeof userData[field] === 'object' && projectId in userData[field]) {
                    update[`${field}.${projectId}`] = FieldValue.delete()
                }
            }
        }
        if (deletedProjectIds.includes(userData.defaultProjectId)) {
            const remaining = (userData.projectIds || []).filter(id => !deletedProjectIds.includes(id))
            update.defaultProjectId = remaining[0] || ''
        }
        await userRef.update(update)
        return
    }

    // Full workspace reset: delete user's private Firestore roots + `users/{uid}` doc.
    // Firebase Auth account, Brevo marketing contact, and billing/invoice records are KEPT so:
    //   1) the user can still receive emails, and
    //   2) if they ever sign in again, AppContent.handleMissingUserDocument runs processNewUser
    //      and provisions a fresh workspace automatically.
    const userDocSnap = await db.doc(`users/${userId}`).get()
    const userData = userDocSnap.exists ? userDocSnap.data() || {} : null

    await Promise.all(USER_PRIVATE_DOC_ROOTS.map(root => recursiveDeleteDoc(db, `${root}/${userId}`)))

    // Remove user-keyed OAuth / MCP / heartbeat records.
    const [oauthTokensSnap, oauthRefreshSnap, mcpAuthSnap, mcpSessionsSnap, hbSnap] = await Promise.all([
        db.collection('oauthTokens').where('userId', '==', userId).get(),
        db.collection('oauthRefreshTokens').where('userId', '==', userId).get(),
        db.collection('mcpUserAuth').where('userId', '==', userId).get(),
        db.collection('mcpUserSessions').where('userId', '==', userId).get(),
        db.collection('assistantHeartbeatSchedules').where('userId', '==', userId).get(),
    ])
    const extraDeletes = [
        ...oauthTokensSnap.docs,
        ...oauthRefreshSnap.docs,
        ...mcpAuthSnap.docs,
        ...mcpSessionsSnap.docs,
        ...hbSnap.docs,
    ]
    if (extraDeletes.length > 0) {
        const writer = db.bulkWriter()
        extraDeletes.forEach(doc => writer.delete(doc.ref))
        await writer.close()
    }

    await Promise.all(
        detachFromKeptGuideProjectIds.map(projectId =>
            db
                .doc(`projects/${projectId}`)
                .update({ userIds: FieldValue.arrayRemove(userId) })
                .catch(() => {})
        )
    )

    await recursiveDeleteDoc(db, `users/${userId}`)

    if (removeSearchRecords && userData) {
        const { deleteUserRecord } = require('../AlgoliaGlobalSearchHelper')
        await deleteUserRecord(userId, { ...userData, uid: userId }).catch(error =>
            console.warn('[inactiveUserDataCleanup] user search cleanup failed', { userId, error: error.message })
        )
    }
}

async function runInactiveUserDataCleanup({
    db,
    auth,
    storage,
    FieldValue,
    notesBucketName,
    mediaBucketName,
    appUrl = 'https://my.alldone.app/',
    now = Date.now(),
    dryRun = false,
    requireWarning = true,
    purgeDays = INACTIVITY_PURGE_DAYS,
    warningLeadDays = INACTIVITY_WARNING_LEAD_DAYS,
    maxWarningsPerRun = DEFAULT_MAX_WARNINGS_PER_RUN,
    maxPurgesPerRun = DEFAULT_MAX_PURGES_PER_RUN,
    maxAnonDeletesPerRun = DEFAULT_MAX_ANON_AUTH_DELETES_PER_RUN,
    removeSearchRecords = true,
    writeTombstone = true,
    sendWarningEmail = sendInactivityWarningEmail,
} = {}) {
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
                'defaultProjectId',
                'inactivityWarningSentAt',
                'inactivityScheduledPurgeAt'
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
        now,
        purgeDays,
        warningLeadDays,
        requireWarning,
    })

    const summary = {
        dryRun,
        requireWarning,
        purgeDays,
        warningLeadDays,
        candidates: {
            usersToResetWarning: plan.usersToResetWarning.length,
            usersToWarn: plan.usersToWarn.length,
            usersToPurge: plan.usersToPurge.length,
            readyToDeleteProjects: plan.readyToDeleteProjectIds.length,
            staleAnonAuthUids: plan.staleAnonAuthUids.length,
            keptProjects: plan.keptProjectIds.size,
        },
        executed: {
            warningsReset: 0,
            warningsSent: 0,
            projectsDeleted: 0,
            usersPurgedFullReset: 0,
            usersPrunedOnly: 0,
            anonAuthDeleted: 0,
            errors: 0,
        },
    }

    if (dryRun) {
        return { summary, plan }
    }

    // 1. Clear stale warnings for users who returned.
    for (const item of plan.usersToResetWarning) {
        try {
            await db.doc(`users/${item.uid}`).update({
                inactivityWarningSentAt: FieldValue.delete(),
                inactivityScheduledPurgeAt: FieldValue.delete(),
            })
            summary.executed.warningsReset++
        } catch (error) {
            summary.executed.errors++
            console.error('[inactiveUserDataCleanup] Failed to reset warning', {
                uid: item.uid,
                error: error.message,
            })
        }
    }

    // 2. Send 30-day advance warning emails (capped per run).
    const purgeDateMs = now + warningLeadDays * DAY_MS
    for (const item of plan.usersToWarn.slice(0, maxWarningsPerRun)) {
        try {
            const res = await sendWarningEmail({
                email: item.email,
                displayName: item.displayName,
                language: item.language,
                appUrl,
                purgeDateMs,
            })
            if (res?.sent) {
                await db.doc(`users/${item.uid}`).update({
                    inactivityWarningSentAt: now,
                    inactivityScheduledPurgeAt: purgeDateMs,
                })
                summary.executed.warningsSent++
            }
        } catch (error) {
            summary.executed.errors++
            console.error('[inactiveUserDataCleanup] Failed to send warning email', {
                uid: item.uid,
                error: error.message,
            })
        }
    }

    // 3. Purge mature inactive users and their deletable projects (capped per run).
    const usersBatch = plan.usersToPurge.slice(0, maxPurgesPerRun)
    const usersBatchSet = new Set(usersBatch.map(u => u.uid))
    const projectMap = new Map(projects.map(p => [p.id, p]))
    const projectsToDeleteNow = plan.readyToDeleteProjectIds.filter(pid => {
        const proj = projectMap.get(pid)
        const members = Array.isArray(proj?.userIds) ? proj.userIds : []
        if (members.length === 0) return true
        return members.every(uid => usersBatchSet.has(uid) || !users.some(u => u.uid === uid))
    })

    for (const projectId of projectsToDeleteNow) {
        const proj = projectMap.get(projectId) || {}
        try {
            await purgeProjectDataWithoutInvoices({
                db,
                FieldValue,
                storage,
                notesBucketName,
                mediaBucketName,
                projectId,
                parentTemplateId: proj.parentTemplateId || null,
                administratorId,
                templateCreatorId: proj.templateCreatorId || '',
                writeTombstone,
                removeSearchRecords,
            })
            summary.executed.projectsDeleted++
        } catch (error) {
            summary.executed.errors++
            console.error('[inactiveUserDataCleanup] Failed to purge project', {
                projectId,
                error: error.message,
            })
        }
    }

    const deletedProjectSet = new Set(projectsToDeleteNow)
    for (const item of usersBatch) {
        try {
            const deletedForUser = item.deletableProjectIds.filter(pid => deletedProjectSet.has(pid))
            await purgeUserWorkspaceData({
                db,
                FieldValue,
                userId: item.uid,
                mode: item.mode,
                deletedProjectIds: deletedForUser,
                detachFromKeptGuideProjectIds: item.detachFromKeptGuideProjectIds || [],
                removeSearchRecords,
            })
            if (item.mode === 'full_reset') summary.executed.usersPurgedFullReset++
            else summary.executed.usersPrunedOnly++
        } catch (error) {
            summary.executed.errors++
            console.error('[inactiveUserDataCleanup] Failed to purge user workspace', {
                uid: item.uid,
                error: error.message,
            })
        }
    }

    // 4. Delete stale anonymous Auth accounts (in chunks of 1000 via deleteUsers).
    const anonBatch = plan.staleAnonAuthUids.slice(0, maxAnonDeletesPerRun)
    for (let i = 0; i < anonBatch.length; i += 1000) {
        const chunk = anonBatch.slice(i, i + 1000)
        try {
            const res = await auth.deleteUsers(chunk)
            summary.executed.anonAuthDeleted += res.successCount || 0
            summary.executed.errors += res.failureCount || 0
        } catch (error) {
            summary.executed.errors += chunk.length
            console.error('[inactiveUserDataCleanup] Failed to delete stale anon Auth accounts', {
                count: chunk.length,
                error: error.message,
            })
        }
    }

    return { summary, plan }
}

module.exports = {
    DAY_MS,
    INACTIVITY_PURGE_DAYS,
    INACTIVITY_WARNING_LEAD_DAYS,
    INACTIVITY_WARNING_DAYS,
    PROJECT_DATA_ROOTS_EXCLUDING_INVOICES,
    USER_PRIVATE_DOC_ROOTS,
    resolveLastActiveMs,
    isAnonymousAuthUser,
    isProtectedFromInactivityCleanup,
    buildInactivityWarningEmail,
    sendInactivityWarningEmail,
    classifyInactiveUsersAndProjects,
    purgeProjectDataWithoutInvoices,
    purgeUserWorkspaceData,
    runInactiveUserDataCleanup,
}
