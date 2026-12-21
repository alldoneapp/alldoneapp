import {
    RULE_SUGGESTED,
    TIER_LATER,
    TIER_SHOULD,
    buildPlanCandidates,
    proposePlan,
    summarizePlan,
} from './dailyPlanModel'
import {
    buildSuggestionRequest,
    buildSuggestionView,
    getHeldKeys,
    getSuggestedCandidates,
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
    tasks: [
        entry('team:a'),
        entry('team:b'),
        entry('team:other', { rec: 'keep' }),
        entry('work:c', { preselect: false, conf: 0.85 }),
        entry('work:must'), // became a Must after the prediction was made
        entry('work:gone'), // no longer on Today
    ],
}
const setup = (overrides = {}) => {
    const { candidates, projectIds } = buildPlanCandidates({
        openTasksMap,
        projectOrder: ['team', 'work'],
        userId: 'u1',
        endOfDay: END_OF_DAY,
        nowMs: NOW,
    })
    const suggested = getSuggestedCandidates(candidates, readPredictions(inboxDay))
    const proposal = proposePlan(candidates, 60, { suggestedKeys: getHeldKeys(suggested) })
    const summary = summarizePlan({ candidates, proposal, capacity: { budgetMinutes: 60 }, ...overrides })
    return { candidates, projectIds, suggested, proposal, summary }
}

describe('readPredictions', () => {
    test('nothing without a day, or from a day recorded before the block existed', () => {
        expect(readPredictions(null)).toBeNull()
        expect(readPredictions({ tasks: [entry('team:a', { preselect: undefined })] })).toEqual({})
    })
    test('only sure postpones without a hard limit', () => {
        expect(
            readPredictions({ tasks: [entry('x:1', { hardLimits: ['calendar'] }), entry('x:2', { rec: 'someday' })] })
        ).toEqual({ 'x:2': { confidence: 0.92, preselect: true } })
    })
})

test('a task the user made a Must since is not offered', () => {
    expect([...setup().suggested.keys()]).toEqual(['team:a', 'team:b', 'work:c'])
})

test('preselected tasks do not take room in the plan', () => {
    const { proposal } = setup()
    expect(proposal['team:a']).toMatchObject({ tier: TIER_LATER, rule: RULE_SUGGESTED })
    expect(proposal['team:other'].tier).toBe(TIER_SHOULD)
})

test('groups by project; only preselected rows start ticked and a tick of the user wins', () => {
    const { summary, projectIds, suggested } = setup({ tierOverrides: { 'work:c': TIER_LATER } })
    const view = buildSuggestionView(summary, projectIds, suggested)
    expect(
        view.projects.map(({ projectId, tickedCount, preselected }) => [projectId, tickedCount, preselected])
    ).toEqual([
        ['team', 2, true],
        ['work', 0, false],
    ])
    const changed = buildSuggestionView(summary, projectIds, suggested, { 'team:a': false, 'work:c': true })
    expect(changed.ticked.map(row => row.key).sort()).toEqual(['team:b', 'work:c'])
})

test('lists what the proposal would plan, but not what the user put on today’s plan', () => {
    const { summary, projectIds, suggested, proposal } = setup({ tierOverrides: { 'team:a': TIER_SHOULD } })
    const keys = buildSuggestionView(summary, projectIds, suggested).rows.map(row => row.key)
    expect(keys).toEqual(['team:b', 'work:c'])
    expect(proposal['work:c'].rule).not.toBe(RULE_SUGGESTED) // not ticked, so it competes for the day
})

test('only ticked tasks are held back from the plan', () => {
    const { suggested } = setup()
    expect([...getHeldKeys(suggested, { 'team:a': false, 'work:c': true })]).toEqual(['team:b', 'work:c'])
})

test('the request postpones the ticked rows and reports everything that was offered', () => {
    const { summary, projectIds, suggested } = setup({
        tierOverrides: { 'work:c': TIER_LATER },
        destinationOverrides: { 'team:a': '1d' },
    })
    const request = buildSuggestionRequest(buildSuggestionView(summary, projectIds, suggested), suggested)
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
