import { buildPlanCandidates, proposeMust } from './dailyPlanModel'
import {
    buildSuggestionRequest,
    buildSuggestionView,
    getHeldKeys,
    changeThreshold,
    getSuggestedCandidates,
    loadThresholds,
    readMeasuredDays,
    readPredictions,
} from './dailyPlanSuggestions'

const NOW = new Date(2026, 11, 21, 9, 0).getTime()
const END_OF_DAY = new Date(2026, 11, 21, 23, 59, 59, 999).getTime()
const task = (id, fields = {}) => ({ id, name: id, dueDate: NOW, priority: 'none', timesPostponed: 9, ...fields })
const entry = (key, fields = {}) => ({
    key,
    prediction: { rec: 'postpone', pTriage: 0.92, preselect: true, hardLimits: [], ...fields },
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
        entry('team:other', { rec: 'keep', pTriage: 0.6, preselect: false }),
        entry('work:c', { preselect: false, pTriage: 0.85 }),
        entry('work:must', { preselect: false }), // became a Must after the prediction was made
        entry('work:gone', { preselect: false }), // no longer on Today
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
    test('nothing without a day', () => expect(readPredictions(null)).toBeNull())
    // 2026-12-21: the step was missing on the day of the update, because the night's record had no `preselect`.
    test('a day recorded before `preselect` existed is offered, ticked', () => {
        const day = { predictionDays: 7, tasks: [entry('team:a', { preselect: undefined })] }
        expect(readPredictions(day)).toEqual({ 'team:a': { confidence: 0.92, preselect: true } })
    })
    test('every task from the lowest slider level on; a project without a sure one follows the others', () => {
        const low = { rec: 'keep', pTriage: 0.5, preselect: false }
        const tasks = [entry('x:1'), entry('x:2', low), entry('y:1', low), entry('z:1', { ...low, pTriage: 0.49 })]
        const read = list => readPredictions({ predictionDays: 7, tasks: list })
        expect(read(tasks)).toEqual({
            'x:1': { confidence: 0.92, preselect: true },
            'x:2': { confidence: 0.5, preselect: true },
            'y:1': { confidence: 0.5, preselect: true },
        })
        expect(read([entry('y:1', low)])['y:1'].preselect).toBe(false) // nothing is known to be reliable yet
        expect(read([entry('x:1', { preselect: false }), entry('y:1', low)])['y:1'].preselect).toBe(false)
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

test('the certainty decides what is offered', () => {
    const { candidates } = setup()
    const keys = certainty => [...getSuggestedCandidates(candidates, readPredictions(inboxDay), certainty).keys()]
    expect(keys(50)).toEqual(['team:a', 'team:b', 'team:other', 'work:c'])
    expect(keys(85)).toEqual(['team:a', 'team:b', 'work:c'])
    expect(keys(90)).toEqual(['team:a', 'team:b'])
    expect(keys(95)).toEqual([])
})

test('below "ticked from" a task is shown but starts unticked', () => {
    const { candidates, projectIds } = setup()
    const suggested = getSuggestedCandidates(candidates, readPredictions(inboxDay), 50, null, 90)
    const view = buildSuggestionView(candidates, projectIds, suggested)
    expect(view.rows.map(row => row.key)).toEqual(['team:a', 'team:b', 'team:other', 'work:c'])
    expect(view.ticked.map(row => row.key)).toEqual(['team:a', 'team:b'])
    expect(suggested.get('team:other').sure).toBe(false)
    expect([...getHeldKeys(suggested)]).toEqual(['team:a', 'team:b'])
})

test('the sliders are remembered and never cross', () => {
    window.localStorage.clear()
    expect(loadThresholds()).toEqual({ tickFrom: 80, showFrom: 60 })
    expect(changeThreshold({ tickFrom: 80, showFrom: 60 }, 'showFrom', 90)).toEqual({ tickFrom: 90, showFrom: 90 })
    expect(changeThreshold({ tickFrom: 90, showFrom: 90 }, 'tickFrom', 70)).toEqual({ tickFrom: 70, showFrom: 70 })
    expect(loadThresholds()).toEqual({ tickFrom: 70, showFrom: 70 })
    window.localStorage.setItem('dailyPlanShowFrom', '95') // an older value above "ticked from"
    expect(loadThresholds()).toEqual({ tickFrom: 70, showFrom: 70 })
    window.localStorage.clear()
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
    const view = buildSuggestionView(candidates, projectIds, suggested, {
        priorities: { 'team:a': 'should_do', 'work:c': 'none' },
    })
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

test('a task of a goal worked on yesterday is offered but not ticked, and may be proposed as a Must (AT-3152)', () => {
    const { candidates, projectIds } = buildPlanCandidates({
        openTasksMap: { team: { a: task('a', { parentGoalId: 'g' }), b: task('b') } },
        projectOrder: ['team'],
        userId: 'u1',
        endOfDay: END_OF_DAY,
        nowMs: NOW,
    })
    const suggested = getSuggestedCandidates(candidates, readPredictions(inboxDay), undefined, { 'team:g': 2 })
    const view = buildSuggestionView(candidates, projectIds, suggested)
    expect(view.rows.map(row => row.key).sort()).toEqual(['team:a', 'team:b'])
    expect(view.ticked.map(row => row.key)).toEqual(['team:b'])
    expect([...getHeldKeys(suggested)]).toEqual(['team:b'])
    expect(view.projects[0].preselected).toBe(true) // the project itself is still a reliable one
    const { offered } = buildSuggestionRequest(view, suggested)
    expect(offered.find(item => item.taskId === 'a').preselected).toBe(false)
    expect([...getHeldKeys(suggested, { 'team:a': true })].sort()).toEqual(['team:a', 'team:b'])
})
