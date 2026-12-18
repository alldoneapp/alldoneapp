'use strict'

// News screening of the project wiki (AT-3126): "What's happening? – External environment".
//
// One switch per project, weekly by default on a staggered weekday per project (configurable:
// daily, weekly, every 2 or 4 weeks). When due, the nightly wiki run (knowledgeBaseIngest.js)
// searches public news for topics derived from the project description in the language(s) that make
// sense for each topic, keeps only verified, dated, relevant developments, and the server writes
// them onto ONE managed wiki page (plus a compact archive page). Chats and assistants find that page
// through the existing wiki index, read and search tools.
//
// Decisions (Karsten, 2026-11-21/23, refined 2026-12-18):
//   - no cap of its own: it is billed to the wiki's payer and counted in the wiki's ONE monthly Gold
//     cap, under its own ledger source (`wiki_news_screening`), like the description update;
//   - whoever may change the wiki (canManageKnowledgeBase: the payer, or anyone once the payer left)
//     switches it; no owner/admin rule of its own;
//   - on by default for active projects, without a migration: a missing `newsScreening` field means
//     on, weekly (staggered per projectId across weekdays), with automatic topics. Whether a project
//     is screened is decided at run time (wiki on and running, project active, not a template or
//     guide, payer has not archived it);
//   - external news never changes internal wiki pages or the project description: the managed pages
//     are invisible to the ingest, the rebuilds, the health check and the description update;
//   - switched off (the screening or the whole wiki), the page stays, marked paused, and 30 days later
//     it leaves the assistants' context (index, read, search);
//   - searched in the language(s) that actually make sense for each topic (decided during topic
//     derivation from the project description, typically one language per topic rather than always
//     duplicating into app language + English).
//
// Dependency-free: the web client (wiki settings, wiki view) reads the same rules.

const DAY_MS = 24 * 60 * 60 * 1000

const NEWS_PAGE_SLUG = 'external-news'
const NEWS_ARCHIVE_PAGE_SLUG = 'external-news-archive'
const MANAGED_NEWS_PAGE_SLUGS = [NEWS_PAGE_SLUG, NEWS_ARCHIVE_PAGE_SLUG]
const KNOWLEDGE_NEWS_ITEMS_COLLECTION = 'newsItems'

// Ledger source of everything the screening spends: searches and the assessment conversation.
const NEWS_GOLD_SOURCE = 'wiki_news_screening'
// One web search at cost (Assistant/webSearchPricing.js), the same price as an assistant's web_search.
const { WEB_SEARCH_GOLD } = require('../Assistant/webSearchPricing')

const MAX_NEWS_TOPICS = 6
const NEWS_TOPIC_MAX_CHARS = 60
// At most this many searches a night; topics x languages beyond it rotate over the nights.
const MAX_NEWS_SEARCHES_PER_RUN = 8
const NEWS_RESULTS_PER_SEARCH = 6
const MAX_NEWS_CANDIDATES = 20
const MAX_NEW_NEWS_ENTRIES_PER_RUN = 5
const MIN_PUBLISHED_RELEVANCE = 2
// Configurable schedule: weekly by default (staggered per project across weekdays), or daily /
// every 2 weeks / every 4 weeks, matching the project description update intervals.
const NEWS_SCREENING_INTERVAL_OPTIONS = [1, 7, 14, 28]
const DEFAULT_NEWS_SCREENING_INTERVAL_DAYS = 7
const DAILY_NEWS_SCREENING_INTERVAL_DAYS = 1
// Minimum spacing between two screenings: 18 hours, so an afternoon "Update now" after a nightly run
// never searches a second time that day (and daily mode qualifies every night across DST changes).
const NEWS_SCREENING_DUE_AFTER_MS = 18 * 60 * 60 * 1000
const NEWS_FIRST_RUN_LOOKBACK_DAYS = 14
const NEWS_MAX_LOOKBACK_DAYS = 7
const NEWS_ACTIVE_WINDOW_DAYS = 30
const NEWS_ACTIVE_PAGE_MAX_ENTRIES = 15
const NEWS_ARCHIVE_RETENTION_DAYS = 365
const NEWS_PAUSED_ASSISTANT_GRACE_DAYS = 30
const NEWS_QUIET_HINT_DAYS = 14

const NEWS_DISABLED_REASONS = ['not_relevant', 'too_expensive', 'too_many', 'other']

// The page title and texts in the payer's language. Spanish and the other languages fall back to
// English when there is no translation of their own.
const NEWS_PAGE_TEXTS = {
    de: {
        title: 'Was ist los? – Externes Umfeld',
        summary:
            'Belegte externe Entwicklungen aus öffentlichen Quellen, automatisch recherchiert (keine Projektentscheidungen).',
        archiveTitle: 'Was war los? – Archiv externes Umfeld',
        archiveSummary: 'Ältere externe Entwicklungen aus dem News-Screening, nach Monat (12 Monate).',
        intro: 'Externe Entwicklungen aus öffentlichen Quellen, automatisch recherchiert. Keine internen Entscheidungen oder Projektstände. Quellen prüfen, bevor du handelst.',
        topics: 'Suchthemen',
        recent: 'Neu & relevant (letzte 30 Tage)',
        none: 'Zurzeit keine relevanten externen Entwicklungen.',
        older: 'Ältere Entwicklungen',
        what: 'Was',
        why: 'Warum relevant',
        published: 'Veröffentlicht',
        researched: 'Recherchiert',
        updated: 'aktualisiert',
        sources: 'Quellen',
        high: 'hoch',
        medium: 'mittel',
        paused: 'Pausiert seit {date}: Das News-Screening ist ausgeschaltet. Die Einträge werden nicht mehr aktualisiert und ab {hiddenDate} nicht mehr von Assistenten genutzt.',
        archiveIntro: 'Ältere externe Entwicklungen aus dem News-Screening. Aktuelle stehen auf',
    },
    en: {
        title: "What's happening? – External environment",
        summary:
            'Verified external developments from public sources, researched automatically (not project decisions).',
        archiveTitle: 'What happened? – External environment archive',
        archiveSummary: 'Older external developments from the news screening, by month (12 months).',
        intro: 'External developments from public sources, researched automatically. Not internal decisions or project status. Check the sources before you act.',
        topics: 'Search topics',
        recent: 'New & relevant (last 30 days)',
        none: 'No relevant external developments at the moment.',
        older: 'Older developments',
        what: 'What',
        why: 'Why it matters',
        published: 'Published',
        researched: 'Researched',
        updated: 'updated',
        sources: 'Sources',
        high: 'high',
        medium: 'medium',
        paused: 'Paused since {date}: the news screening is switched off. The entries are no longer updated, and assistants stop using them on {hiddenDate}.',
        archiveIntro: 'Older external developments from the news screening. Current ones are on',
    },
    es: {
        title: '¿Qué está pasando? – Entorno externo',
        summary:
            'Novedades externas verificadas de fuentes públicas, investigadas automáticamente (no son decisiones del proyecto).',
        archiveTitle: '¿Qué pasó? – Archivo del entorno externo',
        archiveSummary: 'Novedades externas anteriores del monitoreo de noticias, por mes (12 meses).',
        intro: 'Novedades externas de fuentes públicas, investigadas automáticamente. No son decisiones internas ni el estado del proyecto. Revisa las fuentes antes de actuar.',
        topics: 'Temas de búsqueda',
        recent: 'Nuevo y relevante (últimos 30 días)',
        none: 'Por ahora no hay novedades externas relevantes.',
        older: 'Novedades anteriores',
        what: 'Qué',
        why: 'Por qué importa',
        published: 'Publicado',
        researched: 'Investigado',
        updated: 'actualizado',
        sources: 'Fuentes',
        high: 'alta',
        medium: 'media',
        paused: 'En pausa desde {date}: el monitoreo de noticias está desactivado. Las entradas ya no se actualizan y los asistentes dejan de usarlas el {hiddenDate}.',
        archiveIntro: 'Novedades externas anteriores del monitoreo de noticias. Las actuales están en',
    },
}

// Names for the prompts. Any other code is passed on as it is.
const LANGUAGE_NAMES = {
    en: 'English',
    de: 'German',
    es: 'Spanish',
    fr: 'French',
    it: 'Italian',
    pt: 'Portuguese',
    nl: 'Dutch',
    pl: 'Polish',
    sv: 'Swedish',
    da: 'Danish',
    no: 'Norwegian',
    fi: 'Finnish',
    cs: 'Czech',
    tr: 'Turkish',
    ja: 'Japanese',
    zh: 'Chinese',
    ko: 'Korean',
}

function normalizeLanguageCode(language) {
    const code = String(language || '')
        .trim()
        .toLowerCase()
        .split(/[-_]/)[0]
    return /^[a-z]{2,3}$/.test(code) ? code : 'en'
}

/** The payer's app language plus English, English only once. */
function resolveNewsSearchLanguages(language) {
    const primary = normalizeLanguageCode(language)
    return primary === 'en' ? ['en'] : [primary, 'en']
}

function getLanguageName(code) {
    return LANGUAGE_NAMES[code] || code
}

function getNewsPageTexts(language) {
    return NEWS_PAGE_TEXTS[normalizeLanguageCode(language)] || NEWS_PAGE_TEXTS.en
}

function isManagedNewsSlug(slug) {
    return MANAGED_NEWS_PAGE_SLUGS.includes(String(slug || ''))
}

function getKnowledgeNewsItemsPath(projectId) {
    return `knowledgeBases/${projectId}/${KNOWLEDGE_NEWS_ITEMS_COLLECTION}`
}

function cleanTopic(value) {
    return String(value || '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, NEWS_TOPIC_MAX_CHARS)
        .trim()
}

function normalizeTopicList(list) {
    const seen = new Set()
    const topics = []
    for (const entry of Array.isArray(list) ? list : []) {
        const topic = cleanTopic(entry)
        const key = topic.toLowerCase()
        if (!topic || seen.has(key)) continue
        seen.add(key)
        topics.push(topic)
        if (topics.length >= MAX_NEWS_TOPICS) break
    }
    return topics
}

function resolveNewsScreeningIntervalDays(value) {
    const days = Number(value)
    return NEWS_SCREENING_INTERVAL_OPTIONS.includes(days) ? days : DEFAULT_NEWS_SCREENING_INTERVAL_DAYS
}

function getNewsSearchMaxLookbackDays(intervalDays = DEFAULT_NEWS_SCREENING_INTERVAL_DAYS) {
    const resolved = resolveNewsScreeningIntervalDays(intervalDays)
    return Math.min(NEWS_ACTIVE_WINDOW_DAYS, Math.max(NEWS_MAX_LOOKBACK_DAYS, resolved + 1))
}

// Dependency-free deterministic 32-bit hash (FNV-1a), so browser and server agree on a project's
// staggered screening day without needing a Firestore field or migration.
function hashNewsScheduleKey(value) {
    const text = String(value || '')
    let hash = 0x811c9dc5
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }
    return hash >>> 0
}

/** Deterministic weekday (0 = Sunday .. 6 = Saturday) assigned to a project so projects do not all run on the same day. */
function getNewsScreeningScheduledWeekday(projectId) {
    return hashNewsScheduleKey(`news-day:${projectId || ''}`) % 7
}

function getNewsScreeningWeekPhase(projectId, intervalDays) {
    const weeks = Math.max(1, Math.floor(resolveNewsScreeningIntervalDays(intervalDays) / 7))
    return weeks <= 1 ? 0 : hashNewsScheduleKey(`news-week:${projectId || ''}`) % weeks
}

function getEpochDay(ms) {
    return Math.floor(ms / DAY_MS)
}

/**
 * The latest scheduled slot day (as an integer epoch day, 1970-01-01 = 0) on or before `epochDay`
 * for `(projectId, intervalDays)`. 1970-01-01 was a Thursday (weekday 4), so `(day + 4) % 7` is
 * standard JS weekday 0=Sun..6=Sat and `Math.floor((day + 4) / 7)` is the Sunday-aligned week index.
 */
function getLatestNewsSlotDay(epochDay, projectId, intervalDays = DEFAULT_NEWS_SCREENING_INTERVAL_DAYS) {
    const resolved = resolveNewsScreeningIntervalDays(intervalDays)
    if (resolved <= DAILY_NEWS_SCREENING_INTERVAL_DAYS) return epochDay
    const weekday = getNewsScreeningScheduledWeekday(projectId)
    const weeks = Math.max(1, Math.floor(resolved / 7))
    const weekPhase = getNewsScreeningWeekPhase(projectId, resolved)
    const currentWeekday = (((epochDay + 4) % 7) + 7) % 7
    const diffDays = (((currentWeekday - weekday) % 7) + 7) % 7
    const candidate = epochDay - diffDays
    const candidateWeek = Math.floor((candidate + 4) / 7)
    const diffWeeks = (((candidateWeek - weekPhase) % weeks) + weeks) % weeks
    return candidate - diffWeeks * 7
}

// Missing settings mean the default: on, weekly (staggered per project), with automatic topics.
// Switching it off is a stored `enabled: false`; topics a member set are stored, `null` means
// "derive from the description".
function resolveNewsScreeningSettings(data = {}) {
    const stored = (data && data.newsScreening) || {}
    const topics = Array.isArray(stored.topics) ? normalizeTopicList(stored.topics) : null
    return {
        enabled: stored.enabled !== false,
        intervalDays: resolveNewsScreeningIntervalDays(stored.intervalDays),
        topics: topics && topics.length ? topics : null,
        disabledAt: Number.isFinite(stored.disabledAt) ? stored.disabledAt : null,
        disabledReason: NEWS_DISABLED_REASONS.includes(stored.disabledReason) ? stored.disabledReason : null,
    }
}

/** The screening runs only while the wiki itself is on. */
function isNewsScreeningActive(data = {}) {
    return data?.enabled === true && resolveNewsScreeningSettings(data).enabled
}

/**
 * Since when the news page has been standing still because somebody switched it off (the screening,
 * or the whole wiki), or null while it is on. A switch-off without a recorded time (wikis switched off
 * before the field existed) counts as long ago: the page then leaves the assistants' context at once.
 */
function getNewsScreeningPausedSince(data = {}) {
    if (isNewsScreeningActive(data)) return null
    const settings = resolveNewsScreeningSettings(data)
    const candidates = []
    if (!settings.enabled) candidates.push(settings.disabledAt)
    if (data?.enabled !== true) candidates.push(Number.isFinite(data?.disabledAt) ? data.disabledAt : null)
    const known = candidates.filter(Number.isFinite)
    if (known.length !== candidates.length) return 0
    return Math.min(...known)
}

/** When a paused news page leaves the assistants' context, or null while the screening is on. */
function getNewsPageAssistantCutoffAt(data = {}) {
    const pausedSince = getNewsScreeningPausedSince(data)
    return pausedSince === null ? null : pausedSince + NEWS_PAUSED_ASSISTANT_GRACE_DAYS * DAY_MS
}

function isNewsPageHiddenFromAssistants(data = {}, now = Date.now()) {
    const cutoff = getNewsPageAssistantCutoffAt(data)
    return cutoff !== null && now >= cutoff
}

function isNewsScreeningDue(data = {}, now = Date.now(), options = {}) {
    if (!isNewsScreeningActive(data)) return false
    const last = Number(data?.newsScreeningState?.lastRunAt)
    if (!Number.isFinite(last)) return true
    if (now - last < NEWS_SCREENING_DUE_AFTER_MS) return false
    const { intervalDays } = resolveNewsScreeningSettings(data)
    if (intervalDays <= DAILY_NEWS_SCREENING_INTERVAL_DAYS) return true
    const projectId = options.projectId || data?.projectId || ''
    const todayDay = Number.isFinite(options.todayEpochDay) ? options.todayEpochDay : getEpochDay(now)
    const lastDay = Number.isFinite(options.lastRunEpochDay) ? options.lastRunEpochDay : getEpochDay(last)
    return getLatestNewsSlotDay(todayDay, projectId, intervalDays) > lastDay
}

class NewsScreeningSettingsError extends Error {}

// Topics a member typed: at most MAX_NEWS_TOPICS, each up to NEWS_TOPIC_MAX_CHARS characters.
// `null` (or an empty list) goes back to the topics derived from the description.
function normalizeNewsTopicsInput(value) {
    if (value === null) return null
    if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
        throw new NewsScreeningSettingsError('newsScreeningTopics must be a list of strings or null.')
    }
    if (value.length > MAX_NEWS_TOPICS) {
        throw new NewsScreeningSettingsError(`newsScreeningTopics may have at most ${MAX_NEWS_TOPICS} topics.`)
    }
    if (value.some(entry => entry.trim().length > NEWS_TOPIC_MAX_CHARS)) {
        throw new NewsScreeningSettingsError(`Each news topic may have at most ${NEWS_TOPIC_MAX_CHARS} characters.`)
    }
    const topics = normalizeTopicList(value)
    return topics.length ? topics : null
}

// What the settings and the wiki view show. Run state beyond this stays on the document.
function toNewsScreeningView(data = {}, now = Date.now(), { projectId = '' } = {}) {
    const settings = resolveNewsScreeningSettings(data)
    const state = (data && data.newsScreeningState) || {}
    const derivedTopics = Array.isArray(state.derivedTopics)
        ? state.derivedTopics.map(topic => cleanTopic(topic?.label)).filter(Boolean)
        : []
    const lastPublishedAt = Number.isFinite(state.lastPublishedAt) ? state.lastPublishedAt : null
    const lastRunAt = Number.isFinite(state.lastRunAt) ? state.lastRunAt : null
    const firstRunAt = Number.isFinite(state.firstRunAt) ? state.firstRunAt : null
    const quietSince = lastPublishedAt || firstRunAt
    const resolvedProjectId = projectId || data?.projectId || ''
    return {
        enabled: settings.enabled,
        active: isNewsScreeningActive(data),
        intervalDays: settings.intervalDays,
        scheduledWeekday:
            settings.intervalDays >= 7 && resolvedProjectId
                ? getNewsScreeningScheduledWeekday(resolvedProjectId)
                : null,
        topics: settings.topics || derivedTopics,
        topicsSource: settings.topics ? 'member' : derivedTopics.length ? 'description' : 'none',
        descriptionChangedSinceTopicsEdit: !!settings.topics && state.descriptionChangedSinceTopicsEdit === true,
        languages: Array.isArray(state.languages) ? state.languages : [],
        lastRunAt,
        lastResult: typeof state.lastResult === 'string' ? state.lastResult : null,
        lastSkipReason: typeof state.lastSkipReason === 'string' ? state.lastSkipReason : null,
        lastPublishedAt,
        lastNewEntries: Number(state.lastNewEntries) || 0,
        quietForDays:
            lastRunAt && quietSince && lastRunAt - quietSince >= NEWS_QUIET_HINT_DAYS * DAY_MS
                ? Math.floor((lastRunAt - quietSince) / DAY_MS)
                : 0,
        pausedSince: getNewsScreeningPausedSince(data),
        assistantCutoffAt: getNewsPageAssistantCutoffAt(data),
        hiddenFromAssistants: isNewsPageHiddenFromAssistants(data, now),
        disabledReason: settings.disabledReason,
    }
}

module.exports = {
    DAY_MS,
    NEWS_PAGE_SLUG,
    NEWS_ARCHIVE_PAGE_SLUG,
    MANAGED_NEWS_PAGE_SLUGS,
    KNOWLEDGE_NEWS_ITEMS_COLLECTION,
    NEWS_GOLD_SOURCE,
    WEB_SEARCH_GOLD,
    MAX_NEWS_TOPICS,
    NEWS_TOPIC_MAX_CHARS,
    MAX_NEWS_SEARCHES_PER_RUN,
    NEWS_RESULTS_PER_SEARCH,
    MAX_NEWS_CANDIDATES,
    MAX_NEW_NEWS_ENTRIES_PER_RUN,
    MIN_PUBLISHED_RELEVANCE,
    NEWS_SCREENING_INTERVAL_OPTIONS,
    DEFAULT_NEWS_SCREENING_INTERVAL_DAYS,
    DAILY_NEWS_SCREENING_INTERVAL_DAYS,
    NEWS_SCREENING_DUE_AFTER_MS,
    NEWS_FIRST_RUN_LOOKBACK_DAYS,
    NEWS_MAX_LOOKBACK_DAYS,
    NEWS_ACTIVE_WINDOW_DAYS,
    NEWS_ACTIVE_PAGE_MAX_ENTRIES,
    NEWS_ARCHIVE_RETENTION_DAYS,
    NEWS_PAUSED_ASSISTANT_GRACE_DAYS,
    NEWS_QUIET_HINT_DAYS,
    NEWS_DISABLED_REASONS,
    NEWS_PAGE_TEXTS,
    NewsScreeningSettingsError,
    normalizeLanguageCode,
    resolveNewsSearchLanguages,
    resolveNewsScreeningIntervalDays,
    getNewsSearchMaxLookbackDays,
    getNewsScreeningScheduledWeekday,
    getLatestNewsSlotDay,
    getLanguageName,
    getNewsPageTexts,
    isManagedNewsSlug,
    getKnowledgeNewsItemsPath,
    cleanTopic,
    normalizeTopicList,
    resolveNewsScreeningSettings,
    isNewsScreeningActive,
    getNewsScreeningPausedSince,
    getNewsPageAssistantCutoffAt,
    isNewsPageHiddenFromAssistants,
    isNewsScreeningDue,
    normalizeNewsTopicsInput,
    toNewsScreeningView,
}
