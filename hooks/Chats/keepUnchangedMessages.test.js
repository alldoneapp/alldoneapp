import { keepUnchangedMessages } from './keepUnchangedMessages'

const snapshot = (...texts) => texts.map((commentText, index) => ({ id: `m${index}`, commentText, run: { at: 1 } }))

it('gives unchanged messages their previous object back and replaces the changed one', () => {
    const before = snapshot('a', 'b')
    const after = keepUnchangedMessages(before, snapshot('a', 'b, streamed'))
    expect(after[0]).toBe(before[0])
    expect(after[1]).not.toBe(before[1])
    expect(after[1].commentText).toBe('b, streamed')
})

it('returns the previous list for a snapshot that changed nothing', () => {
    const before = snapshot('a', 'b')
    expect(keepUnchangedMessages(before, snapshot('a', 'b'))).toBe(before)
})

it('sees changes deep inside a message, a new order, additions and removals', () => {
    const before = snapshot('a', 'b')
    const deeper = snapshot('a', 'b')
    deeper[1].run.at = 2
    expect(keepUnchangedMessages(before, deeper)[1].run.at).toBe(2)
    expect(keepUnchangedMessages(before, snapshot('a', 'b').reverse()).map(({ id }) => id)).toEqual(['m1', 'm0'])
    expect(keepUnchangedMessages(before, snapshot('a', 'b', 'c'))).toHaveLength(3)
    expect(keepUnchangedMessages(before, snapshot('a'))).toEqual([before[0]])
})
