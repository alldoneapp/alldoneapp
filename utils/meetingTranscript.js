/**
 * The transcript of a recording as it stands in its note. Wording and layout are those of the Anna menubar app
 * of alldone.team (`saveMarkdown` in its TranscriptionClient.swift), also the English words, so that a meeting
 * looks the same wherever it was recorded. Change both.
 */

const formatTime = seconds => {
    const total = Math.round(seconds)
    const minutes = Math.floor((total % 3600) / 60)
    const rest = String(total % 60).padStart(2, '0')
    return total >= 3600
        ? `${Math.floor(total / 3600)}:${String(minutes).padStart(2, '0')}:${rest}`
        : `${minutes}:${rest}`
}

/** Text for `insertMeetingTranscript`: `delta` is what goes into the note, `text` is empty if nobody spoke. */
export function buildMeetingTranscript({ segments, language, durationSeconds, startedAt, locale }) {
    if (!segments.length) return { text: '' }
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' }).format(startedAt)
    const minutes = Math.max(1, Math.floor(durationSeconds / 60))
    const delta = [
        { insert: `Meeting Notes — ${date}` },
        { insert: '\n', attributes: { header: 1 } },
        {
            insert: `Duration: ${minutes} min · Language: ${language} · Transcribed by Anna Alldone`,
            attributes: { italic: true },
        },
        { insert: '\n\n────────────────────\n\n' },
    ]
    segments.forEach(({ speaker, start, text }) =>
        delta.push(
            { insert: `Speaker ${speaker}`, attributes: { bold: true } },
            { insert: ' ' },
            { insert: `[${formatTime(start)}]`, attributes: { italic: true } },
            { insert: `\n${text}\n\n` }
        )
    )
    return { text: segments.map(({ text }) => text).join('\n'), delta }
}
