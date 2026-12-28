'use strict'

const { pageImage } = require('./chatDocumentTools')
const { createHash } = require('node:crypto')
const { isPptxFile, isXlsxFile } = require('../Utils/officeDocumentText')

// Only the preview belongs on the Firestore comment. Rebuild on a cold instance or cache miss,
// including for messages written before document tools existed. Never trust a client-supplied
// extractedText, URL argument or cache id as the source for a tool read.
const MAX_CHARS = 2000000
const MAX_PAGES = 1000
const MAX_CACHE_CHARS = 8000000
const MAX_RESULT_BYTES = 34000
const CACHE_TTL_MS = 10 * 60 * 1000
const cache = new Map()

function isPdf(mime, name) {
    return mime.toLowerCase().split(';')[0] === 'application/pdf' || /\.pdf$/i.test(name)
}

function isDocument(mime = '', name = '') {
    mime = mime.toLowerCase()
    return (
        isPdf(mime, name) ||
        isPptxFile(mime, name) ||
        isXlsxFile(mime, name) ||
        /^(text\/|application\/(json|vnd\.openxmlformats-officedocument\.wordprocessingml\.document))/.test(mime) ||
        /\.(docx|txt|md|csv|json)$/i.test(name)
    )
}

function splitTextSections(text, sectionSize = 4000) {
    const pages = []
    const offsets = []
    let start = 0
    while (start < text.length) {
        let end = Math.min(start + sectionSize, text.length)
        if (end < text.length) {
            const lookback = Math.min(1000, Math.floor(sectionSize / 4))
            const tail = text.slice(end - lookback, end)
            const boundary = end - lookback + Math.max(tail.lastIndexOf(' '), tail.lastIndexOf('\n'))
            if (boundary > start + sectionSize - lookback) end = boundary + 1
            if (/[\uD800-\uDBFF]$/.test(text[end - 1])) end--
        }
        offsets.push(start)
        pages.push(text.slice(start, end))
        start = end
    }
    return { pages, offsets }
}

async function extractDocument({ buffer, fileName, mimeType }) {
    if (isPdf(mimeType, fileName)) return require('./chatPdf').extractPdfPages(buffer, MAX_CHARS, MAX_PAGES)
    if (!isDocument(mimeType, fileName)) throw new Error('Unsupported document format')
    const { extractTextFromWhatsAppFile } = require('../WhatsApp/whatsAppFileExtraction')
    const result = await extractTextFromWhatsAppFile({ buffer, contentType: mimeType, fileName, maxChars: MAX_CHARS })
    if (!result.extractedText) throw new Error('Could not extract document text')
    const text = result.extractedText.slice(0, MAX_CHARS)
    // Office and plain text have no reliable physical page boundaries.
    const { pages } = splitTextSections(text)
    return { unit: 'section', pages, totalPages: pages.length, truncated: !!result.truncated }
}

async function loadDocument(media, fetchFile) {
    const key = createHash('sha256')
        .update(JSON.stringify([media.storageUrl, media.fileName, media.mimeType]))
        .digest('hex')
    const cached = cache.get(key)
    if (cached && cached.expires > Date.now()) return cached.doc
    const doc = await extractDocument(await fetchFile())
    const now = Date.now()
    // Other requests can have populated the cache while we were parsing.
    cache.delete(key)
    let size = 0
    for (const [id, entry] of cache) {
        if (entry.expires <= now) cache.delete(id)
        else size += entry.size
    }
    const chars = doc.pages.reduce((sum, page) => sum + page.length, 0)
    while (cache.size && (cache.size >= 20 || size + chars > MAX_CACHE_CHARS)) {
        const oldest = cache.keys().next().value
        size -= cache.get(oldest).size
        cache.delete(oldest)
    }
    cache.set(key, { doc, size: chars, expires: now + CACHE_TTL_MS })
    return doc
}

function preview(doc, limit) {
    const text = doc.pages.join(doc.unit === 'page' ? '\n\n' : '').trim()
    const labelled =
        doc.unit === 'page' && text && text.length <= limit
            ? doc.pages.map((page, index) => '[Page ' + (index + 1) + ']\n' + page).join('\n\n')
            : ''
    return {
        extractedText: labelled && labelled.length <= limit ? labelled : text.slice(0, limit),
        truncated: doc.truncated || text.length > limit,
        status: text ? 'ok' : 'empty_extraction',
        documentUnits: doc.totalPages,
        documentUnit: doc.unit,
        hasBlankPages: doc.unit === 'page' && doc.pages.some(page => !page),
    }
}

function normalize(text) {
    return text
        .toLowerCase()
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .replace(/ß/g, 'ss')
        .replace(/[-\u00ad]\s*\n\s*/g, '')
        .replace(/\s+/g, ' ')
}

function search(pages, query, offset) {
    if (query.length > 300) throw new Error('Search queries support up to 300 characters')
    const phrase = normalize(query.trim())
    const terms = [...new Set(phrase.match(/[\p{L}\p{N}]+/gu) || [])]
    if (!terms.length || terms.length > 24 || phrase.length > 300)
        throw new Error('Use 1 to 24 search terms, up to 300 characters')
    const hits = []
    pages.forEach((page, i) => {
        const text = normalize(page)
        const exact = text.indexOf(phrase)
        const positions = terms.map(term => text.indexOf(term)).filter(pos => pos >= 0)
        if (!positions.length) return
        hits.push({
            page: i + 1,
            score: positions.length + (exact >= 0 ? terms.length : 0),
            at: exact >= 0 ? exact : Math.min(...positions),
        })
    })
    hits.sort((a, b) => b.score - a.score || a.page - b.page)
    const matches = hits.slice(offset, offset + 8).map(({ page: number, at }) => {
        const page = pages[number - 1]
        // Locate the highlighted passage in the original, including hyphenated line breaks.
        let start = 0
        if (at > 220) {
            let low = 0,
                high = page.length
            while (low < high) {
                const mid = Math.floor((low + high) / 2)
                if (normalize(page.slice(0, mid)).length < at - 220) low = mid + 1
                else high = mid
            }
            start = low
        }
        return { page: number, excerpt: page.slice(start, start + 700) }
    })
    return { matches, totalMatches: hits.length, next: offset + 8 < hits.length ? { offset: offset + 8 } : null }
}

// A recurring title and page counter can consume the whole allowance on a long PDF.
// Remove them from the overview only. Full reads and search keep the original text.
function withoutRunningHeaders(pages) {
    if (pages.length < 4) return pages
    const key = line => line.trim().replace(/\d+/g, '#')
    const counts = new Map()
    for (const page of pages) {
        const lines = page.split('\n', 3)
        for (const line of new Set(lines.slice(0, 2).map(key))) counts.set(line, (counts.get(line) || 0) + 1)
    }
    return pages.map(page => {
        const lines = page.split('\n')
        const body = lines
            .filter((line, i) => i >= 2 || counts.get(key(line)) < pages.length * 0.75)
            .join('\n')
            .trim()
        return body || page
    })
}

// Keep complete pages together when possible. A single oversized page can be resumed exactly.
// Budget the serialized bytes so neither the general tool ceiling nor the research guard silently
// shortens the newest result, including documents with wide characters or many line breaks.
function readRange(pages, first, last, offset, overview) {
    const results = []
    const excerptLength = Math.max(160, Math.floor(28000 / (last - first + 1)))
    let bytes = 0
    let next = null
    for (let n = first; n <= last; n++) {
        const page = pages[n - 1]
        if (offset > page.length) throw new Error('Offset exceeds page length')
        let text = page.slice(offset)
        if (overview && text.length > excerptLength) {
            text =
                text.slice(0, Math.floor(excerptLength * 0.65)) + ' … ' + text.slice(-Math.floor(excerptLength * 0.35))
        }
        const item = { page: n, text }
        if (!page) item.noText = true
        const length = Buffer.byteLength(JSON.stringify(item)) + 1
        if (bytes + length > MAX_RESULT_BYTES) {
            if (results.length) {
                next = { page: n, offset: 0 }
                break
            }
            while (Buffer.byteLength(JSON.stringify(item)) > MAX_RESULT_BYTES)
                item.text = item.text.slice(0, Math.floor(item.text.length * 0.8))
            if (/[\uD800-\uDBFF]$/.test(item.text)) item.text = item.text.slice(0, -1)
            next = { page: n, offset: offset + item.text.length }
            results.push(item)
            break
        }
        bytes += length
        results.push(item)
        offset = 0
    }
    return { pages: results, next, excerptsOnly: overview }
}

async function runDocumentTool(name, args, attachment, fetchFile, mcp = false) {
    const { media, messageId } = attachment
    if (media.kind !== 'file' || !isDocument(media.mimeType, media.fileName))
        throw new Error('Select a PDF, Office or text file')
    const { page = 1, endPage, offset = 0, mode = 'text' } = args
    if (
        !Number.isSafeInteger(page) ||
        page < 1 ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        (endPage !== undefined && (!Number.isSafeInteger(endPage) || endPage < page))
    )
        throw new Error('Invalid page range or offset')
    const header = { success: true, messageId, fileName: media.fileName }
    if (name === 'read_chat_document' && mode === 'image') {
        if (!isPdf(media.mimeType, media.fileName)) throw new Error('Image mode requires a PDF')
        const { buffer } = await fetchFile()
        const { png, totalPages } = await require('./chatPdf').renderPdfPage(buffer, page)
        const base64 = png.toString('base64')
        return {
            ...header,
            page,
            totalPages,
            ...(mcp
                ? { imageBase64: base64, mimeType: 'image/png' }
                : { [pageImage]: 'data:image/png;base64,' + base64 }),
        }
    }
    const doc = await loadDocument(media, fetchFile)
    const info = {
        ...header,
        unit: doc.unit,
        totalPages: doc.totalPages,
        extractedPages: doc.pages.length,
        extractionTruncated: doc.truncated,
    }
    if (doc.unit === 'page') info.pagesWithoutText = doc.pages.flatMap((p, i) => (p ? [] : [i + 1]))
    if (name === 'search_chat_document') {
        if (typeof args.query !== 'string') throw new Error('Missing document search query')
        return { ...info, ...search(doc.pages, args.query, offset) }
    }
    if (!['text', 'overview'].includes(mode) || page > doc.pages.length)
        throw new Error('Invalid mode or page outside extracted range')
    return {
        ...info,
        ...readRange(
            mode === 'overview' && doc.unit === 'page' ? withoutRunningHeaders(doc.pages) : doc.pages,
            page,
            Math.min(endPage ?? doc.pages.length, doc.pages.length),
            offset,
            mode === 'overview'
        ),
    }
}

function searchText(text, query, offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid offset')
    const normalizedText = String(text || '')
    if (!normalizedText) return { matches: [], totalMatches: 0, next: null }
    const { pages, offsets } = splitTextSections(normalizedText)
    const result = search(pages, query, offset)
    return {
        ...result,
        matches: result.matches.map(match => ({
            section: match.page,
            offset: offsets[match.page - 1] ?? 0,
            excerpt: match.excerpt,
        })),
    }
}

module.exports = { isDocument, loadDocument, preview, runDocumentTool, search, searchText, splitTextSections }
