const END_SUFFIX = ':end'

// Resolve writes only after transaction completion (a request's onsuccess is NOT durable).
export function openMeetingQueue() {
    return new Promise((resolve, reject) => {
        let blocked = false
        const request = indexedDB.open('alldone-microphone-meetings', 1)
        request.onupgradeneeded = () => {
            request.result.createObjectStore('chunks', { keyPath: 'id' }).createIndex('owner', 'owner')
        }
        request.onerror = () => reject(request.error)
        request.onblocked = () => {
            blocked = true
            reject(new Error('storage-blocked'))
        }
        request.onsuccess = () => {
            const db = request.result
            if (blocked) {
                db.close()
                return
            }
            db.onversionchange = () => db.close()
            const run = (mode, action) =>
                new Promise((done, fail) => {
                    const transaction = db.transaction(
                        'chunks',
                        mode,
                        mode === 'readwrite' ? { durability: 'strict' } : undefined
                    )
                    const result = action(transaction.objectStore('chunks'))
                    transaction.oncomplete = () => done(result.result)
                    transaction.onabort = transaction.onerror = () => fail(transaction.error || new Error('storage'))
                })
            resolve({
                enqueue: chunk =>
                    run('readwrite', store => {
                        const existing = store.get(chunk.id)
                        existing.onsuccess = () => {
                            if (!existing.result) store.add(chunk)
                        }
                        return existing
                    }),
                put: chunk => run('readwrite', store => store.put(chunk)),
                remove: id => run('readwrite', store => store.delete(id)),
                list: owner => run('readonly', store => store.index('owner').getAll(owner)),
                // Audio whose text is not in the note yet. The end of a recording is not something to wait for.
                count: owner =>
                    run('readonly', store => store.index('owner').getAllKeys(owner)).then(
                        ids => ids.filter(id => !id.endsWith(END_SUFFIX)).length
                    ),
                isEmpty: owner => run('readonly', store => store.index('owner').count(owner)).then(total => !total),
                // One stored chunk per note this user has audio waiting for.
                listNotes: userId =>
                    new Promise((done, fail) => {
                        const found = []
                        const transaction = db.transaction('chunks', 'readonly')
                        const range = IDBKeyRange.bound(`${userId}:`, `${userId}:\uffff`)
                        const request = transaction.objectStore('chunks').index('owner').openCursor(range, 'nextunique')
                        request.onsuccess = () => {
                            const cursor = request.result
                            if (!cursor) return
                            found.push(cursor.value)
                            cursor.continue()
                        }
                        transaction.oncomplete = () => done(found)
                        transaction.onabort = transaction.onerror = () =>
                            fail(transaction.error || new Error('storage'))
                    }),
                close: () => db.close(),
            })
        }
    })
}

/**
 * The entry after the last chunk of a recording. It waits in the queue like audio, so what follows a
 * recording also happens when the app was closed or offline in between.
 */
export const createSessionEnd = ({ sessionId, chunkCount, ...entry }) => ({
    ...entry,
    id: `${sessionId}${END_SUFFIX}`,
    sessionId,
    sequence: chunkCount,
    end: true,
    // A tab still running an older version of the app takes this for a silent chunk.
    text: '',
})

// Shared by live capture and reload recovery. A transcript is durable BEFORE insertion;
// audio is deleted only after the note (including its chunk marker) reached canonical Storage.
// Entries marked `whole` belong to a recording that was finished before it came here (iPhone, watch). It is
// transcribed at once, as soon as its end is in the queue, so that its speakers stay the same throughout.
export async function drainMeetingQueue({
    queue,
    owner,
    transcribe,
    transcribeRecording,
    persist,
    finishSession,
    isActive = () => true,
    onPending,
}) {
    const chunks = (await queue.list(owner)).sort((a, b) => a.createdAt - b.createdAt || a.sequence - b.sequence)
    let pending = chunks.filter(chunk => !chunk.end).length
    onPending?.(pending)
    let finishError = null
    const writeToNote = async chunk => {
        let persisted
        try {
            persisted = await persist(chunk)
        } catch (error) {
            if (error?.message === 'note-pending') throw error
            // The transcript exists (stored with the chunk above); only putting it into the note
            // failed. Say so instead of surfacing a raw exception as "transmission or transcription
            // pending" (AT-3218). The audio and its text stay queued for the next attempt.
            const insertError = new Error('note-insert')
            insertError.cause = error
            throw insertError
        }
        if (!persisted) throw new Error('note-pending')
    }
    const writeRecording = async (end, blocks) => {
        if (!end.written) {
            if (!end.transcript) {
                end.transcript = await transcribeRecording(end, blocks)
                await queue.put(end)
            }
            if (!isActive()) return false
            // The open editor takes only text of its own user and note, so the owner travels along.
            const { owner, sessionId, transcript } = end
            await writeToNote({ id: `${sessionId}:transcript`, owner, sessionId, ...transcript })
            end.written = true
            await queue.put(end)
        }
        for (const block of blocks) {
            await queue.remove(block.id)
            onPending?.(--pending)
        }
        return true
    }
    for (const chunk of chunks) {
        if (!isActive()) return
        if (chunk.whole && !chunk.end) continue
        if (chunk.end) {
            if (chunk.whole) {
                const blocks = chunks.filter(({ end, sessionId }) => !end && sessionId === chunk.sessionId)
                if (!(await writeRecording(chunk, blocks))) return
            }
            // All text of this recording is in the note. A failure must not hold back the next recording.
            try {
                await finishSession?.(chunk)
            } catch (error) {
                finishError = error
                continue
            }
            await queue.remove(chunk.id)
            continue
        }
        if (chunk.text === undefined) {
            chunk.text = await transcribe(chunk)
            if (typeof chunk.text !== 'string') throw new Error('invalid-transcript')
            await queue.put(chunk)
        }
        if (!isActive()) return
        await writeToNote(chunk)
        await queue.remove(chunk.id)
        onPending?.(--pending)
    }
    if (finishError) throw finishError
}
