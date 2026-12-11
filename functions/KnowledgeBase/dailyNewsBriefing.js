'use strict'

// The daily briefing: once a day, in the morning of the user's own day, the user's default assistant
// posts in the user's default project what the news screening of the project wikis (AT-3126,
// knowledgeNewsScreening.js) found across ALL the user's projects: per project up to 3 new entries that
// clearly matter to it, each with its source link, and a link to the project's "External environment"
// page.
//
// Decisions (2026-12-05):
// - One user setting, `users/{uid}.dailyBriefingEnabled`, ON by default: a missing field is on, so
//   there is no migration. The user writes it from Settings → Customizations.
// - No model and no Gold. The entries are already short texts a model wrote and the server cleaned
//   when the screening stored them; the briefing only selects and arranges them, deterministically.
//   So nothing in it can be steered by text from a search result, and it costs nothing.
// - It lands as a topic of its own per day (`DailyBriefing_<uid>_<date>`) in the default project,
//   private to the user, with an unread badge and the assistant line, like the wiki's Gold notice. A
//   private topic is never a wiki source, so the names of the user's other projects cannot reach the
//   default project's wiki or its other members.
// - Time: from 07:00 in the user's own day (the wikis run at 03:00 of their payer's day). The hourly
//   sweep sends at most one briefing per user and local day; a user who logs in later in the day
//   still gets that day's briefing. A day without any new entry sends nothing.
// - Only projects the user may read the wiki of: member by `projects/{pid}.userIds`, not archived by
//   the user, not a template or guide, `active !== false`. Entries a member marked "Not relevant" are
//   left out.
//
// Reading time first (AT-3258, Karsten 2026-12-11). The screening keeps "medium" (2) entries for the wiki
// page, and it found some for nearly every project every night, so the briefing used to show every
// project with 1-3 points, many of them filler. Now:
// - Only entries the screening rated "high" (3, MIN_BRIEFING_RELEVANCE) reach the chat; "medium"
//   stays on the wiki page. There is no minimum per project: zero is the normal case.
// - Only entries CREATED since the last check. An older entry that just got a further source about the
//   same event (`sameEventAs`, which moves `updatedAt`) is a repeat and stays out.
// - Projects whose screening ran since the last check but brought nothing that qualifies share ONE
//   short line naming them ("Okay, nichts Spannendes passiert in: A, B."). Projects whose screening is
//   off or did not run are not mentioned.
// - When no project has anything that qualifies, nothing is sent at all (no topic, no badge), as before.

const admin = require('firebase-admin')
const { FieldValue } = require('firebase-admin/firestore')

const { DAY_MS, NEWS_PAGE_SLUG, getKnowledgeNewsItemsPath, isNewsScreeningActive } = require('./knowledgeNewsModel')
const { cleanEntryText } = require('./knowledgeNewsScreening')
const { isKnowledgeBaseOwnerActive } = require('./knowledgeBaseSchedule')
const { ACTIVE_USER_WINDOW_MS } = require('../Assistant/assistantHeartbeatSchedule')
const { getUserLocalDayStart } = require('../GoogleCalendar/calendarUserDay')
const { ensureNoticeTopic, resolveNoticeLanguage } = require('./knowledgeBaseCapNotice')
const { isProjectMemberData } = require('../shared/privacyAccess')
const { sortProjectsInListOrder } = require('../shared/projectListOrder')

const BRIEFING_HOUR = 7
const MAX_ENTRIES_PER_PROJECT = 3
// The screening's "high": directly affects the project. "Medium" (2) is kept for the wiki page only.
const MIN_BRIEFING_RELEVANCE = 3
// Screening results that mean "it ran and looked" (not skipped or failed).
const SCREENED_RESULTS = ['published', 'quiet']
const MAX_QUIET_PROJECT_NAMES = 20
const MAX_PROJECTS_IN_BRIEFING = 20
const MAX_PROJECTS_PER_USER = 300
const MAX_USERS_PER_SWEEP = 500
const FIRST_BRIEFING_LOOKBACK_MS = DAY_MS
const MAX_LOOKBACK_MS = 3 * DAY_MS
const ENTRY_TITLE_MAX_CHARS = 140
const ENTRY_TEXT_MAX_CHARS = 220
const BRIEFING_STATE_COLLECTION = 'dailyNewsBriefings'

const BRIEFING_TEXTS = {
    en: {
        locale: 'en-US',
        title: ({ date }) => `Daily briefing (${date})`,
        intro: ({ count }) =>
            `☀️ Good morning! What happened in the world around your projects since the last briefing (${count} ${
                count === 1 ? 'project' : 'projects'
            }):`,
        more: 'All news in the wiki',
        moreProjects: ({ count }) => `…and news in ${count} more ${count === 1 ? 'project' : 'projects'}.`,
        quiet: ({ names }) => `Okay, nothing exciting happened in: ${names}.`,
        quietMore: ({ count }) => `${count} more`,
        footer: ({ settingsUrl }) =>
            `From the daily news screening of your project wikis. You can switch the briefing off in Settings → Customizations: ${settingsUrl}`,
    },
    de: {
        locale: 'de-DE',
        title: ({ date }) => `Daily Briefing (${date})`,
        intro: ({ count }) =>
            `☀️ Guten Morgen! Das ist seit dem letzten Briefing rund um deine Projekte passiert (${count} ${
                count === 1 ? 'Projekt' : 'Projekte'
            }):`,
        more: 'Alle Meldungen im Wiki',
        moreProjects: ({ count }) => `…und Neuigkeiten in ${count} weiteren ${count === 1 ? 'Projekt' : 'Projekten'}.`,
        quiet: ({ names }) => `Okay, nichts Spannendes passiert in: ${names}.`,
        quietMore: ({ count }) => `${count} ${count === 1 ? 'weiteres' : 'weiteren'}`,
        footer: ({ settingsUrl }) =>
            `Aus dem täglichen News-Screening deiner Projekt-Wikis. Abschalten kannst du das Briefing unter Einstellungen → Anpassungen: ${settingsUrl}`,
    },
    es: {
        locale: 'es-ES',
        title: ({ date }) => `Resumen diario (${date})`,
        intro: ({ count }) =>
            `☀️ ¡Buenos días! Esto ha pasado en el mundo en torno a tus proyectos desde el último resumen (${count} ${
                count === 1 ? 'proyecto' : 'proyectos'
            }):`,
        more: 'Todas las noticias en la wiki',
        moreProjects: ({ count }) => `…y noticias en ${count} ${count === 1 ? 'proyecto' : 'proyectos'} más.`,
        quiet: ({ names }) => `Vale, nada interesante en: ${names}.`,
        quietMore: ({ count }) => `${count} más`,
        footer: ({ settingsUrl }) =>
            `Del análisis diario de noticias de las wikis de tus proyectos. Puedes desactivar el resumen en Ajustes → Personalizaciones: ${settingsUrl}`,
    },
}

function isDailyBriefingEnabled(userData) {
    return !!userData && userData.dailyBriefingEnabled !== false
}

function isBriefingProjectEligible(project, userId, userData = {}) {
    if (!project || project.active === false || project.isTemplate === true || project.parentTemplateId) return false
    if (!isProjectMemberData(project, userId)) return false
    const archived = Array.isArray(userData.archivedProjectIds) ? userData.archivedProjectIds : []
    return !archived.includes(project.id)
}

function buildBriefingChatId(userId, dateKey) {
    return `DailyBriefing_${userId}_${dateKey}`.replace(/[^A-Za-z0-9_-]/g, '_')
}

function buildBriefingCommentId(dateKey) {
    return `daily-briefing-${dateKey}`
}

function getWikiNewsUrl(baseUrl, projectId) {
    return `${String(baseUrl || '').replace(/\/+$/, '')}/projects/${projectId}/wiki/${NEWS_PAGE_SLUG}`
}

function getCustomizationsUrl(baseUrl) {
    return `${String(baseUrl || '').replace(/\/+$/, '')}/settings/customizations`
}

function getEntryTime(item) {
    return Number(item.lastEventAt) || Number(item.publishedAt) || 0
}

// New since the last briefing and clearly relevant: created after `since` (a further source for an older
// entry is the same event again, not news) and rated high. May well be empty.
function selectBriefingEntries(items, since) {
    return (Array.isArray(items) ? items : [])
        .filter(item => item && item.status !== 'dismissed')
        .filter(item => (Number(item.createdAt) || 0) > since)
        .filter(item => (Number(item.relevance) || 0) >= MIN_BRIEFING_RELEVANCE)
        .filter(item => Array.isArray(item.sources) && item.sources.some(source => source && source.url))
        .sort(
            (left, right) =>
                (Number(right.relevance) || 0) - (Number(left.relevance) || 0) ||
                getEntryTime(right) - getEntryTime(left)
        )
        .slice(0, MAX_ENTRIES_PER_PROJECT)
}

// Only http(s) links, and never a character that ends a Markdown link early.
function toMarkdownUrl(rawUrl) {
    const url = String(rawUrl || '').trim()
    if (!/^https?:\/\/[^\s<>]+$/i.test(url)) return null
    return url.replace(/\(/g, '%28').replace(/\)/g, '%29')
}

function formatEntry(item) {
    const source = [...item.sources].reverse().find(candidate => toMarkdownUrl(candidate?.url))
    const title = cleanEntryText(item.title, ENTRY_TITLE_MAX_CHARS)
    const what = cleanEntryText(item.what, ENTRY_TEXT_MAX_CHARS)
    const link = source ? ` ([${cleanEntryText(source.domain, 80) || 'Link'}](${toMarkdownUrl(source.url)}))` : ''
    return `- **${title}**${what ? `: ${what}` : ''}${link}`
}

// One line for all screened projects without anything that qualifies, naming each of them.
function formatQuietLine(texts, quietProjects) {
    const names = quietProjects.map(project => cleanEntryText(project.name, 120) || project.id)
    const shown = names.slice(0, MAX_QUIET_PROJECT_NAMES)
    if (names.length > shown.length) shown.push(texts.quietMore({ count: names.length - shown.length }))
    return texts.quiet({ names: shown.join(', ') })
}

/**
 * The briefing text, or null when no project has anything that qualifies. Projects with
 * `entries: []` (screened, nothing relevant) share one short line. Deterministic: the same entries
 * give the same text.
 */
function buildBriefing({ language, dateLabel, projects, baseUrl }) {
    const texts = BRIEFING_TEXTS[resolveNoticeLanguage(language)]
    const withNews = projects.filter(project => project.entries.length)
    if (!withNews.length) return null
    const quiet = projects.filter(project => !project.entries.length)
    const shown = withNews.slice(0, MAX_PROJECTS_IN_BRIEFING)
    const parts = [texts.intro({ count: withNews.length })]
    for (const project of shown) {
        parts.push(
            [
                `**${cleanEntryText(project.name, 120) || project.id}**`,
                ...project.entries.map(formatEntry),
                `[${texts.more}](${getWikiNewsUrl(baseUrl, project.id)})`,
            ].join('\n')
        )
    }
    if (withNews.length > shown.length) parts.push(texts.moreProjects({ count: withNews.length - shown.length }))
    if (quiet.length) parts.push(formatQuietLine(texts, quiet))
    parts.push(`*${texts.footer({ settingsUrl: getCustomizationsUrl(baseUrl) })}*`)
    return { title: texts.title({ date: dateLabel }), text: parts.join('\n\n') }
}

function formatDateLabel(dayStart, language) {
    const texts = BRIEFING_TEXTS[resolveNoticeLanguage(language)]
    return new Intl.DateTimeFormat(texts.locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(Date.UTC(dayStart.year(), dayStart.month(), dayStart.date()))
}

async function loadMemberProjects(db, userId) {
    const snapshot = await db
        .collection('projects')
        .where('userIds', 'array-contains', userId)
        .limit(MAX_PROJECTS_PER_USER)
        .get()
    return snapshot.docs.map(doc => ({ ...(doc.data() || {}), id: doc.id }))
}

// The project's screening ran (and looked) since the last check: only then may the briefing say that
// nothing exciting happened there.
async function wasScreenedSince(db, projectId, since) {
    const snapshot = await db.doc(`knowledgeBases/${projectId}`).get()
    const knowledgeBase = snapshot.exists ? snapshot.data() || {} : null
    if (!knowledgeBase || !isNewsScreeningActive(knowledgeBase)) return false
    const state = knowledgeBase.newsScreeningState || {}
    return (Number(state.lastRunAt) || 0) > since && SCREENED_RESULTS.includes(state.lastResult)
}

async function loadNewEntries(db, projectId, since) {
    const snapshot = await db.collection(getKnowledgeNewsItemsPath(projectId)).where('updatedAt', '>', since).get()
    return selectBriefingEntries(
        snapshot.docs.map(doc => ({ ...(doc.data() || {}), id: doc.id })),
        since
    )
}

/**
 * Sends today's briefing to one user if it is due. Never throws.
 * Returns { sent, reason }.
 */
async function sendDailyBriefingForUser({
    userId,
    userData,
    db = admin.firestore(),
    fieldValue = FieldValue,
    now = Date.now(),
    resolveAssistantId = (data, id) =>
        require('../shared/projectRoutingCommentHelper').getDefaultAssistantIdForProject(data, id),
    storeAssistantMessageInTopicOnce = require('../WhatsApp/whatsAppDailyTopic').storeAssistantMessageInTopicOnce,
    getBaseUrl = require('../Utils/HelperFunctionsCloud').getBaseUrl,
}) {
    try {
        if (!userId || !isDailyBriefingEnabled(userData)) return { sent: false, reason: 'disabled' }
        const dayStart = getUserLocalDayStart(userData, now)
        if (now < dayStart.clone().add(BRIEFING_HOUR, 'hours').valueOf()) return { sent: false, reason: 'too_early' }
        const dateKey = dayStart.format('YYYY-MM-DD')

        const stateRef = db.doc(`${BRIEFING_STATE_COLLECTION}/${userId}`)
        const stateSnapshot = await stateRef.get()
        const state = (stateSnapshot.exists && stateSnapshot.data()) || {}
        if (state.lastDateKey === dateKey) return { sent: false, reason: 'already_done' }

        const defaultProjectId = typeof userData.defaultProjectId === 'string' ? userData.defaultProjectId.trim() : ''
        // Follow the user's sidebar project order (`sortIndexByUser[userId]` desc, then name asc).
        const projects = sortProjectsInListOrder(
            (await loadMemberProjects(db, userId)).filter(project =>
                isBriefingProjectEligible(project, userId, userData)
            ),
            userId
        )
        // The default project is where the briefing lands; it must be one the user still belongs to.
        const defaultSnapshot = defaultProjectId ? await db.doc(`projects/${defaultProjectId}`).get() : null
        const defaultData = defaultSnapshot?.exists ? defaultSnapshot.data() || {} : null
        if (!defaultData || !isProjectMemberData(defaultData, userId)) {
            await stateRef.set(
                { lastDateKey: dateKey, lastCheckedAt: now, lastReason: 'no_default_project' },
                { merge: true }
            )
            return { sent: false, reason: 'no_default_project' }
        }

        const since = Math.max(Number(state.lastCheckedAt) || now - FIRST_BRIEFING_LOOKBACK_MS, now - MAX_LOOKBACK_MS)
        const loaded = []
        for (const project of projects) {
            loaded.push({ id: project.id, name: project.name, entries: await loadNewEntries(db, project.id, since) })
        }
        const withEntries = loaded.filter(project => project.entries.length)
        // Quiet projects only matter when something is sent at all; then keep those that were screened.
        const briefingProjects = []
        if (withEntries.length) {
            for (const project of loaded) {
                if (project.entries.length || (await wasScreenedSince(db, project.id, since))) {
                    briefingProjects.push(project)
                }
            }
        }

        const briefing = buildBriefing({
            language: userData.language,
            dateLabel: formatDateLabel(dayStart, userData.language),
            projects: briefingProjects,
            baseUrl: getBaseUrl(),
        })
        if (!briefing) {
            await stateRef.set({ lastDateKey: dateKey, lastCheckedAt: now, lastReason: 'no_news' }, { merge: true })
            return { sent: false, reason: 'no_news' }
        }

        // The user's own default assistant first ("the default assistant in the default project"),
        // then the project's, then any.
        const assistantId = await resolveAssistantId(
            { ...userData, defaultAssistantId: userData.defaultAssistantId || userData.assistantId },
            defaultProjectId
        )
        if (!assistantId) {
            await stateRef.set(
                { lastDateKey: dateKey, lastCheckedAt: now, lastReason: 'no_assistant' },
                { merge: true }
            )
            return { sent: false, reason: 'no_assistant' }
        }

        const chatId = buildBriefingChatId(userId, dateKey)
        const commentId = buildBriefingCommentId(dateKey)
        await ensureNoticeTopic({
            db,
            fieldValue,
            projectId: defaultProjectId,
            chatId,
            ownerUserId: userId,
            assistantId,
            title: briefing.title,
            now,
        })
        const { stored } = await storeAssistantMessageInTopicOnce({
            projectId: defaultProjectId,
            chatId,
            assistantId,
            responseText: briefing.text,
            commentId,
            userId,
            updateAssistantLine: true,
            extraCommentFields: { source: 'daily_briefing', isSystemNotice: true, briefingDate: dateKey },
        })
        if (stored) {
            await db.doc(`chatNotifications/${defaultProjectId}/${userId}/${commentId}`).set({
                chatId,
                chatType: 'topics',
                followed: true,
                date: now,
                creatorId: assistantId,
                creatorType: 'assistant',
            })
        }
        await stateRef.set(
            {
                lastDateKey: dateKey,
                lastCheckedAt: now,
                lastSentAt: now,
                lastReason: 'sent',
                lastProjectCount: withEntries.length,
                lastQuietProjectCount: briefingProjects.length - withEntries.length,
            },
            { merge: true }
        )
        return { sent: stored, reason: stored ? 'sent' : 'already_sent', chatId }
    } catch (error) {
        console.error('[daily briefing] Could not send the briefing', {
            userId,
            error: error?.message || String(error),
        })
        return { sent: false, reason: 'failed' }
    }
}

async function sendDueDailyBriefings({
    db = admin.firestore(),
    now = Date.now(),
    limit = MAX_USERS_PER_SWEEP,
    ...rest
} = {}) {
    const snapshot = await db
        .collection('users')
        .where('lastLogin', '>=', now - ACTIVE_USER_WINDOW_MS)
        .limit(limit)
        .get()
    const stats = { users: 0, sent: 0, reasons: {} }
    for (const doc of snapshot.docs) {
        const userData = doc.data() || {}
        if (!isKnowledgeBaseOwnerActive(userData, now) || !isDailyBriefingEnabled(userData)) continue
        stats.users += 1
        const result = await sendDailyBriefingForUser({ userId: doc.id, userData, db, now, ...rest })
        if (result.sent) stats.sent += 1
        stats.reasons[result.reason] = (stats.reasons[result.reason] || 0) + 1
    }
    console.log('[daily briefing] Sweep done', { ...stats, capped: snapshot.docs.length >= limit })
    return stats
}

module.exports = {
    BRIEFING_HOUR,
    MIN_BRIEFING_RELEVANCE,
    isDailyBriefingEnabled,
    sendDailyBriefingForUser,
    sendDueDailyBriefings,
    __private__: {
        buildBriefing,
        buildBriefingChatId,
        formatQuietLine,
        isBriefingProjectEligible,
        selectBriefingEntries,
        formatEntry,
        toMarkdownUrl,
    },
}
