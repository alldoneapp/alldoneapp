const fs = require('fs')
const path = require('path')
const moment = require('moment')

const server = require('./postponeLadder')

// The app keeps its own copy (functions cannot import app code, and the other way round): run the
// same cases on both, so they cannot drift apart.
const loadClientCopy = () => {
    const source = fs
        .readFileSync(path.join(__dirname, '../../utils/postponeLadder.js'), 'utf8')
        .replace(/^export const (\w+)/gm, 'const $1 = exported.$1')
    const exported = {}
    new Function('exported', source)(exported)
    return exported
}
const BACKLOG = Number.MAX_SAFE_INTEGER
// Mon 21 Dec 2026, 20:15 in UTC+1.
const today = moment.utc(Date.UTC(2026, 11, 21, 19, 15)).utcOffset(60)
const inDays = (days, hour = 0) => today.clone().add(days, 'days').startOf('day').add(hour, 'hours').valueOf()

describe.each([
    ['functions', server],
    ['app', loadClientCopy()],
])('postpone ladder (%s)', (_name, { getPostponeStep, getStepAfterPostpone, getPostponeStepUpdate }) => {
    test('the next option is the first one further away than the task was really moved', () => {
        const cases = [
            [inDays(1), 0], // tomorrow → 3 days
            [inDays(2, 23), 0],
            [inDays(3), 1], // 3 days → 1 week
            [inDays(6), 1],
            [inDays(7), 2], // 7 days → 1 month, whatever the time of day
            [inDays(7, 23), 2],
            [inDays(20), 2],
            [today.clone().add(1, 'month').valueOf(), 3],
            [today.clone().add(3, 'months').valueOf(), 4],
            [today.clone().add(6, 'months').valueOf(), 5],
            [today.clone().add(1, 'year').valueOf(), 6],
            [BACKLOG, 6],
        ]
        cases.forEach(([dueDate, step]) => expect(getStepAfterPostpone(dueDate, today)).toBe(step))
    })

    test('a date that is not after today is no postpone and leaves the ladder alone', () => {
        expect(getPostponeStepUpdate(inDays(0, 23), today)).toEqual({})
        expect(getPostponeStepUpdate(inDays(-2), today)).toEqual({})
        expect(getPostponeStepUpdate(inDays(7), today)).toEqual({ postponeStep: 2 })
    })

    test('the recorded step wins over the count; without one the count decides as before', () => {
        expect(getPostponeStep({ timesPostponed: 22, postponeStep: 0 })).toBe(0)
        expect(getPostponeStep({ timesPostponed: 2 })).toBe(2)
        expect(getPostponeStep({ timesPostponed: 22, postponeStep: null })).toBe(6)
        expect(getPostponeStep({ postponeStep: 99, timesPostponed: 1 })).toBe(1)
        expect(getPostponeStep(undefined)).toBe(0)
    })

    test('following the ladder walks through every option once', () => {
        let step = 0
        const seen = []
        while (step < server.SOMEDAY_STEP) {
            seen.push(step)
            step = getStepAfterPostpone(
                today
                    .clone()
                    .add(...server.LADDER_OFFSETS[step])
                    .valueOf(),
                today
            )
        }
        expect(seen).toEqual([0, 1, 2, 3, 4, 5])
    })
})
