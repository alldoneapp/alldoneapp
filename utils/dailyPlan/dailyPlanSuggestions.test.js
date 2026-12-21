import { buildPlanCandidates, proposeMust } from './dailyPlanModel'
import {
    buildSuggestionRequest,
    buildSuggestionView,
    getHeldKeys,
    getSuggestedCandidates,
    readMeasuredDays,
    readPredictions,
} from './dailyPlanSuggestions'

const NOW = new Date(2026, 11, 21, 9, 0).getTime()
const END_OF_DAY = new Date(2026, 11, 21, 23, 59, 59, 999).getTime()
const task = (id, fields = {}) => ({ id, name: id, dueDate: NOW, priority: 'none', timesPostponed: 9, ...fields })
const entry = (key, fields = {}) => ({
    key,
    prediction: { rec: 'postpone', conf: 0.92, preselect: true, hardLimits: [], ...fields },
})

const openTasksMap = {
    team: { a: task('a'), b: task('b', { postponeStep: 0 }), other: task('other') },
    work: { c: task('c'), must: task('must', { priority: 'must_do' }) },
}
const inboxDay = {
    predictionDays: 7,
    tasks: [
        entry('team:a'),
        entry('team:b'),
        entry('team:other', { rec: 'keep' }),
        entry('work:c', { preselect: false, conf: 0.85 }),
        entry('work:must'), // became a Must after the prediction was made
        entry('work:gone'), // no longer on Today
    ],
}
const setup = () => {
    const { candidates, projectIds } = buildPlanCandidates({
        openTasksMap,
        projectOrder: ['team', 'work'],
        userId: 'u1',
        endOfDay: END_OF_DAY,
        nowMs: NOW,
    })
    const suggested = getSuggestedCandidates(candidates, readPredictions(inboxDay))
    return { candidates, projectIds, suggested }
}

describe('readPredictions', () => {
    test('nothing without a day, or from a day recorded before the block existed', () => {
        expect(readPredictions(null)).toBeNull()
        expect(readPredictions({ predictionDays: 7, tasks: [entry('team:a', { preselect: undefined })] })).toEqual({})
    })
    test('only sure postpones without a hard limit', () => {
        expect(
            readPredictions({
                predictionDays: 7,
                tasks: [entry('x:1', { hardLimits: ['calendar'] }), entry('x:2', { rec: 'someday' })],
            })
        ).toEqual({ 'x:2': { confidence: 0.92, preselect: true } })
    })
})

test('a task the user made a Must since is not offered', () => {
    expect([...setup().suggested.keys()]).toEqual(['team:a', 'team:b', 'work:c'])
})

test('preselected tasks are not proposed as a Must', () => {
    const { candidates, suggested } = setup()
    expect([...proposeMust(candidates, getHeldKeys(suggested)).keys()]).toEqual(['work:must', 'team:other', 'work:c'])
})

test('groups by project; only preselected rows start ticked and a tick of the user wins', () => {
    const { candidates, projectIds, suggested } = setup()
    const view = buildSuggestionView(candidates, projectIds, suggested)
    expect(
        view.projects.map(({ projectId, tickedCount, preselected }) => [projectId, tickedCount, preselected])
    ).toEqual([
        ['team', 2, true],
        ['work', 0, false],
    ])
    const changed = buildSuggestionView(candidates, projectIds, suggested, {
        ticks: { 'team:a': false, 'work:c': true },
    })
    expect(changed.ticked.map(row => row.key).sort()).toEqual(['team:b', 'work:c'])
})

test('a task the user made a Must in the plan is not offered any more', () => {
    const { candidates, projectIds, suggested } = setup()
    const view = buildSuggestionView(candidates, projectIds, suggested, { must: { 'team:a': true, 'work:c': false } })
    expect(view.rows.map(row => row.key)).toEqual(['team:b', 'work:c'])
})

test('only ticked tasks are held back from the plan', () => {
    const { suggested } = setup()
    expect([...getHeldKeys(suggested, { 'team:a': false, 'work:c': true })]).toEqual(['team:b', 'work:c'])
})

test('the request postpones the ticked rows and reports everything that was offered', () => {
    const { candidates, projectIds, suggested } = setup()
    const view = buildSuggestionView(candidates, projectIds, suggested, { destinations: { 'team:a': '1d' } })
    const request = buildSuggestionRequest(view, suggested)
    expect(
        request.tasks.map(({ taskId, decision, destinationKey }) => [taskId, decision, destinationKey]).sort()
    ).toEqual([
        ['a', 'postpone', '1d'],
        ['b', 'postpone', '3d'], // last moved to tomorrow
    ])
    expect(request.offered).toHaveLength(3)
    expect(request.offered.find(item => item.taskId === 'a')).toEqual({
        projectId: 'team',
        taskId: 'a',
        preselected: true,
        confidence: 0.92,
        suggestedDestination: '1w',
    })
})

test('nothing is suggested before 7 measured days', () => {
    expect(readPredictions({ ...inboxDay, predictionDays: 6 })).toBeNull()
    expect(Object.keys(readPredictions(inboxDay))).toContain('team:a')
})

test('a failed prediction is not "0 days measured"', () => {
    expect(readMeasuredDays({ predictionDays: 3, tasks: inboxDay.tasks })).toBe(3)
    expect(readMeasuredDays({ predictionDays: 0, tasks: [] })).toBe(0)
    expect(readMeasuredDays({ predictionDays: 0, tasks: [{ key: 'team:a' }] })).toBeNull()
    expect(readMeasuredDays(null)).toBeNull()
})
