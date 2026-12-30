'use strict'

// Assistants write Markdown, which the Alldone chat renders and a mail program does not. This turns the
// Markdown models use into HTML every mail program shows (inline styles, real lists and tables), and
// into the text a reader sees, which is what a reply quotes (emailReplyRecords.js).
//
// Three rules differ from a general Markdown renderer:
//   - HTML in the text is shown, never passed on, and only web, mail and phone addresses become links.
//   - An image becomes a link. A mail program loads images on its own, so an address made up by foreign
//     text could carry private data out without a click.
//   - A single line break stays a line break, and "30. Dezember" does not start a list.

const LIST_ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])[ \t]+(\S.*)$/
const FENCE = /^\s*(`{3,}|~{3,})\s*([^`]*)$/
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const QUOTE = /^ {0,3}>[ \t]?/
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/
const MAX_DEPTH = 8

const STYLES = {
    paragraph: 'margin: 0 0 12px 0;',
    list: 'margin: 0 0 12px 0; padding-left: 24px;',
    nestedList: 'margin: 4px 0 0 0; padding-left: 24px;',
    item: 'margin: 0 0 4px 0;',
    link: 'color: #1a73e8;',
    code: 'font-family: Consolas, Menlo, monospace; font-size: 13px; background-color: #f1f3f4; padding: 1px 4px;',
    pre: 'margin: 0 0 12px 0; padding: 10px 12px; background-color: #f1f3f4; font-family: Consolas, Menlo, monospace; font-size: 13px; white-space: pre-wrap; word-break: break-word;',
    quote: 'margin: 0 0 12px 0; padding: 0 0 0 12px; border-left: 3px solid #dadce0; color: #5f6368;',
    rule: 'border: 0; border-top: 1px solid #dadce0; margin: 16px 0;',
    table: 'border-collapse: collapse; margin: 0 0 12px 0;',
    cell: 'border: 1px solid #dadce0; padding: 6px 10px; vertical-align: top;',
}
const HEADING_SIZES = [20, 18, 16, 15, 14, 14]

function escapeHtml(value = '') {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

// ---- Inline: a line of text becomes nodes ----

const INLINE = [
    { type: 'text', pattern: /\\([!-/:-@[-`{-~])/y, read: match => ({ type: 'text', text: match[1] }) },
    { pattern: /(`+)(?!`)([\s\S]*?[^`])\1(?!`)/y, read: match => ({ type: 'code', text: match[2].trim() }) },
    { pattern: /<br\s*\/?>/iy, read: () => ({ type: 'break' }) },
    {
        pattern:
            /!?\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/y,
        read: (match, depth) => readLink(match[1], match[2], depth),
    },
    { pattern: /<((?:https?:\/\/|mailto:|tel:)[^\s<>]+)>/iy, read: match => readLink('', match[1], 0) },
    { pattern: /https?:\/\/[^\s<>"'`|]+/iy, read: readBareAddress },
    { pattern: /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/y, read: styled('strong') },
    { pattern: /__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/uy, wordStart: true, read: styled('strong') },
    { pattern: /~~(?=\S)([\s\S]*?\S)~~/y, read: styled('s') },
    { pattern: /\*(?![\s*])([^*]*[^\s*])\*(?![\p{L}\p{N}*])/uy, wordStart: true, read: styled('em') },
    { pattern: /_(?![\s_])([^_]*[^\s_])_(?![\p{L}\p{N}_])/uy, wordStart: true, read: styled('em') },
]

function styled(tag) {
    return (match, depth) => ({ type: 'styled', tag, children: parseInline(match[1], depth + 1) })
}

function readLink(label, address, depth) {
    if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(address)) return null
    const children = label.trim() ? parseInline(label, depth + 1) : [{ type: 'text', text: address }]
    return { type: 'link', address, children }
}

// "(see https://example.com/a)." and "**https://example.com**" end before the closing signs.
function readBareAddress(match) {
    let address = match[0]
    for (;;) {
        const last = address.at(-1)
        const unopened = last === ')' && address.split(')').length > address.split('(').length
        if (!unopened && !/[.,;:!?*_~\]]/.test(last)) break
        address = address.slice(0, -1)
    }
    return {
        type: 'link',
        address,
        children: [{ type: 'text', text: address }],
        length: address.length,
    }
}

function parseInline(text, depth = 0) {
    if (depth > MAX_DEPTH) return [{ type: 'text', text }]
    const nodes = []
    let plain = ''
    const flush = () => {
        if (plain) nodes.push({ type: 'text', text: plain })
        plain = ''
    }
    for (let index = 0; index < text.length;) {
        let found = null
        if (/[\\`<!\[h*_~]/i.test(text[index])) {
            for (const { pattern, wordStart, read } of INLINE) {
                if (wordStart && /[\p{L}\p{N}*_]/u.test(text[index - 1] || '')) continue
                pattern.lastIndex = index
                const match = pattern.exec(text)
                const node = match && read(match, depth)
                if (node) {
                    found = { node, length: node.length || match[0].length }
                    break
                }
            }
        }
        if (!found) {
            plain += text[index++]
            continue
        }
        flush()
        nodes.push(found.node)
        index += found.length
    }
    flush()
    return nodes
}

function inlineText(nodes) {
    return nodes
        .map(node => {
            if (node.type === 'break') return '\n'
            if (node.type === 'styled') return inlineText(node.children)
            if (node.type !== 'link') return node.text
            const label = inlineText(node.children)
            return label === node.address ? label : `${label} <${node.address}>`
        })
        .join('')
}

const hostOf = address =>
    /^(?:https?:\/\/)?(?:www\.)?([^\s/?#:]+\.[a-z]{2,})(?=[/?#:]|$)/i.exec(address)?.[1].toLowerCase()

function inlineHtml(nodes) {
    return nodes
        .map(node => {
            if (node.type === 'break') return '<br />'
            if (node.type === 'styled') return `<${node.tag}>${inlineHtml(node.children)}</${node.tag}>`
            if (node.type === 'code') return `<code style="${STYLES.code}">${escapeHtml(node.text)}</code>`
            if (node.type !== 'link') return escapeHtml(node.text).replace(/\n/g, '<br />')
            // A link in a link's label would be invalid HTML.
            const label = inlineText(node.children).replace(/ <[^<>]*>/g, '')
            const link = `<a href="${escapeHtml(node.address)}" style="${STYLES.link}">${escapeHtml(label)}</a>`
            // A label that names one site and opens another shows where it really goes.
            const shown = hostOf(label.trim())
            return shown && shown !== hostOf(node.address) ? `${link} (${escapeHtml(node.address)})` : link
        })
        .join('')
}

// ---- Blocks ----

const indentOf = line => /^\s*/.exec(line)[0].replace(/\t/g, '    ').length

function splitRow(line) {
    return line
        .trim()
        .replace(/^\|/, '')
        .replace(/(^|[^\\])\|$/, '$1')
        .split(/(?<!\\)\|/)
        .map(cell => cell.replace(/\\\|/g, '|').trim())
}

function isTableStart(lines, index) {
    const divider = lines[index + 1]
    return (
        lines[index].includes('|') &&
        divider !== undefined &&
        divider.includes('|') &&
        TABLE_DIVIDER.test(divider) &&
        splitRow(lines[index]).length === splitRow(divider).length
    )
}

// A list begins at 1 or goes on where the previous one of the same text stopped.
function readListStart(line, lastNumber) {
    const match = LIST_ITEM.exec(line)
    if (!match) return null
    const number = /^\d/.test(match[2]) ? parseInt(match[2], 10) : null
    if (number !== null && number > 1 && number !== lastNumber + 1) return null
    return { indent: indentOf(line), ordered: number !== null, number, width: match[2].length + 1, text: match[3] }
}

function readList(lines, start, first, depth) {
    const items = []
    let lastNumber = first.number
    let index = start
    while (index < lines.length) {
        const match = LIST_ITEM.exec(lines[index])
        const number = match && /^\d/.test(match[2]) ? parseInt(match[2], 10) : null
        // Counted on, or the same number for every item, as Markdown allows.
        const inOrder = index === start || number === lastNumber + 1 || number === lastNumber
        const sibling = match && (number !== null) === first.ordered && (number === null || inOrder)
        if (!sibling || RULE.test(lines[index]) || Math.abs(indentOf(lines[index]) - first.indent) > 1) break
        lastNumber = number
        const content = [match[3]]
        let childIndent = null
        for (index++; index < lines.length; index++) {
            const line = lines[index]
            if (!line.trim()) {
                const next = lines.slice(index + 1).find(following => following.trim())
                if (next === undefined || indentOf(next) < first.indent + 2) break
                content.push('')
                continue
            }
            const indent = indentOf(line)
            if (indent < first.indent + 2) {
                const continues = content.at(-1) !== '' && !startsBlock(lines, index)
                if (!continues) break
                content.push(line.trim())
                continue
            }
            if (childIndent === null) childIndent = Math.min(indent, first.indent + first.width)
            content.push(' '.repeat(Math.max(0, indent - childIndent)) + line.trimStart())
        }
        items.push(parseBlocks(content, depth + 1))
        const nextFilled = lines.findIndex((line, position) => position >= index && line.trim())
        if (nextFilled !== index && nextFilled !== -1 && LIST_ITEM.test(lines[nextFilled])) index = nextFilled
    }
    return { block: { type: 'list', ordered: first.ordered, start: first.number, items }, next: index }
}

function startsBlock(lines, index) {
    const line = lines[index]
    return (
        FENCE.test(line) ||
        HEADING.test(line) ||
        RULE.test(line) ||
        QUOTE.test(line) ||
        LIST_ITEM.test(line) ||
        isTableStart(lines, index)
    )
}

function parseBlocks(lines, depth = 0) {
    if (depth > MAX_DEPTH) return [{ type: 'paragraph', nodes: [{ type: 'text', text: lines.join('\n') }] }]
    const blocks = []
    let lastNumber = 0
    let index = 0
    while (index < lines.length) {
        const line = lines[index]
        if (!line.trim()) {
            index++
            continue
        }
        const fence = FENCE.exec(line)
        if (fence) {
            const closing = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`)
            const end = lines.findIndex((candidate, position) => position > index && closing.test(candidate))
            blocks.push({ type: 'code', text: lines.slice(index + 1, end === -1 ? undefined : end).join('\n') })
            index = end === -1 ? lines.length : end + 1
            continue
        }
        const heading = HEADING.exec(line)
        if (heading) {
            blocks.push({ type: 'heading', level: heading[1].length, nodes: parseInline(heading[2]) })
            index++
            continue
        }
        if (RULE.test(line)) {
            blocks.push({ type: 'rule' })
            index++
            continue
        }
        if (QUOTE.test(line)) {
            const quoted = []
            while (index < lines.length && QUOTE.test(lines[index])) quoted.push(lines[index++].replace(QUOTE, ''))
            blocks.push({ type: 'quote', blocks: parseBlocks(quoted, depth + 1) })
            continue
        }
        if (isTableStart(lines, index)) {
            const alignments = splitRow(lines[index + 1]).map(cell =>
                /^:.*:$/.test(cell) ? 'center' : /:$/.test(cell) ? 'right' : 'left'
            )
            const rows = [splitRow(line)]
            for (index += 2; index < lines.length && lines[index].includes('|'); index++) {
                rows.push(splitRow(lines[index]))
            }
            blocks.push({
                type: 'table',
                alignments,
                rows: rows.map(row => alignments.map((_, column) => parseInline(row[column] || ''))),
            })
            continue
        }
        const listStart = readListStart(line, lastNumber)
        if (listStart) {
            const { block, next } = readList(lines, index, listStart, depth)
            if (block.ordered) lastNumber = block.start + block.items.length - 1
            blocks.push(block)
            index = next
            continue
        }
        const paragraph = [line.trim()]
        for (index++; index < lines.length && lines[index].trim(); index++) {
            const interrupts = LIST_ITEM.test(lines[index])
                ? readListStart(lines[index], lastNumber)
                : startsBlock(lines, index)
            if (interrupts) break
            paragraph.push(lines[index].trim())
        }
        blocks.push({ type: 'paragraph', nodes: parseInline(paragraph.join('\n')) })
    }
    return blocks
}

const parse = markdown =>
    parseBlocks(
        String(markdown || '')
            .replace(/\r\n?/g, '\n')
            .split('\n')
    )

function itemHtml(blocks) {
    const inner = blocks.map((block, index) => {
        if (block.type === 'list') return blockHtml(block, STYLES.nestedList)
        if (block.type !== 'paragraph') return blockHtml(block)
        return index === 0 ? inlineHtml(block.nodes) : `<div style="margin-top: 4px;">${inlineHtml(block.nodes)}</div>`
    })
    return `<li style="${STYLES.item}">${inner.join('')}</li>`
}

function blockHtml(block, listStyle = STYLES.list) {
    switch (block.type) {
        case 'heading': {
            const style = `margin: 16px 0 8px 0; font-size: ${HEADING_SIZES[block.level - 1]}px; line-height: 1.3;`
            return `<h${block.level} style="${style}">${inlineHtml(block.nodes)}</h${block.level}>`
        }
        case 'code':
            return `<pre style="${STYLES.pre}">${escapeHtml(block.text)}</pre>`
        case 'rule':
            return `<hr style="${STYLES.rule}" />`
        case 'quote':
            return `<blockquote style="${STYLES.quote}">${block.blocks.map(child => blockHtml(child)).join('')}</blockquote>`
        case 'list': {
            const tag = block.ordered ? 'ol' : 'ul'
            const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : ''
            return `<${tag}${start} style="${listStyle}">${block.items.map(itemHtml).join('')}</${tag}>`
        }
        case 'table': {
            const rows = block.rows.map((row, rowIndex) => {
                const tag = rowIndex === 0 ? 'th' : 'td'
                const shade = rowIndex === 0 ? ' background-color: #f1f3f4;' : ''
                const cells = row.map((nodes, column) => {
                    const align = block.alignments[column]
                    return `<${tag} align="${align}" style="${STYLES.cell} text-align: ${align};${shade}">${inlineHtml(nodes)}</${tag}>`
                })
                return `<tr>${cells.join('')}</tr>`
            })
            return `<table cellpadding="0" cellspacing="0" style="${STYLES.table}">${rows.join('')}</table>`
        }
        default:
            return `<p style="${STYLES.paragraph}">${inlineHtml(block.nodes)}</p>`
    }
}

function blockText(block) {
    switch (block.type) {
        case 'code':
            return block.text
        case 'rule':
            return '---'
        case 'quote':
            return block.blocks.map(blockText).join('\n\n').replace(/^/gm, '> ')
        case 'list':
            return block.items
                .map((blocks, index) => {
                    const marker = block.ordered ? `${block.start + index}.` : '-'
                    return `${marker} ${blocks.map(blockText).join('\n').replace(/\n/g, '\n   ')}`
                })
                .join('\n')
        case 'table':
            return block.rows.map(row => row.map(inlineText).join(' | ')).join('\n')
        default:
            return inlineText(block.nodes)
    }
}

const renderEmailHtml = markdown =>
    parse(markdown)
        .map(block => blockHtml(block))
        .join('\n')

const renderEmailText = markdown => parse(markdown).map(blockText).join('\n\n')

module.exports = { escapeHtml, renderEmailHtml, renderEmailText }
