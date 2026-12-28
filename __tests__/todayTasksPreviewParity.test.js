/**
 * The iOS widget lists the tasks of the task pill in assistant mode. The grouping is shared code; the
 * section of a task and the order inside a group exist once in the app and once on the server
 * (functions cannot import app code). This drives both with the same tasks.
 */
import { buildProjectSections as buildInApp } from '../components/Anna/todayTasksPreview'

const { buildProjectSections: buildOnServer } = require('../functions/IosWidget/todayTaskList')

// A fixed sequence, so that a failure can be repeated.
const createRandom = seed => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
}

const createTask = (id, random) => {
    const pick = values => values[Math.floor(random() * values.length)]
    const hour = String(Math.floor(random() * 24)).padStart(2, '0')
    return {
        id,
        priority: pick(['none', 'do_later', 'could_do', 'should_do', 'must_do', undefined, 'gone']),
        sortIndex: Math.floor(random() * 20),
        userId: 'u1',
        userIds: pick([['u1'], ['u1'], ['u1'], ['u2', 'u1'], undefined]),
        stepHistory: pick([[-1], [-1, 'step1'], [-1, 'step2']]),
        suggestedBy: pick([null, null, null, 'u2', 'u3']),
        genericData: pick([null, null, null, {}]),
        calendarData: pick([
            null,
            null,
            { start: { dateTime: `2026-12-28T${hour}:00:00Z` } },
            { start: { date: '2026-12-28' } },
            {},
        ]),
        parentGoalId: pick([null, null, 'soon', 'later', 'unknown']),
    }
}

const goal = (id, date) => ({
    id,
    assigneesIds: ['u1'],
    startingMilestoneDate: date,
    completionMilestoneDate: date,
    sortIndexByMilestone: {},
    parentDoneMilestoneIds: [],
    progress: 0,
})
const goalData = {
    openMilestones: [
        { id: 'm1', date: 1000 },
        { id: 'm2', date: 2000 },
    ],
    doneMilestones: [],
    goalsById: { soon: goal('soon', 1000), later: goal('later', 2000) },
}

it('groups and orders any list on the server as the app does', () => {
    const random = createRandom(5866)
    for (let round = 0; round < 200; round++) {
        const tasks = Array.from({ length: 1 + Math.floor(random() * 25) }, (_, index) =>
            createTask(`t${index}`, random)
        )
        const focusTaskId = round % 3 === 0 ? null : tasks[Math.floor(random() * tasks.length)].id
        const input = { projectId: 'p1', tasks, userId: 'u1', focusTaskId, goalData: round % 5 === 0 ? null : goalData }

        expect(buildOnServer(input)).toEqual(buildInApp(input))
    }
})
