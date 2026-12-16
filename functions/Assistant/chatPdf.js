'use strict'

// PDFium runs locally in WebAssembly. Load it only for PDF uploads. Give each document its
// own instance so a failed parse or a large allocation cannot poison subsequent reads.
async function withPdf(buffer, read) {
    const { PDFiumLibrary } = require('@hyzyla/pdfium')
    const library = await PDFiumLibrary.init({ wasmUrl: require.resolve('@hyzyla/pdfium/pdfium.wasm') })
    let pdf
    try {
        pdf = await library.loadDocument(buffer)
        return await read(pdf)
    } finally {
        pdf?.destroy()
        library.destroy()
    }
}

async function extractPdfPages(buffer, maxChars, maxPages) {
    return withPdf(buffer, pdf => {
        const pages = []
        const totalPages = pdf.getPageCount()
        let remaining = maxChars
        let truncated = totalPages > maxPages
        for (let i = 0; i < Math.min(totalPages, maxPages); i++) {
            const page = pdf.getPage(i)
            const text = page
                .getText()
                .replace(/\r\n/g, '\n')
                .replace(/\ufffe/g, '')
                .trim()
            page.close()
            pages.push(text.slice(0, remaining))
            remaining -= text.length
            if (remaining <= 0) {
                truncated ||= remaining < 0 || i + 1 < totalPages
                break
            }
        }
        return { unit: 'page', pages, totalPages, truncated }
    })
}

async function renderPdfPage(buffer, number) {
    return withPdf(buffer, async pdf => {
        const totalPages = pdf.getPageCount()
        if (number > totalPages) throw new Error('Page exceeds the PDF page count')
        const page = pdf.getPage(number - 1)
        const { originalWidth, originalHeight } = page.getOriginalSize()
        const scale = 1600 / Math.max(originalWidth, originalHeight)
        if (!Number.isFinite(scale) || Math.min(originalWidth, originalHeight) <= 0)
            throw new Error('Invalid PDF page size')
        const { width, height, data } = await page.render({
            width: Math.max(1, Math.round(originalWidth * scale)),
            height: Math.max(1, Math.round(originalHeight * scale)),
            render: 'bitmap',
        })
        const { PNG } = require('pngjs')
        return { totalPages, png: PNG.sync.write({ width, height, data: Buffer.from(data) }) }
    })
}

module.exports = { extractPdfPages, renderPdfPage }
