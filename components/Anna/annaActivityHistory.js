const PREFIX = 'alldone.annaActivity.v1:'
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)
const validContent = content =>
    content?.version === 1 &&
    ['objectName', 'actorName', 'preview'].every(
        key => typeof content[key] === 'string' && content[key].length <= 240
    ) &&
    (content.entryText === undefined || typeof content.entryText === 'string') &&
    (content.objectType === undefined || validId(content.objectType)) &&
    // The assistant who acted, '' for a person; missing on rows saved before AT-3367.
    (content.actorAssistantId === undefined || content.actorAssistantId === '' || validId(content.actorAssistantId)) &&
    // A chat card's VM run ('' when it is not a VM's comment); missing on rows saved before AT-3382.
    (content.vmRun === undefined || ['', 'live', 'settled'].includes(content.vmRun)) &&
    (content.actionKey === undefined || typeof content.actionKey === 'string') &&
    (content.actionParams === undefined ||
        (content.actionParams &&
            typeof content.actionParams === 'object' &&
            Object.values(content.actionParams).every(value => typeof value === 'string' && value.length <= 160)))
const validNotice = (notice, userId) =>
    notice?.userId === userId &&
    validId(userId) &&
    validId(notice.projectId) &&
    validId(notice.chatId) &&
    validId(notice.sourceProjectId) &&
    ['feed', 'chat'].includes(notice.kind) &&
    typeof notice.id === 'string' &&
    notice.id.startsWith(`${notice.kind}/${notice.sourceProjectId}/`) &&
    Number.isFinite(notice.created) &&
    notice.path ===
        `/projects/${notice.sourceProjectId}/user/${userId}/${notice.kind === 'feed' ? 'updates' : 'chats'}/followed` &&
    typeof notice.projectName === 'string' &&
    (notice.entryText === undefined || typeof notice.entryText === 'string') &&
    (notice.content === undefined || validContent(notice.content))

// Each arrival has its own immutable key. Reading/clearing the inbox cannot delete history,
// and another tab saving a different arrival cannot replace this tab's history. There is no
// age/count eviction: older notices appear with their conversation when earlier days are loaded.
export const createAnnaActivityHistory = (storage = () => localStorage) => {
    const userPrefix = userId => `${PREFIX}${encodeURIComponent(userId)}:`
    return {
        readNotice(userId, id) {
            if (!validId(userId) || typeof id !== 'string') return null
            try {
                const entry = JSON.parse(storage().getItem(userPrefix(userId) + encodeURIComponent(id)) || 'null')
                return validNotice(entry, userId) ? entry : null
            } catch (_) {
                return null
            }
        },
        read(userId) {
            if (!validId(userId)) return []
            const notices = []
            try {
                const target = storage()
                for (let index = 0; index < target.length; index++) {
                    const key = target.key(index)
                    if (!key?.startsWith(userPrefix(userId))) continue
                    try {
                        const notice = JSON.parse(target.getItem(key))
                        if (validNotice(notice, userId)) notices.push(notice)
                    } catch (_) {}
                }
            } catch (_) {}
            return notices.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id))
        },
        append(userId, notice) {
            const entry = { ...notice, userId }
            if (!validNotice(entry, userId)) return notice
            try {
                const target = storage()
                const key = userPrefix(userId) + encodeURIComponent(notice.id)
                const existing = JSON.parse(target.getItem(key) || 'null')
                if (validNotice(existing, userId)) return existing
                target.setItem(key, JSON.stringify(entry))
            } catch (_) {
                // A storage restriction must not hide a live arrival. The mounted conversation
                // still keeps the row, even when this browser cannot persist it across reloads.
            }
            return entry
        },
        // AT-3239: take over the account-wide copy of a notice (another session may have placed it
        // first, see annaActivitySync.js). Placement and time follow that copy so every session
        // shows the same card in the same thread; content this browser already resolved is kept.
        adopt(userId, notice) {
            const { source, content, ...shared } = notice || {}
            const entry = { ...shared, userId }
            if (!validNotice(entry, userId)) return null
            try {
                const target = storage()
                const key = userPrefix(userId) + encodeURIComponent(entry.id)
                const existing = JSON.parse(target.getItem(key) || 'null')
                const kept =
                    validNotice(existing, userId) && existing.content?.version === 1 ? existing.content : content
                const next = kept === undefined || !validContent(kept) ? entry : { ...entry, content: kept }
                if (!validNotice(existing, userId) || JSON.stringify(existing) !== JSON.stringify(next))
                    target.setItem(key, JSON.stringify(next))
                return next
            } catch (_) {
                return entry
            }
        },
        enrich(userId, notice, content) {
            if (!validContent(content)) return notice
            const { source, ...savedNotice } = notice
            // Keep the original arrival/thread even if another tab already enriched this row.
            const original = this.append(userId, savedNotice)
            const saved = original.content?.version === 1 ? original.content : null
            // A saved row keeps its text and only learns what it did not know when it was saved: whose
            // avatar it shows (AT-3367) and whether its message is a VM's. A VM rewrites its message, so
            // such a row also takes the current text (AT-3382).
            const learned = {}
            if (saved && saved.actorAssistantId === undefined && content.actorAssistantId !== undefined)
                learned.actorAssistantId = content.actorAssistantId
            if (saved && saved.vmRun === undefined && content.vmRun !== undefined) {
                learned.vmRun = content.vmRun
                if (content.vmRun) learned.preview = content.preview
            }
            if (saved && !Object.keys(learned).length) return original
            const entry = { ...original, content: saved ? { ...saved, ...learned } : content }
            if (!validNotice(entry, userId)) return notice
            try {
                storage().setItem(userPrefix(userId) + encodeURIComponent(entry.id), JSON.stringify(entry))
            } catch (_) {}
            return entry
        },
        // AT-3382: the card's VM run is over. Its outcome replaces the saved text (a question, by now
        // answered) for good, and nothing follows the run any more.
        settleVmRun(userId, notice, preview) {
            const { source, ...savedNotice } = notice
            const original = this.append(userId, savedNotice)
            if (original.content?.vmRun !== 'live') return original
            const entry = { ...original, content: { ...original.content, preview, vmRun: 'settled' } }
            if (!validNotice(entry, userId)) return original
            try {
                storage().setItem(userPrefix(userId) + encodeURIComponent(entry.id), JSON.stringify(entry))
            } catch (_) {}
            return entry
        },
    }
}

export const isValidAnnaActivityNotice = validNotice

export const annaActivityHistory = createAnnaActivityHistory()
