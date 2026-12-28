import { buildProjectSections, pickPreviewProjects, slicePreview } from './todayTasksPreview'

// The grouping and ordering are the task list's own functions, unmocked: the preview has to follow them.
jest.mock('../../utils/backends/openTasks', () => ({
    ...jest.requireActual('../../utils/backends/goalTaskGroupOrder'),
    MAIN_TASK_INDEX: 3,
    MENTION_TASK_INDEX: 4,
    SUGGESTED_TASK_INDEX: 5,
    WORKFLOW_TASK_INDEX: 6,
    CALENDAR_TASK_INDEX: 10,
    getTaskTypeIndex: task =>
        task.genericData ? 4 : task.userIds.length > 1 ? 6 : task.suggestedBy ? 5 : task.calendarData ? 10 : 3,
}))
jest.mock('../GoalsView/GoalsHelper', () => ({ getOwnerId: () => 'ALL_USERS', ALL_USERS: 'ALL_USERS' }))

const DAY = 86400000
const soon = 1000 * DAY
const goal = (id, date) => ({
    id,
    name: id,
    extendedName: id,
    ownerId: 'ALL_USERS',
    assigneesIds: ['u1'],
    startingMilestoneDate: date,
    completionMilestoneDate: date,
    sortIndexByMilestone: {},
    parentDoneMilestoneIds: [],
    progress: 0,
})
const goalData = {
    openMilestones: [
        { id: 'm1', date: soon, ownerId: 'ALL_USERS' },
        { id: 'm2', date: soon + 10 * DAY, ownerId: 'ALL_USERS' },
    ],
    doneMilestones: [],
    goalsById: { soon: goal('soon', soon), later: goal('later', soon + 10 * DAY) },
}
let index = 1000
const task = (id, extra = {}) => ({ id, name: id, userIds: ['u1'], sortIndex: index--, priority: 'none', ...extra })
const build = (tasks, options = {}) =>
    buildProjectSections({ projectId: 'p1', tasks, userId: 'u1', goalData, ...options })
const shape = sections =>
    sections.map(({ type, goals }) => [
        type,
        ...goals.map(({ goal, tasks }) => [goal?.id || '-', ...tasks.map(t => t.id)]),
    ])

describe('the sections of a project in the preview', () => {
    const tasks = [
        task('general'),
        task('later1', { parentGoalId: 'later' }),
        task('soon1', { parentGoalId: 'soon' }),
        task('soon2', { parentGoalId: 'soon', priority: 'must_do' }),
    ]

    it('puts goals in milestone order, general tasks last, and sorts by priority inside a goal', () => {
        expect(shape(build(tasks))).toEqual([
            ['main', ['soon', 'soon2', 'soon1'], ['later', 'later1'], ['-', 'general']],
        ])
    })

    it('pins the focus task’s goal, or the general tasks, to the top with the focus task first', () => {
        expect(shape(build(tasks, { focusTaskId: 'later1' }))).toEqual([
            ['main', ['later', 'later1'], ['soon', 'soon2', 'soon1'], ['-', 'general']],
        ])
        expect(shape(build(tasks, { focusTaskId: 'soon1' }))[0][1]).toEqual(['soon', 'soon1', 'soon2'])
        expect(shape(build(tasks, { focusTaskId: 'general' }))[0][1]).toEqual(['-', 'general'])
    })

    it('leaves the tasks of an unknown goal, or without loaded goals, to the general ones', () => {
        expect(shape(build([task('a'), task('b', { parentGoalId: 'gone' })]))).toEqual([['main', ['-', 'a', 'b']]])
        expect(shape(build(tasks, { goalData: { goalsById: null } }))[0]).toHaveLength(2)
        expect(shape(build(tasks, { goalData: null }))[0]).toHaveLength(2)
    })

    it('follows the main tasks with mentions, suggestions, workflow and meetings by the clock', () => {
        const at = time => ({ calendarData: { start: { dateTime: `2026-12-28T${time}:00Z` } } })
        const sections = build([
            task('late', at('15:00')),
            task('early', at('09:00')),
            task('review', { userIds: ['u2', 'u1'], stepHistory: [-1, 's1'] }),
            task('idea', { suggestedBy: 'u2', parentGoalId: 'soon' }),
            task('mention', { genericData: {} }),
            task('own'),
        ])
        expect(shape(sections)).toEqual([
            ['main', ['-', 'own']],
            ['mention', ['-', 'mention']],
            ['suggested', ['soon', 'idea']],
            ['workflow', ['-', 'review']],
            ['calendar', ['-', 'early', 'late']],
        ])
    })
})

describe('the window of the preview', () => {
    const project = (projectId, ids) => ({
        projectId,
        sections: buildProjectSections({ projectId, tasks: ids.map(id => task(id)), userId: 'u1', goalData: null }),
    })
    const shown = projects =>
        projects.flatMap(p => p.sections.flatMap(s => s.goals.flatMap(g => g.tasks.map(t => `${p.projectId}:${t.id}`))))
    const list = [project('p1', ['a', 'b', 'c']), project('p2', ['d', 'e', 'f', 'g'])]

    it('is the first five tasks without a focus task, across projects', () => {
        expect(shown(slicePreview(list))).toEqual(['p1:a', 'p1:b', 'p1:c', 'p2:d', 'p2:e'])
        expect(shown(slicePreview(list, 'not-listed'))).toHaveLength(5)
    })

    it('is the focus task and the five after it', () => {
        expect(shown(slicePreview(list, 'b'))).toEqual(['p1:b', 'p1:c', 'p2:d', 'p2:e', 'p2:f', 'p2:g'])
    })

    it('starts earlier when fewer than five follow, and drops projects without a shown task', () => {
        expect(shown(slicePreview(list, 'g'))).toEqual(['p1:b', 'p1:c', 'p2:d', 'p2:e', 'p2:f', 'p2:g'])
        const long = [project('p1', ['a']), project('p2', ['b', 'c', 'd', 'e', 'f', 'g'])]
        expect(slicePreview(long, 'g').map(p => p.projectId)).toEqual(['p2'])
        expect(slicePreview([])).toEqual([])
    })

    it('keeps "General tasks" headed when the goals of its section are outside the window', () => {
        const sections = build([
            task('g1', { parentGoalId: 'soon' }),
            ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => task(id)),
        ])
        const [{ sections: shownSections }] = slicePreview([{ projectId: 'p1', sections }], 'f')
        expect(shownSections[0].hasGoals).toBe(true)
        expect(shownSections[0].goals).toHaveLength(1)
        expect(slicePreview(list)[0].sections[0].hasGoals).toBe(false)
    })
})

describe('the projects the preview needs', () => {
    const tasks = count => Array.from({ length: count }, (_, i) => task(`t${count}-${i}`))

    it('stops once the window is full and skips empty projects', () => {
        const { needed, complete } = pickPreviewProjects([
            { projectId: 'p1', tasks: tasks(2) },
            { projectId: 'p2', tasks: [] },
            { projectId: 'p3', tasks: tasks(4) },
            { projectId: 'p4', tasks: null },
        ])
        expect(needed.map(p => p.projectId)).toEqual(['p1', 'p3'])
        expect(complete).toBe(true)
    })

    it('waits for a project it still needs', () => {
        expect(
            pickPreviewProjects([
                { projectId: 'p1', tasks: tasks(2) },
                { projectId: 'p2', tasks: null },
            ])
        ).toMatchObject({
            complete: false,
        })
    })

    it('looks further when the focus task is a meeting at the end of its project', () => {
        const meeting = task('meeting', { calendarData: { start: { dateTime: '2026-12-28T09:00:00Z' } } })
        const { needed } = pickPreviewProjects(
            [
                { projectId: 'p1', tasks: [...tasks(8), meeting] },
                { projectId: 'p2', tasks: tasks(9) },
            ],
            'meeting'
        )
        expect(needed.map(p => p.projectId)).toEqual(['p1', 'p2'])
    })
})
