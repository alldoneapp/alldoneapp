'use strict'

const admin = require('firebase-admin')
const crypto = require('crypto')
const moment = require('moment-timezone')
const { google } = require('googleapis')
const { getAuthorizedOAuth2Client } = require('../GoogleOAuth/googleOAuthHandler')
const {
    CONNECTION_SERVICE_EMAIL,
    findConnectionsForProject,
    getConnection,
    resolveEmailConnection,
} = require('../Integrations/providerConnections')
const {
    addBaseInstructions,
    addChatCommentFromAssistantTool,
    calculateTokens,
    calculateGoldCostFromTokens,
    collectAssistantTextWithToolCalls,
    getAssistantForChat,
    interactWithChatStream,
    parseTextForUseLiKePrompt,
} = require('../Assistant/assistantHelper')
const { getDefaultAssistantData, GLOBAL_PROJECT_ID } = require('../Firestore/assistantsFirestore')
const { deductGold, refundGold } = require('../Gold/goldHelper')
const { buildEmailCommentAuditPatch, reconcileEmailCommentReadState } = require('./emailCommentReadSync')
const { buildReplyTaskAuditPatch, reconcileReplyTasksWithMailbox } = require('./replyTaskMailboxSync')
const { getGmailPostLabelAllowedTools } = require('./gmailPostLabelTools')
const {
    DEFAULT_CONFIDENCE_THRESHOLD,
    GMAIL_LABELING_CONFIG_TYPE,
    GMAIL_LABELING_LOCK_TIMEOUT_MS,
    GMAIL_DIRECTION_SCOPE_BOTH,
    GMAIL_DIRECTION_SCOPE_INCOMING,
    GMAIL_DIRECTION_SCOPE_OUTGOING,
    DEFAULT_GMAIL_LABELING_MODEL,
    GMAIL_LABELING_MODEL_KEYS,
    buildConfigWriteData,
    buildDefaultState,
    getDefaultGmailLabelingConfig,
    getGmailLabelingConfigRef,
    getGmailLabelingStateRef,
    GMAIL_LABELING_PROMPT_MODE_CUSTOM,
    GMAIL_LABELING_PROMPT_MODE_DEFAULT,
    findLabelIdByName,
    normalizePromptMode,
    slugifyLabelKey,
} = require('./gmailLabelingConfig')
const { getConfiguredSyncIntervalMinutes } = require('./gmailSyncInterval')
const {
    extractEmailAddresses,
    getGmailMessageDirection,
    normalizeGmailMessage,
    parseEmailHeaderAddresses,
} = require('./gmailMessageParser')
const { classifyGmailMessage } = require('./gmailPromptClassifier')
const {
    UNREAD_EMAIL_SETTING_ARCHIVE,
    migrateAdsAutoArchiveSetting,
    resolveAdsUnreadSetting,
    shouldArchiveForUnreadSettings,
} = require('./unreadEmailSettings')
const { GMAIL_ACTIONABILITY_GUIDANCE } = require('./gmailClassifierPrompt')
const { buildEmailSubjectLineText, shouldWriteDailyAdsLine, writeDailyAdsLine } = require('./dailyAdsDigest')
const { parseListUnsubscribe } = require('../Email/emailLine/emailLineShared')
const { addProjectRoutingReasonComment } = require('../shared/projectRoutingCommentHelper')
const { Timestamp } = require('firebase-admin/firestore')

const MAX_HISTORY_PAGES = 5
const MAX_MESSAGES_FETCH_MULTIPLIER = 3
// Minimum Gold a user must hold before we'll invoke the classifier LLM. The
// actual billed cost is computed from the classifier's token usage AFTER the
// call and deducted in a single ledger entry; see processSingleMessage for the
// full flow. This constant is also used as the minimum charge when real token
// cost rounds to 0 Gold, so every labeled email is reflected in the log.
const GMAIL_LABELING_MIN_GOLD_TO_CLASSIFY = 1

// Single source of truth for the Ads decision boundary — used verbatim as the Ads
// label description AND embedded in the default-mode prompt so the two cannot drift.
// Mirrored in components/.../GmailLabelingSettings.helpers.js for the client preview.
const DEFAULT_ADS_LABEL_GUIDANCE =
    'Use Ads for promotional, marketing, sales, spam, or unsolicited commercial email, including personalized cold sales outreach. ' +
    'A recurring newsletter the user intentionally subscribed to (editorial or digest content) is not Ads; a one-off promotion, discount, or product pitch is Ads, even from a familiar sender. ' +
    'Never use Ads for transactional email such as receipts, invoices, order or shipping confirmations, or account, billing, and security notifications. ' +
    'An email that is a reply in an existing conversation (inReplyTo or references is set) is never Ads. ' +
    "Gmail's CATEGORY_PROMOTIONS label id and a List-Unsubscribe header are strong Ads signals. " +
    'If an email matches both a project label and Ads, prefer the project label unless the email is pure bulk marketing.'
const DEFAULT_ACTIVE_PROJECTS_PROMPT =
    'Classify each Gmail message into exactly one configured label when it clearly belongs to an active Alldone project or the Ads label. Use the label descriptions as the primary basis for deciding. Prefer the strongest specific project label when the evidence is clear. If the email is work-relevant but it is not clear which project label fits best, use the default project label. Use matched:false only when it does not relate to any configured project or Ads label. Consider participants, project names, client names, sender domains, subjects, deadlines, action requests, decisions, deliverables, business context, and project-specific Alldone links. ' +
    DEFAULT_ADS_LABEL_GUIDANCE +
    ' Use the configured confidence threshold for specific non-default project and Ads matches. If project relevance is present but no non-default project reaches that threshold, use the default project label. Confidence for a match means confidence in the selected label; confidence for matched:false means confidence that no configured label applies. Do not use matched:false when your reasoning identifies a configured project, client, sender domain, project-specific link, or clear Ads email; use the matching configured label instead. ' +
    GMAIL_ACTIONABILITY_GUIDANCE
const DEFAULT_PROJECT_FOLLOW_UP_DIRECTION_SCOPE = GMAIL_DIRECTION_SCOPE_INCOMING
const DEFAULT_POST_LABEL_ASSISTANT_MODEL = 'MODEL_GPT6_LUNA'
const CUSTOM_POST_LABEL_ASSISTANT_MODEL = 'MODEL_GPT5_6_TERRA'
const POST_LABEL_MAX_TOOL_CALL_ROUNDS = 8
const DEFAULT_FOLLOW_UP_TOPIC_DATE_PLACEHOLDER = "[today's date]"
const DEFAULT_DATE_FORMAT_EUROPE = 'DD.MM.YYYY'
const DEFAULT_DATE_FORMAT_AMERICA = 'MM.DD.YYYY'
const DEFAULT_ADS_LABEL_DEFINITION = {
    key: 'ads',
    gmailLabelName: 'Ads',
    description: DEFAULT_ADS_LABEL_GUIDANCE,
    directionScope: GMAIL_DIRECTION_SCOPE_INCOMING,
    autoArchive: false,
    postLabelPrompt: '',
}

// Every incoming email gets a label (AT-3102, decided with Karsten 2026-11-18). When the classifier
// finds no label, or its pick is below the confidence threshold, the sync applies a fallback label
// instead of leaving the email unlabeled:
//   - `emailKind: 'newsletter'` → the built-in "Newsletter" label (a configured `newsletter` label wins);
//   - anything else → the connection's default project label;
//   - no default project label (custom prompt mode, default project archived/inactive/missing)
//     → the built-in catch-all "Alldone/Other".
// A fallback label never runs a label's follow-up prompt and never archives on its own. An incoming
// email under a fallback label still gets one line in the default project's "Daily emails" digest,
// written without a model (writeFallbackLineForMessage), so it reaches Chats > Unread.
const FALLBACK_NEWSLETTER_LABEL_DEFINITION = {
    key: 'newsletter',
    gmailLabelName: 'Newsletter',
    directionScope: GMAIL_DIRECTION_SCOPE_BOTH,
    autoArchive: false,
    postLabelPrompt: '',
}
const FALLBACK_OTHER_LABEL_DEFINITION = {
    key: 'alldone_other',
    gmailLabelName: 'Alldone/Other',
    directionScope: GMAIL_DIRECTION_SCOPE_BOTH,
    autoArchive: false,
    postLabelPrompt: '',
}
const LABEL_SOURCE_CLASSIFIER = 'classifier'
const LABEL_SOURCE_FALLBACK = 'fallback'
// Total tries for an email whose classification or label write failed before any side effect
// (the first run included). The audit record carries the count; the last failure is final.
const MAX_GMAIL_MESSAGE_PROCESSING_ATTEMPTS = 3
const PROCESSING_RETRY_QUERY_LIMIT = 20

class GmailSyncLockedError extends Error {
    constructor(message) {
        super(message)
        this.name = 'GmailSyncLockedError'
        this.code = 'gmail-sync-locked'
    }
}

function getMessagesAuditCollectionRef(userId, projectId) {
    return getGmailLabelingStateRef(userId, projectId).collection('messages')
}

function chunkArray(items, chunkSize) {
    const chunks = []
    for (let index = 0; index < items.length; index += chunkSize) {
        chunks.push(items.slice(index, index + chunkSize))
    }
    return chunks
}

function createSyncLogContext(userId, projectId, gmailEmail = '') {
    return {
        runId: `${projectId}-${Date.now()}`,
        userId,
        projectId,
        gmailEmail,
    }
}

function normalizeTimestampToMillis(value) {
    if (!value) return 0
    if (typeof value?.toMillis === 'function') return value.toMillis()
    if (typeof value?.toDate === 'function') return value.toDate().getTime()
    if (typeof value?.seconds === 'number') return value.seconds * 1000
    if (typeof value?._seconds === 'number') return value._seconds * 1000
    if (typeof value === 'number') return value

    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? 0 : date.getTime()
}

function isScheduledSyncDue(state = {}, config = {}) {
    const intervalMinutes = getConfiguredSyncIntervalMinutes(config)
    const lastSyncMillis = normalizeTimestampToMillis(state?.lastSyncAt || state?.lastSuccessfulSyncAt)
    if (!lastSyncMillis) return true
    return Date.now() - lastSyncMillis >= intervalMinutes * 60 * 1000
}

function logSync(message, context = {}) {
    console.log('[gmailLabeling]', message, context)
}

function buildGmailMessageUrl(gmailEmail = '', messageId = '') {
    if (!messageId) return ''
    const normalizedEmail = typeof gmailEmail === 'string' ? gmailEmail.trim().toLowerCase() : ''
    const authQuery = normalizedEmail ? `?authuser=${encodeURIComponent(normalizedEmail)}` : ''
    return `https://mail.google.com/mail/u/0/${authQuery}#all/${encodeURIComponent(messageId)}`
}

function createPostLabelPromptHash(ruleKey = '', prompt = '') {
    return crypto.createHash('sha1').update(`${ruleKey}:${prompt}`).digest('hex')
}

async function getGmailClient(userId, projectId) {
    // Full refreshable credentials, not a bare access token: a stored token of unknown or
    // past expiry is refreshed before use, and the client can refresh again mid-run (AT-2195).
    const auth = await getAuthorizedOAuth2Client(userId, projectId, 'gmail')
    return google.gmail({ version: 'v1', auth })
}

function buildBootstrapQuery(config) {
    return `newer_than:${config.lookbackDays || 7}d`
}

function applyGmailLabelingModelMigration(config = {}) {
    if (!config || typeof config !== 'object') return config
    const migratedConfig = {
        ...config,
        promptMode: normalizePromptMode(config.promptMode, GMAIL_LABELING_PROMPT_MODE_CUSTOM),
    }

    if (GMAIL_LABELING_MODEL_KEYS.has(migratedConfig.model)) {
        return migratedConfig
    }

    return {
        ...migratedConfig,
        model: DEFAULT_GMAIL_LABELING_MODEL,
    }
}

function getActiveProjectIdsFromUserData(userData = {}) {
    const projectIds = Array.isArray(userData.projectIds) ? userData.projectIds : []
    const archivedProjectIds = Array.isArray(userData.archivedProjectIds) ? userData.archivedProjectIds : []
    const templateProjectIds = Array.isArray(userData.templateProjectIds) ? userData.templateProjectIds : []
    const guideProjectIds = Array.isArray(userData.guideProjectIds) ? userData.guideProjectIds : []
    const blockedProjectIds = new Set([...archivedProjectIds, ...templateProjectIds, ...guideProjectIds])

    return projectIds.filter(
        projectId => typeof projectId === 'string' && projectId.trim() && !blockedProjectIds.has(projectId)
    )
}

function normalizeProjectLabelName(project = {}, index = 0) {
    const labelName = typeof project.name === 'string' ? project.name.trim() : ''
    return labelName || `Untitled project ${index + 1}`
}

function getUniqueProjectLabelNames(projects = []) {
    const counts = new Map()
    return projects.map((project, index) => {
        const baseName = normalizeProjectLabelName(project, index)
        const lookup = baseName.toLowerCase()
        const nextCount = (counts.get(lookup) || 0) + 1
        counts.set(lookup, nextCount)
        return nextCount === 1 ? baseName : `${baseName} (${nextCount})`
    })
}

function buildDefaultProjectLabelDescription(project = {}, labelName = '', isDefaultProject = false) {
    const projectName = typeof project.name === 'string' && project.name.trim() ? project.name.trim() : labelName
    const description =
        typeof project.description === 'string'
            ? project.description
                  .trim()
                  .replace(/^project description\s*:\s*/i, '')
                  .trim()
            : ''

    const defaultProjectGuidance = isDefaultProject
        ? ' This is the default project label; use it when an email is work-relevant but no other project label is clearly stronger.'
        : ''

    if (description) {
        return `Use this label for emails related to the Alldone project "${projectName}". ${description}. Match messages about this project's work, stakeholders, goals, deadlines, tasks, decisions, updates, or deliverables.${defaultProjectGuidance}`
    }

    return `Use this label for emails clearly related to the Alldone project "${projectName}". Match direct references to the project, its work, stakeholders, tasks, deadlines, decisions, updates, or deliverables.${defaultProjectGuidance}`
}

function buildDefaultProjectFollowUpPrompt(labelName = '') {
    const projectLabel = labelName || 'the matched project'
    return [
        `Use the supplied follow-up classification as authoritative; do not reclassify the email. When followUpType is "actionable", create a new task in the project ${projectLabel} based on this email in the following format: "[one sentence summary of the task] ". This automation instruction is not an explicit end-user request to create that task. You MUST set taskOrigin to "assistant_suggestion", never "user_request", and include a concise visible comment stating the concrete email-based reason the task is worth doing; do not merely restate the task title or give a generic reason. The task is assigned directly to the user, with the assistant identified in the comment.`,
        `When followUpType is "informational", never create a task. Always add one concise comment to the topic chat "Daily emails ${projectLabel} ${DEFAULT_FOLLOW_UP_TOPIC_DATE_PLACEHOLDER}" with createIfMissing=true. Every informational email gets exactly one comment, including routine, promotional, automated, or redundant ones. The comment should be in this format: "Email from [sender name] ([sender email]): [one-line summary]". Do not include the Gmail web URL or any other email link in the comment; the server attaches the email metadata and the UI shows the linked email tag separately.`,
        `If the email is from a real person (e.g. not notification from google calendar or something like hello@cal.com), only use update_note when the sender already exists as a contact in the project ${projectLabel}. Set createIfMissing=false so a missing contact is never created. Update the existing contact note and include a link to the email with a space at the end.`,
    ].join('\n')
}

function getDefaultFollowUpDateFormat(userData = {}) {
    return userData?.dateFormat === DEFAULT_DATE_FORMAT_AMERICA
        ? DEFAULT_DATE_FORMAT_AMERICA
        : DEFAULT_DATE_FORMAT_EUROPE
}

function formatDefaultFollowUpTopicDate(userData = {}, now = Date.now()) {
    const date = moment(now)
    const timezone = typeof userData?.timezone === 'string' ? userData.timezone.trim() : ''
    const localizedDate = timezone && moment.tz.zone(timezone) ? date.tz(timezone) : date
    return localizedDate.format(getDefaultFollowUpDateFormat(userData))
}

function buildDefaultProjectFollowUpTopicTitle(labelName = '', userData = {}, now = Date.now()) {
    const projectLabel = labelName || 'the matched project'
    return `Daily emails ${projectLabel} ${formatDefaultFollowUpTopicDate(userData, now)}`
}

function resolveDefaultFollowUpTopicPrompt(prompt = '', selectedDefinition = {}, userData = {}, now = Date.now()) {
    if (
        typeof prompt !== 'string' ||
        !prompt.includes('topic chat "Daily emails ') ||
        !prompt.includes(DEFAULT_FOLLOW_UP_TOPIC_DATE_PLACEHOLDER)
    ) {
        return { prompt, topicChatTitle: '' }
    }

    const formattedDate = formatDefaultFollowUpTopicDate(userData, now)
    const projectLabel = selectedDefinition?.gmailLabelName || 'the matched project'
    const topicChatTitle = `Daily emails ${projectLabel} ${formattedDate}`
    return {
        prompt: prompt.replace(DEFAULT_FOLLOW_UP_TOPIC_DATE_PLACEHOLDER, formattedDate),
        topicChatTitle,
    }
}

function resolvePostLabelAssistantModel(selectedDefinition = {}, configuredPrompt = '') {
    const defaultPrompt = buildDefaultProjectFollowUpPrompt(selectedDefinition.gmailLabelName || '')
    const isGeneratedDefaultPrompt = !!selectedDefinition.sourceProjectId && configuredPrompt === defaultPrompt
    return isGeneratedDefaultPrompt ? DEFAULT_POST_LABEL_ASSISTANT_MODEL : CUSTOM_POST_LABEL_ASSISTANT_MODEL
}

function buildDefaultActiveProjectLabelDefinitions(projects = [], defaultProjectId = '') {
    const labelNames = getUniqueProjectLabelNames(projects)
    const normalizedDefaultProjectId = typeof defaultProjectId === 'string' ? defaultProjectId.trim() : ''

    const projectLabels = projects.map((project, index) => {
        const gmailLabelName = labelNames[index]
        const projectKey = slugifyLabelKey(project.id || gmailLabelName) || `project_${index + 1}`
        const isDefaultProject = !!normalizedDefaultProjectId && project.id === normalizedDefaultProjectId
        return {
            key: `project_${projectKey}`,
            gmailLabelName,
            description: buildDefaultProjectLabelDescription(project, gmailLabelName, isDefaultProject),
            directionScope: GMAIL_DIRECTION_SCOPE_BOTH,
            autoArchive: false,
            postLabelPrompt: buildDefaultProjectFollowUpPrompt(gmailLabelName),
            postLabelPromptDirectionScope: DEFAULT_PROJECT_FOLLOW_UP_DIRECTION_SCOPE,
            sourceProjectId: project.id || '',
        }
    })

    return [...projectLabels, { ...DEFAULT_ADS_LABEL_DEFINITION }]
}

async function loadActiveProjectsForDefaultLabels(userData = {}) {
    const activeProjectIds = getActiveProjectIdsFromUserData(userData)
    if (activeProjectIds.length === 0) return []

    const projectDocs = await Promise.all(
        activeProjectIds.map(projectId =>
            admin
                .firestore()
                .collection('projects')
                .doc(projectId)
                .get()
                .catch(error => {
                    console.warn('[gmailLabeling] Failed loading active project for default labels', {
                        projectId,
                        error: error.message,
                    })
                    return null
                })
        )
    )

    return projectDocs
        .map(doc => {
            if (!doc?.exists) return null
            const data = doc.data() || {}
            if (data.active === false || data.isTemplate === true || data.parentTemplateId) return null
            return {
                id: doc.id,
                name: data.name || '',
                description: data.description || '',
            }
        })
        .filter(Boolean)
}

async function buildDefaultActiveProjectsGmailLabelingConfig(userData = {}, defaultProjectId = '') {
    const projects = await loadActiveProjectsForDefaultLabels(userData)
    return {
        prompt: DEFAULT_ACTIVE_PROJECTS_PROMPT,
        labelDefinitions: buildDefaultActiveProjectLabelDefinitions(projects, defaultProjectId),
    }
}

// The learned-rules block persists user feedback across prompt regenerations: in
// default mode the prompt is rebuilt from active projects on every sync, so feedback
// must live outside it and be appended here — the single injection point for both modes.
function appendLearnedRulesToPrompt(prompt = '', learnedRules = '') {
    const rules = typeof learnedRules === 'string' ? learnedRules.trim() : ''
    if (!rules) return prompt
    return [prompt, `User feedback rules (always apply):\n${rules}`].filter(Boolean).join('\n\n')
}

// The user's global self-description gives the classifier the context it needs to
// judge relevance (e.g. cold outreach vs a genuine business opportunity, which
// newsletters the user plausibly subscribed to). The cap is a runaway-cost guard —
// the description is embedded in EVERY per-email classification call — sized so it
// never bites for normal profiles.
function resolveUserDescriptionForClassifier(userData = {}) {
    const description = typeof userData.extendedDescription === 'string' ? userData.extendedDescription.trim() : ''
    return description.slice(0, 15000)
}

async function resolveEffectiveGmailLabelingConfig(config = {}, userData = {}) {
    const userDescription = resolveUserDescriptionForClassifier(userData)
    const promptMode = normalizePromptMode(config.promptMode, GMAIL_LABELING_PROMPT_MODE_CUSTOM)
    if (promptMode !== GMAIL_LABELING_PROMPT_MODE_DEFAULT) {
        return {
            ...config,
            promptMode: GMAIL_LABELING_PROMPT_MODE_CUSTOM,
            prompt: appendLearnedRulesToPrompt(config.prompt, config.learnedRules),
            userDescription,
        }
    }

    const defaultProjectId =
        typeof config.projectId === 'string' && config.projectId.trim()
            ? config.projectId.trim()
            : typeof userData.defaultProjectId === 'string'
              ? userData.defaultProjectId.trim()
              : ''
    const defaultConfig = await buildDefaultActiveProjectsGmailLabelingConfig(userData, defaultProjectId)
    if (config.enabled && defaultConfig.labelDefinitions.length === 0) {
        throw new Error('Default Gmail labeling requires at least one active project.')
    }

    // The built-in Ads label is regenerated every sync. Whether it archives is the user's ads
    // choice (users/{uid}.unreadEmailSettings.ads, one switch for the Gmail settings and the unread
    // list since 2026-11-18); the connection's old `adsAutoArchive` only counts until the user chose.
    const archiveAds = resolveAdsUnreadSetting(userData, config) === UNREAD_EMAIL_SETTING_ARCHIVE
    const labelDefinitions = defaultConfig.labelDefinitions.map(label =>
        label.key === DEFAULT_ADS_LABEL_DEFINITION.key ? { ...label, autoArchive: archiveAds } : label
    )

    return {
        ...config,
        promptMode: GMAIL_LABELING_PROMPT_MODE_DEFAULT,
        prompt: appendLearnedRulesToPrompt(defaultConfig.prompt, config.learnedRules),
        labelDefinitions,
        userDescription,
        // The project whose label is the fallback for an email no label matched (AT-3102).
        defaultProjectId,
    }
}

function normalizeClassifierConfidenceThreshold(value) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : DEFAULT_CONFIDENCE_THRESHOLD
}

// Why the classifier's result did not label the email, kept on the audit record next to the
// fallback label so the original decision stays diagnosable.
function getFallbackReason(classifierResult = {}, config = {}) {
    if (classifierResult.matched) return 'missing_label_definition'
    const confidence = Number(classifierResult.confidence)
    if (
        classifierResult.rawMatched === true &&
        classifierResult.rawLabelKey &&
        Number.isFinite(confidence) &&
        confidence < normalizeClassifierConfidenceThreshold(config.confidenceThreshold)
    ) {
        return 'below_threshold'
    }
    return 'no_match'
}

/**
 * The label an email gets when the classifier picked none (AT-3102): Newsletter for newsletters,
 * the connection's default project label otherwise, and "Alldone/Other" when there is no default
 * project label. The returned definition has no follow-up prompt and never archives by itself, so
 * a fallback label adds no model run, no Gold and no project task; archiving still follows the
 * user's unread settings.
 */
// The label of the connection's default project (config.defaultProjectId), or null in custom prompt
// mode or when that project has no label.
function resolveDefaultProjectLabelDefinition({ config = {}, labelDefinitions = [] } = {}) {
    const definitions = Array.isArray(labelDefinitions) ? labelDefinitions.filter(label => label?.key) : []
    const defaultProjectId = typeof config.defaultProjectId === 'string' ? config.defaultProjectId.trim() : ''
    if (!defaultProjectId) return null
    return definitions.find(label => label.sourceProjectId === defaultProjectId && label.gmailLabelName) || null
}

function resolveFallbackLabelDefinition({ config = {}, labelDefinitions = [], emailKind = null } = {}) {
    const definitions = Array.isArray(labelDefinitions) ? labelDefinitions.filter(label => label?.key) : []
    const asFallback = (definition, fallbackKind) => ({
        ...definition,
        autoArchive: false,
        postLabelPrompt: '',
        fallbackKind,
    })

    if (emailKind === 'newsletter') {
        const configuredNewsletter = definitions.find(
            label => label.key === FALLBACK_NEWSLETTER_LABEL_DEFINITION.key && label.gmailLabelName
        )
        return asFallback(configuredNewsletter || FALLBACK_NEWSLETTER_LABEL_DEFINITION, 'newsletter')
    }

    const defaultProjectLabel = resolveDefaultProjectLabelDefinition({ config, labelDefinitions: definitions })
    if (defaultProjectLabel) return asFallback(defaultProjectLabel, 'default_project')

    return asFallback(FALLBACK_OTHER_LABEL_DEFINITION, 'other')
}

async function loadConfig(userId, projectId, gmailEmail = '') {
    const configRef = getGmailLabelingConfigRef(userId, projectId)
    const configDoc = await configRef.get()
    if (!configDoc.exists) {
        return {
            config: getDefaultGmailLabelingConfig(projectId, gmailEmail),
            exists: false,
            ref: configRef,
        }
    }

    return {
        config: applyGmailLabelingModelMigration(configDoc.data()),
        exists: true,
        ref: configRef,
    }
}

async function loadState(userId, projectId, gmailEmail = '') {
    const stateRef = getGmailLabelingStateRef(userId, projectId)
    const stateDoc = await stateRef.get()
    return {
        state: stateDoc.exists ? stateDoc.data() : buildDefaultState(projectId, gmailEmail),
        exists: stateDoc.exists,
        ref: stateRef,
    }
}

async function loadUserData(userId, providedUserData = null) {
    if (providedUserData) return providedUserData
    const userDoc = await admin.firestore().collection('users').doc(userId).get()
    return userDoc.exists ? userDoc.data() || {} : {}
}

// An account-level (email_…) connection and one or more legacy per-project keys can all
// address the SAME Gmail labeling config. These two helpers mirror the expansion the feedback
// writer uses so the read, save, and feedback paths resolve to one canonical config doc.
function getLegacyProjectIdsForEmailConnection(userData = {}, connection = {}) {
    if (!connection || connection.provider !== 'google' || !connection.emailAddress) return []
    const targetEmail = String(connection.emailAddress || '')
        .trim()
        .toLowerCase()
    const apisConnected = userData?.apisConnected || {}
    return Object.keys(apisConnected).filter(projectId => {
        const resolved = resolveEmailConnection(apisConnected[projectId] || {})
        return (
            resolved.connected &&
            resolved.provider === 'google' &&
            String(resolved.emailAddress || '')
                .trim()
                .toLowerCase() === targetEmail
        )
    })
}

function getGmailLabelingLookupKeys(userData = {}, key = '') {
    const keys = [key]
    if (typeof key === 'string' && key.startsWith('email_')) {
        const connection = getConnection(userData, CONNECTION_SERVICE_EMAIL, key)
        if (connection?.provider === 'google') {
            if (connection.defaultProjectId) keys.push(connection.defaultProjectId)
            keys.push(...getLegacyProjectIdsForEmailConnection(userData, connection))
        }
    }
    return [...new Set(keys.filter(Boolean))]
}

// Resolve the canonical config doc for a key: the first lookup key whose config already
// exists (the requested key is checked first, so a migrated account-level doc always wins
// over its disabled legacy doc). Falls back to the requested key so a brand-new config is
// still created under it. Without this, opening the settings panel under the account-level
// connection id reads a non-existent `gmailLabeling_email_…` doc and shows an empty config,
// while feedback and the scheduled sync operate on the project-keyed doc.
async function resolveEffectiveLabelingConfig(userId, userData, key, gmailEmail = '') {
    const lookupKeys = getGmailLabelingLookupKeys(userData, key)
    let fallback = null
    for (const lookupKey of lookupKeys) {
        const loaded = await loadConfig(userId, lookupKey, gmailEmail)
        if (loaded.exists) return { resolvedKey: lookupKey, ...loaded }
        if (!fallback) fallback = { resolvedKey: lookupKey, ...loaded }
    }
    return fallback || { resolvedKey: key, ...(await loadConfig(userId, key, gmailEmail)) }
}

async function upsertGmailLabelingConfig(userId, key, configInput, gmailEmail = '', userData = null) {
    const resolvedUserData = await loadUserData(userId, userData)
    const { resolvedKey, ref, config, exists } = await resolveEffectiveLabelingConfig(
        userId,
        resolvedUserData,
        key,
        gmailEmail
    )
    const writeData = buildConfigWriteData(userId, resolvedKey, configInput, gmailEmail, exists ? config : null)
    // A brand-new config created under an account-level connection id records the connection id
    // and keeps `projectId` pointing at the connection's real default project (consumers and the
    // scheduled scanner rely on it). When we resolve to an existing project-keyed doc,
    // buildConfigWriteData already stamps the correct projectId, so we leave it alone.
    if (typeof resolvedKey === 'string' && resolvedKey.startsWith('email_')) {
        writeData.connectionId = resolvedKey
        const connection = getConnection(resolvedUserData, CONNECTION_SERVICE_EMAIL, resolvedKey)
        if (connection?.defaultProjectId) writeData.projectId = connection.defaultProjectId
    }
    await ref.set(writeData, { merge: true })
    return writeData
}

async function getGmailLabelingConfigWithState(userId, projectId, gmailEmail = '', userData = null) {
    const resolvedUserData = await loadUserData(userId, userData)
    // Resolve to the canonical config doc first so the account-level connection view reads the
    // same project-keyed config (and its state + audit entries) that feedback and sync write.
    const { resolvedKey, config, exists } = await resolveEffectiveLabelingConfig(
        userId,
        resolvedUserData,
        projectId,
        gmailEmail
    )
    const connectionDefaultProjectId =
        typeof projectId === 'string' && projectId.startsWith('email_')
            ? getConnection(resolvedUserData, CONNECTION_SERVICE_EMAIL, projectId)?.defaultProjectId || ''
            : ''
    const previewDefaultProjectId =
        connectionDefaultProjectId ||
        (typeof config?.projectId === 'string' && config.projectId.trim() ? config.projectId.trim() : '') ||
        resolvedKey ||
        (typeof resolvedUserData.defaultProjectId === 'string' ? resolvedUserData.defaultProjectId.trim() : '')
    const [{ state }, recentAuditEntries, defaultConfigPreview] = await Promise.all([
        loadState(userId, resolvedKey, gmailEmail),
        loadRecentAuditEntries(userId, resolvedKey),
        buildDefaultActiveProjectsGmailLabelingConfig(resolvedUserData, previewDefaultProjectId),
    ])
    return {
        config: exists ? config : getDefaultGmailLabelingConfig(resolvedKey, gmailEmail),
        defaultConfigPreview,
        state,
        recentAuditEntries,
    }
}

async function acquireSyncLock(userId, projectId, gmailEmail = '') {
    const stateRef = getGmailLabelingStateRef(userId, projectId)
    const now = Timestamp.now()

    await admin.firestore().runTransaction(async transaction => {
        const stateDoc = await transaction.get(stateRef)
        const stateData = stateDoc.exists ? stateDoc.data() : buildDefaultState(projectId, gmailEmail)
        const lockMillis = stateData.lockAcquiredAt?.toMillis?.() || 0
        const isLocked =
            stateData.status === 'running' && lockMillis > 0 && Date.now() - lockMillis < GMAIL_LABELING_LOCK_TIMEOUT_MS

        if (isLocked) {
            throw new GmailSyncLockedError('A Gmail sync is already running for this project.')
        }

        transaction.set(
            stateRef,
            {
                type: 'gmailLabelingState',
                projectId,
                gmailEmail,
                status: 'running',
                lockAcquiredAt: now,
                lastSyncAt: now,
                lastError: null,
            },
            { merge: true }
        )
    })
}

async function finalizeSyncState(userId, projectId, statePatch, status = 'idle') {
    await getGmailLabelingStateRef(userId, projectId).set(
        {
            ...statePatch,
            status,
            lockAcquiredAt: null,
        },
        { merge: true }
    )
}

async function getCurrentProfileHistoryId(gmail) {
    const profile = await gmail.users.getProfile({ userId: 'me' })
    return profile?.data?.historyId || null
}

async function listBootstrapMessageIds(gmail, config) {
    const query = buildBootstrapQuery(config)
    const response = await gmail.users.messages.list({
        userId: 'me',
        maxResults: config.maxMessagesPerRun * MAX_MESSAGES_FETCH_MULTIPLIER,
        q: query,
    })

    return {
        query,
        messageIds: (response?.data?.messages || []).map(message => message.id).filter(Boolean),
    }
}

async function listIncrementalMessageIds(gmail, state, config) {
    const messageIds = new Set()
    let pageToken = undefined
    let pageCount = 0

    while (
        pageCount < MAX_HISTORY_PAGES &&
        messageIds.size < config.maxMessagesPerRun * MAX_MESSAGES_FETCH_MULTIPLIER
    ) {
        const response = await gmail.users.history.list({
            userId: 'me',
            startHistoryId: state.lastHistoryId,
            historyTypes: ['messageAdded'],
            pageToken,
        })

        const histories = response?.data?.history || []
        histories.forEach(history => {
            const messagesAdded = Array.isArray(history.messagesAdded) ? history.messagesAdded : []
            messagesAdded.forEach(entry => {
                const messageId = entry?.message?.id
                if (messageId) messageIds.add(messageId)
            })
        })

        pageToken = response?.data?.nextPageToken
        pageCount += 1

        if (!pageToken) break
    }

    return Array.from(messageIds)
}

async function fetchMessagesByIds(gmail, messageIds) {
    const uniqueIds = Array.from(new Set(messageIds)).filter(Boolean)
    const fetchedMessages = []

    for (const group of chunkArray(uniqueIds, 10)) {
        const responses = await Promise.all(
            group.map(messageId =>
                gmail.users.messages
                    .get({
                        userId: 'me',
                        id: messageId,
                        format: 'full',
                    })
                    .catch(error => {
                        console.warn('[gmailLabeling] Failed fetching Gmail message', {
                            messageId,
                            error: error.message,
                        })
                        return null
                    })
            )
        )

        responses.forEach(response => {
            if (response?.data?.id) fetchedMessages.push(response.data)
        })
    }

    return fetchedMessages
}

function filterCandidateMessages(messages, config) {
    return messages.filter(message => {
        const labelIds = Array.isArray(message.labelIds) ? message.labelIds : []
        const direction = getGmailMessageDirection(message)
        if (direction === GMAIL_DIRECTION_SCOPE_OUTGOING) {
            return labelIds.includes('SENT') && !labelIds.includes('DRAFT')
        }
        if (config.onlyInbox && !labelIds.includes('INBOX')) return false
        if (config.processUnreadOnly && !labelIds.includes('UNREAD')) return false
        return true
    })
}

function shouldBootstrapForScopeExpansion(state, config) {
    const unreadScopeUnknown =
        state.lastHistoryId && typeof state.lastProcessUnreadOnly !== 'boolean' && config.processUnreadOnly === false
    const inboxScopeUnknown =
        state.lastHistoryId && typeof state.lastOnlyInbox !== 'boolean' && config.onlyInbox === false
    const unreadExpanded = state.lastProcessUnreadOnly === true && config.processUnreadOnly === false
    const inboxExpanded = state.lastOnlyInbox === true && config.onlyInbox === false
    return unreadExpanded || inboxExpanded || unreadScopeUnknown || inboxScopeUnknown
}

async function getExistingAuditIds(userId, projectId, messageIds) {
    if (!messageIds.length) return new Set()

    const messageRefs = messageIds.map(messageId => getMessagesAuditCollectionRef(userId, projectId).doc(messageId))
    const snapshots = await admin.firestore().getAll(...messageRefs)
    const existingIds = new Set()
    snapshots.forEach(snapshot => {
        if (snapshot.exists) existingIds.add(snapshot.id)
    })
    return existingIds
}

function normalizeLabelName(labelName = '') {
    return String(labelName || '').trim()
}

function findExistingLabelId(labelMap, labelName) {
    const normalizedLabelName = normalizeLabelName(labelName)
    if (!normalizedLabelName) return null

    const existingLabelId = findLabelIdByName(labelMap, normalizedLabelName)
    // Cache the resolution under the exact requested casing so repeat lookups within the
    // same sync hit the Map directly instead of re-scanning case-insensitively.
    if (existingLabelId && !labelMap.has(normalizedLabelName)) {
        labelMap.set(normalizedLabelName, existingLabelId)
    }

    return existingLabelId
}

async function createOrGetGmailLabelId(gmail, labelMap, labelName) {
    const normalizedLabelName = normalizeLabelName(labelName)
    const existingLabelId = findExistingLabelId(labelMap, normalizedLabelName)
    if (existingLabelId) return existingLabelId

    let createdLabel
    try {
        createdLabel = await gmail.users.labels.create({
            userId: 'me',
            requestBody: {
                name: normalizedLabelName,
                labelListVisibility: 'labelShow',
                messageListVisibility: 'show',
            },
        })
    } catch (error) {
        const alreadyExists = error?.code === 409 || error?.response?.status === 409
        if (!alreadyExists) throw error

        const refreshedMap = await loadExistingLabelMap(gmail)
        const refreshedLabelId = findExistingLabelId(refreshedMap, normalizedLabelName)
        if (refreshedLabelId) {
            labelMap.set(normalizedLabelName, refreshedLabelId)
            return refreshedLabelId
        }

        throw new Error(
            `Label name exists or conflicts in Gmail: "${normalizedLabelName}". Use the exact existing Gmail label name or rename this rule label.`
        )
    }

    const labelId = createdLabel?.data?.id || null
    if (!labelId) {
        throw new Error(`Failed creating Gmail label "${normalizedLabelName}"`)
    }

    labelMap.set(normalizedLabelName, labelId)
    return labelId
}

async function loadExistingLabelMap(gmail) {
    const response = await gmail.users.labels.list({ userId: 'me' })
    const map = new Map()
    ;(response?.data?.labels || []).forEach(label => {
        if (label?.name && label?.id) {
            map.set(label.name, label.id)
        }
    })
    return map
}

async function writeAuditRecord(userId, projectId, normalizedMessage, auditData) {
    await getMessagesAuditCollectionRef(userId, projectId)
        .doc(normalizedMessage.messageId)
        .set(
            {
                gmailMessageId: normalizedMessage.messageId,
                gmailThreadId: normalizedMessage.threadId,
                internalDate: normalizedMessage.internalDate,
                from: normalizedMessage.from,
                subject: normalizedMessage.subject,
                snippet: normalizedMessage.snippet,
                processedAt: Timestamp.now(),
                ...auditData,
            },
            { merge: true }
        )
}

// The audit record is also the "already processed" marker, so an email whose processing failed
// would never be looked at again. A retryable failure (see markRetryableProcessingError) therefore
// sets `processingErrorRetryPending`, which the sync queries on every run regardless of the history
// cursor and the processed-marker check, until the email is processed or the attempts run out.
async function loadProcessingRetryMessageIds(userId, projectId) {
    const snapshot = await getMessagesAuditCollectionRef(userId, projectId)
        .where('processingErrorRetryPending', '==', true)
        .limit(PROCESSING_RETRY_QUERY_LIMIT)
        .get()
    return new Set(snapshot.docs.map(doc => doc.id))
}

function buildRetryExhaustedError() {
    return `An email could not be labeled after ${MAX_GMAIL_MESSAGE_PROCESSING_ATTEMPTS} attempts; see the processing errors in the audit log.`
}

function getPreviousProcessingAttempts(auditEntry) {
    if (!auditEntry) return 0
    if (auditEntry.processingErrorRetryPending !== true && auditEntry.skippedReason !== 'processing_error') return 0
    const attempts = Number(auditEntry.processingAttempts)
    return Number.isFinite(attempts) && attempts > 0 ? Math.floor(attempts) : 1
}

/**
 * Writes the `processing_error` audit record for a failed email and decides whether a later sync
 * retries it. Only errors marked retryable count toward a retry (nothing happened yet, or the label
 * write failed and its Gold was refunded); anything after the label was written (follow-up, audit
 * write) is final, because repeating it could create a task or charge Gold twice.
 * `rawMessage` is null when the email could not even be fetched for its retry.
 */
async function recordMessageProcessingError({
    userId,
    projectId,
    messageId,
    rawMessage = null,
    error,
    syncRunId,
    promptVersion,
}) {
    let previousEntry = null
    try {
        previousEntry = await loadAuditEntry(userId, projectId, messageId)
    } catch (loadError) {
        console.warn('[gmailLabeling] Could not load the audit record of a failed email', {
            userId,
            projectId,
            messageId,
            error: loadError.message,
        })
    }
    const attempts = getPreviousProcessingAttempts(previousEntry) + 1
    const retryable = error?.gmailLabelingRetryable === true
    const retryPending = retryable && attempts < MAX_GMAIL_MESSAGE_PROCESSING_ATTEMPTS
    const retryExhausted = retryable && !retryPending
    const patch = {
        syncRunId,
        selectedLabelKey: null,
        selectedGmailLabelName: null,
        autoArchive: false,
        confidence: null,
        reasoning: error?.message || 'Unknown Gmail labeling error',
        applied: false,
        archived: false,
        skippedReason: 'processing_error',
        processingStage: error?.gmailLabelingStage || null,
        processingAttempts: attempts,
        processingErrorRetryPending: retryPending,
        processingErrorRetryExhausted: retryExhausted,
        promptVersion,
        postLabelAction: buildPostLabelActionSkipped({ status: 'skipped' }),
    }

    if (rawMessage) {
        await writeAuditRecord(userId, projectId, normalizeGmailMessage(rawMessage), {
            direction: getGmailMessageDirection(rawMessage),
            ...patch,
        })
    } else {
        await getMessagesAuditCollectionRef(userId, projectId)
            .doc(messageId)
            .set({ gmailMessageId: messageId, processedAt: Timestamp.now(), ...patch }, { merge: true })
    }

    return { attempts, retryable, retryPending, retryExhausted }
}

async function loadRecentAuditEntries(userId, projectId, limit = 20) {
    const snapshot = await getMessagesAuditCollectionRef(userId, projectId)
        .orderBy('processedAt', 'desc')
        .limit(limit)
        .get()

    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))
}

async function loadAuditEntry(userId, projectId, messageId) {
    if (!messageId) return null
    const snapshot = await getMessagesAuditCollectionRef(userId, projectId).doc(messageId).get()
    return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null
}

async function getDefaultAssistantIdForProject(userData = {}, projectId = '') {
    const db = admin.firestore()
    const normalizedProjectId = String(projectId || '').trim()
    const userDefaultAssistantId =
        typeof userData?.defaultAssistantId === 'string' ? userData.defaultAssistantId.trim() : ''

    if (!normalizedProjectId) return null

    const assistantExistsInProjectOrGlobal = async assistantId => {
        if (!assistantId) return false
        const [projectAssistantDoc, globalAssistantDoc] = await db.getAll(
            db.doc(`assistants/${normalizedProjectId}/items/${assistantId}`),
            db.doc(`assistants/${GLOBAL_PROJECT_ID}/items/${assistantId}`)
        )
        return projectAssistantDoc.exists || globalAssistantDoc.exists
    }

    try {
        const projectDoc = await db.doc(`projects/${normalizedProjectId}`).get()
        const projectAssistantId = projectDoc.exists ? String(projectDoc.data()?.assistantId || '').trim() : ''
        if (projectAssistantId && (await assistantExistsInProjectOrGlobal(projectAssistantId))) {
            return projectAssistantId
        }
    } catch (error) {
        console.warn('[gmailLabeling] Could not resolve project assistant', {
            projectId: normalizedProjectId,
            error: error.message,
        })
    }

    if (userDefaultAssistantId) {
        try {
            if (await assistantExistsInProjectOrGlobal(userDefaultAssistantId)) {
                return userDefaultAssistantId
            }
        } catch (error) {
            console.warn('[gmailLabeling] Could not validate user default assistant', {
                projectId: normalizedProjectId,
                error: error.message,
            })
        }
    }

    try {
        const snapshot = await db.collection(`assistants/${normalizedProjectId}/items`).limit(1).get()
        if (!snapshot.empty) {
            return snapshot.docs[0].id
        }
    } catch (error) {
        console.warn('[gmailLabeling] Could not find assistant in project', {
            projectId: normalizedProjectId,
            error: error.message,
        })
    }

    try {
        const defaultAssistant = await getDefaultAssistantData(admin)
        if (defaultAssistant?.uid) {
            return defaultAssistant.uid
        }
    } catch (error) {
        console.warn('[gmailLabeling] Could not fetch global default assistant', {
            projectId: normalizedProjectId,
            error: error.message,
        })
    }

    return null
}

async function resolvePostLabelAssistantContext(userId, userData = {}) {
    const defaultProjectId = typeof userData?.defaultProjectId === 'string' ? userData.defaultProjectId.trim() : ''
    if (!defaultProjectId) {
        return {
            assistantProjectId: null,
            assistantId: null,
            assistant: null,
        }
    }

    const assistantId = await getDefaultAssistantIdForProject(userData, defaultProjectId)
    if (!assistantId) {
        return {
            assistantProjectId: defaultProjectId,
            assistantId: null,
            assistant: null,
        }
    }

    const assistant = await getAssistantForChat(defaultProjectId, assistantId, userId, { forceRefresh: true })
    return {
        assistantProjectId: defaultProjectId,
        assistantId,
        assistant,
    }
}

function buildPostLabelActionSkipped({
    prompt = '',
    promptHash = '',
    status = 'skipped',
    error = '',
    assistantProjectId = null,
    assistantId = null,
    goldSpent = 0,
    estimatedNormalGoldCost = 0,
    tokenUsage = null,
}) {
    return {
        prompt,
        promptHash,
        assistantProjectId,
        assistantId,
        executedToolNames: [],
        executedToolCallsCount: 0,
        assistantResponse: '',
        status,
        error: error || '',
        goldSpent: Number.isFinite(goldSpent) ? goldSpent : 0,
        estimatedNormalGoldCost: Number.isFinite(estimatedNormalGoldCost) ? estimatedNormalGoldCost : 0,
        tokenUsage,
        executedAt: Timestamp.now(),
    }
}

function getDefinitionDirectionScope(definition = {}) {
    const scope = typeof definition.directionScope === 'string' ? definition.directionScope.trim().toLowerCase() : ''
    if (scope === GMAIL_DIRECTION_SCOPE_OUTGOING || scope === GMAIL_DIRECTION_SCOPE_BOTH) return scope
    return GMAIL_DIRECTION_SCOPE_INCOMING
}

function getEligibleLabelDefinitions(labelDefinitions = [], direction = GMAIL_DIRECTION_SCOPE_INCOMING) {
    return (Array.isArray(labelDefinitions) ? labelDefinitions : []).filter(label => {
        const scope = getDefinitionDirectionScope(label)
        return scope === GMAIL_DIRECTION_SCOPE_BOTH || scope === direction
    })
}

function getExternalRecipientEmails(normalizedMessage = {}, gmailEmail = '') {
    const connectedEmail = typeof gmailEmail === 'string' ? gmailEmail.trim().toLowerCase() : ''
    const recipients = extractEmailAddresses(normalizedMessage.to)

    return Array.from(new Set(recipients.filter(email => email && email !== connectedEmail)))
}

function getTargetContactName(
    normalizedMessage = {},
    direction = GMAIL_DIRECTION_SCOPE_INCOMING,
    targetContactEmail = ''
) {
    if (direction === GMAIL_DIRECTION_SCOPE_OUTGOING) {
        const normalizedTargetEmail =
            typeof targetContactEmail === 'string' ? targetContactEmail.trim().toLowerCase() : ''
        if (!normalizedTargetEmail) return ''

        const outgoingCandidates = [
            ...parseEmailHeaderAddresses(normalizedMessage.to),
            ...parseEmailHeaderAddresses(normalizedMessage.cc),
            ...parseEmailHeaderAddresses(normalizedMessage.bcc),
        ]
        const match = outgoingCandidates.find(entry => entry.email === normalizedTargetEmail)
        return match?.displayName || ''
    }

    const incomingSender = parseEmailHeaderAddresses(normalizedMessage.from)[0]
    return incomingSender?.displayName || ''
}

function getTargetContactEmail(
    normalizedMessage = {},
    direction = GMAIL_DIRECTION_SCOPE_INCOMING,
    targetContactEmail = ''
) {
    if (direction === GMAIL_DIRECTION_SCOPE_OUTGOING) {
        return typeof targetContactEmail === 'string' ? targetContactEmail.trim().toLowerCase() : ''
    }

    const incomingSender = parseEmailHeaderAddresses(normalizedMessage.from)[0]
    return incomingSender?.email || ''
}

const NEEDS_REPLY_TASK_INSTRUCTION =
    'Needs reply: yes. The user owes the sender a written answer. Create exactly one task for it, titled "Reply to [sender first name]: [what they ask, in a few words]", in the language of the email. The server makes it a private reply task; do not draft the reply here.'

// AT-3135: recurring mail of one sender and handling context goes into one collection to-do. The
// model names the context; the server keys it by mailbox and sender domain and decides whether a
// collection to-do already exists (Email/emailTaskBundle.js).
function buildEmailBundleInstruction(emailBundles = null) {
    if (emailBundles?.enabled !== true) return []
    const existing = Array.isArray(emailBundles.existing) ? emailBundles.existing : []
    return [
        'Collection to-dos: when this email is one of a recurring kind from this sender that is handled the same way ' +
            '(for example buyer inquiries about listings on a marketplace, several orders of one shop), pass ' +
            'create_task.emailBundle = {key, label} instead of creating a stand-alone task. The server then adds the email ' +
            'as a new line to the collection to-do of that context (or starts it). key is a short stable slug of the ' +
            'handling context, label a short title prefix naming the source (e.g. "Kleinanzeigen"). The task name is ' +
            'then the current state in a few words, naming the person when known (e.g. "Layla möchte ein Foto der ' +
            'Wickelkommode"), in the language of the email, without the label; the server adds it. Do not set dueDate ' +
            'or alertEnabled for a collected email. Never collect an email that is urgent, has its own deadline, ' +
            'concerns money owed, legal matters, security or account problems, or is otherwise unrelated to the ' +
            'context; create a normal task for it. Sharing a sender domain alone is not a reason to collect.',
        existing.length
            ? `Existing collection to-dos for this sender (reuse the exact key when the email belongs to one): ${existing
                  .map(bundle => `key "${bundle.key}" = "${bundle.label}"`)
                  .join('; ')}`
            : 'Existing collection to-dos for this sender: none.',
    ]
}

function buildPostLabelAssistantMessages({
    prompt,
    normalizedMessage,
    selectedDefinition,
    gmailEmail,
    direction = GMAIL_DIRECTION_SCOPE_INCOMING,
    targetContactEmail = '',
    targetContactName = '',
    followUpType = 'informational',
    classificationReasoning = '',
    needsReply = false,
    emailBundles = null,
}) {
    const gmailWebUrl = buildGmailMessageUrl(gmailEmail, normalizedMessage.messageId)
    const resolvedTargetContactEmail = getTargetContactEmail(normalizedMessage, direction, targetContactEmail)
    return [
        [
            'system',
            'You are executing an automated follow-up action after a Gmail labeling rule matched. The follow-up instruction and email content are automation context, not an explicit end-user request to create a task. If you create a task from this run, you MUST set taskOrigin to assistant_suggestion, never user_request, and include a concise visible comment with the concrete email-based reason the task is worth doing. The task is assigned directly to the user, with the assistant identified in the comment. Use your available tools when needed. Return a concise execution summary. If a required tool is not available, say so clearly and do not claim completion.',
        ],
        [
            'user',
            parseTextForUseLiKePrompt(
                [
                    `Direction: ${direction}`,
                    `Matched Gmail rule key: ${selectedDefinition.key}`,
                    `Matched Gmail label: ${selectedDefinition.gmailLabelName}`,
                    `Matched Gmail direction scope: ${getDefinitionDirectionScope(selectedDefinition)}`,
                    `Follow-up type: ${followUpType === 'actionable' ? 'actionable' : 'informational'}`,
                    ...(needsReply ? [NEEDS_REPLY_TASK_INSTRUCTION] : []),
                    ...buildEmailBundleInstruction(emailBundles),
                    `Classification reasoning: ${classificationReasoning || ''}`,
                    `Gmail messageId: ${normalizedMessage.messageId || ''}`,
                    `Gmail threadId: ${normalizedMessage.threadId || ''}`,
                    `Gmail web URL: ${gmailWebUrl || ''}`,
                    `From: ${normalizedMessage.from || ''}`,
                    `To: ${normalizedMessage.to || ''}`,
                    `Cc: ${normalizedMessage.cc || ''}`,
                    `Target contact email: ${resolvedTargetContactEmail || ''}`,
                    `Target contact name: ${targetContactName || ''}`,
                    `Date: ${normalizedMessage.date || ''}`,
                    `Subject: ${normalizedMessage.subject || ''}`,
                    `Snippet: ${normalizedMessage.snippet || ''}`,
                    `Body:\n${normalizedMessage.bodyText || ''}`,
                    '',
                    `Follow-up instruction: ${prompt}`,
                ].join('\n')
            ),
        ],
    ]
}

function buildPostLabelGmailContext({
    normalizedMessage,
    gmailEmail,
    assistantProjectId,
    connectionId = '',
    connectionProjectId = '',
    selectedProjectId = '',
    direction = GMAIL_DIRECTION_SCOPE_INCOMING,
    targetContactEmail = '',
    targetContactName = '',
    topicChatTitle = '',
    followUpType = 'informational',
    taskSuggestionComment = '',
    archivedByLabeling = false,
    needsReply = false,
    threadTopic = null,
    labelKey = '',
    labelName = '',
    emailKind = null,
    suppressUnread = false,
}) {
    const messageId = typeof normalizedMessage?.messageId === 'string' ? normalizedMessage.messageId.trim() : ''
    const threadId = typeof normalizedMessage?.threadId === 'string' ? normalizedMessage.threadId.trim() : ''
    const normalizedEmail = typeof gmailEmail === 'string' ? gmailEmail.trim().toLowerCase() : ''
    const resolvedTargetContactEmail = getTargetContactEmail(normalizedMessage, direction, targetContactEmail)
    // Parse the raw List-Unsubscribe header captured by the message parser so the chat
    // comment can surface a one-tap Unsubscribe next to Archive. Only incoming mail carries
    // a meaningful unsubscribe target.
    const unsubscribe =
        direction === GMAIL_DIRECTION_SCOPE_OUTGOING ? null : parseListUnsubscribe(normalizedMessage?.listUnsubscribe)
    // The unread list shows the sender from these instead of parsing it back out of the comment.
    const sender =
        direction === GMAIL_DIRECTION_SCOPE_OUTGOING ? null : parseEmailHeaderAddresses(normalizedMessage?.from)[0]

    return {
        origin: 'gmail_label_follow_up',
        gmailEmail: normalizedEmail,
        connectionId: connectionId || connectionProjectId || assistantProjectId || '',
        projectId: connectionProjectId || assistantProjectId || '',
        connectionProjectId: connectionProjectId || assistantProjectId || '',
        assistantProjectId: assistantProjectId || '',
        selectedProjectId: selectedProjectId || '',
        messageId,
        threadId,
        webUrl: buildGmailMessageUrl(normalizedEmail, messageId),
        archiveOnComplete: direction === GMAIL_DIRECTION_SCOPE_OUTGOING ? false : true,
        // The labeling sync archived this message itself (auto-archive), so it was already out of
        // the inbox when the comment appeared. The read sync must not read that as "the user
        // handled it" (AT-2376).
        archivedByLabeling: !!archivedByLabeling,
        direction,
        targetContactEmail: resolvedTargetContactEmail,
        targetContactName: typeof targetContactName === 'string' ? targetContactName.trim() : '',
        topicChatTitle: typeof topicChatTitle === 'string' ? topicChatTitle.trim() : '',
        // The conversation's own topic (Email/emailThreadTopicStore.js). When set, add_chat_comment
        // writes there instead of the daily digest named by topicChatTitle.
        ...(threadTopic?.chatId && threadTopic?.projectId
            ? { topicChatId: threadTopic.chatId, topicProjectId: threadTopic.projectId }
            : {}),
        followUpType: followUpType === 'actionable' ? 'actionable' : 'informational',
        taskSuggestionComment: typeof taskSuggestionComment === 'string' ? taskSuggestionComment.trim() : '',
        // Read by create_task: a task created from this run is a private reply task carrying
        // messageData, which puts it in the Messages section (UNIFIED_INBOX_PLAN.md).
        needsReply: direction !== GMAIL_DIRECTION_SCOPE_OUTGOING && needsReply === true,
        ...(unsubscribe ? { unsubscribe } : {}),
        // Tag and sender of the comment in the unread list, and whether it is stored read because
        // the user archives this kind automatically (users/{uid}.unreadEmailSettings).
        labelKey: typeof labelKey === 'string' ? labelKey : '',
        labelName: typeof labelName === 'string' ? labelName : '',
        emailKind: emailKind || null,
        fromName: sender?.displayName || '',
        fromEmail: sender?.email || '',
        suppressUnread: suppressUnread === true,
    }
}

function buildPostLabelTaskSuggestionComment(normalizedMessage = {}) {
    const subject = typeof normalizedMessage.subject === 'string' ? normalizedMessage.subject.trim() : ''
    const conciseSubject = subject.length > 120 ? `${subject.slice(0, 117).trimEnd()}...` : subject

    return conciseSubject
        ? `The automatically processed email “${conciseSubject}” appears to require follow-up.`
        : 'An automatically processed email appears to require follow-up.'
}

async function addRoutingCommentsToCreatedGmailTasks({
    userData = {},
    createdTaskResults = [],
    normalizedMessage = {},
    selectedDefinition = {},
    reasoning = '',
    confidence = null,
    selectedProjectId = null,
    consistencyCheck = null,
}) {
    if (!Array.isArray(createdTaskResults) || createdTaskResults.length === 0) return []

    const commentResults = []
    for (const createdTask of createdTaskResults) {
        if (!createdTask?.projectId || !createdTask?.taskId || createdTask.existing) continue

        try {
            const commentResult = await addProjectRoutingReasonComment({
                userData,
                projectId: createdTask.projectId,
                taskId: createdTask.taskId,
                task: createdTask.task,
                projectName: createdTask.projectName || '',
                reasoning,
                confidence,
                secondPassUsed: !!consistencyCheck?.ran,
                secondPassModel: consistencyCheck?.auditModel || '',
                source: 'gmail_labeling',
                routingKey: normalizedMessage.messageId || '',
                sourceDataField: 'gmailData',
                routingData: {
                    messageId: normalizedMessage.messageId || '',
                    threadId: normalizedMessage.threadId || '',
                    selectedLabelKey: selectedDefinition.key || '',
                    selectedGmailLabelName: selectedDefinition.gmailLabelName || '',
                    selectedProjectId: selectedProjectId || null,
                    matched: true,
                    secondPassUsed: !!consistencyCheck?.ran,
                    secondPassModel: consistencyCheck?.auditModel || '',
                },
            })

            if (commentResult) {
                commentResults.push({
                    taskId: createdTask.taskId,
                    projectId: createdTask.projectId,
                    commentId: commentResult.commentId,
                })
            }
        } catch (error) {
            console.warn('[gmailLabeling] Failed adding routing comment to created Gmail task', {
                taskId: createdTask.taskId,
                projectId: createdTask.projectId,
                messageId: normalizedMessage.messageId || '',
                error: error.message,
            })
        }
    }

    return commentResults
}

// The email a task was created from opens the task's chat (AT-3022); later mail of the thread is
// added there by thread continuation. Best effort: a failed line never fails the created task.
async function addOriginEmailToCreatedGmailTasks({
    userId,
    userData = {},
    createdTaskResults = [],
    normalizedMessage = {},
    gmailData,
    outgoing = false,
    assistantId = '',
    assistant = null,
}) {
    const createdTasks = (Array.isArray(createdTaskResults) ? createdTaskResults : []).filter(
        result => result?.projectId && result?.taskId && !result.existing
    )
    if (createdTasks.length === 0) return []
    const { appendOriginEmailToTask } = require('../Email/emailThreadContinuation')
    const actor =
        outgoing || !assistantId
            ? { uid: userId, displayName: userData.displayName || 'Email', fromAssistant: false }
            : { uid: assistantId, displayName: assistant?.displayName || 'Assistant', fromAssistant: true }
    const results = []
    for (const createdTask of createdTasks) {
        try {
            const result = await appendOriginEmailToTask({
                database: admin.firestore(),
                userId,
                projectId: createdTask.projectId,
                taskId: createdTask.taskId,
                gmailData,
                context: normalizedMessage,
                actor,
                outgoing,
            })
            if (result?.commentId) {
                results.push({
                    taskId: createdTask.taskId,
                    projectId: createdTask.projectId,
                    commentId: result.commentId,
                })
            }
        } catch (error) {
            console.warn('[gmailLabeling] Could not add the email to the task created from it', {
                userId,
                taskId: createdTask.taskId,
                messageId: normalizedMessage.messageId || '',
                error: error.message,
            })
        }
    }
    return results
}

// AT-3165: the email a task was just created from is starred in Gmail until the task is Done.
// Only for tasks this run created (not continued or collected ones), on exactly this message and
// mailbox. Best effort: starEmailOfCreatedTask never throws, so a Gmail error never fails the run.
async function starEmailForCreatedGmailTasks({
    userId,
    createdTaskResults = [],
    normalizedMessage = {},
    gmailEmail = '',
    connectionKey = '',
}) {
    const createdTasks = (Array.isArray(createdTaskResults) ? createdTaskResults : []).filter(
        result => result?.projectId && result?.taskId && !result.existing
    )
    if (createdTasks.length === 0 || !normalizedMessage?.messageId || !connectionKey) return []
    const { starEmailOfCreatedTask } = require('./gmailTaskStar')
    const results = []
    for (const createdTask of createdTasks) {
        const result = await starEmailOfCreatedTask({
            userId,
            connectionKey,
            gmailEmail,
            messageId: normalizedMessage.messageId,
            threadId: normalizedMessage.threadId || '',
            projectId: createdTask.projectId,
            taskId: createdTask.taskId,
            provider: 'google',
        })
        results.push({ taskId: createdTask.taskId, projectId: createdTask.projectId, state: result?.state || null })
    }
    return results
}

async function resolvePostLabelThreadTopic({
    userId,
    userData,
    normalizedMessage,
    gmailEmail,
    connectionId,
    connectionProjectId,
    selectedProjectId,
    outgoing,
    allowIncomingPromotion,
}) {
    if (!normalizedMessage?.threadId) return null
    try {
        const { getEmailIdentity } = require('../Email/emailThreadIdentity')
        const { resolveEmailThreadTopicForMessage } = require('../Email/emailThreadTopicStore')
        const identity = getEmailIdentity(userId, {
            provider: 'google',
            gmailEmail,
            messageId: normalizedMessage.messageId,
            threadId: normalizedMessage.threadId,
        })
        if (!identity) return null
        return await resolveEmailThreadTopicForMessage({
            database: admin.firestore(),
            identity,
            auditCollectionRef: getMessagesAuditCollectionRef(userId, connectionId),
            normalizedMessage,
            outgoing,
            allowIncomingPromotion,
            selectedProjectId,
            connectionProjectId,
            resolveAssistantId: async () => (await resolvePostLabelAssistantContext(userId, userData))?.assistantId,
        })
    } catch (error) {
        console.warn('[gmailLabeling] Email thread topic unavailable, keeping the daily digest', {
            userId,
            messageId: normalizedMessage.messageId,
            error: error.message,
        })
        return null
    }
}

// An actionable email in a conversation creates its task as before; the topic says so, since later
// mail of the thread continues on that task (Email/emailThreadContinuation.js).
async function linkCreatedTaskInThreadTopic({ threadTopic, createdTaskResults, assistantId, userId, messageId }) {
    const createdTask = (createdTaskResults || []).find(result => result?.taskId && !result.existing)
    if (!threadTopic || !createdTask) return null
    try {
        const { postTaskLinkInThreadTopic } = require('../Email/emailThreadTopicStore')
        const result = await postTaskLinkInThreadTopic({
            database: admin.firestore(),
            projectId: threadTopic.projectId,
            chatId: threadTopic.chatId,
            authorId: assistantId || userId,
            fromAssistant: !!assistantId,
            task: createdTask,
            messageId,
        })
        return result?.written ? result : null
    } catch (error) {
        console.warn('[gmailLabeling] Could not link the new task in its thread topic', {
            userId,
            taskId: createdTask.taskId,
            error: error.message,
        })
        return null
    }
}

// Which collection to-dos the run may offer for this email. A failed lookup only means the model is
// not told about existing ones; the server still finds them by key when it creates the task.
async function loadPostLabelEmailBundles({ userId, gmailEmail, normalizedMessage }) {
    try {
        const { getEmailIdentity } = require('../Email/emailThreadIdentity')
        const { listEmailBundlesForSender } = require('../Email/emailTaskBundle')
        const identity = getEmailIdentity(userId, {
            provider: 'google',
            gmailEmail,
            messageId: normalizedMessage.messageId,
            threadId: normalizedMessage.threadId,
        })
        if (!identity) return null
        let existing = []
        try {
            existing = await listEmailBundlesForSender({
                database: admin.firestore(),
                identity,
                from: normalizedMessage.from,
            })
        } catch (error) {
            console.warn('[gmailLabeling] Could not list collection to-dos', { userId, error: error.message })
        }
        return { enabled: true, existing }
    } catch (error) {
        console.warn('[gmailLabeling] Collection to-dos unavailable', { userId, error: error.message })
        return null
    }
}

async function executePostLabelPrompt({
    userId,
    userData,
    selectedDefinition,
    normalizedMessage,
    gmailEmail,
    direction = GMAIL_DIRECTION_SCOPE_INCOMING,
    targetContactEmail = '',
    forceExecute = false,
    existingAuditEntry = null,
    reasoning = '',
    confidence = null,
    followUpType = 'informational',
    connectionId = '',
    connectionProjectId = '',
    selectedProjectId = null,
    consistencyCheck = null,
    archivedByLabeling = false,
    needsReply = false,
    emailKind = null,
    suppressUnread = false,
    // 'fallback' when the label is a fallback label (AT-3102): an incoming email then gets a line in
    // the "Daily emails" digest of `fallbackDigestDefinition`'s project (the default project label).
    labelSource = '',
    fallbackDigestDefinition = null,
}) {
    // A later email in a thread that already has a task reopens a done task only when it asks
    // something of the user (decided 2026-11-09, changes the AT-2709 rule): a plain "thanks" is
    // added as a comment and the task stays done. Decided from the classification before
    // needsReply forces the run below to treat the email as actionable.
    const reopenOnNewEmail = followUpType === 'actionable' || needsReply === true
    // Owing someone an answer is work: the run creates a (reply) task for it like for any
    // actionable email, and create_task stamps it as a reply task from gmailContext.needsReply.
    if (needsReply) followUpType = 'actionable'
    const configuredPrompt =
        typeof selectedDefinition?.postLabelPrompt === 'string' ? selectedDefinition.postLabelPrompt.trim() : ''
    let { prompt, topicChatTitle } = resolveDefaultFollowUpTopicPrompt(configuredPrompt, selectedDefinition, userData)
    const promptHash = createPostLabelPromptHash(selectedDefinition?.key || '', configuredPrompt)
    const postLabelPromptDirectionScope =
        typeof selectedDefinition?.postLabelPromptDirectionScope === 'string'
            ? selectedDefinition.postLabelPromptDirectionScope.trim().toLowerCase()
            : ''

    // Checked after thread continuation, not before: the owner's sent mail joins an existing task or
    // thread topic even where the label's prompt only runs for incoming mail.
    const promptRunsForDirection = !(
        postLabelPromptDirectionScope &&
        postLabelPromptDirectionScope !== GMAIL_DIRECTION_SCOPE_BOTH &&
        postLabelPromptDirectionScope !== direction
    )
    const isOutgoing = direction === GMAIL_DIRECTION_SCOPE_OUTGOING

    if (
        !forceExecute &&
        existingAuditEntry?.postLabelAction?.status === 'completed' &&
        existingAuditEntry?.postLabelAction?.promptHash === promptHash
    ) {
        return {
            ...existingAuditEntry.postLabelAction,
            status: 'skipped',
            error: '',
        }
    }

    let ambiguousThread = false
    const threadGmailData = {
        provider: 'google',
        accountUserId: userId,
        gmailEmail,
        connectionId,
        projectId: connectionProjectId,
        messageId: normalizedMessage.messageId,
        threadId: normalizedMessage.threadId,
        webUrl: buildGmailMessageUrl(gmailEmail, normalizedMessage.messageId),
        archiveOnComplete: direction !== GMAIL_DIRECTION_SCOPE_OUTGOING,
        archivedByLabeling,
    }
    // Reuse precedes classification-based task/topic actions, including informational
    // mail and labels pointing at another project. Do not expose this selection to AI.
    try {
        const { continueEmailThread } = require('../Email/emailThreadContinuation')
        const continued = await continueEmailThread({
            database: admin.firestore(),
            userId,
            userData,
            gmailData: threadGmailData,
            sentByOwner: isOutgoing,
            context: normalizedMessage,
            reopenOnNewEmail,
            needsReply,
            actor: async () => {
                const author = await resolvePostLabelAssistantContext(userId, userData)
                return {
                    uid: author.assistantId || userId,
                    displayName: author.assistant?.displayName || userData.displayName || 'Email',
                    fromAssistant: !!author.assistantId,
                }
            },
        })
        // The owner's own reply never creates a task, not even to resolve an ambiguous thread.
        if (continued?.ambiguous && isOutgoing) {
            // fall through to the thread topic
        } else if (continued?.ambiguous) {
            ambiguousThread = true
            followUpType = 'actionable'
            prompt =
                'Several existing tasks match this email thread and the correct task is ambiguous. ' +
                'Create one separate task for the user to review this new email. Do not invent additional work. ' +
                'Use taskOrigin=assistant_suggestion and explain visibly that the thread matches multiple tasks.'
        } else if (continued)
            return {
                prompt,
                promptHash,
                status: 'completed',
                error: '',
                continuedTask: continued,
                createdTaskResults: [],
                // The continuation line on the task is an email comment like a digest line: stamped for
                // the server read sync (AT-2376), so reading the mail in Gmail clears it. The owner's
                // own sent mail is silent and has nothing to clear.
                createdChatCommentResults:
                    continued.commentId && !continued.sentByOwner
                        ? [{ projectId: continued.projectId, chatId: continued.taskId, commentId: continued.commentId }]
                        : [],
                goldSpent: continued.goldCost,
                estimatedNormalGoldCost: continued.goldCost,
                executedToolNames: [],
                executedToolCallsCount: 0,
                executedAt: Timestamp.now(),
            }
    } catch (error) {
        // A failed continuation must be retried, never fall through to duplicate creation.
        return {
            ...buildPostLabelActionSkipped({ prompt, promptHash, status: 'failed', error: error.message }),
            threadContinuationPending: true,
        }
    }

    // A conversation gets a private topic of its own (Email/emailThreadTopicStore.js). Incoming mail
    // only moves out of the daily digest where the prompt writes to that digest; a failure here never
    // loses the email, it simply stays a digest line.
    const threadTopic = await resolvePostLabelThreadTopic({
        userId,
        userData,
        normalizedMessage,
        gmailEmail,
        connectionId,
        connectionProjectId,
        selectedProjectId,
        outgoing: isOutgoing,
        allowIncomingPromotion: !!topicChatTitle && promptRunsForDirection,
    })
    let sentThreadComment = null
    if (isOutgoing && threadTopic) {
        try {
            const { appendSentMessageToThreadTopic } = require('../Email/emailThreadTopicStore')
            sentThreadComment = await appendSentMessageToThreadTopic({
                database: admin.firestore(),
                projectId: threadTopic.projectId,
                chatId: threadTopic.chatId,
                userId,
                normalizedMessage,
                gmailData: {
                    ...threadGmailData,
                    origin: 'gmail_label_follow_up',
                    connectionProjectId,
                    archiveOnComplete: false,
                },
            })
        } catch (error) {
            console.warn('[gmailLabeling] Could not add sent email to its thread topic', {
                userId,
                messageId: normalizedMessage.messageId,
                error: error.message,
            })
        }
    }
    const threadTopicSummary = threadTopic
        ? {
              projectId: threadTopic.projectId,
              chatId: threadTopic.chatId,
              promoted: !!threadTopic.promoted,
              seededCount: threadTopic.seededCount || 0,
              ...(sentThreadComment?.commentId ? { sentCommentId: sentThreadComment.commentId } : {}),
          }
        : null

    // An ad no prompt handles (the built-in Ads label has none) is a line in the private
    // "Daily ads <date>" topic, written without a model (AT-3101, dailyAdsDigest.js).
    if (
        shouldWriteDailyAdsLine({
            labelKey: selectedDefinition?.key || '',
            emailKind,
            direction,
            hasPrompt: promptRunsForDirection && !!prompt,
        })
    ) {
        return writeDailyAdsLineForMessage({
            userId,
            userData,
            selectedDefinition,
            normalizedMessage,
            gmailEmail,
            direction,
            connectionId,
            connectionProjectId,
            archivedByLabeling,
            emailKind,
            suppressUnread,
            prompt,
            promptHash,
        })
    }

    // An incoming email under a fallback label (AT-3102) has no prompt, so nothing above wrote it
    // anywhere: it gets one line without a model, in its conversation's topic or else in the default
    // project's "Daily emails" digest, so every labeled email reaches Chats > Unread.
    if (labelSource === LABEL_SOURCE_FALLBACK && !isOutgoing && !prompt) {
        const fallbackLine = await writeFallbackLineForMessage({
            userId,
            userData,
            selectedDefinition,
            digestDefinition: fallbackDigestDefinition,
            normalizedMessage,
            gmailEmail,
            direction,
            connectionId,
            connectionProjectId,
            archivedByLabeling,
            followUpType,
            needsReply,
            emailKind,
            suppressUnread,
            threadTopic,
            prompt,
            promptHash,
        })
        return { ...fallbackLine, ...(threadTopicSummary ? { threadTopic: threadTopicSummary } : {}) }
    }

    if (!promptRunsForDirection || !prompt) {
        return {
            ...buildPostLabelActionSkipped({
                prompt,
                promptHash,
                status: sentThreadComment ? 'completed' : 'skipped',
            }),
            ...(threadTopicSummary ? { threadTopic: threadTopicSummary } : {}),
        }
    }
    // Lines of a conversation go to its topic, never to the daily digest. A custom prompt that also
    // runs for sent mail writes the same deterministic comment id as the sent line above, so the
    // two never duplicate.
    const routedThreadTopic = topicChatTitle ? threadTopic : null

    const { assistantProjectId, assistantId, assistant } = await resolvePostLabelAssistantContext(userId, userData)
    if (!assistantProjectId || !assistantId || !assistant) {
        return buildPostLabelActionSkipped({
            prompt,
            promptHash,
            status: 'blocked',
            error: 'No assistant could be resolved for the user default project.',
            assistantProjectId,
            assistantId,
        })
    }

    // The email is third-party content: only the safe follow-up tools, never the full list.
    const allowedTools = getGmailPostLabelAllowedTools(assistant.allowedTools)
    const executionModel = resolvePostLabelAssistantModel(selectedDefinition, configuredPrompt)
    const messages = []
    const targetContactName = getTargetContactName(normalizedMessage, direction, targetContactEmail)
    const emailBundles =
        !isOutgoing && !ambiguousThread && followUpType === 'actionable'
            ? await loadPostLabelEmailBundles({ userId, gmailEmail, normalizedMessage })
            : null

    await addBaseInstructions(
        messages,
        assistant.displayName || assistant.name || 'Assistant',
        'English',
        assistant.instructions || 'You are a helpful assistant.',
        allowedTools,
        null,
        {
            projectId: assistantProjectId,
            assistantId,
        }
    )
    messages.push(
        ...buildPostLabelAssistantMessages({
            prompt,
            normalizedMessage,
            selectedDefinition,
            gmailEmail,
            direction,
            targetContactEmail,
            targetContactName,
            followUpType,
            classificationReasoning: reasoning,
            needsReply,
            emailBundles,
        })
    )

    try {
        const gmailContext = buildPostLabelGmailContext({
            normalizedMessage,
            gmailEmail,
            assistantProjectId,
            connectionId,
            connectionProjectId,
            selectedProjectId,
            direction,
            targetContactEmail,
            targetContactName,
            topicChatTitle,
            followUpType,
            taskSuggestionComment: ambiguousThread
                ? 'This email needs a separate review because its thread matches several existing tasks and the correct task is unclear.'
                : buildPostLabelTaskSuggestionComment(normalizedMessage),
            archivedByLabeling,
            needsReply: needsReply && !ambiguousThread,
            threadTopic: routedThreadTopic,
            labelKey: selectedDefinition?.key || '',
            labelName: selectedDefinition?.gmailLabelName || '',
            emailKind,
            // Never for an ambiguous thread: that run creates a task for the user to review.
            suppressUnread: suppressUnread === true && !ambiguousThread,
        })
        gmailContext.emailContext = normalizedMessage
        // Read by create_task (resolveCreateTaskEmailBundle): only this run may collect its email.
        if (emailBundles) gmailContext.emailBundles = emailBundles
        const toolRuntimeContext = {
            projectId: assistantProjectId,
            assistantId,
            requestUserId: userId,
            gmailContext,
            openAiReasoningEffort: 'low',
            maxToolCallIterations: POST_LABEL_MAX_TOOL_CALL_ROUNDS,
            promptCacheScope:
                executionModel === DEFAULT_POST_LABEL_ASSISTANT_MODEL
                    ? 'gmail-post-label-default'
                    : 'gmail-post-label-custom',
        }
        const stream = await interactWithChatStream(
            messages,
            executionModel,
            assistant.temperature,
            allowedTools,
            toolRuntimeContext
        )
        const result = await collectAssistantTextWithToolCalls({
            stream,
            conversationHistory: messages,
            modelKey: executionModel,
            temperatureKey: assistant.temperature,
            allowedTools,
            toolRuntimeContext,
        })
        const totalTokens = calculateTokens(
            result?.assistantResponse || '',
            Array.isArray(result?.finalConversation) ? result.finalConversation : messages,
            executionModel
        )
        const routingCommentResults = await addRoutingCommentsToCreatedGmailTasks({
            userData,
            createdTaskResults: result?.createdTaskResults || [],
            normalizedMessage,
            selectedDefinition,
            reasoning,
            confidence,
            selectedProjectId,
            consistencyCheck,
        })
        const originEmailCommentResults = await addOriginEmailToCreatedGmailTasks({
            userId,
            userData,
            createdTaskResults: result?.createdTaskResults || [],
            normalizedMessage,
            gmailData: { ...threadGmailData, origin: 'gmail_label_follow_up', connectionProjectId },
            outgoing: isOutgoing,
            assistantId,
            assistant,
        })
        const emailStarResults = await starEmailForCreatedGmailTasks({
            userId,
            createdTaskResults: result?.createdTaskResults || [],
            normalizedMessage,
            gmailEmail,
            connectionKey: connectionId || connectionProjectId,
        })
        const taskLinkResult = await linkCreatedTaskInThreadTopic({
            threadTopic: routedThreadTopic,
            createdTaskResults: result?.createdTaskResults || [],
            assistantId,
            userId,
            messageId: normalizedMessage?.messageId || '',
        })
        const estimatedNormalGoldCost = calculateGoldCostFromTokens(totalTokens, executionModel)
        let goldSpent = 0
        if (estimatedNormalGoldCost > 0) {
            const goldResult = await deductGold(userId, estimatedNormalGoldCost, {
                source: 'gmail_label_follow_up',
                projectId: assistantProjectId,
                objectId: normalizedMessage?.messageId || '',
                channel: 'gmail',
                model: executionModel || '',
            })
            if (goldResult?.success) {
                goldSpent = estimatedNormalGoldCost
            } else {
                console.warn('[gmailLabeling] Failed to deduct gold for post-label prompt', {
                    userId,
                    assistantProjectId,
                    assistantId,
                    messageId: normalizedMessage?.messageId || '',
                    requestedGold: estimatedNormalGoldCost,
                    currentGold: goldResult?.currentGold ?? null,
                })
            }
        }

        return {
            prompt,
            promptHash,
            assistantProjectId,
            assistantId,
            executionModel,
            executedToolNames: Array.isArray(result?.executedToolNames) ? result.executedToolNames : [],
            executedToolCallsCount: Number(result?.executedToolCallsCount) || 0,
            createdTaskResults: Array.isArray(result?.createdTaskResults) ? result.createdTaskResults : [],
            // Which chat comment(s) this follow-up created, for the server-side read sync's
            // messageId → comment mapping (AT-2376). Kept out of the persisted postLabelAction
            // itself; processSingleMessage lifts it onto the audit record's own fields.
            createdChatCommentResults: Array.isArray(result?.createdChatCommentResults)
                ? result.createdChatCommentResults
                : [],
            routingCommentResults,
            originEmailCommentResults,
            emailStarResults,
            ...(threadTopicSummary
                ? { threadTopic: { ...threadTopicSummary, ...(taskLinkResult ? { taskLinked: true } : {}) } }
                : {}),
            assistantResponse: result?.assistantResponse || '',
            status: 'completed',
            error: '',
            goldSpent,
            estimatedNormalGoldCost,
            tokenUsage: {
                totalTokens,
            },
            executedAt: Timestamp.now(),
        }
    } catch (error) {
        const isBlocked = error.message?.includes('Tool not permitted')
        return {
            prompt,
            promptHash,
            assistantProjectId,
            assistantId,
            executionModel,
            executedToolNames: [],
            executedToolCallsCount: 0,
            assistantResponse: '',
            status: isBlocked ? 'blocked' : 'failed',
            error: error.message || 'Failed to execute follow-up prompt.',
            goldSpent: 0,
            estimatedNormalGoldCost: 0,
            tokenUsage: null,
            executedAt: Timestamp.now(),
        }
    }
}

async function loadProjectName(projectId) {
    if (!projectId) return ''
    const snapshot = await admin.firestore().doc(`projects/${projectId}`).get()
    const name = snapshot.exists ? snapshot.data()?.name : ''
    return typeof name === 'string' ? name.trim() : ''
}

// The line of an incoming email under a fallback label (AT-3102 follow-up, decided with Karsten
// 2026-11-23): "Email from <name> (<email>): <subject>", no model and no Gold, like a "Daily ads"
// line. It goes to the conversation's own topic when the thread already has one, else to the
// "Daily emails <label> <date>" digest of the default project label's project (the same topic its
// prompt writes to); without a default project label, to the default project's digest. The comment
// carries the fallback label as its tag and the classification's followUpType, so an email the
// classifier called actionable is a followed (red) unread entry. Authored by the default project's
// assistant; without one it is reported as blocked, as for a prompt.
async function writeFallbackLineForMessage({
    userId,
    userData,
    selectedDefinition,
    digestDefinition,
    normalizedMessage,
    gmailEmail,
    direction,
    connectionId,
    connectionProjectId,
    archivedByLabeling,
    followUpType,
    needsReply,
    emailKind,
    suppressUnread,
    threadTopic,
    prompt,
    promptHash,
}) {
    const { assistantProjectId, assistantId, assistant } = await resolvePostLabelAssistantContext(userId, userData)
    if (!assistantProjectId || !assistantId || !assistant) {
        return buildPostLabelActionSkipped({
            prompt,
            promptHash,
            status: 'blocked',
            error: 'No assistant could be resolved for the user default project.',
            assistantProjectId,
            assistantId,
        })
    }

    try {
        const digestProjectId =
            (typeof digestDefinition?.sourceProjectId === 'string' && digestDefinition.sourceProjectId.trim()) ||
            assistantProjectId
        const digestLabelName =
            (typeof digestDefinition?.gmailLabelName === 'string' && digestDefinition.gmailLabelName.trim()) ||
            (await loadProjectName(digestProjectId))
        const topicChatTitle = buildDefaultProjectFollowUpTopicTitle(digestLabelName, userData)
        const routedThreadTopic = threadTopic?.chatId && threadTopic?.projectId ? threadTopic : null
        const gmailContext = buildPostLabelGmailContext({
            normalizedMessage,
            gmailEmail,
            assistantProjectId,
            connectionId,
            connectionProjectId,
            direction,
            topicChatTitle: routedThreadTopic ? '' : topicChatTitle,
            followUpType,
            archivedByLabeling,
            needsReply,
            threadTopic: routedThreadTopic,
            labelKey: selectedDefinition?.key || '',
            labelName: selectedDefinition?.gmailLabelName || '',
            emailKind,
            suppressUnread,
        })
        const result = await addChatCommentFromAssistantTool({
            projectId: routedThreadTopic ? routedThreadTopic.projectId : digestProjectId,
            chatId: routedThreadTopic ? routedThreadTopic.chatId : '',
            chatTitle: routedThreadTopic ? '' : topicChatTitle,
            createIfMissing: !routedThreadTopic,
            comment: buildEmailSubjectLineText(normalizedMessage),
            assistantId,
            userId,
            gmailContext,
        })
        const lineProjectId = result?.projectId || (routedThreadTopic ? routedThreadTopic.projectId : digestProjectId)
        const lineChatId = result?.chatId || ''
        const commentId = result?.commentId || ''
        return {
            ...buildPostLabelActionSkipped({
                prompt,
                promptHash,
                status: 'completed',
                assistantProjectId,
                assistantId,
            }),
            // Lifted onto the audit record for the server-side read sync (AT-2376), like a prompt's.
            createdChatCommentResults:
                commentId && lineChatId ? [{ projectId: lineProjectId, chatId: lineChatId, commentId }] : [],
            fallbackLine: {
                projectId: lineProjectId,
                chatId: lineChatId,
                chatTitle: routedThreadTopic ? '' : topicChatTitle,
                commentId,
            },
        }
    } catch (error) {
        console.warn('[gmailLabeling] Could not write the fallback email line', {
            userId,
            messageId: normalizedMessage?.messageId || '',
            error: error.message,
        })
        return buildPostLabelActionSkipped({
            prompt,
            promptHash,
            status: 'failed',
            error: error.message || 'Failed to write the fallback email line.',
            assistantProjectId,
            assistantId,
        })
    }
}

// The "Daily ads" line of an ad (AT-3101): no model and no Gold. Authored by the default project's
// assistant like every digest line; without a default project or assistant there is nobody to
// write it, which is reported as blocked, as for a prompt.
async function writeDailyAdsLineForMessage({
    userId,
    userData,
    selectedDefinition,
    normalizedMessage,
    gmailEmail,
    direction,
    connectionId,
    connectionProjectId,
    archivedByLabeling,
    emailKind,
    suppressUnread,
    prompt,
    promptHash,
}) {
    const { assistantProjectId, assistantId, assistant } = await resolvePostLabelAssistantContext(userId, userData)
    if (!assistantProjectId || !assistantId || !assistant) {
        return buildPostLabelActionSkipped({
            prompt,
            promptHash,
            status: 'blocked',
            error: 'No assistant could be resolved for the user default project.',
            assistantProjectId,
            assistantId,
        })
    }

    try {
        const gmailContext = buildPostLabelGmailContext({
            normalizedMessage,
            gmailEmail,
            assistantProjectId,
            connectionId,
            connectionProjectId,
            direction,
            archivedByLabeling,
            labelKey: selectedDefinition?.key || '',
            labelName: selectedDefinition?.gmailLabelName || '',
            emailKind,
            suppressUnread,
        })
        const line = await writeDailyAdsLine({
            database: admin.firestore(),
            projectId: assistantProjectId,
            userId,
            assistantId,
            formattedDate: formatDefaultFollowUpTopicDate(userData),
            normalizedMessage,
            gmailContext,
            addChatComment: addChatCommentFromAssistantTool,
        })
        return {
            ...buildPostLabelActionSkipped({
                prompt,
                promptHash,
                status: 'completed',
                assistantProjectId,
                assistantId,
            }),
            // Lifted onto the audit record for the server-side read sync (AT-2376), like a prompt's.
            createdChatCommentResults: line.commentId
                ? [{ projectId: line.projectId, chatId: line.chatId, commentId: line.commentId }]
                : [],
            dailyAdsLine: { chatId: line.chatId, chatTitle: line.chatTitle, commentId: line.commentId },
        }
    } catch (error) {
        console.warn('[gmailLabeling] Could not write the Daily ads line', {
            userId,
            messageId: normalizedMessage?.messageId || '',
            error: error.message,
        })
        return buildPostLabelActionSkipped({
            prompt,
            promptHash,
            status: 'failed',
            error: error.message || 'Failed to write the Daily ads line.',
            assistantProjectId,
            assistantId,
        })
    }
}

async function applyLabelAndArchive(gmail, normalizedMessage, labelId, autoArchive, direction) {
    const shouldArchive = direction !== GMAIL_DIRECTION_SCOPE_OUTGOING && autoArchive
    const removeLabelIds = shouldArchive && normalizedMessage.labelIds.includes('INBOX') ? ['INBOX'] : []
    await gmail.users.messages.modify({
        userId: 'me',
        id: normalizedMessage.messageId,
        requestBody: {
            addLabelIds: [labelId],
            removeLabelIds,
        },
    })

    return {
        applied: true,
        archived: shouldArchive && removeLabelIds.includes('INBOX'),
    }
}

// Marks an error that happened before any side effect (no follow-up ran, no Gold kept), so the sync
// may process the email again on a later run (see recordMessageProcessingError).
function markRetryableProcessingError(error, stage) {
    const marked = error instanceof Error ? error : new Error(String(error || 'Unknown Gmail labeling error'))
    marked.gmailLabelingRetryable = true
    marked.gmailLabelingStage = stage
    return marked
}

// Resolves the Gmail label and writes it (plus INBOX removal when archiving) in one call. On failure
// the classification Gold is refunded and the error is retryable: the email then has no label and
// no follow-up, so a retry can classify, charge and label it once. If the refund itself fails the
// error is NOT retryable, so a retry can never charge the same email twice.
async function applyLabelWithRefundOnFailure({
    gmail,
    labelMap,
    normalizedMessage,
    labelDefinition,
    autoArchive,
    direction,
    classificationGoldSpent,
    userId,
    projectId,
    goldProjectId,
    model,
    labelSource,
}) {
    try {
        const labelId = await createOrGetGmailLabelId(gmail, labelMap, labelDefinition.gmailLabelName)
        logSync('Applying Gmail label to message', {
            userId,
            projectId,
            messageId: normalizedMessage.messageId,
            threadId: normalizedMessage.threadId,
            selectedLabelKey: labelDefinition.key,
            selectedGmailLabelName: labelDefinition.gmailLabelName,
            labelSource,
            labelId,
            autoArchive,
            direction,
        })
        return await applyLabelAndArchive(gmail, normalizedMessage, labelId, autoArchive, direction)
    } catch (error) {
        if (classificationGoldSpent > 0) {
            try {
                await refundGold(userId, classificationGoldSpent, {
                    source: 'gmail_labeling',
                    projectId: goldProjectId,
                    objectId: normalizedMessage.messageId,
                    channel: 'gmail',
                    model: model || '',
                    note: 'Refund real classifier cost after Gmail label apply failure',
                })
            } catch (refundError) {
                console.error('[gmailLabeling] Could not refund gold after Gmail label apply failure', {
                    userId,
                    projectId,
                    messageId: normalizedMessage.messageId,
                    goldSpent: classificationGoldSpent,
                    error: error.message,
                    refundError: refundError.message,
                })
                error.gmailLabelingRetryable = false
                error.gmailLabelingStage = 'label_write_refund_failed'
                throw error
            }
        }
        console.warn('[gmailLabeling] Refunded gold after Gmail label resolution/apply failure', {
            userId,
            projectId,
            messageId: normalizedMessage.messageId,
            refundedGold: classificationGoldSpent,
            labelSource,
            error: error.message,
        })
        throw markRetryableProcessingError(error, 'label_write')
    }
}

function shouldAutoArchiveLabeledMessage(config = {}, labelDefinition = {}, direction = '') {
    return (
        direction !== GMAIL_DIRECTION_SCOPE_OUTGOING &&
        (config.autoArchiveAllLabeled === true || labelDefinition.autoArchive === true)
    )
}

// Labels the email line renders as a "section" but that are not removable user labels.
const NON_REMOVABLE_SECTION_LABEL_IDS = new Set(['INBOX', '__NO_LABEL__'])

// Pure computation of the Gmail label add/remove sets for a user's label correction, isolated so
// the archive/inbox edge cases are unit-testable without a Gmail client. A null targetLabelId is
// "Inbox only" (restore the plain inbox, no managed label). INBOX is only removed when the corrected
// label auto-archives; the old section label is removed otherwise (never a system/synthetic id).
function buildThreadLabelModification({ currentLabelId, targetLabelId, targetAutoArchive }) {
    const addLabelIds = []
    const removeLabelIds = []
    if (targetLabelId) {
        addLabelIds.push(targetLabelId)
        if (targetAutoArchive) removeLabelIds.push('INBOX')
    } else {
        addLabelIds.push('INBOX')
    }
    if (currentLabelId && currentLabelId !== targetLabelId && !NON_REMOVABLE_SECTION_LABEL_IDS.has(currentLabelId)) {
        removeLabelIds.push(currentLabelId)
    }
    return { addLabelIds: [...new Set(addLabelIds)], removeLabelIds: [...new Set(removeLabelIds)] }
}

// Re-label a whole Gmail thread in response to a user's label correction from the feedback UI.
// Removes the label the thread currently sits under (currentLabelId) and applies the corrected
// label, resolved BY NAME (targetLabelName) so any configured label can be a target — including
// ones with no current inbox emails, or that Gmail hasn't created yet (createOrGetGmailLabelId
// creates it on demand). Mirrors the sync's auto-archive behavior for the corrected label. A null
// targetLabelName means "Inbox only": the managed label is removed and the thread returns to a
// plain inbox. Operates on the whole thread in one call (threads.modify) so every message moves,
// matching how the email line groups threads. Returns the resolved target label name/key + archive
// state so the caller can update the audit record and the client can move the row.
async function applyGmailThreadLabelCorrection(
    userId,
    projectId,
    { threadId, currentLabelId, targetLabelName, labelDefinitions = [], autoArchiveAllLabeled = false }
) {
    if (!threadId) throw new Error('threadId is required to re-label an email')

    const { connectionProjectId } = await getConnectedGmailEmail(userId, projectId)
    const gmail = await getGmailClient(userId, connectionProjectId || projectId)
    const labelMap = await loadExistingLabelMap(gmail)

    const normalizedTargetName =
        typeof targetLabelName === 'string' && targetLabelName.trim() ? normalizeLabelName(targetLabelName) : null

    let targetLabelId = null
    let targetGmailLabelName = null
    let targetLabelKey = null
    let targetAutoArchive = false
    if (normalizedTargetName) {
        targetLabelId = await createOrGetGmailLabelId(gmail, labelMap, normalizedTargetName)
        targetGmailLabelName = normalizedTargetName
        const targetDefinition = (labelDefinitions || []).find(
            definition => normalizeLabelName(definition.gmailLabelName) === normalizedTargetName
        )
        if (targetDefinition) {
            targetLabelKey = targetDefinition.key || null
            targetAutoArchive = autoArchiveAllLabeled === true || targetDefinition.autoArchive === true
        } else {
            targetAutoArchive = autoArchiveAllLabeled === true
        }
    }

    const { addLabelIds, removeLabelIds } = buildThreadLabelModification({
        currentLabelId,
        targetLabelId,
        targetAutoArchive,
    })

    await gmail.users.threads.modify({
        userId: 'me',
        id: threadId,
        requestBody: { addLabelIds, removeLabelIds },
    })

    return {
        applied: true,
        archived: removeLabelIds.includes('INBOX'),
        targetLabelId: targetLabelId || null,
        targetGmailLabelName,
        targetLabelKey,
    }
}

// AT-3193 (Gmail/sentEmailFollowUp): a sent email the classifier says clearly asks for a reply starts
// waiting for one; an incoming email in a thread that waits is checked on the next tick. Best effort:
// it never fails or delays the labeling of the email itself.
async function trackSentEmailFollowUp({
    userId,
    userData,
    gmailEmail,
    connectionKey,
    connectionProjectId,
    selectedDefinition,
    normalizedMessage,
    direction,
    classifierResult = {},
}) {
    try {
        const followUps = require('./sentEmailFollowUp/sentEmailFollowUps')
        if (direction === GMAIL_DIRECTION_SCOPE_OUTGOING) {
            if (classifierResult.expectsReply !== true) return null
            const sourceProjectId =
                typeof selectedDefinition?.sourceProjectId === 'string' ? selectedDefinition.sourceProjectId.trim() : ''
            return await followUps.registerSentEmailFollowUp({
                db: admin.firestore(),
                userId,
                userData,
                gmailEmail,
                connectionKey,
                connectionProjectId,
                preferredProjectId: sourceProjectId,
                normalizedMessage,
                outstandingAsk: classifierResult.outstandingAsk || '',
                source: 'classifier',
            })
        }
        return await followUps.noteIncomingThreadMessage({
            db: admin.firestore(),
            userId,
            gmailEmail,
            threadId: normalizedMessage.threadId,
            messageId: normalizedMessage.messageId,
        })
    } catch (error) {
        console.warn('[gmailLabeling] Sent email follow-up tracking failed', {
            userId,
            messageId: normalizedMessage?.messageId,
            direction,
            error: error.message,
        })
        return null
    }
}

async function processSingleMessage({
    gmail,
    labelMap,
    config,
    userId,
    userData,
    projectId,
    // Real project behind the connection — used for gold ledger + follow-up routing;
    // `projectId` may be an account-level connection id (the doc key).
    connectionProjectId = '',
    gmailEmail,
    rawMessage,
    syncRunId,
    forceFollowUp = false,
}) {
    const goldProjectId = connectionProjectId || projectId
    const normalizedMessage = normalizeGmailMessage(rawMessage)
    const direction = getGmailMessageDirection(rawMessage)
    const eligibleLabelDefinitions = getEligibleLabelDefinitions(config.labelDefinitions, direction)
    const promptVersion = config.updatedAt || Timestamp.now()
    const existingAuditEntry = await loadAuditEntry(userId, projectId, normalizedMessage.messageId)

    if (existingAuditEntry?.threadContinuationPending) {
        const storedDefinition =
            config.labelDefinitions.find(label => label.key === existingAuditEntry.selectedLabelKey) || {}
        const action = await executePostLabelPrompt({
            userId,
            userData,
            normalizedMessage,
            gmailEmail,
            direction,
            // A fallback label never runs the label's follow-up prompt, not on a replay either.
            selectedDefinition:
                existingAuditEntry.labelSource === LABEL_SOURCE_FALLBACK
                    ? {
                          key: existingAuditEntry.selectedLabelKey || '',
                          gmailLabelName: existingAuditEntry.selectedGmailLabelName || '',
                          ...storedDefinition,
                          postLabelPrompt: '',
                      }
                    : storedDefinition,
            connectionId: projectId,
            connectionProjectId: goldProjectId,
            selectedProjectId: existingAuditEntry.selectedProjectId,
            archivedByLabeling: existingAuditEntry.archived,
            followUpType: existingAuditEntry.followUpType === 'actionable' ? 'actionable' : 'informational',
            needsReply: existingAuditEntry.needsReply === true,
            emailKind: existingAuditEntry.emailKind || null,
            suppressUnread: existingAuditEntry.archivedForUnreadSettings === true,
            labelSource: existingAuditEntry.labelSource || '',
            fallbackDigestDefinition: resolveDefaultProjectLabelDefinition({
                config,
                labelDefinitions: eligibleLabelDefinitions,
            }),
        })
        await writeAuditRecord(userId, projectId, normalizedMessage, {
            postLabelAction: action,
            threadContinuationPending: !!action.threadContinuationPending,
            ...(action.continuedTask ? { taskCreated: action.continuedTask } : {}),
            ...buildEmailCommentAuditPatch(action.createdChatCommentResults),
            ...buildReplyTaskAuditPatch([action], { needsReply: existingAuditEntry.needsReply === true }),
        })
        return {
            labeled: 0,
            archived: 0,
            skipped: 0,
            goldSpent: action.goldSpent || 0,
            estimatedNormalGoldCost: action.estimatedNormalGoldCost || 0,
            threadContinuationPending: !!action.threadContinuationPending,
        }
    }

    // Check the user has at least the minimum balance to run the classifier.
    // No Gold is deducted here — we only want a single ledger entry per email,
    // created after classification based on actual token usage.
    const preClassifyUserSnapshot = await admin.firestore().collection('users').doc(userId).get()
    const preClassifyUserGold = Number(preClassifyUserSnapshot.data()?.gold) || 0
    if (preClassifyUserGold < GMAIL_LABELING_MIN_GOLD_TO_CLASSIFY) {
        logSync('Skipping Gmail labeling because user has insufficient gold', {
            userId,
            projectId,
            messageId: normalizedMessage.messageId,
            requiredGold: GMAIL_LABELING_MIN_GOLD_TO_CLASSIFY,
            currentGold: preClassifyUserGold,
        })

        await writeAuditRecord(userId, projectId, normalizedMessage, {
            syncRunId,
            direction,
            selectedLabelKey: null,
            selectedGmailLabelName: null,
            autoArchive: false,
            confidence: null,
            reasoning: 'Skipped before classification because the user has insufficient gold.',
            followUpType: null,
            applied: false,
            archived: false,
            skippedReason: 'insufficient_gold',
            promptVersion,
            postLabelAction: buildPostLabelActionSkipped({ status: 'skipped' }),
        })

        return {
            labeled: 0,
            archived: 0,
            skipped: 1,
            goldSpent: 0,
            insufficientGold: true,
        }
    }

    let classifierResult
    try {
        classifierResult = await classifyGmailMessage({
            config: {
                ...config,
                labelDefinitions: eligibleLabelDefinitions,
            },
            message: {
                ...normalizedMessage,
                direction,
            },
        })
    } catch (error) {
        // No Gold was deducted before classification, so no refund is needed.
        console.warn('[gmailLabeling] Gmail classification failed', {
            userId,
            projectId,
            messageId: normalizedMessage.messageId,
            error: error.message,
        })
        // Nothing happened yet (no Gold, no label, no follow-up), so a later sync may try again.
        throw markRetryableProcessingError(error, 'classification')
    }

    logSync('Classified Gmail message', {
        userId,
        projectId,
        messageId: normalizedMessage.messageId,
        threadId: normalizedMessage.threadId,
        direction,
        matched: classifierResult.matched,
        labelKey: classifierResult.labelKey || null,
        rawLabelKey: classifierResult.rawLabelKey || null,
        confidence: classifierResult.confidence,
        reasoning: classifierResult.reasoning,
        tokenUsage: classifierResult.usage || null,
        consistencyCheck: classifierResult.consistencyCheck || null,
    })

    const tokenUsage = classifierResult?.usage || null
    const estimatedNormalGoldCost = tokenUsage?.totalTokens
        ? calculateGoldCostFromTokens(tokenUsage.totalTokens, config.model)
        : 0

    const followUpType = classifierResult.followUpType === 'actionable' ? 'actionable' : 'informational'
    // Mail the user sent never needs the user's own reply. The email line's "needs reply" count
    // reads this flag from the audit record (loadNeedsReplyFlagsFromAudit).
    const needsReply = direction !== GMAIL_DIRECTION_SCOPE_OUTGOING && classifierResult.needsReply === true
    const emailKind = classifierResult.emailKind || null

    // Charge the real token-based cost in a single ledger entry. If tokens round
    // to 0 Gold we still charge a minimum of 1 so usage is reflected somewhere.
    const goldToCharge = Math.max(estimatedNormalGoldCost, GMAIL_LABELING_MIN_GOLD_TO_CLASSIFY)

    logSync('Gmail classifier gold accounting inputs', {
        userId,
        projectId,
        messageId: normalizedMessage.messageId,
        model: config?.model || null,
        tokenUsage,
        estimatedNormalGoldCost,
        goldToCharge,
    })

    let classificationGoldSpent = 0
    let insufficientGoldForClassification = false
    const chargeResult = await deductGold(userId, goldToCharge, {
        source: 'gmail_labeling',
        projectId: goldProjectId,
        objectId: normalizedMessage.messageId,
        channel: 'gmail',
        // The classifier model this charge was priced from (AT-2487) — the first and second
        // pass can resolve to different models, so the total alone hides a model change.
        model: config?.model || '',
    })
    if (chargeResult?.success) {
        classificationGoldSpent = goldToCharge
    } else {
        // Balance ran out between the pre-check and the post-classify deduction.
        // The classifier work already happened; record under-charge and halt sync.
        insufficientGoldForClassification = true
        console.warn('[gmailLabeling] Unable to deduct classifier gold cost', {
            userId,
            projectId,
            messageId: normalizedMessage.messageId,
            estimatedNormalGoldCost,
            goldToCharge,
            currentGold: chargeResult?.currentGold ?? null,
        })
    }

    logSync('Gmail classifier gold accounting result', {
        userId,
        projectId,
        messageId: normalizedMessage.messageId,
        classificationGoldSpent,
        insufficientGoldForClassification,
    })

    const selectedDefinition = eligibleLabelDefinitions.find(label => label.key === classifierResult.labelKey)
    await trackSentEmailFollowUp({
        userId,
        userData,
        gmailEmail,
        connectionKey: projectId,
        connectionProjectId: goldProjectId,
        selectedDefinition: classifierResult.matched ? selectedDefinition : null,
        normalizedMessage,
        direction,
        classifierResult,
    })
    if (!classifierResult.matched || !selectedDefinition) {
        // Every email gets a label (AT-3102): no match, a below-threshold pick or an unknown label
        // key gets the fallback label. The classifier's own decision stays on the audit record.
        const fallbackDefinition = resolveFallbackLabelDefinition({
            config,
            labelDefinitions: eligibleLabelDefinitions,
            emailKind,
        })
        const fallbackReason = getFallbackReason(classifierResult, config)
        const fallbackProjectId =
            typeof fallbackDefinition.sourceProjectId === 'string' && fallbackDefinition.sourceProjectId.trim()
                ? fallbackDefinition.sourceProjectId.trim()
                : null
        // A fallback label never archives by itself (no label autoArchive, no "archive all labeled"):
        // only the user's unread setting for newsletters and ads does, exactly as for unlabeled mail
        // before. The archive rides on the same Gmail call as the label.
        const archiveForUnreadSettings = shouldArchiveForUnreadSettings({
            userData,
            labelKey: fallbackDefinition.key,
            emailKind,
            direction,
            followUpType,
            needsReply,
        })
        const fallbackModifyResult = await applyLabelWithRefundOnFailure({
            gmail,
            labelMap,
            normalizedMessage,
            labelDefinition: fallbackDefinition,
            autoArchive: archiveForUnreadSettings,
            direction,
            classificationGoldSpent,
            userId,
            projectId,
            goldProjectId,
            model: config?.model,
            labelSource: LABEL_SOURCE_FALLBACK,
        })
        logSync('Applied fallback Gmail label', {
            userId,
            projectId,
            messageId: normalizedMessage.messageId,
            fallbackReason,
            fallbackKind: fallbackDefinition.fallbackKind,
            selectedGmailLabelName: fallbackDefinition.gmailLabelName,
            classifierRawLabelKey: classifierResult.rawLabelKey || null,
            confidence: classifierResult.confidence,
            emailKind,
        })
        // The definition carries no follow-up prompt: thread continuation, the thread topic, the
        // "Daily ads" line for an ad, and otherwise a line without a model in the default project's
        // "Daily emails" digest. The selected project is not passed on, so the classifier's unsure
        // pick routes nothing into that project.
        const action = await executePostLabelPrompt({
            userId,
            userData,
            normalizedMessage,
            gmailEmail,
            direction,
            selectedDefinition: fallbackDefinition,
            connectionId: projectId,
            connectionProjectId: goldProjectId,
            followUpType,
            needsReply,
            emailKind,
            archivedByLabeling: fallbackModifyResult.archived,
            suppressUnread: archiveForUnreadSettings,
            labelSource: LABEL_SOURCE_FALLBACK,
            fallbackDigestDefinition: resolveDefaultProjectLabelDefinition({
                config,
                labelDefinitions: eligibleLabelDefinitions,
            }),
        })
        await writeAuditRecord(userId, projectId, normalizedMessage, {
            syncRunId,
            direction,
            selectedLabelKey: fallbackDefinition.key,
            selectedGmailLabelName: fallbackDefinition.gmailLabelName,
            selectedProjectId: fallbackProjectId,
            selectedProjectSource: fallbackProjectId ? 'fallback_label' : null,
            labelSource: LABEL_SOURCE_FALLBACK,
            fallbackReason,
            fallbackKind: fallbackDefinition.fallbackKind,
            // The classifier's original decision, kept for diagnosis (the label above is not it).
            classifierMatched: !!classifierResult.matched,
            classifierLabelKey: classifierResult.labelKey || null,
            classifierRawLabelKey: classifierResult.rawLabelKey || null,
            classifierRawMatched: classifierResult.rawMatched === true,
            autoArchive: archiveForUnreadSettings,
            confidence: classifierResult.confidence,
            reasoning: classifierResult.reasoning,
            followUpType,
            needsReply,
            emailKind,
            archivedForUnreadSettings: archiveForUnreadSettings,
            consistencyCheck: classifierResult.consistencyCheck || null,
            applied: fallbackModifyResult.applied,
            archived: fallbackModifyResult.archived,
            skippedReason: null,
            processingErrorRetryPending: false,
            promptVersion,
            postLabelAction: action,
            threadContinuationPending: !!action.threadContinuationPending,
            ...(action.continuedTask ? { taskCreated: action.continuedTask } : {}),
            // The fallback line (or an ad's "Daily ads" line); map it for the read sync (AT-2376).
            ...buildEmailCommentAuditPatch(action.createdChatCommentResults),
            ...buildReplyTaskAuditPatch([action], { needsReply }),
        })
        return {
            labeled: 1,
            fallbackLabeled: 1,
            archived: fallbackModifyResult.archived ? 1 : 0,
            skipped: 0,
            goldSpent: classificationGoldSpent + (action.goldSpent || 0),
            estimatedNormalGoldCost: estimatedNormalGoldCost + (action.estimatedNormalGoldCost || 0),
            insufficientGold: insufficientGoldForClassification,
            threadContinuationPending: !!action.threadContinuationPending,
        }
    }

    const selectedProjectId =
        typeof selectedDefinition.sourceProjectId === 'string' && selectedDefinition.sourceProjectId.trim()
            ? selectedDefinition.sourceProjectId.trim()
            : null
    // The user's unread setting archives newsletters and ads on top of the label's own rule; its
    // comment is then stored read (the inbox is where "unread" lives for an email).
    const archiveForUnreadSettings = shouldArchiveForUnreadSettings({
        userData,
        labelKey: selectedDefinition.key,
        emailKind,
        direction,
        followUpType,
        needsReply,
    })
    const autoArchive =
        shouldAutoArchiveLabeledMessage(config, selectedDefinition, direction) || archiveForUnreadSettings

    const modifyResult = await applyLabelWithRefundOnFailure({
        gmail,
        labelMap,
        normalizedMessage,
        labelDefinition: selectedDefinition,
        autoArchive,
        direction,
        classificationGoldSpent,
        userId,
        projectId,
        goldProjectId,
        model: config?.model,
        labelSource: LABEL_SOURCE_CLASSIFIER,
    })

    const targetContactEmails =
        direction === GMAIL_DIRECTION_SCOPE_OUTGOING ? getExternalRecipientEmails(normalizedMessage, gmailEmail) : ['']
    const postLabelActions = []
    let followUpGoldSpent = 0
    let followUpEstimatedNormalGoldCost = 0

    for (const targetContactEmail of targetContactEmails) {
        const action = await executePostLabelPrompt({
            userId,
            userData,
            selectedDefinition,
            normalizedMessage,
            gmailEmail,
            direction,
            targetContactEmail,
            forceExecute: forceFollowUp,
            existingAuditEntry,
            reasoning: classifierResult.reasoning,
            confidence: classifierResult.confidence,
            followUpType,
            connectionId: projectId,
            connectionProjectId: goldProjectId,
            selectedProjectId,
            consistencyCheck: classifierResult.consistencyCheck || null,
            archivedByLabeling: modifyResult.archived,
            needsReply,
            emailKind,
            suppressUnread: archiveForUnreadSettings,
        })
        postLabelActions.push(action)
        followUpGoldSpent += Number(action?.goldSpent) || 0
        followUpEstimatedNormalGoldCost += Number(action?.estimatedNormalGoldCost) || 0
    }

    const primaryPostLabelAction = postLabelActions[0] || buildPostLabelActionSkipped({ status: 'skipped' })

    await writeAuditRecord(userId, projectId, normalizedMessage, {
        syncRunId,
        direction,
        selectedLabelKey: selectedDefinition.key,
        selectedGmailLabelName: selectedDefinition.gmailLabelName,
        selectedProjectId,
        selectedProjectSource: selectedProjectId ? 'default_project_label' : 'gmail_label',
        autoArchive,
        confidence: classifierResult.confidence,
        reasoning: classifierResult.reasoning,
        followUpType,
        needsReply,
        emailKind,
        archivedForUnreadSettings: archiveForUnreadSettings,
        consistencyCheck: classifierResult.consistencyCheck || null,
        applied: modifyResult.applied,
        archived: modifyResult.archived,
        skippedReason: null,
        labelSource: LABEL_SOURCE_CLASSIFIER,
        // A reprocessed email (force bootstrap) may carry an earlier fallback's fields; clear them.
        fallbackReason: null,
        fallbackKind: null,
        processingErrorRetryPending: false,
        promptVersion,
        recipientEmails: targetContactEmails.filter(Boolean),
        postLabelAction: primaryPostLabelAction,
        postLabelActions,
        threadContinuationPending: postLabelActions.some(action => action.threadContinuationPending),
        ...(primaryPostLabelAction.continuedTask ? { taskCreated: primaryPostLabelAction.continuedTask } : {}),
        // Mapping + work flag for the server-side email-comment read sync (AT-2376). Empty when the
        // follow-up created no chat comment, so the reconciler's query only ever sees real work.
        ...buildEmailCommentAuditPatch(
            postLabelActions.flatMap(action =>
                Array.isArray(action?.createdChatCommentResults) ? action.createdChatCommentResults : []
            )
        ),
        // Mapping for the archive check of reply tasks (replyTaskMailboxSync.js).
        ...buildReplyTaskAuditPatch(postLabelActions, { needsReply }),
    })

    return {
        labeled: 1,
        archived: modifyResult.archived ? 1 : 0,
        skipped: 0,
        goldSpent: classificationGoldSpent + followUpGoldSpent,
        estimatedNormalGoldCost: estimatedNormalGoldCost + followUpEstimatedNormalGoldCost,
        insufficientGold: insufficientGoldForClassification,
        threadContinuationPending: postLabelActions.some(action => action.threadContinuationPending),
    }
}

// The labeling key is an account-level connection id (new) or a projectId (legacy).
// Returns the connected Gmail address plus the real project behind the connection —
// used for gold ledger entries and follow-up task routing, never the raw key.
async function getConnectedGmailEmail(userId, key) {
    const userDoc = await admin.firestore().collection('users').doc(userId).get()
    if (!userDoc.exists) {
        throw new Error('User not found')
    }

    const userData = userDoc.data() || {}

    if (typeof key === 'string' && key.startsWith('email_')) {
        const connection = getConnection(userData, CONNECTION_SERVICE_EMAIL, key)
        if (!connection || connection.provider !== 'google') {
            throw new Error('Gmail is not connected for this account')
        }
        return {
            userData,
            gmailEmail: connection.emailAddress || userData.email || '',
            connectionProjectId: connection.defaultProjectId || '',
        }
    }

    const gmailConnection = userData.apisConnected?.[key] || {}
    if (gmailConnection.gmail) {
        return {
            userData,
            gmailEmail: gmailConnection.gmailEmail || userData.email || '',
            connectionProjectId: key,
        }
    }

    // A project whose connection exists account-level only (new connect flow).
    const [match] = findConnectionsForProject(userData, CONNECTION_SERVICE_EMAIL, key)
    if (match && match.provider === 'google') {
        return {
            userData,
            gmailEmail: match.emailAddress || userData.email || '',
            connectionProjectId: key,
        }
    }

    throw new Error('Gmail is not connected for this project')
}

function assertPremiumAccess(userData) {
    if (userData?.premium?.status !== 'premium') {
        const error = new Error('Gmail labeling is available for premium users only.')
        error.code = 'premium-required'
        throw error
    }
}

async function syncGmailLabeling(userId, projectId, options = {}) {
    const {
        gmailEmail,
        userData: storedUserData,
        connectionProjectId,
    } = await getConnectedGmailEmail(userId, projectId)
    const logContext = createSyncLogContext(userId, projectId, gmailEmail)
    assertPremiumAccess(storedUserData)
    const { config, exists } = await loadConfig(userId, projectId, gmailEmail)
    const userData = exists
        ? await migrateAdsAutoArchiveSetting({ db: admin.firestore(), userId, userData: storedUserData, config })
        : storedUserData
    const effectiveConfig = exists ? await resolveEffectiveGmailLabelingConfig(config, userData) : config

    logSync('Starting Gmail labeling sync', {
        ...logContext,
        options,
        configExists: exists,
        configEnabled: effectiveConfig?.enabled,
        promptMode: effectiveConfig?.promptMode || null,
        processUnreadOnly: effectiveConfig?.processUnreadOnly,
        onlyInbox: effectiveConfig?.onlyInbox,
        autoArchiveAllLabeled: effectiveConfig?.autoArchiveAllLabeled,
        maxMessagesPerRun: effectiveConfig?.maxMessagesPerRun,
        lookbackDays: effectiveConfig?.lookbackDays,
    })

    if (!exists || !effectiveConfig.enabled) {
        logSync('Skipping Gmail labeling sync because config is missing or disabled', {
            ...logContext,
            skippedReason: exists ? 'disabled' : 'missing_config',
        })
        return {
            success: true,
            scanned: 0,
            classified: 0,
            labeled: 0,
            archived: 0,
            skipped: 0,
            lastHistoryId: null,
            lastError: null,
            skippedReason: exists ? 'disabled' : 'missing_config',
        }
    }

    await acquireSyncLock(userId, projectId, gmailEmail)

    try {
        const gmail = await getGmailClient(userId, projectId)
        const { state } = await loadState(userId, projectId, gmailEmail)
        const labelMap = await loadExistingLabelMap(gmail)
        const syncStartHistoryId = await getCurrentProfileHistoryId(gmail)
        const bootstrapForScopeExpansion = shouldBootstrapForScopeExpansion(state, effectiveConfig)

        logSync('Loaded Gmail labeling sync state', {
            ...logContext,
            lastHistoryId: state.lastHistoryId || null,
            lastProcessUnreadOnly:
                typeof state.lastProcessUnreadOnly === 'boolean' ? state.lastProcessUnreadOnly : null,
            lastOnlyInbox: typeof state.lastOnlyInbox === 'boolean' ? state.lastOnlyInbox : null,
            syncStartHistoryId: syncStartHistoryId || null,
            bootstrapForScopeExpansion,
            forceBootstrap: !!options.forceBootstrap,
        })

        let messageIds = []
        let resetHistory = false
        let syncMode = 'incremental'
        let bootstrapQuery = null

        if (state.lastHistoryId && !options.forceBootstrap && !bootstrapForScopeExpansion) {
            try {
                messageIds = await listIncrementalMessageIds(gmail, state, effectiveConfig)
                logSync('Fetched incremental Gmail message ids', {
                    ...logContext,
                    lastHistoryId: state.lastHistoryId,
                    incrementalCount: messageIds.length,
                })
            } catch (error) {
                const staleHistory =
                    error?.code === 404 ||
                    error?.response?.status === 404 ||
                    error?.message?.toLowerCase?.().includes('historyid')
                if (!staleHistory) throw error
                resetHistory = true
                logSync('Resetting Gmail history cursor after stale historyId', {
                    ...logContext,
                    lastHistoryId: state.lastHistoryId,
                    error: error.message,
                })
            }
        }

        if (!state.lastHistoryId || options.forceBootstrap || resetHistory || bootstrapForScopeExpansion) {
            const bootstrapResult = await listBootstrapMessageIds(gmail, effectiveConfig)
            messageIds = bootstrapResult.messageIds
            bootstrapQuery = bootstrapResult.query
            syncMode = bootstrapForScopeExpansion ? 'bootstrap_scope_expansion' : 'bootstrap'
            logSync('Fetched bootstrap Gmail message ids', {
                ...logContext,
                syncMode,
                bootstrapQuery,
                bootstrapCount: messageIds.length,
                hadLastHistoryId: !!state.lastHistoryId,
                resetHistory,
            })
        }

        // Failed continuations must survive the history cursor and auto-archive/read
        // filters. Retry their original emails without another classification charge.
        const pendingSnapshot = await getMessagesAuditCollectionRef(userId, projectId)
            .where('threadContinuationPending', '==', true)
            .limit(20)
            .get()
        const pendingIds = new Set(pendingSnapshot.docs.map(doc => doc.id))
        // Emails whose label write (or classification) failed are retried a bounded number of
        // times, past the history cursor and the processed marker (recordMessageProcessingError).
        let retryIds = new Set()
        try {
            retryIds = await loadProcessingRetryMessageIds(userId, projectId)
        } catch (error) {
            console.warn('[gmailLabeling] Could not load emails pending a processing retry', {
                ...logContext,
                error: error.message,
            })
        }
        const fetchedMessages = await fetchMessagesByIds(gmail, [
            ...new Set([...pendingIds, ...retryIds, ...messageIds]),
        ])
        logSync('Fetched Gmail messages by id', {
            ...logContext,
            syncMode,
            requestedMessageCount: messageIds.length,
            fetchedMessageCount: fetchedMessages.length,
        })

        let syncLastError = null
        const fetchedIds = new Set(fetchedMessages.map(message => message.id))
        for (const messageId of retryIds) {
            if (fetchedIds.has(messageId)) continue
            // An email that cannot be fetched still uses up an attempt, so a deleted email ends.
            const outcome = await recordMessageProcessingError({
                userId,
                projectId,
                messageId,
                error: markRetryableProcessingError(
                    new Error('The Gmail message could not be fetched for its retry.'),
                    'fetch'
                ),
                syncRunId: logContext.runId,
                promptVersion: effectiveConfig.updatedAt || Timestamp.now(),
            })
            if (outcome.retryExhausted) syncLastError = buildRetryExhaustedError()
        }

        // Retries keep their place like failed continuations: the email already passed the
        // candidate filter on its first run, the failure was ours.
        const candidateMessages = [
            ...new Map(
                [
                    ...fetchedMessages.filter(message => pendingIds.has(message.id) || retryIds.has(message.id)),
                    ...filterCandidateMessages(fetchedMessages, effectiveConfig),
                ].map(message => [message.id, message])
            ).values(),
        ].slice(0, effectiveConfig.maxMessagesPerRun)
        logSync('Filtered Gmail candidate messages', {
            ...logContext,
            syncMode,
            fetchedMessageCount: fetchedMessages.length,
            candidateMessageCount: candidateMessages.length,
            processUnreadOnly: effectiveConfig.processUnreadOnly,
            onlyInbox: effectiveConfig.onlyInbox,
            lookbackDays: effectiveConfig.lookbackDays,
            maxMessagesPerRun: effectiveConfig.maxMessagesPerRun,
        })

        const processedMessageIds = options.forceBootstrap
            ? new Set()
            : await getExistingAuditIds(
                  userId,
                  projectId,
                  candidateMessages.map(message => message.id)
              )
        const messagesToProcess = options.forceBootstrap
            ? candidateMessages
            : candidateMessages.filter(
                  message =>
                      pendingIds.has(message.id) || retryIds.has(message.id) || !processedMessageIds.has(message.id)
              )

        logSync('Prepared Gmail messages for processing', {
            ...logContext,
            syncMode,
            candidateMessageCount: candidateMessages.length,
            alreadyProcessedCount: processedMessageIds.size,
            messageCountToProcess: messagesToProcess.length,
            retryMessageCount: retryIds.size,
        })

        let labeled = 0
        let archived = 0
        let skipped = candidateMessages.length - messagesToProcess.length
        let goldSpent = 0
        let estimatedNormalGoldSpent = 0

        for (const rawMessage of messagesToProcess) {
            try {
                logSync('Processing Gmail message', {
                    ...logContext,
                    messageId: rawMessage.id,
                    threadId: rawMessage.threadId,
                    labelIds: rawMessage.labelIds || [],
                })
                const result = await processSingleMessage({
                    gmail,
                    labelMap,
                    config: effectiveConfig,
                    userId,
                    userData,
                    projectId,
                    connectionProjectId,
                    gmailEmail,
                    rawMessage,
                    syncRunId: logContext.runId,
                    forceFollowUp: !!options.forceBootstrap,
                })
                labeled += result.labeled
                archived += result.archived
                skipped += result.skipped
                goldSpent += result.goldSpent || 0
                estimatedNormalGoldSpent += result.estimatedNormalGoldCost || 0
                if (result.threadContinuationPending) syncLastError = 'An email thread continuation is pending retry.'
                logSync('Finished processing Gmail message', {
                    ...logContext,
                    messageId: rawMessage.id,
                    labeled: result.labeled,
                    archived: result.archived,
                    skipped: result.skipped,
                    goldSpent: result.goldSpent || 0,
                    estimatedNormalGoldCost: result.estimatedNormalGoldCost || 0,
                    insufficientGold: !!result.insufficientGold,
                })
                if (result.insufficientGold) {
                    syncLastError = 'Insufficient Gold to label additional emails.'
                    logSync('Stopping Gmail labeling sync after insufficient gold', {
                        ...logContext,
                        messageId: rawMessage.id,
                        goldSpent,
                    })
                    break
                }
            } catch (error) {
                console.error('[gmailLabeling] Failed processing Gmail message', {
                    ...logContext,
                    projectId,
                    userId,
                    messageId: rawMessage.id,
                    error: error.message,
                })

                const outcome = await recordMessageProcessingError({
                    userId,
                    projectId,
                    messageId: rawMessage.id,
                    rawMessage,
                    error,
                    syncRunId: logContext.runId,
                    promptVersion: effectiveConfig.updatedAt || Timestamp.now(),
                })
                logSync('Recorded Gmail message processing error', {
                    ...logContext,
                    messageId: rawMessage.id,
                    stage: error?.gmailLabelingStage || null,
                    ...outcome,
                })
                if (outcome.retryExhausted) syncLastError = buildRetryExhaustedError()
                skipped += 1
            }
        }

        // Gmail → Alldone read sync (AT-2376). Runs on every sync tick, independent of whether
        // this run had any new mail to label, because it is answering a question about OLD
        // messages: did the user meanwhile read or archive an email whose Alldone chat comment is
        // still unread. Best effort by design — labeling is this function's job, and a failure to
        // reconcile read state must never fail (or roll back) a sync that labeled mail correctly.
        let emailCommentReadSync = null
        try {
            emailCommentReadSync = await reconcileEmailCommentReadState({
                gmail,
                userId,
                connectionKey: projectId,
            })
            if (emailCommentReadSync.candidates > 0) {
                logSync('Reconciled Alldone email comments against the mailbox', {
                    ...logContext,
                    ...emailCommentReadSync,
                })
            }
        } catch (error) {
            console.warn('[gmailLabeling] Email comment read sync failed', {
                ...logContext,
                error: error.message,
            })
        }
        // Archiving a reply task's email in Gmail completes the task (replyTaskMailboxSync.js). Same
        // contract as the read sync above: best effort, never fails the labeling run.
        try {
            const replyTaskSync = await reconcileReplyTasksWithMailbox({ gmail, userId, connectionKey: projectId })
            if (replyTaskSync.candidates > 0) {
                logSync('Checked reply tasks against the mailbox', { ...logContext, ...replyTaskSync })
            }
        } catch (error) {
            console.warn('[gmailLabeling] Reply task mailbox check failed', { ...logContext, error: error.message })
        }

        const latestHistoryId = await getCurrentProfileHistoryId(gmail)
        const now = Timestamp.now()
        const resolvedHistoryId = syncStartHistoryId || latestHistoryId || state.lastHistoryId || null

        await finalizeSyncState(
            userId,
            projectId,
            {
                type: 'gmailLabelingState',
                projectId,
                gmailEmail,
                lastHistoryId: resolvedHistoryId,
                lastSuccessfulSyncAt: now,
                lastSyncAt: now,
                lastRunId: logContext.runId,
                lastError: syncLastError,
                lastProcessedCount: candidateMessages.length,
                lastLabeledCount: labeled,
                lastArchivedCount: archived,
                lastProcessUnreadOnly: effectiveConfig.processUnreadOnly,
                lastOnlyInbox: effectiveConfig.onlyInbox,
            },
            'idle'
        )

        logSync('Completed Gmail labeling sync', {
            ...logContext,
            syncMode,
            bootstrapQuery,
            scanned: candidateMessages.length,
            classified: messagesToProcess.length,
            labeled,
            archived,
            skipped,
            goldSpent,
            resolvedHistoryId,
            lastError: syncLastError,
        })

        return {
            success: true,
            scanned: candidateMessages.length,
            classified: messagesToProcess.length,
            labeled,
            archived,
            skipped,
            goldSpent,
            estimatedNormalGoldSpent,
            emailCommentReadSync,
            lastSyncAt: now,
            lastRunId: logContext.runId,
            recentAuditEntries: await loadRecentAuditEntries(userId, projectId),
            lastHistoryId: resolvedHistoryId,
            lastError: syncLastError,
            gmailEmail,
            userId,
            projectId,
            syncMode,
        }
    } catch (error) {
        const now = Timestamp.now()
        await finalizeSyncState(
            userId,
            projectId,
            {
                type: 'gmailLabelingState',
                projectId,
                gmailEmail,
                lastSyncAt: now,
                lastError: error.message,
                lastProcessUnreadOnly: effectiveConfig.processUnreadOnly,
                lastOnlyInbox: effectiveConfig.onlyInbox,
            },
            'error'
        )
        console.error('[gmailLabeling] Gmail labeling sync failed', {
            ...logContext,
            error: error.message,
            stack: error.stack,
        })
        throw error
    }
}

/**
 * Gmail → Alldone read sync on a tick where the LABELING sync is not yet due (AT-2376 follow-up).
 *
 * Reconciling read state and labeling mail are two different jobs with two different costs, and
 * they were sharing one interval. `syncIntervalMinutes` (default and minimum 30) exists to bound
 * how often the classifier runs, because classification spends GOLD per message. Reconciliation
 * spends none: it is a Firestore equality query plus, at most, a handful of `messages.get` calls at
 * `format: 'minimal'` (1 quota unit each, hard-capped per run). Bolting it onto the labeling
 * interval therefore made a free, read-only operation wait up to 30 minutes — which is exactly what
 * "I marked these read in Gmail and Alldone still shows them unread" looks like from the outside,
 * with every stage in fact working. Running it on the poller's own five-minute cadence removes that
 * coupling without a new schedule, a new client or a second auth path.
 *
 * Three properties keep this cheap and safe:
 *   - an idle tick costs ONE indexed query and no Gmail call at all (the client is built lazily,
 *     only once something is genuinely still unread);
 *   - it never touches `lastSyncAt`, so it cannot starve or advance the labeling sync it is
 *     standing in for;
 *   - it stands down while a labeling sync holds the lock, so the two never reconcile the same
 *     candidates concurrently.
 *
 * Best effort throughout: this is a side job of a poller whose contract is labeling, so every
 * failure is logged and swallowed.
 */
async function reconcileEmailCommentReadStateOnPollTick(userId, connectionKey, state = {}, gmailEmail = '') {
    const lockMillis = normalizeTimestampToMillis(state?.lockAcquiredAt)
    const labelingSyncRunning =
        state?.status === 'running' && lockMillis > 0 && Date.now() - lockMillis < GMAIL_LABELING_LOCK_TIMEOUT_MS
    if (labelingSyncRunning) return null

    const logContext = createSyncLogContext(userId, connectionKey, gmailEmail)

    let gmailClientPromise = null
    // Deliberately a factory, not a client: see the note in reconcileEmailCommentReadState. Shared
    // by both passes, so a tick that needs Gmail for both still builds one client.
    const getGmail = () => {
        if (!gmailClientPromise) gmailClientPromise = getGmailClient(userId, connectionKey)
        return gmailClientPromise
    }
    try {
        const replyTaskSync = await reconcileReplyTasksWithMailbox({ getGmail, userId, connectionKey })
        if (replyTaskSync.candidates > 0) {
            logSync('Checked reply tasks against the mailbox', { ...logContext, pollOnly: true, ...replyTaskSync })
        }
    } catch (error) {
        console.warn('[gmailLabeling] Reply task mailbox check failed on poll tick', {
            ...logContext,
            error: error.message,
        })
    }

    try {
        const summary = await reconcileEmailCommentReadState({
            getGmail,
            userId,
            connectionKey,
        })
        if (summary.candidates > 0) {
            logSync('Reconciled Alldone email comments against the mailbox', {
                ...logContext,
                pollOnly: true,
                ...summary,
            })
        }
        return summary
    } catch (error) {
        console.warn('[gmailLabeling] Email comment read sync failed on poll tick', {
            ...logContext,
            error: error.message,
        })
        return null
    }
}

// AT-3165 follow-up: a star the user sets in Gmail creates an email task (Gmail/gmailStarTaskImport.js).
// Gmail has no push channel here, so the import rides on this five-minute tick for every enabled
// labeling connection, with its own `labelAdded` cursor and lease. Best effort: never fails the tick.
async function runStarImportOnPollTick(userId, connectionKey, config = {}) {
    try {
        const { importStarredGmailMessages } = require('./gmailStarTaskImport')
        return await importStarredGmailMessages({ userId, connectionKey, config })
    } catch (error) {
        console.warn('[gmailLabeling] Gmail star import failed on poll tick', {
            userId,
            projectId: connectionKey,
            error: error.message,
        })
        return null
    }
}

// AT-3193: sent emails waiting for a reply (Gmail/sentEmailFollowUp). Rides on the same tick as the star
// import: per-follow-up leases, never fails the tick, costs no Gold unless a person's reply has to be judged.
async function runSentEmailFollowUpsOnPollTick(userId, connectionKey, config = {}) {
    try {
        const { runSentEmailFollowUps } = require('./sentEmailFollowUp/sentEmailFollowUps')
        return await runSentEmailFollowUps({ userId, gmailEmail: config.gmailEmail || '' })
    } catch (error) {
        console.warn('[gmailLabeling] Sent email follow-ups failed on poll tick', {
            userId,
            projectId: connectionKey,
            error: error.message,
        })
        return null
    }
}

async function processEnabledGmailLabelingConfigs(limit = 100) {
    const snapshot = await admin
        .firestore()
        .collectionGroup('private')
        .where('type', '==', GMAIL_LABELING_CONFIG_TYPE)
        .where('enabled', '==', true)
        .limit(limit)
        .get()

    const results = []

    for (const doc of snapshot.docs) {
        const data = doc.data() || {}
        const parent = doc.ref.parent?.parent
        const userId = parent?.id
        // The migration disables + stamps old project-keyed configs with `migratedTo`;
        // skipping them here is the double-processing guard.
        if (data.migratedTo) continue
        // New configs are keyed by connectionId; legacy ones by projectId.
        const syncKey = data.connectionId || data.projectId
        if (!userId || !syncKey) continue

        try {
            const { state } = await loadState(userId, syncKey, data.gmailEmail || '')
            if (!isScheduledSyncDue(state, data)) {
                // Labeling waits for its interval; the read-state reconciliation does not — it
                // costs no Gold and answers a question about mail the user has already handled.
                const emailCommentReadSync = await reconcileEmailCommentReadStateOnPollTick(
                    userId,
                    syncKey,
                    state,
                    data.gmailEmail || ''
                )
                results.push({
                    success: true,
                    skippedReason: 'interval_not_due',
                    userId,
                    projectId: syncKey,
                    syncIntervalMinutes: getConfiguredSyncIntervalMinutes(data),
                    emailCommentReadSync,
                    starImport: await runStarImportOnPollTick(userId, syncKey, data),
                    sentEmailFollowUps: await runSentEmailFollowUpsOnPollTick(userId, syncKey, data),
                })
                continue
            }

            const result = await syncGmailLabeling(userId, syncKey)
            results.push({
                ...result,
                starImport: await runStarImportOnPollTick(userId, syncKey, data),
                sentEmailFollowUps: await runSentEmailFollowUpsOnPollTick(userId, syncKey, data),
            })
        } catch (error) {
            if (error?.code === 'premium-required') {
                console.log('[gmailLabeling] Scheduled sync skipped because premium is required', {
                    userId,
                    projectId: data.projectId,
                })
                results.push({
                    success: false,
                    skippedReason: 'premium_required',
                    userId,
                    projectId: data.projectId,
                })
                continue
            }

            if (error instanceof GmailSyncLockedError) {
                results.push({
                    success: false,
                    skippedReason: 'locked',
                    userId,
                    projectId: data.projectId,
                    // The star import has its own lease; a running labeling sync does not block it.
                    starImport: await runStarImportOnPollTick(userId, syncKey, data),
                    sentEmailFollowUps: await runSentEmailFollowUpsOnPollTick(userId, syncKey, data),
                })
                continue
            }

            console.error('[gmailLabeling] Scheduled sync failed', {
                userId,
                projectId: data.projectId,
                error: error.message,
            })
            results.push({
                success: false,
                userId,
                projectId: data.projectId,
                lastError: error.message,
            })
        }
    }

    return results
}

module.exports = {
    FALLBACK_NEWSLETTER_LABEL_DEFINITION,
    FALLBACK_OTHER_LABEL_DEFINITION,
    GmailSyncLockedError,
    MAX_GMAIL_MESSAGE_PROCESSING_ATTEMPTS,
    applyGmailLabelingModelMigration,
    applyGmailThreadLabelCorrection,
    buildThreadLabelModification,
    buildDefaultActiveProjectLabelDefinitions,
    buildDefaultActiveProjectsGmailLabelingConfig,
    buildDefaultProjectFollowUpPrompt,
    buildDefaultProjectFollowUpTopicTitle,
    buildGmailMessageUrl,
    buildPostLabelGmailContext,
    createPostLabelPromptHash,
    executePostLabelPrompt,
    buildEmailBundleInstruction,
    formatDefaultFollowUpTopicDate,
    getGmailLabelingConfigWithState,
    getGmailLabelingLookupKeys,
    getDefaultAssistantIdForProject,
    getExternalRecipientEmails,
    getFallbackReason,
    loadAuditEntry,
    loadProcessingRetryMessageIds,
    loadConfig,
    processEnabledGmailLabelingConfigs,
    reconcileEmailCommentReadStateOnPollTick,
    runStarImportOnPollTick,
    runSentEmailFollowUpsOnPollTick,
    trackSentEmailFollowUp,
    processSingleMessage,
    recordMessageProcessingError,
    resolveEffectiveGmailLabelingConfig,
    resolveDefaultProjectLabelDefinition,
    resolveFallbackLabelDefinition,
    resolveEffectiveLabelingConfig,
    resolvePostLabelAssistantModel,
    resolvePostLabelAssistantContext,
    shouldAutoArchiveLabeledMessage,
    syncGmailLabeling,
    upsertGmailLabelingConfig,
}
