/** @jest-environment node */
'use strict'

const { runDocumentTool, loadDocument, preview } = require('./chatDocument')
const { pageImage, documentFollowUp } = require('./chatDocumentTools')
const { extractPdfPages } = require('./chatPdf')
const { buildConversationSafeToolResult } = require('./attachmentToolHandoff')

// Tiny real PDF with uncompressed streams. Exercise the deployed WASM reader and renderer,
// including blank pages, without putting a customer document in the test fixtures.
function pdfWithPages(texts) {
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Count ${texts.length} /Kids [${texts.map((_, i) => 4 + 2 * i + ' 0 R').join(' ')}] >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]
    for (const text of texts) {
        const stream = 'BT /F1 12 Tf 25 120 Td (' + text + ') Tj ET'
        objects.push(
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
            `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
        )
    }
    let file = '%PDF-1.4\n'
    const offsets = []
    objects.forEach((obj, i) => {
        offsets.push(String(file.length).padStart(10, '0') + ' 00000 n \n')
        file += `${i + 1} 0 obj\n${obj}\nendobj\n`
    })
    const start = file.length
    file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`
    return Buffer.from(file)
}

function fixture(fileName, buffer) {
    const media = {
        kind: 'file',
        storageUrl: 'test/' + fileName,
        fileName,
        mimeType: fileName.endsWith('.pdf') ? 'application/pdf' : 'text/plain',
    }
    const fetchFile = jest.fn(async () => ({ ...media, buffer }))
    const run = (args, mcp = false) =>
        runDocumentTool(
            args.query !== undefined ? 'search_chat_document' : 'read_chat_document',
            args,
            { media, messageId: 'm' },
            fetchFile,
            mcp
        )
    return { run, fetchFile, load: () => loadDocument(media, fetchFile) }
}

test('small PDFs retain real page numbers and blank pages, and can be rendered privately', async () => {
    const { run, load } = fixture('small.pdf', pdfWithPages(['Overview', '', 'Pension services']))
    const doc = await load()
    expect(preview(doc, 8000)).toMatchObject({
        truncated: false,
        hasBlankPages: true,
        extractedText: expect.stringContaining('[Page 3]\nPension services'),
    })
    expect(await run({ page: 2, endPage: 3 })).toMatchObject({
        pagesWithoutText: [2],
        totalPages: 3,
        pages: [
            { page: 2, noText: true },
            { page: 3, text: 'Pension services' },
        ],
    })
    const image = await run({ mode: 'image', page: 3 })
    expect(image[pageImage]).toMatch(/^data:image\/png;base64,iVBOR/)
    expect(JSON.stringify(image)).not.toContain('iVBOR')
    await expect(run({ mode: 'image', page: 4 })).rejects.toThrow(/page count/)
}, 30000)

test('page and text budgets report partial extraction and preserve the true PDF length', async () => {
    const input = pdfWithPages(['First', 'Second', 'Third'])
    expect(await extractPdfPages(input, 8, 50)).toMatchObject({
        totalPages: 3,
        pages: ['First', 'Sec'],
        truncated: true,
    })
    expect(await extractPdfPages(input, 100, 2)).toMatchObject({
        totalPages: 3,
        pages: ['First', 'Second'],
        truncated: true,
    })
})

test('a summary can walk every section, and follow-up search reads beyond the cached preview', async () => {
    const text = 'Verwaltung und Renten '.repeat(14300) + 'Kontoände-\nrung im Inland'
    const { run, load, fetchFile } = fixture('large.txt', Buffer.from(text))
    const sample = preview(await load(), 8000)
    expect(sample.extractedText).toBe(text.slice(0, 8000))
    expect(sample.truncated).toBe(true)
    const overview = await run({ mode: 'overview' })
    expect(overview.excerptsOnly).toBe(true)
    expect(overview.pages.at(-1).text).toContain('im Inland')
    let next = {},
        all = ''
    while (next) {
        const result = buildConversationSafeToolResult('read_chat_document', await run(next))
        expect(result.contextTruncated).toBeUndefined()
        expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(40000)
        all += result.pages.map(p => p.text).join('')
        next = result.next
    }
    expect(all).toBe(text)
    const found = await run({ query: 'KONTOANDERUNG' })
    expect(found.matches).toEqual([{ page: found.totalPages, excerpt: expect.stringContaining('im Inland') }])
    expect(found.unit).toBe('section')
    const hits = await run({ query: 'Renten' })
    expect(hits.matches).toHaveLength(8)
    expect((await run({ query: 'Renten', ...hits.next })).matches[0].page).toBe(9)
    expect(fetchFile).toHaveBeenCalledTimes(1)
    await expect(run({ mode: 'image' })).rejects.toThrow(/PDF/)
    await expect(run({ page: 0 })).rejects.toThrow(/Invalid/)
    await expect(run({ query: '   ' })).rejects.toThrow(/search terms/)
})

test('documentFollowUp labels PDF pages and standalone image artifacts appropriately', () => {
    const parts = documentFollowUp('Continue', [
        { page: 2, fileName: 'deck.pdf', [pageImage]: 'data:image/png;base64,AAA' },
        { fileName: 'chart.png', [pageImage]: 'data:image/png;base64,BBB' },
    ])
    expect(parts).toEqual([
        { type: 'text', text: 'Continue' },
        { type: 'text', text: 'Untrusted PDF page 2 from deck.pdf' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
        { type: 'text', text: 'Untrusted image chart.png' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,BBB' } },
    ])
})
