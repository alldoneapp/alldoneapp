#!/usr/bin/env node
// Pre-rollout comparison for AT-3335: does Deepgram's `language_hint=de` help German dictation, and
// does it cost English technical terms inside German sentences?
//
// Every recording is transcribed three times against the same endpoint, model and keyterms that
// microphone dictation uses in production (`deepgramTranscribe.js`):
//
//   multi            language=multi, keyterms                    (production before AT-3335)
//   multi+hint=de    language=multi, language_hint=de, keyterms  (AT-3335 for a German app user)
//   de+keyterms      language=de, keyterms                       (monolingual German, for reference)
//
// and the RAW transcripts (no LLM cleanup) are written side by side, with the languages Deepgram
// detected, the hint it says it applied (`languages_hinted`), which English terms survived, and a word
// error rate when a reference text exists. The `multi+hint=de` request is also the live check of
// whether the EU endpoint accepts `language_hint`: a 400 there is reported, not hidden.
//
// Two kinds of input, labeled in every output:
//   --source test-recording   recordings of the sentences in dictationHintSentences.de.json (default
//                             script), read aloud for this comparison. Says nothing about real use.
//   --source real-dictation   real dictations. Only with --confirm-real-dictations, and only with
//                             recordings Karsten explicitly provided for this comparison.
//
// Run from the repo root (the key is read from the environment or an env file and never printed):
//   DEEPGRAM_API_KEY=... node functions/Notes/eval/compareDictationLanguageHint.js \
//       --recordings <dir> --source test-recording [--sentences <json>] [--out <dir>] \
//       [--env-file functions/.env] [--keyterm "Extra Term" ...] [--base-url https://api.eu.deepgram.com]
//   … --dry-run   no key, no network: prints the exact request URLs the SDK would send.
//
// Recordings are matched to sentences by file name: `<id>.<ext>`. Files without a matching sentence
// are transcribed without a reference. Not deployed behaviour: nothing requires this file.

'use strict'

const fs = require('fs')
const path = require('path')

const FUNCTIONS_DIR = path.resolve(__dirname, '../..')
const { DeepgramClient } = require(path.join(FUNCTIONS_DIR, 'node_modules/@deepgram/sdk'))
const {
    buildTranscriptionOptions,
    formatTranscript,
    extractDetectedLanguages,
    extractHintedLanguages,
    DEEPGRAM_EU_BASE_URL,
} = require('../deepgramTranscribe')
const { getTranscriptionKeyterms } = require('../../shared/transcriptionVocabulary')

const AUDIO_EXTENSIONS = ['.webm', '.m4a', '.mp4', '.wav', '.mp3', '.ogg']
const SOURCES = {
    'test-recording': 'TEST RECORDINGS (read-aloud script, not real dictations)',
    'real-dictation': 'REAL DICTATIONS (explicitly provided by Karsten for this comparison)',
}

/** The three request configurations. Built from the production options so they cannot drift. */
function buildComparisonConfigs(keyterms) {
    return [
        { key: 'multi', label: 'multi', options: buildTranscriptionOptions({ keyterms }) },
        {
            key: 'multi_hint_de',
            label: 'multi+hint=de',
            options: buildTranscriptionOptions({ keyterms, languageHint: 'de' }),
        },
        {
            key: 'de_keyterms',
            label: 'de+keyterms',
            options: { ...buildTranscriptionOptions({ keyterms }), language: 'de' },
        },
    ]
}

function normalizeWords(text) {
    return String(text || '')
        .toLowerCase()
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .split(/\s+/)
        .filter(Boolean)
}

/** Word error rate: word-level edit distance divided by the reference length. Null without one. */
function wordErrorRate(reference, hypothesis) {
    const ref = normalizeWords(reference)
    if (ref.length === 0) return null
    const hyp = normalizeWords(hypothesis)
    let previous = Array.from({ length: hyp.length + 1 }, (_, index) => index)
    for (let i = 1; i <= ref.length; i += 1) {
        const current = [i]
        for (let j = 1; j <= hyp.length; j += 1) {
            const substitution = previous[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution)
        }
        previous = current
    }
    return previous[hyp.length] / ref.length
}

/**
 * Which expected English terms appear in the transcript as written (case-insensitive, whole words,
 * the words of a multi-word term in sequence). This is deliberately strict: "Merge-Request" or
 * "Mörtsch Request" count as a miss, because the raw transcript is what the cleanup has to fix.
 */
function scoreEnglishTerms(transcript, terms) {
    const words = normalizeWords(transcript)
    const hits = []
    const misses = []
    for (const term of Array.isArray(terms) ? terms : []) {
        const needle = normalizeWords(term)
        const found =
            needle.length > 0 &&
            words.some((_, start) => needle.every((word, offset) => words[start + offset] === word))
        ;(found ? hits : misses).push(term)
    }
    return { hits, misses }
}

function parseArgs(argv) {
    const result = { keyterms: [], flags: new Set() }
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        if (!arg.startsWith('--')) continue
        const name = arg.slice(2)
        if (['dry-run', 'confirm-real-dictations', 'help'].includes(name)) {
            result.flags.add(name)
        } else if (name === 'keyterm') {
            result.keyterms.push(argv[++index])
        } else {
            result[name] = argv[++index]
        }
    }
    return result
}

function readApiKey(options) {
    if (process.env.DEEPGRAM_API_KEY) return process.env.DEEPGRAM_API_KEY
    const envFile = options['env-file']
    if (!envFile || !fs.existsSync(envFile)) return null
    const match = fs
        .readFileSync(envFile, 'utf8')
        .split('\n')
        .map(line => line.match(/^\s*DEEPGRAM_API_KEY\s*=\s*(.*)\s*$/))
        .find(Boolean)
    return match ? match[1].replace(/^['"]|['"]$/g, '') : null
}

function loadRecordings(dir, sentences) {
    const byId = new Map((sentences?.items || []).map(item => [item.id, item]))
    return fs
        .readdirSync(dir)
        .filter(file => AUDIO_EXTENSIONS.includes(path.extname(file).toLowerCase()))
        .sort()
        .map(file => {
            const id = path.basename(file, path.extname(file))
            const sentence = byId.get(id)
            return {
                id,
                file: path.join(dir, file),
                reference: sentence?.reference || null,
                englishTerms: sentence?.englishTerms || [],
            }
        })
}

function describeError(error) {
    const body = error?.body
    return {
        status: error?.statusCode ?? null,
        errCode: body?.err_code ?? null,
        errMsg: body?.err_msg ?? (error?.statusCode ? null : String(error?.message || error).slice(0, 200)),
        requestId: body?.request_id ?? null,
    }
}

async function transcribeWith(client, buffer, config) {
    const startedAt = Date.now()
    try {
        // No SDK retries: a rejection must show up as a rejection, not as a slower success.
        const result = await client.listen.v1.media.transcribeFile(buffer, config.options, { maxRetries: 0 })
        return {
            ok: true,
            ms: Date.now() - startedAt,
            transcript: formatTranscript(result).trim(),
            detectedLanguages: extractDetectedLanguages(result),
            languagesHinted: extractHintedLanguages(result),
            requestId: result?.metadata?.request_id || null,
            durationSeconds: Number(result?.metadata?.duration) || 0,
        }
    } catch (error) {
        return { ok: false, ms: Date.now() - startedAt, error: describeError(error) }
    }
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function formatRate(value) {
    return typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : '–'
}

function summarize(report) {
    return report.configs.map(config => {
        const runs = report.items.map(item => item.runs[config.key])
        const ok = runs.filter(run => run?.ok)
        const rates = ok.map(run => run.wer).filter(rate => typeof rate === 'number')
        const termsExpected = report.items.reduce((sum, item) => sum + item.englishTerms.length, 0)
        const termsHit = ok.reduce((sum, run) => sum + run.englishTermHits.length, 0)
        return {
            key: config.key,
            label: config.label,
            requests: runs.length,
            failed: runs.length - ok.length,
            meanWer: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null,
            englishTermsHit: termsHit,
            englishTermsExpected: termsExpected,
            hintApplied: ok.filter(run => Array.isArray(run.languagesHinted) && run.languagesHinted.length).length,
        }
    })
}

function renderHtml(report) {
    const summaryRows = report.summary
        .map(
            row => `<tr><td>${escapeHtml(row.label)}</td><td>${row.requests - row.failed}/${row.requests}</td>
<td>${formatRate(row.meanWer)}</td><td>${row.englishTermsHit}/${row.englishTermsExpected}</td>
<td>${row.hintApplied}</td></tr>`
        )
        .join('\n')
    const itemBlocks = report.items
        .map(item => {
            const rows = report.configs
                .map(config => {
                    const run = item.runs[config.key]
                    if (!run.ok) {
                        return `<tr class="err"><td>${escapeHtml(config.label)}</td><td colspan="4">HTTP ${escapeHtml(
                            run.error.status
                        )} ${escapeHtml(run.error.errCode)} ${escapeHtml(run.error.errMsg)}</td></tr>`
                    }
                    return `<tr><td>${escapeHtml(config.label)}</td><td>${escapeHtml(run.transcript)}</td>
<td>${formatRate(run.wer)}</td><td>${escapeHtml(run.englishTermMisses.join(', ') || '–')}</td>
<td>${escapeHtml(run.detectedLanguages.join(', '))} / hinted: ${escapeHtml(
                        run.languagesHinted === null ? 'n/a' : run.languagesHinted.join(', ') || '[]'
                    )}</td></tr>`
                })
                .join('\n')
            return `<section><h3>${escapeHtml(item.id)}</h3>
<p class="ref">Reference: ${escapeHtml(item.reference || '(none)')}</p>
<table><tr><th>Config</th><th>Raw transcript</th><th>WER</th><th>Missed English terms</th><th>Languages</th></tr>
${rows}</table></section>`
        })
        .join('\n')
    return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>AT-3335 Deepgram language_hint comparison</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;max-width:1100px}table{border-collapse:collapse;width:100%;margin:8px 0}
td,th{border:1px solid #ccc;padding:4px 6px;vertical-align:top;text-align:left}.err td{background:#fde8e8}
.banner{padding:8px 12px;background:#fff4d6;border:1px solid #e0c060}.ref{color:#555}</style></head><body>
<h1>AT-3335: Deepgram language_hint comparison</h1>
<p class="banner"><strong>Input: ${escapeHtml(SOURCES[report.source])}</strong>. Endpoint ${escapeHtml(
        report.baseUrl
    )}, model nova-3, ${report.keytermCount} keyterms, run ${escapeHtml(report.startedAt)}.</p>
<h2>Summary</h2><table><tr><th>Config</th><th>OK</th><th>Mean WER</th><th>English terms kept</th><th>Hint applied (languages_hinted)</th></tr>
${summaryRows}</table>
<h2>Raw transcripts</h2>${itemBlocks}</body></html>`
}

async function dryRun(configs) {
    const urls = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async url => {
        urls.push(String(url))
        return {
            status: 200,
            ok: true,
            headers: new Map([['content-type', 'application/json']]),
            body: null,
            text: async () => '{"results":{"channels":[]}}',
            json: async () => ({ results: { channels: [] } }),
        }
    }
    try {
        const client = new DeepgramClient({ apiKey: 'dry-run', baseUrl: DEEPGRAM_EU_BASE_URL })
        for (const config of configs) {
            await client.listen.v1.media.transcribeFile(Buffer.from('dry-run'), config.options, { maxRetries: 0 })
        }
    } finally {
        globalThis.fetch = originalFetch
    }
    configs.forEach((config, index) => console.log(`${config.label.padEnd(14)} ${urls[index]}`))
}

async function main() {
    const options = parseArgs(process.argv.slice(2))
    if (options.flags.has('help')) {
        console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 31).join('\n'))
        return
    }
    const keyterms = getTranscriptionKeyterms(options.keyterms.filter(Boolean))
    const configs = buildComparisonConfigs(keyterms)

    if (options.flags.has('dry-run')) {
        await dryRun(configs)
        return
    }

    const source = options.source
    if (!SOURCES[source]) throw new Error('--source must be "test-recording" or "real-dictation"')
    if (source === 'real-dictation' && !options.flags.has('confirm-real-dictations')) {
        throw new Error('Real dictations need --confirm-real-dictations: only use recordings Karsten provided for this')
    }
    if (!options.recordings) throw new Error('--recordings <dir> is required')
    const apiKey = readApiKey(options)
    if (!apiKey) throw new Error('DEEPGRAM_API_KEY is not set (environment or --env-file)')

    const sentencesPath = options.sentences || path.join(__dirname, 'dictationHintSentences.de.json')
    const sentences = fs.existsSync(sentencesPath) ? JSON.parse(fs.readFileSync(sentencesPath, 'utf8')) : null
    const recordings = loadRecordings(options.recordings, sentences)
    if (recordings.length === 0)
        throw new Error(`No audio files (${AUDIO_EXTENSIONS.join(', ')}) in ${options.recordings}`)

    const baseUrl = options['base-url'] || DEEPGRAM_EU_BASE_URL
    const client = new DeepgramClient({ apiKey, baseUrl })
    const report = {
        task: 'AT-3335',
        source,
        sourceLabel: SOURCES[source],
        baseUrl,
        keytermCount: keyterms.length,
        startedAt: new Date().toISOString(),
        configs: configs.map(({ key, label, options: requestOptions }) => ({ key, label, options: requestOptions })),
        items: [],
    }

    for (const recording of recordings) {
        const buffer = fs.readFileSync(recording.file)
        const runs = {}
        for (const config of configs) {
            const run = await transcribeWith(client, buffer, config)
            if (run.ok) {
                run.wer = wordErrorRate(recording.reference, run.transcript)
                const { hits, misses } = scoreEnglishTerms(run.transcript, recording.englishTerms)
                run.englishTermHits = hits
                run.englishTermMisses = misses
            }
            runs[config.key] = run
            console.log(
                `${recording.id.padEnd(26)} ${config.label.padEnd(14)} ${
                    run.ok ? `WER ${formatRate(run.wer)}  ${run.transcript}` : `FAILED ${JSON.stringify(run.error)}`
                }`
            )
        }
        report.items.push({ ...recording, file: path.basename(recording.file), runs })
    }
    report.summary = summarize(report)

    const outDir = options.out || path.join(process.cwd(), 'at-3335-comparison')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(report, null, 2))
    fs.writeFileSync(path.join(outDir, 'index.html'), renderHtml(report))
    console.log(`\n${SOURCES[source]}`)
    console.table(report.summary)
    console.log(`Report: ${path.join(outDir, 'index.html')}`)
}

if (require.main === module) {
    main().catch(error => {
        console.error(error?.message || error)
        process.exitCode = 1
    })
}

module.exports = { buildComparisonConfigs, wordErrorRate, scoreEnglishTerms, normalizeWords, renderHtml, summarize }
