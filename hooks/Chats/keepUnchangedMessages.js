import { isEqual } from 'lodash'

/**
 * Every snapshot builds every message anew, and a streamed answer is several snapshots a second. This
 * gives the messages that did not change their previous objects back (and the previous list when none
 * did), so only the message being written renders again (AT-3457).
 */
export const keepUnchangedMessages = (previous, next) => {
    const previousById = new Map(previous.map(message => [message.id, message]))
    const kept = next.map(message => {
        const before = previousById.get(message.id)
        return before && isEqual(before, message) ? before : message
    })
    return kept.length === previous.length && kept.every((message, index) => message === previous[index])
        ? previous
        : kept
}
