import { createSessionEnd, drainMeetingQueue } from './meetingQueue'

const setup = (count = 3) => {
    const rows = new Map(
        Array.from({ length: count }, (_, sequence) => [
            `s:${sequence}`,
            { id: `s:${sequence}`, owner: 'u:n', sequence, createdAt: 1, blob: `audio-${sequence}` },
        ])
    )
    const copy = value => JSON.parse(JSON.stringify(value))
    const queue = {
        list: jest.fn(async owner =>
            [...rows.values()]
                .filter(value => value.owner === owner)
                .map(copy)
                .reverse()
        ),
        put: jest.fn(async value => rows.set(value.id, copy(value))),
        remove: jest.fn(async id => rows.delete(id)),
    }
    const transcribe = jest.fn(async value => `text-${value.sequence}`)
    const persist = jest.fn(async () => true)
    return { rows, queue, transcribe, persist, owner: 'u:n' }
}

test('360 synthetic chunks drain sequentially in capture order, despite reverse storage order', async () => {
    const run = setup(360)
    let inFlight = 0
    run.transcribe = jest.fn(async chunk => {
        expect(++inFlight).toBe(1)
        await Promise.resolve()
        inFlight--
        return `text-${chunk.sequence}`
    })
    await drainMeetingQueue(run)
    expect(run.rows.size).toBe(0)
    expect(run.persist.mock.calls.map(([chunk]) => chunk.sequence)).toEqual(Array.from({ length: 360 }, (_, i) => i))
})

test('failed note save retains audio and transcript; reopening retries persistence without transcription', async () => {
    const run = setup()
    run.persist.mockResolvedValueOnce(false)
    await expect(drainMeetingQueue(run)).rejects.toThrow('note-pending')
    expect(run.rows.size).toBe(3)
    expect(run.rows.get('s:0').text).toBe('text-0')
    await drainMeetingQueue({ ...run, owner: 'other-user:n' })
    expect(run.persist).toHaveBeenCalledTimes(1)
    await drainMeetingQueue(run)
    expect(run.transcribe).toHaveBeenCalledTimes(3)
    expect(run.rows.size).toBe(0)
})

test('lost response keeps first audio and blocks later chunks; retry uses the same ID', async () => {
    const run = setup()
    run.transcribe.mockRejectedValueOnce(new Error('offline'))
    await expect(drainMeetingQueue(run)).rejects.toThrow('offline')
    expect(run.persist).not.toHaveBeenCalled()
    expect(run.rows.size).toBe(3)
    await drainMeetingQueue(run)
    expect(run.transcribe.mock.calls.slice(0, 2).map(([chunk]) => chunk.id)).toEqual(['s:0', 's:0'])
})

test('local result commit failure never inserts into note or deletes audio', async () => {
    const run = setup()
    run.queue.put.mockRejectedValueOnce(new Error('quota'))
    await expect(drainMeetingQueue(run)).rejects.toThrow('quota')
    expect(run.persist).not.toHaveBeenCalled()
    expect(run.rows.size).toBe(3)
})

test('closing during transcription commits result but leaves insertion for recovery', async () => {
    const run = setup()
    let active = true
    run.transcribe.mockImplementationOnce(async () => {
        active = false
        return 'saved result'
    })
    await drainMeetingQueue({ ...run, isActive: () => active })
    expect(run.rows.get('s:0').text).toBe('saved result')
    expect(run.persist).not.toHaveBeenCalled()
})

// AT-3218: an exception while putting a transcript into the note (not a "note not saved yet"
// answer) surfaced as "transmission or transcription pending" although transcription had worked.
test('an exception while inserting is reported as note-insert; audio and transcript stay queued and the retry does not transcribe again', async () => {
    const run = setup(2)
    const cause = new TypeError("Cannot destructure property 'mention' of 'ops[i].insert' as it is undefined.")
    run.persist.mockRejectedValueOnce(cause)
    const failure = drainMeetingQueue(run)
    await expect(failure).rejects.toThrow('note-insert')
    await failure.catch(error => expect(error.cause).toBe(cause))
    expect(run.rows.size).toBe(2)
    expect(run.rows.get('s:0').text).toBe('text-0')
    expect(run.rows.get('s:0').blob).toBe('audio-0')
    await drainMeetingQueue(run)
    expect(run.transcribe).toHaveBeenCalledTimes(2)
    expect(run.rows.size).toBe(0)
})

test('a note that is not ready yet is still reported as note-pending, not as an insert failure', async () => {
    const run = setup(1)
    run.persist.mockRejectedValueOnce(new Error('note-pending'))
    await expect(drainMeetingQueue(run)).rejects.toThrow('note-pending')
    expect(run.rows.size).toBe(1)
})

test('the end of a recording comes after its text, and its failure does not hold back the next recording', async () => {
    const run = setup(2)
    const end = createSessionEnd({ owner: 'u:n', sessionId: 's', chunkCount: 2, createdAt: 1 })
    run.rows.set(end.id, end)
    run.rows.set('t:0', { id: 't:0', owner: 'u:n', sequence: 0, createdAt: 2, blob: 'audio' })
    const order = []
    run.persist = jest.fn(async chunk => !!order.push(chunk.id))
    const finishSession = jest.fn(async chunk => {
        order.push(chunk.id)
        throw new Error('not now')
    })
    const onPending = jest.fn()
    await expect(drainMeetingQueue({ ...run, finishSession, onPending })).rejects.toThrow('not now')
    expect(order).toEqual(['s:0', 's:1', 's:end', 't:0'])
    expect([...run.rows.keys()]).toEqual(['s:end'])
    expect(onPending.mock.calls.map(([pending]) => pending)).toEqual([3, 2, 1, 0])
    finishSession.mockResolvedValue()
    await drainMeetingQueue({ ...run, finishSession })
    expect(run.rows.size).toBe(0)
})

describe('a recording that was finished before it came here', () => {
    const setupWhole = () => {
        const run = setup(3)
        run.rows.forEach(row => Object.assign(row, { sessionId: 's', whole: true }))
        const end = createSessionEnd({ owner: 'u:n', sessionId: 's', chunkCount: 3, createdAt: 1, whole: true })
        run.rows.set(end.id, end)
        run.transcribeRecording = jest.fn(async () => ({ text: 'All of it', delta: [{ insert: 'All of it' }] }))
        run.finishSession = jest.fn(async () => {})
        return run
    }

    test('is transcribed at once, written once and then finished', async () => {
        const run = setupWhole()
        await drainMeetingQueue(run)
        expect(run.transcribe).not.toHaveBeenCalled()
        expect(run.transcribeRecording).toHaveBeenCalledTimes(1)
        expect(run.transcribeRecording.mock.calls[0][1].map(({ sequence }) => sequence)).toEqual([0, 1, 2])
        expect(run.persist.mock.calls).toEqual([
            [
                {
                    id: 's:transcript',
                    owner: 'u:n',
                    sessionId: 's',
                    text: 'All of it',
                    delta: [{ insert: 'All of it' }],
                },
            ],
        ])
        expect(run.finishSession).toHaveBeenCalledTimes(1)
        expect(run.rows.size).toBe(0)
    })

    test('waits until its last block has arrived, without holding back another recording', async () => {
        const run = setupWhole()
        run.rows.delete('s:end')
        run.rows.set('t:0', { id: 't:0', owner: 'u:n', sessionId: 't', sequence: 0, createdAt: 2, blob: 'audio' })
        await drainMeetingQueue(run)
        expect(run.transcribeRecording).not.toHaveBeenCalled()
        expect([...run.rows.keys()]).toEqual(['s:0', 's:1', 's:2'])
        expect(run.persist).toHaveBeenCalledTimes(1)
    })

    test('keeps its audio until the text is in the note, and does neither twice', async () => {
        const run = setupWhole()
        run.persist.mockResolvedValueOnce(false)
        await expect(drainMeetingQueue(run)).rejects.toThrow('note-pending')
        expect(run.rows.size).toBe(4)
        run.finishSession.mockRejectedValueOnce(new Error('not now'))
        await expect(drainMeetingQueue(run)).rejects.toThrow('not now')
        expect([...run.rows.keys()]).toEqual(['s:end'])
        await drainMeetingQueue(run)
        expect(run.transcribeRecording).toHaveBeenCalledTimes(1)
        expect(run.persist).toHaveBeenCalledTimes(2)
        expect(run.rows.size).toBe(0)
    })

    test('removes the blocks that an earlier pass left behind', async () => {
        const run = setupWhole()
        run.queue.remove.mockRejectedValueOnce(new Error('storage'))
        await expect(drainMeetingQueue(run)).rejects.toThrow('storage')
        await drainMeetingQueue(run)
        expect(run.persist).toHaveBeenCalledTimes(1)
        expect(run.rows.size).toBe(0)
    })
})
