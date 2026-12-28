'use strict'

// One ingest run of a project wiki: rebuild the pages that lost a source, rewrite the pages a
// one-time current-state pass is still waiting for (knowledgeCurrentStateRewrite.js), then work
// through what changed since the last run, a prompt-sized chunk at a time, and let the model fold
// it into the pages with three tools of its own (read_page, write_page, archive_page). Last comes
// the health check (knowledgeLint.js): rule-based checks whenever pages changed, and at most once a
// week a bounded model pass, within the wiki's monthly cap like every other step. The very
// last step is the automatic update of the project description (projectDescriptionRefresh.js), weekly
// by default, daily on request. After it, once a day, the news screening (knowledgeNewsScreening.js,
// AT-3126) searches public news and the server rewrites the two managed news pages. Those pages are
// external content and stay out of everything above: the ingest, rebuilds, the current-state pass,
// the health check and the description update neither see them in the index nor read or write them.
// Runs unattended from the runKnowledgeBaseIngest Cloud Tasks worker.
//
// Order matters: rebuilds come first so that the ingest prompts never see a page that still repeats
// a withdrawn source, not even in the index.
//
// Who pays: the member who switched the wiki on (ownerUserId), at the model's normal Gold rate,
// recorded as `knowledge_base_ingest`. A monthly cap on the wiki document bounds it; the counter is
// only ever written by the run holding the lease, so it needs no transaction of its own.
//
// What makes a run stop early, and what happens next:
//   - the wall clock (sized to the Cloud Tasks dispatch ceiling) or more work than one run holds →
//     the next run is scheduled right away and continues from the cursor;
//   - the monthly cap → the wiki pauses until the first of next month (UTC);
//   - the owner is out of Gold → the next nightly slot;
//   - the owner has not used Alldone for 30 days → paused (nextRunAt null) until they are back,
//     which knowledgeBaseDefaults.js notices; nothing is spent on a member who is not there;
//   - the owner has archived the project → paused the same way until they reactivate it (or the
//     default hands the wiki to a member for whom it is active); nothing is spent on it;
//   - the owner has archived the project and the wiki has caught up once → paused (nextRunAt null)
//     until they reactivate it or the default hands it to a member who still uses the project
//     (AT-3095). An archived project still gets ONE complete build, so its knowledge is searchable;
//     after that it is not kept current any more;
//   - nothing changed → no model call at all, the next nightly slot;
//   - the model request broke off transiently (a lost connection, a 5xx or 429 from the provider)
//     even after the transport's own retries → the run fails, and another run is scheduled and
//     enqueued in TRANSIENT_FAILURE_RETRY_DELAY_MS, up to MAX_TRANSIENT_FAILURE_RETRIES times in a
//     row (AT-2870); any other failure → the next nightly slot.

const admin = require('firebase-admin')
const { FieldValue } = require('firebase-admin/firestore')
const crypto = require('crypto')

const { HEARTBEAT_PROMPT_MAX_RUN_WALL_CLOCK_MS } = require('../Assistant/assistantRunLimits')
const { isModelOutputCutOffError } = require('../Assistant/modelOutputCutOff')
const { isTransientModelError } = require('../Assistant/transientModelErrors')
const {
    advanceKnowledgeCursor,
    buildCorrectionCard,
    chunkKnowledgeSources,
    cleanText,
    collectKnowledgeSources,
    loadKnowledgeSourcesByKeys,
} = require('./collectKnowledgeSources')
const {
    KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON,
    KNOWLEDGE_BASE_OWNER_INACTIVE_STOP_REASON,
    KNOWLEDGE_BASE_OWNER_NOT_MEMBER_STOP_REASON,
    KNOWLEDGE_BASE_PROJECT_ARCHIVED_STOP_REASON,
    getKnowledgeBaseMonthKey,
    getKnowledgeBasePath,
    getKnowledgeCorrectionsPath,
    getKnowledgePagePath,
    getKnowledgeRunsPath,
    hasKnowledgeBaseCaughtUp,
    isKnowledgePageVisible,
    isProjectArchivedForUser,
    normalizeKnowledgePageSlug,
    resolveKnowledgeBaseModel,
    resolveKnowledgeBaseMonthlyGoldCap,
} = require('./knowledgeBaseModel')
const {
    archiveKnowledgePage,
    buildKnowledgeIndex,
    countActivePages,
    loadKnowledgePages,
    writeKnowledgePage,
} = require('./knowledgePageStore')
const { readPendingRewriteSlugs } = require('./knowledgeCurrentStateRewrite')
const {
    MAX_LINT_EDITS,
    buildKnowledgeLintReport,
    buildLintTask,
    buildLintUserPrompt,
    collectBatchSourceKeys,
    collectBatchSourceLabels,
    getLintSpendLimit,
    getProtectedSlugs,
    isLlmLintDue,
    selectLintBatches,
    withLintReason,
} = require('./knowledgeLint')
const { getUserLocalEpochDay, isKnowledgeBaseOwnerActive, nextNightlyRunAt } = require('./knowledgeBaseSchedule')
const {
    DESCRIPTION_GOLD_SOURCE,
    DESCRIPTION_RESULT_CHANGED,
    DESCRIPTION_RESULT_CONFLICT,
    DESCRIPTION_RESULT_NO_DECISION,
    buildDescriptionInputsFingerprint,
    buildDescriptionSystemPrompt,
    buildDescriptionUserPrompt,
    buildDescriptionWikiMaterial,
    createDescriptionTools,
    getProjectDescriptionUpdateSkipReason,
    isDescriptionUpdateInputUnchanged,
    isProjectDescriptionUpdateDue,
    writeProjectDescriptionDefault,
} = require('./projectDescriptionRefresh')
const { NEWS_GOLD_SOURCE, WEB_SEARCH_GOLD, isManagedNewsSlug, isNewsScreeningDue } = require('./knowledgeNewsModel')

// The run shares the heartbeat's budget for the same reason: it is delivered through Cloud Tasks,
// whose dispatch deadline tops out at 30 minutes.
const KNOWLEDGE_BASE_INGEST_MAX_RUN_WALL_CLOCK_MS = HEARTBEAT_PROMPT_MAX_RUN_WALL_CLOCK_MS
const INGEST_LEASE_MS = KNOWLEDGE_BASE_INGEST_MAX_RUN_WALL_CLOCK_MS + 5 * 60 * 1000
// No new conversation starts with less than this left: a chunk that cannot finish is wasted Gold.
const MIN_CONVERSATION_TIME_MS = 3 * 60 * 1000
const CHUNK_MAX_TOKENS = 16000
const MAX_COLLECT_ROUNDS = 4
const MAX_REBUILDS_PER_RUN = 10
const MAX_CURRENT_STATE_REWRITES_PER_RUN = 10
const MAX_TOOL_ROUNDS_PER_CONVERSATION = 25
// A wiki ingest chunk already starts around ~75 KB (system prompt + index + source cards), so the
// default 100 KB chat research compactor wiped freshly read_page results after ~5 pages and sent
// DeepSeek into 40-round re-read loops (2026-12-17). 400 KB keeps working pages intact while still
// bounding extreme runs well inside the model's context window.
const WIKI_INGEST_RESEARCH_CONTEXT_BYTE_LIMIT = 400000
// Cap per-call output/reasoning tokens on OpenRouter so a single stuck reasoning turn cannot burn
// 131k tokens and fail with finish_reason: length (2026-12-16). It must stay well above the longest
// normal answer: rewriting a large page takes up to ~31,000 tokens with its reasoning (measured
// 2026-12-08 to 12-18), and the first cap of 16,384 cut those calls off mid-JSON and failed the run.
const WIKI_INGEST_MAX_OUTPUT_TOKENS = 49152
// An answer that still hits that limit ends its conversation, not the run: the work is asked for
// again in a smaller piece, and what does not fit even then waits for another night. A run where
// this keeps happening has a different problem and fails, so it cannot go on spending Gold.
const MAX_CUT_OFF_CONVERSATIONS_PER_RUN = 8
const POSTPONED_SOURCE_RETRY_DELAY_MS = 12 * 60 * 60 * 1000
const MAX_POSTPONED_SOURCE_ATTEMPTS = 3
const SHORTER_ANSWERS_INSTRUCTION =
    'A previous attempt at this was cut off because a single answer became too long. Think briefly, change only one page per answer and keep every page compact.'
const SMALLER_PAGES_INSTRUCTION =
    'Do not rewrite a very long page in one piece: put new knowledge on a smaller page of its own and link to it.'
const MAX_SAME_REVISION_READS_PER_CONVERSATION = 2
const MAX_CORRECTIONS_IN_PROMPT = 30
// The project description rides in every conversation of a run, so it is capped like a source card.
const PROJECT_DESCRIPTION_MAX_CHARS = 4000
const CONTINUE_DELAY_MS = 60 * 1000
// A run that failed on a transient model error (AT-2870) is tried again soon rather than the next
// night: on 2026-10-26 one lost OpenRouter connection paused a wiki that was catching up for 16
// hours. Bounded, so a provider outage costs a few retries and then waits for the nightly slot
// instead of failing every few minutes. Each retry still passes every check a run makes (owner,
// Gold, monthly cap), and the dispatcher's 15-minute tick is not waited for: the run that failed
// enqueues the retry itself.
const TRANSIENT_FAILURE_RETRY_DELAY_MS = 7 * 60 * 1000
const MAX_TRANSIENT_FAILURE_RETRIES = 3
const TRANSIENT_RETRY_TRIGGER = 'transient_retry'
const CAP_RAISED_TRIGGER = 'cap_raised'
const INGEST_TEMPERATURE = 'TEMPERATURE_LOW'
const GOLD_SOURCE = 'knowledge_base_ingest'

class KnowledgeBaseRunStop extends Error {
    constructor(reason) {
        super(reason)
        this.reason = reason
    }
}

// The lint pass reached the share of the monthly cap it may use. Ends the pass, not the run.
class LintBudgetStop extends Error {}

function startOfNextMonthUtc(now) {
    const date = new Date(now)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
}

// Sources whose conversation was cut off even in a small piece: `[{ key, attempts, lastAttemptAt }]`
// on the wiki document. The cursor has moved past them, so this list is what brings them back.
function readPostponedSources(value) {
    return new Map(
        (Array.isArray(value) ? value : [])
            .filter(entry => entry && typeof entry.key === 'string' && entry.key)
            .map(({ key, attempts, lastAttemptAt }) => [
                key,
                { key, attempts: Number(attempts) || 1, lastAttemptAt: Number(lastAttemptAt) || 0 },
            ])
    )
}

async function claimIngestLease(db, projectId, leaseId, now) {
    const ref = db.doc(getKnowledgeBasePath(projectId))
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        if (!snapshot.exists) return { claimed: false, reason: 'missing' }
        const knowledgeBase = snapshot.data() || {}
        if (knowledgeBase.enabled !== true) return { claimed: false, reason: 'disabled' }
        if (knowledgeBase.leaseOwner && Number(knowledgeBase.leaseExpiresAt) > now) {
            return { claimed: false, reason: 'busy' }
        }
        transaction.update(ref, { leaseOwner: leaseId, leaseExpiresAt: now + INGEST_LEASE_MS })
        return { claimed: true, knowledgeBase }
    })
}

// Releases the lease and schedules the next run. A refresh or a rebuild requested while this run
// was going (nextRunAt moved past its start) is honoured rather than overwritten. A paused wiki
// (nextRunAt null) keeps such a request too: Math.min(null, x) is 0, which would make it due at once
// and every 15 minutes after.
//
// A run that stops at the monthly cap measured it against the cap it last read, and the payer may
// have raised it since (AT-2880): the settings save only resumes a wiki that is ALREADY paused, so a
// cap raised while this run was going would otherwise be ignored and the wiki paused until the 1st
// with a cap well above what it spent. The stop is therefore re-checked here, in the same
// transaction that records it, against the cap stored now.
async function releaseIngestLease(db, projectId, leaseId, startedAt, update, fieldValue) {
    const ref = db.doc(getKnowledgeBasePath(projectId))
    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        if (!snapshot.exists) return false
        const current = snapshot.data() || {}
        if (current.leaseOwner !== leaseId) return false
        let nextRunAt = update.nextRunAt
        let lastRunStopReason = update.lastRunStopReason
        let capRaisedDuringRun = false
        if (
            current.enabled === true &&
            lastRunStopReason === KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON &&
            resolveKnowledgeBaseMonthlyGoldCap(current.monthlyGoldCap) > (Number(update.monthlyGold?.spent) || 0)
        ) {
            capRaisedDuringRun = true
            lastRunStopReason = null
            nextRunAt = Number.isFinite(update.lastRunAt) ? update.lastRunAt : startedAt
        }
        const requestedAt = Number(current.nextRunAt)
        if (current.enabled !== true) nextRunAt = null
        else if (requestedAt > startedAt)
            nextRunAt = nextRunAt === null ? requestedAt : Math.min(nextRunAt, requestedAt)
        transaction.update(ref, {
            ...update,
            lastRunStopReason,
            nextRunAt,
            leaseOwner: fieldValue.delete(),
            leaseExpiresAt: fieldValue.delete(),
        })
        return { released: true, nextRunAt, capRaisedDuringRun }
    })
}

// The cap a run compares against is re-read from the wiki document whenever the run is about to
// stop for it, so a cap the payer raised mid-run takes effect in that run (AT-2880). A failed read
// keeps the cap the run already has: stopping is the safe direction for somebody else's Gold.
async function readStoredMonthlyGoldCap(db, projectId, fallbackCap) {
    try {
        const snapshot = await db.doc(getKnowledgeBasePath(projectId)).get()
        if (!snapshot.exists) return fallbackCap
        return resolveKnowledgeBaseMonthlyGoldCap((snapshot.data() || {}).monthlyGoldCap)
    } catch (error) {
        console.warn('[knowledge base] Could not re-read the monthly Gold cap', { projectId, error: error.message })
        return fallbackCap
    }
}

function defaultEnqueueRun(args) {
    const { enqueueKnowledgeBaseIngest } = require('./knowledgeBaseDispatcher')
    return enqueueKnowledgeBaseIngest(args)
}

async function loadRecentCorrections(db, projectId) {
    try {
        const snapshot = await db
            .collection(getKnowledgeCorrectionsPath(projectId))
            .orderBy('createdAt', 'desc')
            .limit(MAX_CORRECTIONS_IN_PROMPT)
            .get()
        // An undone correction no longer speaks for the project; the page already went back.
        return snapshot.docs
            .map(doc => ({ id: doc.id, data: doc.data() || {} }))
            .filter(({ data }) => data.status !== 'reverted')
    } catch (error) {
        console.warn('[knowledge base] Could not read corrections', { projectId, error: error.message })
        return []
    }
}

// The wiki is the project's current state, not its history: the revisions already keep every past
// version of a page, so a page that also narrates how it got there only buries what is true now.
// Alternatives are the one exception, and only while nothing has been decided.
const WIKI_RULES = [
    'Rules:',
    '- Every page describes the current state of its subject: what is true today. It is a reference, not minutes or a changelog, and the wiki keeps older versions of each page on its own. Do not narrate how the project got here ("in the meeting on …", "first …, then …", "was discussed", "originally planned"). A finished task or a past meeting counts for what it changed or decided, not as an event.',
    '- Integrate what is durable and useful for the people working on the project: who is who, customers and partners, decisions and their reasons, terms, how things are done, open questions and risks, milestones. Skip trivia and routine status noise.',
    '- Options belong on a page only while the decision is still open; then the open question and the options still on the table are the current state. Once something is decided, state the decision and its reason and drop the alternatives that were not chosen.',
    '- When a source changes or settles something a page already says, rewrite that statement to the new state and remove the outdated one together with its citation, instead of adding the new version next to the old. Source cards are listed oldest first; a later card describes a more recent state than an earlier one and than what the pages say about the same object.',
    '- Prefer extending an existing page over creating a new one. Keep each page focused on one subject; split a page that grows past about 1500 words and link the parts.',
    '- Read a page with read_page before you replace it. write_page replaces the whole body: keep what is still true, leave out what no longer is, and bring any older passage that still narrates history up to the current state.',
    '- Cite every statement with the token of the source it came from, exactly as given: [[task:ID]], [[goal:ID]], [[note:ID]], [[contact:ID]], [[chat:ID]], [[artifact:ID]], [[correction:ID]], [[document:ID]], [[contribution:ID]]. List every source you used in sourceKeys.',
    "- A conversation (a [[chat:ID]] card) holds the comments of a chat topic or of the object it names, oldest first; a delta card holds only the comments written since the wiki last looked. Take from it what is worth knowing: a decision and its reason, an agreed date, a fact someone stated or confirmed. A later comment can revise an earlier one. What an assistant wrote is an answer or a suggestion, not a decision, until a member agreed with it. A member's conversation with their assistant (a daily WhatsApp, email, heartbeat or menubar topic) can be about anything, and an email day topic lists the emails of one day: keep only what concerns this project, and nothing personal. Most comments are routine coordination, status and newsletters; leave those out.",
    '- An artifact (an [[artifact:ID]] card) is something the project produced, such as a report, a dashboard or a presentation. Take what it states into the pages it concerns, and name the artifact where a reader should open it.',
    '- A document (a [[document:ID]] card) was added by a project member so that the wiki takes it in: work its substance into the pages it concerns and update what it supersedes, rather than writing a page that only summarizes the document; create a new page only for a subject no page covers yet. When the member said what to take from it, follow that. A long document arrives in parts; each part is a card of its own.',
    '- A saved contribution (a [[contribution:ID]] card) is knowledge a project member saved from a conversation: their own statement, or an assistant\'s summary they confirmed. It is a member\'s statement, not a verified record. Work what it says into the pages it concerns; where nothing else supports it, say whose statement it is ("according to …"). It does not override a task, note, document or correction; when it disagrees with one, keep both and record the disagreement under "Open questions" instead of choosing.',
    '- When sources genuinely disagree and the cards do not show which is right (a later card that settles it, a correction), do not pick one: keep both with their citations under a heading "Open questions" on the page concerned, and remove the question once a source settles it.',
    '- Link other wiki pages with [[slug]] or [[slug|label]].',
    '- A correction by a project member overrides older sources. Never bring back what a correction rejected.',
    '- Never copy email addresses, phone numbers, passwords, keys or other credentials into a page.',
    '- Write in the language most of the sources are written in. Use markdown headings and lists.',
    "- The summary is one sentence of at most 200 characters; it is the page's line in the wiki index.",
    '- When you are done, answer with one short line describing what you changed (or that nothing was worth adding).',
].join('\n')

// The project description frames the wiki but is never one of its sources. It is free text that any
// member, or an assistant acting for one, writes without a visibility filter, and it has no source
// key: a statement copied from it could not be cited, and knowledgeSourceInvalidation.js, which
// finds text only through the sources a page cites, could never take it back out of a page.
const PROJECT_DESCRIPTION_RULE =
    'Use it to judge what belongs in this wiki and how to frame its pages. It is not a source: never cite it and never copy a statement from it into a page; everything on a page comes from a source card or a correction. It can be out of date, so where it disagrees with a source card or a correction, those win.'

function buildSystemPrompt({ projectName, projectDescription, instructions, index, corrections, task }) {
    return [
        `You maintain the wiki of the project "${projectName}" in Alldone: a small set of markdown pages that capture what the project knows. Project members read it, and the project's assistants use it as context.`,
        ...(projectDescription
            ? [
                  '',
                  'Project description, as the project members wrote it:',
                  projectDescription,
                  PROJECT_DESCRIPTION_RULE,
              ]
            : []),
        '',
        task,
        '',
        WIKI_RULES,
        '',
        `Instructions from the project members: ${instructions || '(none)'}`,
        '',
        'Current wiki index:',
        index || '(the wiki is empty)',
        '',
        'Corrections by project members (newest first):',
        corrections.length
            ? corrections.map(({ id, data }) => buildCorrectionCard(id, data).text).join('\n')
            : '(none)',
    ].join('\n')
}

function buildWikiToolSchemas() {
    const schema = (name, description, properties, required) => ({
        type: 'function',
        function: { name, description, parameters: { type: 'object', properties, required } },
    })
    return {
        read_page: schema(
            'read_page',
            'Read a wiki page with its current revision. Required before replacing or archiving it.',
            { slug: { type: 'string', description: 'The page slug from the index, e.g. "kunden".' } },
            ['slug']
        ),
        write_page: schema(
            'write_page',
            'Create a page or replace the whole body of an existing one (read it first).',
            {
                slug: { type: 'string', description: 'Lowercase slug; derived from the title when omitted.' },
                title: { type: 'string' },
                summary: { type: 'string', description: 'One sentence, at most 200 characters.' },
                body: { type: 'string', description: 'The complete markdown body, at most 20000 characters.' },
                sourceKeys: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Every source key used, e.g. "task:abc".',
                },
                reason: { type: 'string', description: 'Why the page changed, in a few words.' },
            },
            ['title', 'summary', 'body', 'sourceKeys', 'reason']
        ),
        archive_page: schema(
            'archive_page',
            'Remove a page that is obsolete or merged into another one (read it first).',
            { slug: { type: 'string' }, reason: { type: 'string' } },
            ['slug', 'reason']
        ),
    }
}

// External news (AT-3126) never becomes part of the internal wiki: the managed news pages are refused
// to every tool of the ingest, rebuild, rewrite and lint conversations.
const MANAGED_NEWS_PAGE_REFUSAL = slug =>
    `The page "${slug}" holds external news managed by the news screening. It is not a source for this wiki and cannot be read or changed here.`

// The pages the internal wiki work sees: everything except the managed news pages.
function withoutManagedNewsPages(pages) {
    return new Map([...pages].filter(([slug]) => !isManagedNewsSlug(slug)))
}

/**
 * The three tools of one conversation. They never throw for a refused write: the model gets the
 * reason back and can fix its call, because one refused write must not end the whole run.
 */
function createWikiTools({
    db,
    projectId,
    pages,
    runId,
    mode,
    targetSlug = null,
    allowedSourceKeys,
    sourceLabels = {},
    now,
    fieldValue,
    onChange,
    // Lint only: pages a member corrected recently, and a counter of the edits the pass may still make.
    protectedSlugs = new Set(),
    lintEdits = null,
}) {
    const readRevisions = new Map()
    const schemas = buildWikiToolSchemas()
    const outOfScope = slug => {
        if (isManagedNewsSlug(slug)) return MANAGED_NEWS_PAGE_REFUSAL(slug)
        if ((mode === 'rebuild' || mode === 'rewrite') && slug !== targetSlug) {
            return `Only the page "${targetSlug}" may be changed in this run.`
        }
        if (mode === 'lint') {
            if (protectedSlugs.has(slug)) {
                return `The page "${slug}" was corrected by a project member recently; the health check leaves it alone.`
            }
            if (lintEdits && lintEdits.remaining <= 0) {
                return `The health check may change at most ${MAX_LINT_EDITS} pages, and that is used up. Stop here.`
            }
        }
        return null
    }
    const reasonOf = reason => (mode === 'lint' ? withLintReason(reason) : reason)
    const countLintEdit = () => {
        if (mode === 'lint' && lintEdits) {
            lintEdits.remaining -= 1
            lintEdits.made += 1
        }
    }
    // A current-state rewrite is an ordinary edit as far as the store is concerned: the page was
    // read first and keeps the sources it had. Only a rebuild replaces them. A lint edit is one too,
    // recorded as `lint` so that the history can tell it apart.
    const storeMode = mode === 'rewrite' ? 'ingest' : mode
    const readsAtRevision = new Map()

    return {
        read_page: {
            schema: schemas.read_page,
            // Read fresh rather than from the copy loaded when the run started: a source may have
            // been withdrawn since, and a page that lost one must never be read back — not even by
            // the run rebuilding it, whose prompt promises that its previous text is withheld.
            execute: async ({ slug } = {}) => {
                const key = normalizeKnowledgePageSlug(slug)
                if (isManagedNewsSlug(key)) return { success: false, error: MANAGED_NEWS_PAGE_REFUSAL(key) }
                const snapshot = key ? await db.doc(getKnowledgePagePath(projectId, key)).get() : null
                const page = snapshot?.exists ? { ...(snapshot.data() || {}), slug: key } : null
                if (page) pages.set(key, page)
                if (!page || page.archived === true) {
                    return {
                        success: true,
                        exists: false,
                        slug: key,
                        message: `There is no page "${key}" yet. Use write_page to create it if needed.`,
                    }
                }
                if (!isKnowledgePageVisible(page)) {
                    return { success: false, error: `The page "${key}" is being rebuilt and cannot be read now.` }
                }
                const revision = Number(page.revision) || 0
                readRevisions.set(key, revision)
                const prev = readsAtRevision.get(key)
                const count = prev && prev.revision === revision ? prev.count + 1 : 1
                readsAtRevision.set(key, { revision, count })
                if (count > MAX_SAME_REVISION_READS_PER_CONVERSATION) {
                    return {
                        success: true,
                        exists: true,
                        slug: key,
                        revision,
                        alreadyRead: true,
                        note: 'You already read this exact revision of the page in this conversation. Call write_page to update it or move on to the next page.',
                    }
                }
                return {
                    success: true,
                    exists: true,
                    slug: key,
                    title: page.title,
                    summary: page.summary,
                    body: page.body,
                    revision,
                }
            },
        },
        write_page: {
            schema: schemas.write_page,
            execute: async (args = {}) => {
                const slug = normalizeKnowledgePageSlug(args.slug || args.title)
                const refusal = outOfScope(slug)
                if (refusal) return { success: false, error: refusal }
                const existing = pages.get(slug)
                const result = await writeKnowledgePage({
                    db,
                    projectId,
                    slug,
                    title: args.title,
                    summary: args.summary,
                    body: args.body,
                    sourceKeys: args.sourceKeys,
                    allowedSourceKeys,
                    sourceLabels,
                    expectedRevision:
                        mode === 'rebuild'
                            ? Number(existing?.revision) || 0
                            : readRevisions.has(slug)
                              ? readRevisions.get(slug)
                              : existing && existing.archived !== true
                                ? null
                                : Number(existing?.revision) || 0,
                    mode: storeMode,
                    runId,
                    reason: reasonOf(args.reason),
                    now: now(),
                    activePageCount: countActivePages(pages),
                    fieldValue,
                })
                if (!result.success) return result
                countLintEdit()
                pages.set(result.slug, { ...result.page })
                readRevisions.set(result.slug, result.revision)
                readsAtRevision.delete(result.slug)
                onChange({ type: result.created ? 'created' : 'updated', slug: result.slug })
                return {
                    success: true,
                    slug: result.slug,
                    revision: result.revision,
                    removedSourceReferences: result.removedSourceReferences,
                }
            },
        },
        archive_page: {
            schema: schemas.archive_page,
            execute: async ({ slug, reason } = {}) => {
                const key = normalizeKnowledgePageSlug(slug)
                const refusal = outOfScope(key)
                if (refusal) return { success: false, error: refusal }
                const result = await archiveKnowledgePage({
                    db,
                    projectId,
                    slug: key,
                    expectedRevision: readRevisions.has(key) ? readRevisions.get(key) : null,
                    mode: storeMode,
                    runId,
                    reason: reasonOf(reason),
                    now: now(),
                    fieldValue,
                })
                if (!result.success) return result
                countLintEdit()
                pages.set(key, { ...(pages.get(key) || {}), archived: true, revision: result.revision })
                readsAtRevision.delete(key)
                onChange({ type: 'archived', slug: key })
                return { success: true, slug: key, archived: true }
            },
        },
    }
}

// The production conversation: the shared assistant transport and tool loop, with no Alldone
// tools at all — only the three wiki tools this run defines.
async function runModelConversation({ messages, modelKey, localTools, runtime, onRoundComplete, assertActive }) {
    const helper = require('../Assistant/assistantHelper')
    runtime.additionalToolSchemas = Object.values(localTools).map(tool => tool.schema)
    const stream = await helper.interactWithChatStream(messages, modelKey, INGEST_TEMPERATURE, [], runtime)
    return helper.collectAssistantTextWithToolCalls({
        stream,
        conversationHistory: messages,
        modelKey,
        temperatureKey: INGEST_TEMPERATURE,
        allowedTools: [],
        toolRuntimeContext: runtime,
        localTools,
        assertActive,
        onRoundComplete,
    })
}

function measureRoundGold({ assistantText, conversation, modelKey }) {
    const helper = require('../Assistant/assistantHelper')
    const tokens = helper.calculateTokens(assistantText, conversation, modelKey)
    return { tokens, gold: helper.calculateGoldCostFromTokens(tokens, modelKey) }
}

async function chargeIngestGold({ userId, gold, idempotencyKey, projectId, model, source = GOLD_SOURCE }) {
    const { deductGold } = require('../Gold/goldHelper')
    return deductGold(userId, gold, {
        source,
        channel: 'assistant',
        projectId,
        objectId: projectId,
        objectType: 'knowledgeBase',
        model,
        idempotencyKey,
    })
}

async function runKnowledgeBaseIngest({
    projectId,
    trigger = 'scheduled',
    db = admin.firestore(),
    clock = () => Date.now(),
    leaseId = crypto.randomUUID(),
    fieldValue = FieldValue,
    runConversation = runModelConversation,
    measureRound = measureRoundGold,
    charge = chargeIngestGold,
    collectSources = collectKnowledgeSources,
    loadSourcesByKeys = loadKnowledgeSourcesByKeys,
    readNoteContent,
    readThreadComments,
    readArtifactContent,
    resolveUserNames,
    resolveAssistantNames,
    maxRunWallClockMs = KNOWLEDGE_BASE_INGEST_MAX_RUN_WALL_CLOCK_MS,
    notifyCapReached = args => require('./knowledgeBaseCapNotice').notifyKnowledgeBaseCapReached(args),
    enqueueRun = defaultEnqueueRun,
    writeDescription = writeProjectDescriptionDefault,
    screenNews = args => require('./knowledgeNewsScreening').runNewsScreening(args),
}) {
    if (!projectId) throw new Error('projectId is required')
    const startedAt = clock()
    const claim = await claimIngestLease(db, projectId, leaseId, startedAt)
    if (!claim.claimed) return { status: 'skipped', reason: claim.reason }

    const knowledgeBase = claim.knowledgeBase
    const ownerUserId = knowledgeBase.ownerUserId
    const modelKey = resolveKnowledgeBaseModel(knowledgeBase.model)
    let goldCap = resolveKnowledgeBaseMonthlyGoldCap(knowledgeBase.monthlyGoldCap)
    const currentMonth = getKnowledgeBaseMonthKey(startedAt)
    const monthlyGold = {
        month: currentMonth,
        spent: knowledgeBase.monthlyGold?.month === currentMonth ? Number(knowledgeBase.monthlyGold.spent) || 0 : 0,
    }
    // True when this month's spending has reached the cap as it is stored NOW, not as it was when
    // the run claimed its lease: only the stop is worth a read, so the document is consulted only
    // once the run's own copy says the cap is spent.
    const monthlyCapReached = async () => {
        if (monthlyGold.spent < goldCap) return false
        goldCap = await readStoredMonthlyGoldCap(db, projectId, goldCap)
        return monthlyGold.spent >= goldCap
    }
    const deadline = startedAt + maxRunWallClockMs
    const runRef = db.doc(`${getKnowledgeRunsPath(projectId)}/${leaseId}`)
    const changes = []
    const stats = {
        sources: 0,
        chunks: 0,
        rebuilt: 0,
        rebuildArchived: 0,
        rewritten: 0,
        rewriteUnchanged: 0,
        lintEdits: 0,
        lintStop: null,
        descriptionUpdate: null,
        newsScreening: null,
        goldSpent: 0,
        // Conversations the output limit cut off, and sources left for another night because of it.
        cutOffConversations: 0,
        postponedSources: 0,
        truncated: [],
    }
    // Set only when the description step reached a decision (changed, unchanged, conflict).
    let descriptionUpdateState = null
    // Set only when the news screening finished (published, quiet, skipped or failed).
    let newsScreeningState = null
    let lintReport = null
    let lintState = null
    let cursor = knowledgeBase.cursor || {}
    const postponedSources = readPostponedSources(knowledgeBase.postponedSources)
    let stopReason = null
    let moreWork = false
    let runDocWritten = false
    let ownerData = {}
    let failure = null

    const ensureRunDoc = async () => {
        if (runDocWritten) return
        runDocWritten = true
        await runRef.set({ status: 'running', trigger, startedAt, model: modelKey, ownerUserId })
    }

    // `spendLimit`: the lint pass and the description update stop at it (today the whole cap,
    // knowledgeLint.getLintSpendLimit). `goldSource`: what the Gold ledger calls the spending.
    const conversation = async ({
        systemPrompt,
        userPrompt,
        tools,
        label,
        spendLimit = null,
        goldSource = GOLD_SOURCE,
    }) => {
        if (clock() + MIN_CONVERSATION_TIME_MS > deadline) throw new KnowledgeBaseRunStop('time')
        if (await monthlyCapReached()) throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON)
        if (spendLimit !== null && monthlyGold.spent >= spendLimit) throw new LintBudgetStop()
        await ensureRunDoc()
        const assertActive = async () => {
            if (clock() > deadline) throw new KnowledgeBaseRunStop('time')
        }
        await runConversation({
            messages: [
                ['system', systemPrompt],
                ['user', userPrompt],
            ],
            modelKey,
            localTools: tools,
            assertActive,
            runtime: {
                projectId,
                requestUserId: ownerUserId,
                maxToolCallIterations: MAX_TOOL_ROUNDS_PER_CONVERSATION,
                maxRunWallClockMs: Math.max(0, deadline - clock()),
                researchContextByteLimit: WIKI_INGEST_RESEARCH_CONTEXT_BYTE_LIMIT,
                maxOutputTokens: WIKI_INGEST_MAX_OUTPUT_TOKENS,
                // Nobody watches this run stream, so the transport may hold each model answer back
                // until it is complete and retry a broken stream wherever it broke off (AT-2870).
                bufferModelOutput: true,
            },
            onRoundComplete: async ({ assistantText, conversation: history, round }) => {
                const { gold } = measureRound({ assistantText, conversation: history, modelKey })
                if (gold > 0) {
                    const result = await charge({
                        userId: ownerUserId,
                        gold,
                        idempotencyKey: `${goldSource}:${leaseId}:${label}:${round}`,
                        projectId,
                        model: modelKey,
                        ...(goldSource !== GOLD_SOURCE ? { source: goldSource } : {}),
                    })
                    if (!result || result.success === false) throw new KnowledgeBaseRunStop('insufficient_gold')
                    if (!result.alreadyProcessed) {
                        monthlyGold.spent += gold
                        stats.goldSpent += gold
                    }
                }
                if (await monthlyCapReached()) throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON)
                if (spendLimit !== null && monthlyGold.spent >= spendLimit) throw new LintBudgetStop()
            },
        })
    }

    // Resolves to false when the output limit cut the conversation off: the caller decides what to
    // do without it. Every other error, and one cut-off too many, still ends the run.
    const conversationUnlessCutOff = async args => {
        try {
            await conversation(args)
            return true
        } catch (error) {
            if (!isModelOutputCutOffError(error)) throw error
            stats.cutOffConversations += 1
            console.warn('[knowledge base] Conversation cut off by the output limit', {
                projectId,
                runId: leaseId,
                label: args.label,
                cutOffConversations: stats.cutOffConversations,
                error: error.message,
            })
            if (stats.cutOffConversations >= MAX_CUT_OFF_CONVERSATIONS_PER_RUN) throw error
            return false
        }
    }

    // One page, asked for a second time with shorter answers. `buildArgs` runs per attempt: the
    // tools count what a conversation has read, and pages written by the first attempt are in the index.
    const conversationAboutPage = async buildArgs => {
        const first = buildArgs()
        if (await conversationUnlessCutOff(first)) return true
        const second = buildArgs()
        return conversationUnlessCutOff({
            ...second,
            label: `${second.label}-shorter`,
            systemPrompt: `${second.systemPrompt}\n\n${SHORTER_ANSWERS_INSTRUCTION}`,
        })
    }

    try {
        if (!ownerUserId) throw new KnowledgeBaseRunStop('no_owner')
        // Security audit 2026-11: the payer must still be a member. Removing a member never touched
        // this document, and the removed payer can no longer switch the wiki off.
        const projectSnapshot = await db.doc(`projects/${projectId}`).get()
        const projectData = (projectSnapshot.exists && projectSnapshot.data()) || {}
        if (!Array.isArray(projectData.userIds) || !projectData.userIds.includes(ownerUserId)) {
            throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_OWNER_NOT_MEMBER_STOP_REASON)
        }
        const ownerSnapshot = await db.doc(`users/${ownerUserId}`).get()
        ownerData = ownerSnapshot.exists ? ownerSnapshot.data() || {} : {}
        if (ownerSnapshot.exists && !isKnowledgeBaseOwnerActive(ownerData, startedAt)) {
            throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_OWNER_INACTIVE_STOP_REASON)
        }
        // A payer who archived the project pays for ONE complete build of its wiki (AT-2893), so an
        // archived project's knowledge is searchable; after that the wiki is not kept current any
        // more (AT-3095) and pauses here before any model call.
        if (isProjectArchivedForUser(ownerData, projectId) && hasKnowledgeBaseCaughtUp(knowledgeBase)) {
            throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_PROJECT_ARCHIVED_STOP_REASON)
        }
        if (!ownerSnapshot.exists || !(Number(ownerData.gold) > 0)) throw new KnowledgeBaseRunStop('insufficient_gold')
        if (await monthlyCapReached()) throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON)

        const projectName = projectData.name || projectId
        const projectDescription =
            typeof projectData.description === 'string'
                ? cleanText(projectData.description, PROJECT_DESCRIPTION_MAX_CHARS)
                : ''
        const pages = await loadKnowledgePages(db, projectId)
        const corrections = await loadRecentCorrections(db, projectId)
        const correctionKeys = corrections.map(({ id }) => `correction:${id}`)
        const correctionLabels = Object.fromEntries(
            corrections.map(({ id, data }) => [`correction:${id}`, buildCorrectionCard(id, data).title])
        )
        const labelsOf = sources => Object.fromEntries(sources.map(source => [source.key, source.title]))
        const sourceOptions = {
            ...(readNoteContent ? { readNoteContent } : {}),
            ...(readThreadComments ? { readThreadComments } : {}),
            ...(readArtifactContent ? { readArtifactContent } : {}),
            ...(resolveUserNames ? { resolveUserNames } : {}),
            ...(resolveAssistantNames ? { resolveAssistantNames } : {}),
        }
        const onChange = change => changes.push(change)

        // 1. Rebuild the pages that lost a source, from the sources they still have.
        const pendingRebuilds = [...withoutManagedNewsPages(pages).values()].filter(
            page => page.needsRebuild === true && page.archived !== true
        )
        for (const page of pendingRebuilds.slice(0, MAX_REBUILDS_PER_RUN)) {
            const remainingKeys = (Array.isArray(page.sourceKeys) ? page.sourceKeys : []).filter(
                key => !(page.removedSourceKeys || []).includes(key)
            )
            // Oldest first, like the delta: when two sources disagree, the later one is the current state.
            const sources = (await loadSourcesByKeys({ db, projectId, keys: remainingKeys, ...sourceOptions })).sort(
                (left, right) => left.updatedAt - right.updatedAt || (left.key < right.key ? -1 : 1)
            )
            let answered = true
            if (sources.length) {
                answered = await conversationAboutPage(() => ({
                    label: `rebuild-${page.slug}`,
                    systemPrompt: buildSystemPrompt({
                        projectName,
                        projectDescription,
                        instructions: knowledgeBase.instructions,
                        index: buildKnowledgeIndex(withoutManagedNewsPages(pages)),
                        corrections,
                        task: `Rebuild the page [[${page.slug}]] from scratch, using ONLY the source cards in the next message. Its previous text is withheld on purpose: a source it relied on is no longer available, and nothing that source said may come back. Keep the slug "${page.slug}". If the remaining sources do not support a useful page, call archive_page.`,
                    }),
                    userPrompt: `Source cards for [[${page.slug}]], oldest first:\n\n${sources.map(source => source.text).join('\n\n')}`,
                    tools: createWikiTools({
                        db,
                        projectId,
                        pages,
                        runId: leaseId,
                        mode: 'rebuild',
                        targetSlug: page.slug,
                        allowedSourceKeys: new Set([...sources.map(source => source.key), ...correctionKeys]),
                        sourceLabels: { ...correctionLabels, ...labelsOf(sources) },
                        now: clock,
                        fieldValue,
                        onChange,
                    }),
                }))
            }
            const after = pages.get(page.slug)
            // Cut off, not declined: the page stays withheld and marked, and the next run tries again.
            if (!answered && after?.needsRebuild === true) continue
            if (after?.needsRebuild === true && after.archived !== true) {
                // Nothing left to rebuild from, or the model declined: the page stays gone rather than
                // coming back with what the withdrawn source said.
                await archiveKnowledgePage({
                    db,
                    projectId,
                    slug: page.slug,
                    mode: 'rebuild',
                    runId: leaseId,
                    reason: sources.length ? 'Rebuild produced no page' : 'No remaining sources',
                    now: clock(),
                    fieldValue,
                })
                pages.set(page.slug, { ...after, archived: true, needsRebuild: false })
                changes.push({ type: 'archived', slug: page.slug })
                stats.rebuildArchived += 1
            } else {
                stats.rebuilt += 1
            }
        }
        if (pendingRebuilds.length > MAX_REBUILDS_PER_RUN) moreWork = true

        // 2. The one-time current-state pass (knowledgeCurrentStateRewrite.js), before the delta so
        //    that new sources land on pages that no longer narrate history. A slug leaves the list
        //    once its conversation is over, or straight away when there is nothing to rewrite (the
        //    page is gone, hidden or being rebuilt, or none of its sources is readable any more); a
        //    run that stops mid-conversation leaves it for the next one.
        let pendingRewrites = readPendingRewriteSlugs(knowledgeBase.currentStateRewrite)
        if (pendingRewrites) {
            let conversations = 0
            while (pendingRewrites.length && conversations < MAX_CURRENT_STATE_REWRITES_PER_RUN) {
                const slug = pendingRewrites[0]
                const page = pages.get(slug)
                // A page this run has already written (a rebuild) follows the current rules already.
                const sources =
                    isKnowledgePageVisible(page) && page.lastRunId !== leaseId && !isManagedNewsSlug(slug)
                        ? (
                              await loadSourcesByKeys({ db, projectId, keys: page.sourceKeys || [], ...sourceOptions })
                          ).sort((left, right) => left.updatedAt - right.updatedAt || (left.key < right.key ? -1 : 1))
                        : []
                if (sources.length) {
                    const revisionBefore = Number(page.revision) || 0
                    conversations += 1
                    // Cut off twice: the page keeps its text, which was fine to show until now.
                    await conversationAboutPage(() => ({
                        label: `rewrite-${slug}`,
                        systemPrompt: buildSystemPrompt({
                            projectName,
                            projectDescription,
                            instructions: knowledgeBase.instructions,
                            index: buildKnowledgeIndex(withoutManagedNewsPages(pages)),
                            corrections,
                            task: `Bring the page [[${slug}]] up to the current state. It was written before the rules below and may still narrate history, keep superseded statements next to newer ones, or list options that a decision has since settled. Read it with read_page first, then replace it with write_page. The next message holds the source cards of everything it cites, oldest first; where they show a newer state than the page, the page follows them. Keep the slug "${slug}", its subject and every statement that is still true: the cards may be shortened, so a statement they do not contradict stays. Add nothing the cards and corrections do not support. If the page already describes only the current state, do not write it and answer that nothing needed to change; if nothing on it is still true, call archive_page.`,
                        }),
                        userPrompt: `Source cards for [[${slug}]], oldest first:\n\n${sources.map(source => source.text).join('\n\n')}`,
                        tools: createWikiTools({
                            db,
                            projectId,
                            pages,
                            runId: leaseId,
                            mode: 'rewrite',
                            targetSlug: slug,
                            allowedSourceKeys: new Set([...sources.map(source => source.key), ...correctionKeys]),
                            sourceLabels: { ...correctionLabels, ...labelsOf(sources) },
                            now: clock,
                            fieldValue,
                            onChange,
                        }),
                    }))
                    const after = pages.get(slug)
                    if (after?.archived !== true) {
                        if ((Number(after?.revision) || 0) > revisionBefore) stats.rewritten += 1
                        else stats.rewriteUnchanged += 1
                    }
                }
                pendingRewrites = pendingRewrites.slice(1)
                await db.doc(getKnowledgeBasePath(projectId)).update({
                    currentStateRewrite: pendingRewrites.length
                        ? { ...knowledgeBase.currentStateRewrite, pendingSlugs: pendingRewrites }
                        : fieldValue.delete(),
                })
            }
            if (pendingRewrites.length) moreWork = true
        }

        // 3. Fold in what changed since the last run.
        const foldIn = (sources, label, extraInstruction = '') =>
            conversationUnlessCutOff({
                label,
                systemPrompt: buildSystemPrompt({
                    projectName,
                    projectDescription,
                    instructions: knowledgeBase.instructions,
                    index: buildKnowledgeIndex(withoutManagedNewsPages(pages)),
                    corrections,
                    task: `The next message holds source cards for what changed in the project (tasks, goals, notes, contacts, comment threads, artifacts) and for documents and knowledge members added to the wiki. Fold what is worth knowing into the wiki.${extraInstruction}`,
                }),
                userPrompt: `Source cards, oldest first:\n\n${sources.map(source => source.text).join('\n\n')}`,
                tools: createWikiTools({
                    db,
                    projectId,
                    pages,
                    runId: leaseId,
                    mode: 'ingest',
                    allowedSourceKeys: new Set([...sources.map(source => source.key), ...correctionKeys]),
                    sourceLabels: { ...correctionLabels, ...labelsOf(sources) },
                    now: clock,
                    fieldValue,
                    onChange,
                }),
            })
        // A chunk that is cut off is tried again in halves with shorter answers; the half that is cut
        // off again is postponed, so the chunks after it are still read tonight.
        const foldInOrPostpone = async (chunk, label) => {
            const unread = []
            if (!(await foldIn(chunk, label))) {
                const middle = Math.ceil(chunk.length / 2)
                const halves = [chunk.slice(0, middle), chunk.slice(middle)].filter(half => half.length)
                for (const [index, half] of halves.entries()) {
                    const instruction = ` ${SHORTER_ANSWERS_INSTRUCTION} ${SMALLER_PAGES_INSTRUCTION}`
                    if (!(await foldIn(half, `${label}-part-${index}`, instruction))) unread.push(...half)
                }
            }
            const unreadKeys = new Set(unread.map(source => source.key))
            // A long document sends several cards under one key.
            for (const key of new Set(chunk.map(source => source.key))) {
                const attempts = (postponedSources.get(key)?.attempts || 0) + 1
                postponedSources.delete(key)
                if (!unreadKeys.has(key)) continue
                if (attempts < MAX_POSTPONED_SOURCE_ATTEMPTS) {
                    postponedSources.set(key, { key, attempts, lastAttemptAt: clock() })
                } else {
                    console.warn('[knowledge base] Gave up on a source that keeps being cut off', { projectId, key })
                }
            }
            stats.chunks += 1
            stats.sources += chunk.length - unread.length
            stats.postponedSources += unread.length
        }
        const postponedSourcesUpdate = () => ({
            postponedSources: postponedSources.size ? [...postponedSources.values()] : fieldValue.delete(),
        })
        for (let round = 0; round < MAX_COLLECT_ROUNDS; round++) {
            const collected = await collectSources({ db, projectId, cursor, now: clock(), ...sourceOptions })
            stats.truncated.push(...collected.stats.truncated)
            const chunks = chunkKnowledgeSources(collected.sources, { maxTokens: CHUNK_MAX_TOKENS })
            for (const [chunkIndex, chunk] of chunks.entries()) {
                await foldInOrPostpone(chunk, `ingest-${round}-${chunkIndex}`)
                cursor = advanceKnowledgeCursor(cursor, chunk)
                await db.doc(getKnowledgeBasePath(projectId)).update({ cursor, ...postponedSourcesUpdate() })
            }
            // Everything read in this round was handled, including the documents it skipped.
            cursor = collected.nextCursor
            await db.doc(getKnowledgeBasePath(projectId)).update({ cursor })
            if (collected.exhausted) break
            if (round === MAX_COLLECT_ROUNDS - 1) moreWork = true
        }

        // What an earlier night postponed, once this run has caught up. Loaded by key, so a source
        // that is gone or private by now simply drops out.
        const duePostponedKeys = [...postponedSources.values()]
            .filter(entry => clock() - entry.lastAttemptAt >= POSTPONED_SOURCE_RETRY_DELAY_MS)
            .map(entry => entry.key)
        if (!moreWork && duePostponedKeys.length) {
            const sources = (await loadSourcesByKeys({ db, projectId, keys: duePostponedKeys, ...sourceOptions })).sort(
                (left, right) => left.updatedAt - right.updatedAt || (left.key < right.key ? -1 : 1)
            )
            const readableKeys = new Set(sources.map(source => source.key))
            for (const key of duePostponedKeys) if (!readableKeys.has(key)) postponedSources.delete(key)
            const chunks = chunkKnowledgeSources(sources, { maxTokens: CHUNK_MAX_TOKENS })
            for (const [index, chunk] of chunks.entries()) {
                await foldInOrPostpone(chunk, `postponed-${index}`)
                await db.doc(getKnowledgeBasePath(projectId)).update(postponedSourcesUpdate())
            }
            if (!chunks.length) await db.doc(getKnowledgeBasePath(projectId)).update(postponedSourcesUpdate())
        }

        // 4. The health check (knowledgeLint.js). The rule-based report whenever pages changed in this
        //    run or there is none yet; the model pass only once the run has caught up, at most once a
        //    week, within the monthly cap.
        // The managed news pages are external content: neither checked nor edited by the health check.
        const internalChanges = changes.filter(change => !isManagedNewsSlug(change.slug))
        if (internalChanges.length || !knowledgeBase.lintReport) {
            lintReport = buildKnowledgeLintReport(withoutManagedNewsPages(pages), { now: clock() })
        }
        lintState = { ...(knowledgeBase.lint || {}) }
        if (!moreWork && isLlmLintDue(lintState, withoutManagedNewsPages(pages), clock())) {
            const spendLimit = getLintSpendLimit(goldCap)
            if (monthlyGold.spent >= spendLimit) {
                stats.lintStop = 'budget'
            } else {
                // Claimed before the first conversation: a pass that stops half-way (time, budget)
                // waits for next week rather than starting over on every continuation run.
                lintState = { ...lintState, lastLlmLintAt: clock(), lastLlmLintRunId: leaseId }
                await db.doc(getKnowledgeBasePath(projectId)).update({ lint: lintState })
                const report = lintReport || buildKnowledgeLintReport(withoutManagedNewsPages(pages), { now: clock() })
                const protectedSlugs = getProtectedSlugs(corrections, clock())
                const lintEdits = { remaining: MAX_LINT_EDITS, made: 0 }
                try {
                    for (const [index, batch] of selectLintBatches(withoutManagedNewsPages(pages), report).entries()) {
                        if (lintEdits.remaining <= 0) break
                        const batchKeys = collectBatchSourceKeys(batch)
                        // Optional work: a batch that is cut off waits for the next health check.
                        await conversationUnlessCutOff({
                            label: `lint-${index}`,
                            spendLimit,
                            systemPrompt: buildSystemPrompt({
                                projectName,
                                projectDescription,
                                instructions: knowledgeBase.instructions,
                                index: buildKnowledgeIndex(withoutManagedNewsPages(pages)),
                                corrections,
                                task: buildLintTask({ now: clock(), report, protectedSlugs, batch }),
                            }),
                            userPrompt: buildLintUserPrompt(batch),
                            tools: createWikiTools({
                                db,
                                projectId,
                                pages,
                                runId: leaseId,
                                mode: 'lint',
                                allowedSourceKeys: new Set([...batchKeys, ...correctionKeys]),
                                sourceLabels: { ...collectBatchSourceLabels(batch), ...correctionLabels },
                                now: clock,
                                fieldValue,
                                onChange,
                                protectedSlugs,
                                lintEdits,
                            }),
                        })
                    }
                } catch (error) {
                    if (!(error instanceof LintBudgetStop)) throw error
                    stats.lintStop = 'budget'
                } finally {
                    stats.lintEdits = lintEdits.made
                }
                if (lintEdits.made)
                    lintReport = buildKnowledgeLintReport(withoutManagedNewsPages(pages), { now: clock() })
                lintState = { ...lintState, lastLlmLintEdits: lintEdits.made }
            }
        }

        // 5. The automatic update of the project description (projectDescriptionRefresh.js): once
        //    the wiki has caught up, at most once per interval, within the monthly cap like the
        //    health check. The model either keeps the description or saves a revision of it.
        //    Daily skips a night whose inputs are the ones the last decision left (no_changes).
        if (!moreWork && isProjectDescriptionUpdateDue(knowledgeBase, clock())) {
            const skipReason = getProjectDescriptionUpdateSkipReason({ projectId, projectData, ownerData })
            // External news never shapes the description (AT-3126, E3): only the internal pages count.
            const material = buildDescriptionWikiMaterial(withoutManagedNewsPages(pages))
            const spendLimit = getLintSpendLimit(goldCap)
            const currentDescription = typeof projectData.description === 'string' ? projectData.description.trim() : ''
            const descriptionSystemPrompt = buildDescriptionSystemPrompt({
                projectName,
                instructions: knowledgeBase.instructions,
            })
            if (skipReason) {
                stats.descriptionUpdate = { result: 'skipped', reason: skipReason }
            } else if (!material.pageCount) {
                // Nothing to learn from yet; tried again on the next run, at no cost.
                stats.descriptionUpdate = { result: 'skipped', reason: 'empty_wiki' }
            } else if (
                isDescriptionUpdateInputUnchanged(
                    knowledgeBase,
                    buildDescriptionInputsFingerprint({
                        systemPrompt: descriptionSystemPrompt,
                        currentDescription,
                        material,
                    })
                )
            ) {
                // Daily, and nothing new since the last decision: looked at again tomorrow, at no cost.
                stats.descriptionUpdate = { result: 'skipped', reason: 'no_changes' }
            } else if (monthlyGold.spent >= spendLimit) {
                stats.descriptionUpdate = { result: 'skipped', reason: 'budget' }
            } else {
                const decision = {}
                try {
                    const answered = await conversationUnlessCutOff({
                        label: 'description',
                        spendLimit,
                        goldSource: DESCRIPTION_GOLD_SOURCE,
                        systemPrompt: descriptionSystemPrompt,
                        userPrompt: buildDescriptionUserPrompt({ currentDescription, material }),
                        tools: createDescriptionTools({
                            currentDescription,
                            decision,
                            writeDescription: ({ description }) =>
                                writeDescription({
                                    db,
                                    projectId,
                                    ownerUserId,
                                    ownerData,
                                    description,
                                    expected: currentDescription,
                                }),
                        }),
                    })
                    if (!answered && !decision.result)
                        stats.descriptionUpdate = { result: 'skipped', reason: 'cut_off' }
                } catch (error) {
                    if (!(error instanceof LintBudgetStop)) throw error
                    if (!decision.result) stats.descriptionUpdate = { result: 'skipped', reason: 'budget' }
                } finally {
                    // A decision counts even when the run stops right after it (cap, time).
                    if (decision.result) {
                        const decidedAt = clock()
                        stats.descriptionUpdate = {
                            result: decision.result,
                            reason: decision.reason || '',
                            ...(decision.result === 'changed'
                                ? { previousDescription: currentDescription, description: decision.description }
                                : {}),
                        }
                        descriptionUpdateState = {
                            ...(knowledgeBase.descriptionUpdateState || {}),
                            lastRunAt: decidedAt,
                            lastRunId: leaseId,
                            lastResult: decision.result,
                            ...(decision.result === DESCRIPTION_RESULT_CHANGED ? { lastChangedAt: decidedAt } : {}),
                            // What the next run would see if nothing changes: the description as it
                            // now stands. After a conflict the member's text is unknown here, so
                            // the next daily run looks again.
                            inputsFingerprint:
                                decision.result === DESCRIPTION_RESULT_CONFLICT
                                    ? null
                                    : buildDescriptionInputsFingerprint({
                                          systemPrompt: descriptionSystemPrompt,
                                          currentDescription:
                                              decision.result === DESCRIPTION_RESULT_CHANGED
                                                  ? decision.description
                                                  : currentDescription,
                                          material,
                                      }),
                        }
                    } else if (!stats.descriptionUpdate) {
                        stats.descriptionUpdate = { result: DESCRIPTION_RESULT_NO_DECISION }
                    }
                }
            }
        }

        // 6. The news screening (knowledgeNewsScreening.js, AT-3126): once the wiki has caught up,
        //    on its configured cadence (weekly by default, staggered per project across weekdays),
        //    billed to the payer under its own source and counted in the same monthly cap.
        //    A failure of the screening is recorded and does not fail the wiki run; the run's stops
        //    (cap, time, Gold) end it like any other step.
        const newsNow = clock()
        const newsLastRunAt = Number(knowledgeBase.newsScreeningState?.lastRunAt)
        const newsDue =
            !moreWork &&
            isNewsScreeningDue(knowledgeBase, newsNow, {
                projectId,
                todayEpochDay: getUserLocalEpochDay(ownerData, newsNow),
                lastRunEpochDay: Number.isFinite(newsLastRunAt) ? getUserLocalEpochDay(ownerData, newsLastRunAt) : null,
            })
        if (newsDue) {
            const chargeSearch = async ({ label }) => {
                // The run document carries the night's Gold (wikiDayCost.js); a skipped screening
                // writes none, like a quiet ingest.
                await ensureRunDoc()
                const result = await charge({
                    userId: ownerUserId,
                    gold: WEB_SEARCH_GOLD,
                    idempotencyKey: `${NEWS_GOLD_SOURCE}:${leaseId}:${label}`,
                    projectId,
                    source: NEWS_GOLD_SOURCE,
                })
                if (!result || result.success === false) throw new KnowledgeBaseRunStop('insufficient_gold')
                if (!result.alreadyProcessed) {
                    monthlyGold.spent += WEB_SEARCH_GOLD
                    stats.goldSpent += WEB_SEARCH_GOLD
                }
                if (await monthlyCapReached()) throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON)
            }
            try {
                if (await monthlyCapReached()) throw new KnowledgeBaseRunStop(KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON)
                const news = await screenNews({
                    db,
                    projectId,
                    knowledgeBase,
                    projectData,
                    ownerData,
                    runId: leaseId,
                    clock,
                    conversation,
                    chargeSearch,
                    fieldValue,
                })
                stats.newsScreening = news.stats
                newsScreeningState = news.state
                if (news.stats.pageChanged) changes.push({ type: 'news', slug: 'external-news' })
            } catch (error) {
                if (error instanceof KnowledgeBaseRunStop) throw error
                console.error('[knowledge base] News screening failed', {
                    projectId,
                    runId: leaseId,
                    error: error.message,
                })
                stats.newsScreening = { result: 'failed', error: String(error.message || error).slice(0, 300) }
                newsScreeningState = {
                    ...(knowledgeBase.newsScreeningState || {}),
                    lastRunAt: clock(),
                    lastRunId: leaseId,
                    lastResult: 'failed',
                }
            }
        }
    } catch (error) {
        if (error instanceof KnowledgeBaseRunStop) {
            stopReason = error.reason
            if (error.reason === 'time') moreWork = true
        } else {
            failure = error
            console.error('[knowledge base] Ingest run failed', {
                projectId,
                runId: leaseId,
                error: error.message,
                transient: isTransientModelError(error),
            })
        }
    }

    const finishedAt = clock()
    const status = failure
        ? 'failed'
        : stopReason && stopReason !== 'time'
          ? 'stopped'
          : moreWork
            ? 'partial'
            : 'completed'
    // Consecutive transient failures, counted on the wiki document so the bound holds across runs.
    // Anything other than a transient failure resets it.
    const previousTransientRetries = Math.max(0, Number(knowledgeBase.transientFailureRetries) || 0)
    const retryTransientFailure =
        !!failure && isTransientModelError(failure) && previousTransientRetries < MAX_TRANSIENT_FAILURE_RETRIES
    const transientFailureRetries = retryTransientFailure ? previousTransientRetries + 1 : 0
    const nextRunAt =
        stopReason === KNOWLEDGE_BASE_OWNER_INACTIVE_STOP_REASON ||
        stopReason === KNOWLEDGE_BASE_OWNER_NOT_MEMBER_STOP_REASON ||
        stopReason === KNOWLEDGE_BASE_PROJECT_ARCHIVED_STOP_REASON
            ? null
            : stopReason === KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON
              ? startOfNextMonthUtc(finishedAt)
              : moreWork && !failure
                ? finishedAt + CONTINUE_DELAY_MS
                : retryTransientFailure
                  ? finishedAt + TRANSIENT_FAILURE_RETRY_DELAY_MS
                  : nextNightlyRunAt(finishedAt, ownerData)
    if (failure) {
        console.warn('[knowledge base] Failed run rescheduled', {
            projectId,
            runId: leaseId,
            transientRetry: retryTransientFailure,
            transientFailureRetries,
            nextRunAt,
        })
    }

    if (runDocWritten) {
        await runRef.set(
            {
                status,
                stopReason,
                finishedAt,
                changes,
                ...stats,
                ...(lintReport ? { lintCounts: lintReport.counts } : {}),
                error: failure ? String(failure.message || failure).slice(0, 500) : null,
            },
            { merge: true }
        )
    }

    const released = await releaseIngestLease(
        db,
        projectId,
        leaseId,
        startedAt,
        {
            cursor,
            monthlyGold,
            lastRunAt: finishedAt,
            lastRunStatus: status,
            // When the wiki last caught up with its sources: what assistants are told about its freshness.
            ...(status === 'completed' || status === 'partial' ? { lastSuccessfulRunAt: finishedAt } : {}),
            ...(lintReport ? { lintReport } : {}),
            ...(lintState ? { lint: lintState } : {}),
            ...(descriptionUpdateState ? { descriptionUpdateState } : {}),
            ...(newsScreeningState ? { newsScreeningState } : {}),
            // The first time a run worked through everything; what lets an archived project's wiki
            // pause after its one complete build.
            ...(status === 'completed' && !Number.isFinite(knowledgeBase.caughtUpAt) ? { caughtUpAt: finishedAt } : {}),
            lastRunStopReason: stopReason,
            ...(runDocWritten ? { lastRunId: leaseId } : {}),
            nextRunAt,
            transientFailureRetries: transientFailureRetries > 0 ? transientFailureRetries : fieldValue.delete(),
        },
        fieldValue
    )

    // The dispatcher only looks every 15 minutes; enqueue the retry for its own time instead. The
    // task id is derived from (project, nextRunAt), so the dispatcher's tick cannot queue it twice,
    // and the lease keeps two runs from overlapping. Best effort: the tick is the backstop.
    if (retryTransientFailure && released && Number.isFinite(released.nextRunAt)) {
        try {
            await enqueueRun({ projectId, dueAt: released.nextRunAt, trigger: TRANSIENT_RETRY_TRIGGER })
        } catch (error) {
            console.warn('[knowledge base] Could not enqueue the retry; the dispatcher will pick it up', {
                projectId,
                error: error.message,
            })
        }
    }

    // The payer raised the cap while this run was going, after its last look (AT-2880): the release
    // did not record a pause, so neither a notice nor a wait for the dispatcher's tick is wanted.
    const capRaisedDuringRun = !!released?.capRaisedDuringRun
    if (capRaisedDuringRun) {
        console.info('[knowledge base] Monthly cap was raised during the run; continuing', {
            projectId,
            runId: leaseId,
            spent: monthlyGold.spent,
        })
        try {
            await enqueueRun({ projectId, dueAt: released.nextRunAt, trigger: CAP_RAISED_TRIGGER })
        } catch (error) {
            console.warn('[knowledge base] Could not enqueue the run after a raised cap; the dispatcher will', {
                projectId,
                error: error.message,
            })
        }
    }

    // Only after the stop is recorded: the notice links to settings that read it.
    if (stopReason === KNOWLEDGE_BASE_MONTHLY_CAP_STOP_REASON && !capRaisedDuringRun) {
        await notifyCapReached({
            projectId,
            ownerUserId,
            ownerData,
            month: monthlyGold.month,
            spent: monthlyGold.spent,
            goldCap,
            resumesAt: nextRunAt,
            db,
            fieldValue,
            now: finishedAt,
        })
    }

    return {
        status,
        stopReason,
        runId: runDocWritten ? leaseId : null,
        nextRunAt: capRaisedDuringRun ? released.nextRunAt : nextRunAt,
        ...(capRaisedDuringRun ? { capRaisedDuringRun: true } : {}),
        changes,
        ...stats,
    }
}

module.exports = {
    KNOWLEDGE_BASE_INGEST_MAX_RUN_WALL_CLOCK_MS,
    INGEST_LEASE_MS,
    CHUNK_MAX_TOKENS,
    MAX_REBUILDS_PER_RUN,
    MAX_CURRENT_STATE_REWRITES_PER_RUN,
    MAX_CUT_OFF_CONVERSATIONS_PER_RUN,
    MAX_POSTPONED_SOURCE_ATTEMPTS,
    POSTPONED_SOURCE_RETRY_DELAY_MS,
    CONTINUE_DELAY_MS,
    TRANSIENT_FAILURE_RETRY_DELAY_MS,
    MAX_TRANSIENT_FAILURE_RETRIES,
    GOLD_SOURCE,
    nextNightlyRunAt,
    startOfNextMonthUtc,
    buildSystemPrompt,
    createWikiTools,
    runKnowledgeBaseIngest,
}
