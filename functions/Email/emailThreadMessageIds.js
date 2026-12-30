'use strict'

function normalizeThreadMessageId(value = '') {
    const normalized = String(value || '').trim()
    if (!normalized) return ''
    const angleMatch = normalized.match(/^<([^>]+)>$/)
    return String(angleMatch?.[1] || normalized)
        .trim()
        .toLowerCase()
}

function extractThreadMessageIds(...values) {
    const ids = []
    values.forEach(value => {
        const normalized = String(value || '').trim()
        if (!normalized) return

        const angleMatches = Array.from(normalized.matchAll(/<([^>]+)>/g)).map(match => match[1])
        const candidates = angleMatches.length > 0 ? angleMatches : normalized.split(/\s+/)
        candidates.forEach(candidate => {
            const messageId = normalizeThreadMessageId(candidate)
            if (messageId && !ids.includes(messageId)) ids.push(messageId)
        })
    })
    return ids
}

module.exports = { extractThreadMessageIds, normalizeThreadMessageId }
