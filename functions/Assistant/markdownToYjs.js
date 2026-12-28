/**
 * Markdown to Yjs Converter
 * Converts markdown syntax to Yjs text insertions with Quill-compatible formatting
 */

const crypto = require('crypto')
// Line-by-line conversion traces (and the full input text) are debug-only since AT-3234:
// ALLDONE_DEBUG_LOGS=markdownToYjs turns them back on.
const { debugLog } = require('../Utils/debugLog')

// Regex patterns for markdown detection
// ATX headings allow one to six # characters after up to three leading spaces.
// Four leading spaces are excluded because they start an indented code block.
const REGEX_ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/
const REGEX_BULLET_LIST = /^[-*] (.+)$/
const REGEX_NUMBERED_LIST = /^(\d+)[.\)] (.+)$/ // Support both "1." and "1)" formats
const REGEX_HORIZONTAL_RULE = /^(-{3,}|_{3,}|\*{3,})$/
const REGEX_CHECKBOX_UNCHECKED = /^- \[ \] (.+)$/
const REGEX_CHECKBOX_CHECKED = /^- \[x\] (.+)$/i
const REGEX_TABLE_SEPARATOR_CELL = /^:?-{3,}:?$/
const REGEX_IMAGE = /^!\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))\)$/
const REGEX_EMAIL_ADDRESS =
    /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9\u00a1-\uffff](?:[a-z0-9\-\u00a1-\uffff]*[a-z0-9\u00a1-\uffff])?\.)+[a-z\u00a1-\uffff]{2,}/gi
const REGEX_INLINE_URL =
    /(?:https?|ftp):\/\/[^\s<>]+|www\.[^\s<>]+|(?<![\w@])(?:[a-z0-9\u00a1-\uffff](?:[a-z0-9\-\u00a1-\uffff]*[a-z0-9\u00a1-\uffff])?\.)+[a-z\u00a1-\uffff]{2,}(?::[0-9]+)?(?:[/?#][^\s<>@]*)?/gi
const REGEX_ASTERISK_ITALIC = /(?<![\w*])\*([^*\n]+?)\*(?![\w*])/

const TRAILING_URL_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', '>', '"', "'", '”', '’'])
const CLOSING_URL_BOUNDARIES = {
    ')': '(',
    ']': '[',
    '}': '{',
}

function countCharacter(text, character) {
    return text.split(character).length - 1
}

function splitTrailingUrlPunctuation(candidate) {
    let end = candidate.length

    while (end > 0) {
        const lastCharacter = candidate[end - 1]
        if (TRAILING_URL_PUNCTUATION.has(lastCharacter)) {
            end -= 1
            continue
        }

        const openingCharacter = CLOSING_URL_BOUNDARIES[lastCharacter]
        if (
            openingCharacter &&
            countCharacter(candidate.substring(0, end), lastCharacter) >
                countCharacter(candidate.substring(0, end), openingCharacter)
        ) {
            end -= 1
            continue
        }
        break
    }

    return {
        url: candidate.substring(0, end),
        suffix: candidate.substring(end),
    }
}

function containsInlineUrl(text) {
    return splitInlineUrls(text).some(part => part.type === 'url')
}

function getEmailAddressRanges(text) {
    const ranges = []
    REGEX_EMAIL_ADDRESS.lastIndex = 0

    let match
    while ((match = REGEX_EMAIL_ADDRESS.exec(text)) !== null) {
        ranges.push({ start: match.index, end: match.index + match[0].length })
    }
    return ranges
}

function overlapsEmailAddress(start, end, emailAddressRanges) {
    return emailAddressRanges.some(range => start < range.end && end > range.start)
}

function splitInlineUrls(text) {
    const parts = []
    const emailAddressRanges = getEmailAddressRanges(text)
    let textStart = 0
    REGEX_INLINE_URL.lastIndex = 0

    let match
    while ((match = REGEX_INLINE_URL.exec(text)) !== null) {
        const hasExplicitProtocol = /^(?:https?|ftp):\/\//i.test(match[0])
        const matchEnd = match.index + match[0].length
        if (!hasExplicitProtocol && overlapsEmailAddress(match.index, matchEnd, emailAddressRanges)) continue

        const { url, suffix } = splitTrailingUrlPunctuation(match[0])
        if (!url) continue

        if (match.index > textStart) {
            parts.push({ type: 'text', value: text.substring(textStart, match.index) })
        }
        parts.push({ type: 'url', value: url })
        if (suffix) parts.push({ type: 'text', value: suffix })
        textStart = match.index + match[0].length
    }

    if (textStart < text.length) parts.push({ type: 'text', value: text.substring(textStart) })
    return parts.length > 0 ? parts : [{ type: 'text', value: text }]
}

function createPlainUrlEmbed(url, options = {}) {
    let boundary = url
    try {
        const normalizedUrl = /^(?:https?|ftp):\/\//i.test(url) ? url : `https://${url}`
        boundary = new URL(normalizedUrl).host.replace(/^www\./i, '')
    } catch (error) {
        // Keep the original URL as the fallback label. The same value remains clickable.
    }

    const protocolLength = url.match(/^https:\/\/www\./i)
        ? 12
        : url.match(/^http:\/\/www\./i)
          ? 11
          : url.match(/^https:\/\//i)
            ? 8
            : url.match(/^http:\/\//i)
              ? 7
              : 0

    return {
        url,
        type: 'plain',
        urlBoundary: url.length >= 15 + protocolLength ? `${boundary}...` : boundary,
        id: crypto.randomUUID(),
        editorId: options.editorId || '',
        userIdAllowedToEditTags: options.userIdAllowedToEditTags || false,
        objectId: '',
    }
}

function insertInlineSegment(ytext, currentPosition, segment, options = {}, forceStrike = false) {
    const attrs = {
        bold: segment.bold ? true : null,
        italic: segment.italic ? true : null,
        strike: segment.strike || forceStrike ? true : null,
    }

    splitInlineUrls(segment.text).forEach(part => {
        if (part.type === 'url') {
            ytext.insert(currentPosition, { url: createPlainUrlEmbed(part.value, options) }, {})
            currentPosition += 1
        } else if (part.value) {
            ytext.insert(currentPosition, part.value, attrs)
            currentPosition += part.value.length
        }
    })

    return currentPosition
}

function parseAtxHeading(line) {
    const match = line.match(REGEX_ATX_HEADING)
    if (!match) return null

    const text = (match[2] || '').replace(/[ \t]+#+[ \t]*$/, '').replace(/[ \t]+$/, '')
    return { type: 'header', level: match[1].length, text, indent: 0 }
}

/**
 * Check if text contains markdown syntax that should be converted
 * @param {string} text - Text to check
 * @returns {boolean} - True if contains convertible markdown
 */
function containsMarkdown(text) {
    if (!text) return false

    const lines = text.split('\n')
    if (findMarkdownTable(lines)) {
        return true
    }

    for (const line of lines) {
        const trimmed = line.trim()
        // Skip empty lines
        if (!trimmed) continue

        // Check line-level markdown
        if (
            parseAtxHeading(line) ||
            REGEX_BULLET_LIST.test(trimmed) ||
            REGEX_NUMBERED_LIST.test(trimmed) ||
            REGEX_HORIZONTAL_RULE.test(trimmed) ||
            REGEX_CHECKBOX_UNCHECKED.test(trimmed) ||
            REGEX_CHECKBOX_CHECKED.test(trimmed) ||
            REGEX_IMAGE.test(trimmed)
        ) {
            return true
        }
    }

    // Check inline markdown
    if (
        /\*\*\*.+?\*\*\*/.test(text) ||
        /\*\*.+?\*\*/.test(text) ||
        REGEX_ASTERISK_ITALIC.test(text) ||
        /(?<!\w)_.+?_(?!\w)/.test(text) ||
        /~~.+?~~/.test(text) ||
        containsInlineUrl(text)
    ) {
        return true
    }

    return false
}

function hasUnescapedPipe(line) {
    let backslashCount = 0
    for (let i = 0; i < line.length; i++) {
        const char = line[i]
        if (char === '\\') {
            backslashCount += 1
        } else {
            if (char === '|' && backslashCount % 2 === 0) {
                return true
            }
            backslashCount = 0
        }
    }
    return false
}

function endsWithUnescapedPipe(line) {
    const trimmed = line.trim()
    if (!trimmed.endsWith('|')) return false

    let backslashCount = 0
    for (let i = trimmed.length - 2; i >= 0 && trimmed[i] === '\\'; i--) {
        backslashCount += 1
    }
    return backslashCount % 2 === 0
}

function trimOuterTablePipes(line) {
    let trimmed = line.trim()
    if (trimmed.startsWith('|')) {
        trimmed = trimmed.substring(1)
    }
    if (endsWithUnescapedPipe(trimmed)) {
        trimmed = trimmed.substring(0, trimmed.length - 1)
    }
    return trimmed
}

function splitMarkdownTableRow(line) {
    const row = trimOuterTablePipes(line)
    const cells = []
    let cell = ''

    for (let i = 0; i < row.length; i++) {
        const char = row[i]
        const nextChar = row[i + 1]

        if (char === '\\' && nextChar === '|') {
            cell += '|'
            i += 1
        } else if (char === '|') {
            cells.push(cell.trim().replace(/<br\s*\/?>/gi, '\n'))
            cell = ''
        } else {
            cell += char
        }
    }

    cells.push(cell.trim().replace(/<br\s*\/?>/gi, '\n'))
    return cells
}

function parseTableRow(line) {
    if (!hasUnescapedPipe(line)) return null

    const cells = splitMarkdownTableRow(line)
    return cells.length > 1 ? cells : null
}

function parseTableAlignments(line) {
    const cells = parseTableRow(line)
    if (!cells || cells.length < 2) return null

    const alignments = []
    for (const cell of cells) {
        const trimmed = cell.trim()
        if (!REGEX_TABLE_SEPARATOR_CELL.test(trimmed)) {
            return null
        }

        const isLeftAligned = trimmed.startsWith(':')
        const isRightAligned = trimmed.endsWith(':')
        alignments.push(
            isLeftAligned && isRightAligned ? 'center' : isRightAligned ? 'right' : isLeftAligned ? 'left' : null
        )
    }
    return alignments
}

function normalizeTableRow(row, columnCount) {
    const normalized = row.slice(0, columnCount)
    while (normalized.length < columnCount) {
        normalized.push('')
    }
    return normalized
}

function getMarkdownTableAt(lines, startIndex) {
    if (startIndex + 1 >= lines.length) return null

    const headerCells = parseTableRow(lines[startIndex])
    const alignments = parseTableAlignments(lines[startIndex + 1])
    if (!headerCells || !alignments) return null

    const columnCount = Math.max(headerCells.length, alignments.length)
    const rows = [normalizeTableRow(headerCells, columnCount)]
    let endIndex = startIndex + 1

    for (let lineIndex = startIndex + 2; lineIndex < lines.length; lineIndex++) {
        const rowCells = parseTableRow(lines[lineIndex])
        if (!rowCells || parseTableAlignments(lines[lineIndex])) {
            break
        }
        rows.push(normalizeTableRow(rowCells, columnCount))
        endIndex = lineIndex
    }

    return {
        rows,
        alignments: normalizeTableRow(alignments, columnCount),
        endIndex,
    }
}

function findMarkdownTable(lines) {
    for (let i = 0; i < lines.length - 1; i++) {
        if (getMarkdownTableAt(lines, i)) {
            return true
        }
    }
    return false
}

/**
 * Calculate indentation level from leading whitespace
 * @param {string} line - Line to check
 * @returns {number} - Indent level (0, 1, 2, etc.)
 */
function getIndentLevel(line) {
    const match = line.match(/^(\s*)/)
    if (!match) return 0
    const whitespace = match[1]
    const spaces = whitespace.replace(/\t/g, '    ').length
    return Math.floor(spaces / 2)
}

/**
 * Parse inline formatting and return array of segments
 * @param {string} text - Text to parse
 * @returns {array} - Array of { text, bold, italic, strike } objects
 */
function parseInlineFormatting(text) {
    if (!text) return [{ text: '', bold: false, italic: false, strike: false }]

    const segments = []
    let remaining = text

    const findNextMatch = str => {
        const matches = []

        // Bold+Italic
        const boldItalicMatch = /\*\*\*(.+?)\*\*\*/.exec(str)
        if (boldItalicMatch) {
            matches.push({
                index: boldItalicMatch.index,
                length: boldItalicMatch[0].length,
                text: boldItalicMatch[1],
                bold: true,
                italic: true,
                strike: false,
            })
        }

        // Bold
        const boldMatch = /\*\*(.+?)\*\*/.exec(str)
        if (boldMatch && (!boldItalicMatch || boldMatch.index < boldItalicMatch.index)) {
            const beforeBold = str.substring(0, boldMatch.index)
            const afterBold = str.substring(boldMatch.index + boldMatch[0].length)
            if (!beforeBold.endsWith('*') && !afterBold.startsWith('*')) {
                matches.push({
                    index: boldMatch.index,
                    length: boldMatch[0].length,
                    text: boldMatch[1],
                    bold: true,
                    italic: false,
                    strike: false,
                })
            }
        }

        // Strikethrough
        const strikeMatch = /~~(.+?)~~/.exec(str)
        if (strikeMatch) {
            matches.push({
                index: strikeMatch.index,
                length: strikeMatch[0].length,
                text: strikeMatch[1],
                bold: false,
                italic: false,
                strike: true,
            })
        }

        // Italic syntax emitted by the meeting transcript writer.
        const italicMatch = /(?<!\w)_([^_\n]+?)_(?!\w)/.exec(str)
        if (italicMatch) {
            matches.push({
                index: italicMatch.index,
                length: italicMatch[0].length,
                text: italicMatch[1],
                bold: false,
                italic: true,
                strike: false,
            })
        }

        const asteriskItalicMatch = REGEX_ASTERISK_ITALIC.exec(str)
        if (asteriskItalicMatch) {
            matches.push({
                index: asteriskItalicMatch.index,
                length: asteriskItalicMatch[0].length,
                text: asteriskItalicMatch[1],
                bold: false,
                italic: true,
                strike: false,
            })
        }

        if (matches.length === 0) return null
        return matches.reduce((earliest, current) => (current.index < earliest.index ? current : earliest))
    }

    while (remaining.length > 0) {
        const match = findNextMatch(remaining)

        if (!match) {
            if (remaining.length > 0) {
                segments.push({ text: remaining, bold: false, italic: false, strike: false })
            }
            break
        }

        if (match.index > 0) {
            segments.push({
                text: remaining.substring(0, match.index),
                bold: false,
                italic: false,
                strike: false,
            })
        }

        segments.push({
            text: match.text,
            bold: match.bold,
            italic: match.italic,
            strike: match.strike,
        })

        remaining = remaining.substring(match.index + match.length)
    }

    return segments.length > 0 ? segments : [{ text: '', bold: false, italic: false, strike: false }]
}

/**
 * Parse a line and determine its markdown type
 * @param {string} line - Line to parse
 * @returns {object} - { type, text, level?, indent? }
 */
function parseLineType(line) {
    const trimmed = line.trim()
    const indent = getIndentLevel(line)

    // Empty line - preserve as blank line (not a list item)
    if (!trimmed) {
        return { type: 'empty', text: '', indent: 0 }
    }

    // Skip lines that are just bullet markers with no content (e.g., "- " or "* ")
    if (/^[-*]\s*$/.test(trimmed)) {
        debugLog('markdownToYjs', `[markdownToYjs] Skipping empty bullet marker: "${trimmed}"`)
        return { type: 'empty', text: '', indent: 0 }
    }

    // Horizontal rule
    if (REGEX_HORIZONTAL_RULE.test(trimmed)) {
        return { type: 'hr', text: '', indent: 0 }
    }

    const imageMatch = trimmed.match(REGEX_IMAGE)
    const imageUrl = imageMatch && (imageMatch[2] || imageMatch[3])
    if (imageUrl && /^https?:\/\//i.test(imageUrl)) {
        return { type: 'image', text: imageMatch[1], url: imageUrl, indent: 0 }
    }

    // Check the original line so Markdown's three-space indentation limit is preserved.
    const heading = parseAtxHeading(line)
    if (heading) return heading

    // Checkboxes
    const uncheckedMatch = trimmed.match(REGEX_CHECKBOX_UNCHECKED)
    if (uncheckedMatch) {
        return { type: 'checkbox', text: uncheckedMatch[1], checked: false, indent }
    }
    const checkedMatch = trimmed.match(REGEX_CHECKBOX_CHECKED)
    if (checkedMatch) {
        return { type: 'checkbox', text: checkedMatch[1], checked: true, indent }
    }

    // Bullet list
    const bulletMatch = trimmed.match(REGEX_BULLET_LIST)
    if (bulletMatch) {
        return { type: 'bullet', text: bulletMatch[1], indent }
    }

    // Numbered list
    const numberedMatch = trimmed.match(REGEX_NUMBERED_LIST)
    if (numberedMatch) {
        return { type: 'ordered', text: numberedMatch[2], number: numberedMatch[1], indent }
    }

    // Regular text
    return { type: 'text', text: line, indent: 0 }
}

/**
 * Insert markdown-formatted content into a Yjs Y.Text at a given position
 * Converts markdown syntax to Quill-compatible formatting attributes
 *
 * Every insert passes attributes, `{}` when it has none. Without them Yjs lets the text inherit
 * whatever is active at that position, so a blank line or a table inserted right below a heading
 * became a heading itself. With `{}` Yjs clears every active format for the inserted text.
 *
 * @param {Y.Text} ytext - The Yjs text object
 * @param {number} startPosition - Position to start inserting
 * @param {string} markdownContent - Markdown text to convert and insert
 * @returns {number} - The new position after all insertions
 */
function insertMarkdownToYjs(ytext, startPosition, markdownContent, options = {}) {
    debugLog('markdownToYjs', '[markdownToYjs] ========== START ==========')
    debugLog('markdownToYjs', '[markdownToYjs] Input content:', JSON.stringify(markdownContent))
    debugLog('markdownToYjs', '[markdownToYjs] Start position:', startPosition)
    debugLog('markdownToYjs', '[markdownToYjs] Contains markdown:', containsMarkdown(markdownContent))

    if (!markdownContent || !containsMarkdown(markdownContent)) {
        // No markdown, insert as plain text
        debugLog('markdownToYjs', '[markdownToYjs] No markdown detected, inserting as plain text')
        ytext.insert(startPosition, markdownContent, {})
        return startPosition + markdownContent.length
    }

    let currentPosition = startPosition
    const lines = markdownContent.split('\n')
    let previousWasList = false
    let previousWasHeader = false

    debugLog('markdownToYjs', '[markdownToYjs] Split into', lines.length, 'lines')

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
        const table = getMarkdownTableAt(lines, lineIndex)
        if (table) {
            const isLastTableLine = table.endIndex === lines.length - 1
            debugLog(
                'markdownToYjs',
                `[markdownToYjs] Line ${lineIndex}: inserting markdown table at pos ${currentPosition}`
            )
            ytext.insert(currentPosition, { markdownTable: { rows: table.rows, alignments: table.alignments } }, {})
            currentPosition += 1
            if (!isLastTableLine) {
                if (previousWasList) {
                    ytext.insert(currentPosition, '\n', { list: null })
                } else {
                    ytext.insert(currentPosition, '\n', {})
                }
                currentPosition += 1
            }
            previousWasList = false
            previousWasHeader = false
            lineIndex = table.endIndex
            continue
        }

        const line = lines[lineIndex]
        const parsed = parseLineType(line)
        const isLastLine = lineIndex === lines.length - 1

        debugLog(
            'markdownToYjs',
            `[markdownToYjs] Line ${lineIndex}: "${line}" -> type: ${parsed.type}, previousWasList: ${previousWasList}, previousWasHeader: ${previousWasHeader}`
        )

        if (parsed.type === 'empty') {
            // Skip empty lines immediately after headers to avoid excessive spacing
            if (previousWasHeader) {
                debugLog('markdownToYjs', `[markdownToYjs]   -> Skipping empty line after header`)
                previousWasHeader = false
                previousWasList = false
                continue // Skip this empty line
            }
            // Empty line after a list needs explicit list:null to break the list context
            if (!isLastLine) {
                if (previousWasList) {
                    debugLog(
                        'markdownToYjs',
                        `[markdownToYjs]   -> Inserting empty line with {list: null} at pos ${currentPosition}`
                    )
                    ytext.insert(currentPosition, '\n', { list: null })
                } else {
                    debugLog(
                        'markdownToYjs',
                        `[markdownToYjs]   -> Inserting empty line (plain \\n) at pos ${currentPosition}`
                    )
                    ytext.insert(currentPosition, '\n', {})
                }
                currentPosition += 1
            }
            previousWasList = false
            previousWasHeader = false
        } else if (parsed.type === 'hr') {
            // Horizontal rule - insert visual divider (shorter to fit mobile screens)
            debugLog('markdownToYjs', `[markdownToYjs]   -> Inserting HR at pos ${currentPosition}`)
            const hrText = '────────────────────'
            ytext.insert(currentPosition, hrText, {})
            currentPosition += hrText.length
            if (!isLastLine) {
                if (previousWasList) {
                    debugLog(
                        'markdownToYjs',
                        `[markdownToYjs]   -> HR newline with {list: null} at pos ${currentPosition}`
                    )
                    ytext.insert(currentPosition, '\n', { list: null })
                } else {
                    debugLog('markdownToYjs', `[markdownToYjs]   -> HR newline (plain) at pos ${currentPosition}`)
                    ytext.insert(currentPosition, '\n', {})
                }
                currentPosition += 1
            }
            previousWasList = false
            previousWasHeader = false
        } else if (parsed.type === 'image') {
            const externalId = crypto
                .createHash('sha256')
                .update(`${options.editorId || ''}:${parsed.url}`)
                .digest('hex')
                .slice(0, 24)
            ytext.insert(
                currentPosition,
                {
                    customImageFormat: {
                        text: parsed.text || 'Meeting screenshot',
                        uri: parsed.url,
                        resizedUri: parsed.url,
                        isNew: '0',
                        externalId,
                        isLoading: '1',
                        editorId: options.editorId || '',
                    },
                },
                {}
            )
            currentPosition += 1
            if (!isLastLine) {
                ytext.insert(currentPosition, '\n', {})
                currentPosition += 1
            }
            previousWasList = false
            previousWasHeader = false
        } else if (parsed.type === 'header') {
            // Insert header text with inline formatting
            debugLog(
                'markdownToYjs',
                `[markdownToYjs]   -> Inserting header level ${parsed.level}: "${parsed.text}" at pos ${currentPosition}`
            )
            const segments = parseInlineFormatting(parsed.text)
            segments.forEach(segment => {
                currentPosition = insertInlineSegment(ytext, currentPosition, segment, options)
            })
            // Insert newline with header formatting
            ytext.insert(currentPosition, '\n', { header: parsed.level })
            currentPosition += 1
            previousWasList = false
            previousWasHeader = true
        } else if (parsed.type === 'bullet' || parsed.type === 'ordered') {
            // Insert list item text with inline formatting
            debugLog(
                'markdownToYjs',
                `[markdownToYjs]   -> Inserting ${parsed.type}: "${parsed.text}", indent: ${parsed.indent} at pos ${currentPosition}`
            )
            const segments = parseInlineFormatting(parsed.text)
            segments.forEach(segment => {
                currentPosition = insertInlineSegment(ytext, currentPosition, segment, options)
            })
            // Insert newline with list formatting
            const listAttrs = { list: parsed.type === 'bullet' ? 'bullet' : 'ordered' }
            if (parsed.indent > 0) {
                listAttrs.indent = Math.min(parsed.indent, 8)
            }
            debugLog('markdownToYjs', `[markdownToYjs]   -> List newline attrs:`, JSON.stringify(listAttrs))
            ytext.insert(currentPosition, '\n', listAttrs)
            currentPosition += 1
            previousWasList = true
            previousWasHeader = false
        } else if (parsed.type === 'checkbox') {
            // Insert checkbox as bullet item (without separate checkbox prefix to avoid double indicators)
            debugLog(
                'markdownToYjs',
                `[markdownToYjs]   -> Inserting checkbox as bullet: "${parsed.text}", checked: ${parsed.checked} at pos ${currentPosition}`
            )

            const segments = parseInlineFormatting(parsed.text)
            segments.forEach(segment => {
                currentPosition = insertInlineSegment(ytext, currentPosition, segment, options, parsed.checked)
            })
            // Insert newline with bullet formatting (checkbox becomes a simple bullet item)
            const listAttrs = { list: 'bullet' }
            if (parsed.indent > 0) {
                listAttrs.indent = Math.min(parsed.indent, 8)
            }
            debugLog('markdownToYjs', `[markdownToYjs]   -> Checkbox newline attrs:`, JSON.stringify(listAttrs))
            ytext.insert(currentPosition, '\n', listAttrs)
            currentPosition += 1
            previousWasList = true
            previousWasHeader = false
        } else {
            // Regular text - parse inline formatting
            debugLog(
                'markdownToYjs',
                `[markdownToYjs]   -> Inserting regular text: "${parsed.text}" at pos ${currentPosition}`
            )
            const segments = parseInlineFormatting(parsed.text)
            segments.forEach(segment => {
                currentPosition = insertInlineSegment(ytext, currentPosition, segment, options)
            })
            if (!isLastLine) {
                if (previousWasList) {
                    debugLog(
                        'markdownToYjs',
                        `[markdownToYjs]   -> Text newline with {list: null} at pos ${currentPosition}`
                    )
                    ytext.insert(currentPosition, '\n', { list: null })
                } else {
                    debugLog('markdownToYjs', `[markdownToYjs]   -> Text newline (plain) at pos ${currentPosition}`)
                    ytext.insert(currentPosition, '\n', {})
                }
                currentPosition += 1
            }
            previousWasList = false
            previousWasHeader = false
        }
    }

    debugLog('markdownToYjs', '[markdownToYjs] Final position:', currentPosition)
    debugLog('markdownToYjs', '[markdownToYjs] ========== END ==========')
    return currentPosition
}

module.exports = {
    containsMarkdown,
    insertMarkdownToYjs,
    parseInlineFormatting,
    parseLineType,
    splitMarkdownTableRow,
    getMarkdownTableAt,
}
