/**
 * Delete a range of a note's Y.Text without losing the formatting around it.
 *
 * Do not call `ytext.delete(index, length)` on a note. Yjs (13.6) resolves that position through
 * a cached search marker, and a position found that way does not know which formats are active
 * there. A line's block format is stored as `<header=2>\n<header=null>`, so when the deleted text
 * starts right below a heading, Yjs believes nothing is active, takes the closing `<header=null>`
 * for a redundant marker and removes it with the text. Every line down to the next closing marker
 * then becomes a heading. Lists and inline formats break the same way.
 *
 * `applyDelta` walks from the start of the document and tracks the formats, as the editor's own
 * binding does, so the cleanup decides correctly.
 */
function deleteYTextRange(ytext, index, length) {
    if (!(length > 0)) return
    const ops = index > 0 ? [{ retain: index }] : []
    ops.push({ delete: length })
    ytext.applyDelta(ops)
}

/**
 * The attributes of the line break at a Y.Text position, or null when the character there is not
 * a line break. A line's block format (`header`, `list`) lives on exactly that character.
 *
 * @param {{ pieces: Array }} projection - from `projectYText`
 */
function getLineBreakAttributes(projection, yIndex) {
    for (const piece of projection.pieces) {
        if (piece.embed) continue
        const offset = yIndex - piece.yStart
        if (offset < 0 || offset >= piece.text.length) continue
        return piece.text[offset] === '\n' ? piece.attributes || {} : null
    }
    return null
}

module.exports = { deleteYTextRange, getLineBreakAttributes }
