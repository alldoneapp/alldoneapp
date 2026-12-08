const { loadAnnaHistoryContext } = require('../Assistant/annaWorkspace')

/**
 * Load earlier daily conversation history for WhatsApp turns.
 * With unified daily threads (AT-3225), WhatsApp shares the same `AnnaChat{YYYYMMDD}{uid}`
 * timeline and history window as Assistant Mode (including the rollout-safe fallback to
 * today/yesterday legacy `BotChat`/`Heartbeat`/`MacApp` topics).
 */
async function loadWhatsAppHistoryContext(db, runtime, { now = Date.now(), preloadedUser = null } = {}) {
    const userId = runtime?.requestUserId
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(userId || '')) return ''
    return loadAnnaHistoryContext(db, runtime, {
        now,
        projectOnly: false,
        preloadedUser,
    })
}

module.exports = { loadWhatsAppHistoryContext }
