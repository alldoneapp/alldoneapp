'use strict'

// Shortens the longest messages of a Responses request that is over the input limit, so the user gets
// an answer built from slightly less context instead of none. Cuts are marked, never summarized.

// Aim below the hard limit: the token count per byte is an average.
const TARGET_SHARE_OF_LIMIT = 0.9
const BYTES_PER_TOKEN = 4
// A message at or below this size is never cut, so ordinary messages and short instructions stay whole.
const MIN_KEPT_BYTES = 8000

const byteLength = text => Buffer.byteLength(text, 'utf8')

const isTextPart = part => ['input_text', 'output_text'].includes(part?.type) && typeof part.text === 'string'

// Tool results are left out: they are JSON, and the research recovery shrinks them by structure.
function collectTexts(input) {
    const texts = []
    input.forEach((item, itemIndex) => {
        if (!item?.role) return
        if (typeof item.content === 'string') texts.push({ itemIndex, partIndex: null, text: item.content })
        else if (Array.isArray(item.content)) {
            item.content.forEach((part, partIndex) => {
                if (isTextPart(part)) texts.push({ itemIndex, partIndex, text: part.text })
            })
        }
    })
    return texts.map(entry => ({ ...entry, bytes: byteLength(entry.text) }))
}

// The largest size every text may keep so that at least `bytesToRemove` go away. Only the longest
// texts are touched; everything shorter than the result stays whole.
function findSizeCap(sizes, bytesToRemove) {
    const removedAt = cap => sizes.reduce((sum, size) => sum + Math.max(0, size - cap), 0)
    let low = MIN_KEPT_BYTES
    let high = Math.max(MIN_KEPT_BYTES, ...sizes)
    if (removedAt(low) <= bytesToRemove) return low
    while (high - low > 1) {
        const middle = Math.floor((low + high) / 2)
        if (removedAt(middle) >= bytesToRemove) low = middle
        else high = middle
    }
    return low
}

function shortenText(text, bytes, cap) {
    // Characters, not bytes, are cut; the ratio keeps multi-byte text within the cap.
    const keptChars = Math.floor((text.length * cap) / bytes)
    const headChars = Math.floor(keptChars * 0.7)
    const tailChars = keptChars - headChars
    const omitted = text.length - keptChars
    return (
        `${text.slice(0, headChars)}\n\n[... ${omitted} characters left out here because the request was too ` +
        `large. If they matter for the answer, read the source with a tool, or say what is missing. ...]\n\n` +
        text.slice(text.length - tailChars)
    ).toWellFormed()
}

/**
 * Returns `{ input, shortenedCount }`. The newest user message, which holds the request itself, is cut
 * only when cutting everything else is not enough. The given input is never mutated.
 */
function shrinkOversizedInput(input, { estimatedInputTokens, limit }) {
    if (!Array.isArray(input)) return { input, shortenedCount: 0 }
    let remaining = (estimatedInputTokens - limit * TARGET_SHARE_OF_LIMIT) * BYTES_PER_TOKEN
    if (!(remaining > 0)) return { input, shortenedCount: 0 }

    const latestUserIndex = input.findLastIndex(item => item?.role === 'user')
    const texts = collectTexts(input)
    const shortened = new Map()
    for (const group of [
        texts.filter(entry => entry.itemIndex !== latestUserIndex),
        texts.filter(entry => entry.itemIndex === latestUserIndex),
    ]) {
        if (remaining <= 0 || !group.length) continue
        const cap = findSizeCap(
            group.map(entry => entry.bytes),
            remaining
        )
        for (const entry of group) {
            if (entry.bytes <= cap) continue
            shortened.set(`${entry.itemIndex}:${entry.partIndex}`, shortenText(entry.text, entry.bytes, cap))
            remaining -= entry.bytes - cap
        }
    }
    if (!shortened.size) return { input, shortenedCount: 0 }

    const next = input.map((item, itemIndex) => {
        if (shortened.has(`${itemIndex}:null`)) return { ...item, content: shortened.get(`${itemIndex}:null`) }
        if (!Array.isArray(item?.content)) return item
        return {
            ...item,
            content: item.content.map((part, partIndex) => {
                const text = shortened.get(`${itemIndex}:${partIndex}`)
                return text === undefined ? part : { ...part, text }
            }),
        }
    })
    return { input: next, shortenedCount: shortened.size }
}

module.exports = { MIN_KEPT_BYTES, shrinkOversizedInput }
