import moment from 'moment'

import {
    DESTINATION_SOMEDAY,
    MILESTONE_AT_RISK_WORKDAYS,
    MILESTONE_KIND_DATED,
    MILESTONE_KIND_PERIOD,
    MILESTONE_NONE,
    MILESTONE_OVERDUE,
    MILESTONE_OVERDUE_GRACE_DAYS,
    MILESTONE_STALE,
    MILESTONE_UNKNOWN,
    MILESTONE_UPCOMING,
    MUST_COUNT,
    RULE_FOCUS,
    RULE_MILESTONE_AT_RISK,
    RULE_RANKED,
    RULE_WORKED_ON_YESTERDAY,
    RULE_YOUR_MUST,
    buildMustRequest,
    buildMustView,
    buildPlanCandidates,
    compareByFit,
    countGoalWork,
    countWorkdaysLeft,
    getDefaultDestinationKey,
    getDestinationDate,
    getGoalWorkDay,
    isMilestoneImminent,
    proposeMust,
    togglePriority,
    clearPriorities,
    isEmptiedByUser,
    keepConfirmedMust,
    resolveTaskMilestone,
    toDestinationKey,
} from './dailyPlanModel'

// Monday 23 Nov 2026, 9:00 local time.
const NOW = new Date(2026, 10, 23, 9, 0).getTime()
const END_OF_DAY = new Date(2026, 10, 23, 23, 59, 59, 999).getTime()
// Milestones are stored at noon of their day (like the real goalsMilestones documents).
const dayAt = (month, day) => new Date(2026, month, day, 12, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

let sortIndex = 1000
const task = (id, fields = {}) => ({
    id,
    name: id,
    dueDate: NOW - DAY,
    priority: 'none',
    timesPostponed: 0,
    estimations: { [-1]: 30 },
    sortIndex: sortIndex--,
    ...fields,
})

const build = (openTasksMap, extra = {}) =>
    buildPlanCandidates({
        openTasksMap,
        projectOrder: ['product', 'client', 'private'],
        userId: 'u1',
        endOfDay: END_OF_DAY,
        nowMs: NOW,
        ...extra,
    })

// A goal as mapGoalData returns it: completionMilestoneDate is the milestone it is due at.
const goal = (id, completionMilestoneDate, fields = {}) => ({
    id,
    startingMilestoneDate: completionMilestoneDate,
    completionMilestoneDate,
    scheduleMode: 'fixed',
    progress: 'DYNAMIC_PERCENT',
    dynamicProgress: 0,
    ...fields,
})

describe('candidates', () => {
    it('takes open top-level tasks due today or earlier from every project; meetings are left out', () => {
        const { candidates, projectIds } = build({
            client: { c1: task('c1') },
            product: {
                due: task('due'),
                future: task('future', { dueDate: END_OF_DAY + 1 }),
                someday: task('someday', { dueDate: Number.MAX_SAFE_INTEGER }),
                done: task('done', { done: true }),
                sub: task('sub', { parentId: 'due' }),
                meeting: task('meeting', { calendarData: { start: {}, end: {} } }),
                observed: task('observed', {
                    isObservedTask: true,
                    dueDate: END_OF_DAY + DAY,
                    dueDateByObserversIds: { u1: NOW },
                }),
            },
        })
        expect(candidates.map(candidate => candidate.key).sort()).toEqual([
            'client:c1',
            'product:due',
            'product:observed',
        ])
        expect(projectIds).toEqual(['product', 'client'])
    })

    it('reads the stored estimate; a goal link alone gives no flag or protection', () => {
        const { candidates } = build({
            product: {
                unknown: task('unknown', { estimations: {} }),
                zero: task('zero', { estimations: { [-1]: 0 } }),
                old: task('old', { parentGoalId: 'g1', timesPostponed: 3 }),
                plain: task('plain'),
            },
        })
        const byId = Object.fromEntries(candidates.map(candidate => [candidate.taskId, candidate]))
        expect(byId.unknown).toMatchObject({ storedEstimate: 0 })
        expect(byId.zero.storedEstimate).toBe(0)
        expect(byId.old).not.toHaveProperty('protected')
        expect(byId.old).toMatchObject({ goalLinked: true, goalKey: 'product:g1' })
        // No goal data handed in for the project: the milestone is unknown, never invented.
        expect(byId.old.milestone).toEqual({ status: MILESTONE_UNKNOWN })
        expect(byId.plain.milestone).toEqual({ status: MILESTONE_NONE })
    })

    it('lists and ranks the projects in the given (sidebar) order', () => {
        const { candidates, projectIds } = build(
            { product: { p: task('p') }, client: { c: task('c') } },
            { projectOrder: ['client', 'product'] }
        )
        expect(projectIds).toEqual(['client', 'product'])
        const byId = Object.fromEntries(candidates.map(candidate => [candidate.taskId, candidate]))
        expect(byId.c.projectRank).toBe(0)
        expect(byId.p.projectRank).toBe(1)
    })
})

describe('destinations', () => {
    it('continues from where the task was last moved, not from how often; never proposes Someday', () => {
        const key = fields => getDefaultDestinationKey(task('x', fields))
        // Moved to tomorrow / by 7 days last time, 22 postpones or not.
        expect(key({ timesPostponed: 22, postponeStep: 0 })).toBe('3d')
        expect(key({ timesPostponed: 22, postponeStep: 2 })).toBe('1m')
        expect([0, 1, 2, 3, 4, 5, 6].map(postponeStep => key({ postponeStep }))).toEqual([
            '3d',
            '1w',
            '1m',
            '3m',
            '6m',
            '1y',
            '1y',
        ])
        // Last moved before the step was recorded: the count says nothing about the distance.
        expect([0, 1, 6, 30].map(timesPostponed => key({ timesPostponed }))).toEqual(['3d', '1w', '1w', '1w'])
        expect(key({ isObservedTask: true, timesPostponed: 8, postponeStep: 4 })).toBe('3d')
    })

    it('turns a date from the postpone popup into a destination', () => {
        const startOfDay = days => moment(NOW).add(days, 'days').startOf('day').valueOf()
        // The rows of the popup carry the time, its calendar midnight.
        expect([NOW + DAY, startOfDay(1)].map(date => toDestinationKey(date, NOW))).toEqual(['1d', '1d'])
        expect(toDestinationKey(startOfDay(7), NOW)).toBe('1w')
        expect(toDestinationKey(Number.MAX_SAFE_INTEGER, NOW)).toBe(DESTINATION_SOMEDAY)
        const picked = toDestinationKey(startOfDay(12), NOW)
        expect(picked).toBe(moment(NOW).add(12, 'days').format('YYYY-MM-DD'))
        expect(getDestinationDate(picked, NOW)).toBe(moment(NOW).add(12, 'days').valueOf())
        // Today or earlier is no postpone.
        expect([NOW, startOfDay(0), startOfDay(-3)].map(date => toDestinationKey(date, NOW))).toEqual([
            null,
            null,
            null,
        ])
    })

    it('resolves dates', () => {
        expect(getDestinationDate('1w', NOW)).toBe(NOW + 7 * DAY)
        expect(getDestinationDate(DESTINATION_SOMEDAY, NOW)).toBe(Number.MAX_SAFE_INTEGER)
    })
})

describe('milestones from the real goal data', () => {
    const WED = dayAt(10, 25)
    const resolve = (goalsById, { goalId = 'g', openMilestones } = {}) =>
        resolveTaskMilestone({ goalId, goalsById, openMilestones, nowMs: NOW })

    it('uses the goal’s completion milestone: dated (fixed) or period (dynamic), with workdays left', () => {
        expect(MILESTONE_AT_RISK_WORKDAYS).toBe(3)
        expect(MILESTONE_OVERDUE_GRACE_DAYS).toBe(14)
        expect(resolve({ g: goal('g', WED) })).toEqual({
            status: MILESTONE_UPCOMING,
            kind: MILESTONE_KIND_DATED,
            date: WED,
            overdueDays: 0,
            workdaysLeft: 3, // Mon (today), Tue, Wed
        })
        // "1 Nov – 30 Nov" monthly milestone: Mon 23 … Mon 30 = 6 workdays (the weekend does not count).
        expect(resolve({ g: goal('g', dayAt(10, 30), { scheduleMode: 'dynamic' }) })).toMatchObject({
            status: MILESTONE_UPCOMING,
            kind: MILESTONE_KIND_PERIOD,
            workdaysLeft: 6,
        })
    })

    it('missing or neutral data never invents a deadline', () => {
        expect(resolve({ g: goal('g', WED) }, { goalId: null })).toEqual({ status: MILESTONE_NONE })
        expect(resolve(undefined)).toEqual({ status: MILESTONE_UNKNOWN }) // goals of the project not loaded
        expect(resolve({ other: goal('other', WED) })).toEqual({ status: MILESTONE_UNKNOWN }) // goal not readable
        expect(resolve({ g: goal('g', Number.MAX_SAFE_INTEGER) })).toEqual({ status: MILESTONE_NONE }) // Backlog
        expect(resolve({ g: goal('g', WED, { progress: 100 }) })).toEqual({ status: MILESTONE_NONE })
        expect(resolve({ g: goal('g', WED, { dynamicProgress: 100 }) })).toEqual({ status: MILESTONE_NONE })
        // Open milestones loaded and none on that date: the milestone was closed.
        expect(resolve({ g: goal('g', WED) }, { openMilestones: [{ date: dayAt(10, 30) }] })).toEqual({
            status: MILESTONE_NONE,
        })
        expect(resolve({ g: goal('g', WED) }, { openMilestones: [{ date: WED }] }).status).toBe(MILESTONE_UPCOMING)
    })

    it('up to 14 days overdue counts as due today; older open milestones are stale and neutral', () => {
        expect(resolve({ g: goal('g', dayAt(10, 18)) })).toMatchObject({
            status: MILESTONE_OVERDUE,
            overdueDays: 5,
            workdaysLeft: 1,
        })
        expect(resolve({ g: goal('g', dayAt(10, 9)) }).status).toBe(MILESTONE_OVERDUE) // 14 days
        expect(resolve({ g: goal('g', dayAt(10, 8)) }).status).toBe(MILESTONE_STALE) // 15 days
    })

    it('counts workdays Mon–Fri, today always included', () => {
        expect(countWorkdaysLeft(dayAt(10, 23), NOW)).toBe(1)
        expect(countWorkdaysLeft(dayAt(10, 28), NOW)).toBe(5) // Saturday: through Friday
        expect(countWorkdaysLeft(dayAt(10, 30), new Date(2026, 10, 27, 9).getTime())).toBe(2) // Fri → Mon
    })

    it('only a dated milestone at most 3 workdays away (or overdue ≤ 14 days) is imminent', () => {
        const dated = { kind: MILESTONE_KIND_DATED, status: MILESTONE_UPCOMING }
        expect(isMilestoneImminent({ ...dated, workdaysLeft: 3 })).toBe(true)
        expect(isMilestoneImminent({ ...dated, workdaysLeft: 4 })).toBe(false)
        expect(isMilestoneImminent({ ...dated, status: MILESTONE_OVERDUE, workdaysLeft: 1 })).toBe(true)
        expect(isMilestoneImminent({ ...dated, status: MILESTONE_STALE })).toBe(false)
        expect(isMilestoneImminent({ kind: MILESTONE_KIND_PERIOD, status: MILESTONE_UPCOMING, workdaysLeft: 1 })).toBe(
            false
        )
        expect(isMilestoneImminent({ status: MILESTONE_UNKNOWN })).toBe(false)
    })

    it('inside a project: nearer milestone first, then more goal work per workday; Should still leads', () => {
        const dynamic = { scheduleMode: 'dynamic' }
        const { candidates } = build(
            {
                product: {
                    plain: task('plain'),
                    far: task('far', { parentGoalId: 'gFar' }),
                    near: task('near', { parentGoalId: 'gNear' }),
                    small: task('small', { parentGoalId: 'gSmall' }),
                    big1: task('big1', { parentGoalId: 'gBig' }),
                    big2: task('big2', { parentGoalId: 'gBig' }),
                    should: task('should', { priority: 'should_do' }),
                },
            },
            {
                goalsByProject: {
                    product: {
                        gFar: goal('gFar', dayAt(11, 31), dynamic),
                        gNear: goal('gNear', dayAt(10, 27), dynamic),
                        gSmall: goal('gSmall', dayAt(10, 30), dynamic),
                        gBig: goal('gBig', dayAt(10, 30), dynamic),
                    },
                },
            }
        )
        const order = [...candidates].sort(compareByFit).map(candidate => candidate.taskId)
        expect(order).toEqual(['should', 'near', 'big1', 'big2', 'small', 'far', 'plain'])
        expect(candidates.find(candidate => candidate.taskId === 'big1').goalEffortMinutes).toBe(60)
    })
})

describe('proposeMust', () => {
    const propose = (openTasksMap, { held, goalWork, ...extra } = {}) =>
        Object.fromEntries(proposeMust(build(openTasksMap, extra).candidates, new Set(held), goalWork))

    it('fills up to 3, project order first, then your priority', () => {
        expect(
            propose({
                product: { p1: task('p1'), should: task('should', { priority: 'should_do' }) },
                client: { c1: task('c1'), c2: task('c2', { priority: 'could_do' }) },
                private: { x: task('x', { priority: 'should_do' }) },
            })
        ).toEqual({ 'product:should': RULE_RANKED, 'product:p1': RULE_RANKED, 'client:c2': RULE_RANKED })
        expect(MUST_COUNT).toBe(3)
    })

    it('keeps all of your own Must tasks and the focus task, even more than 3, and adds nothing then', () => {
        const must = id => task(id, { priority: 'must_do' })
        expect(
            propose(
                {
                    product: { a: must('a'), b: must('b'), c: must('c'), other: task('other') },
                    client: { f: task('f') },
                },
                { focusTaskId: 'f', focusProjectId: 'client' }
            )
        ).toEqual({
            'product:a': RULE_YOUR_MUST,
            'product:b': RULE_YOUR_MUST,
            'product:c': RULE_YOUR_MUST,
            'client:f': RULE_FOCUS,
        })
    })

    it('a milestone at risk goes before the project order, the nearer one first; a remote one does not', () => {
        const openTasksMap = {
            product: { p1: task('p1'), p2: task('p2'), p3: task('p3') },
            client: { far: task('far', { parentGoalId: 'gFar' }), wed: task('wed', { parentGoalId: 'gWed' }) },
            private: { mon: task('mon', { parentGoalId: 'gMon' }) },
        }
        const goalsByProject = {
            client: { gFar: goal('gFar', dayAt(11, 31)), gWed: goal('gWed', dayAt(10, 25)) },
            private: { gMon: goal('gMon', dayAt(10, 23)) },
        }
        const proposal = propose(openTasksMap, { goalsByProject })
        expect(Object.entries(proposal)).toEqual([
            ['private:mon', RULE_MILESTONE_AT_RISK],
            ['client:wed', RULE_MILESTONE_AT_RISK],
            ['product:p1', RULE_RANKED],
        ])
    })

    describe('goals worked on yesterday (AT-3152)', () => {
        const inGoal = (id, parentGoalId, fields) => task(id, { parentGoalId, ...fields })
        const openTasksMap = {
            product: { p1: task('p1'), p2: task('p2'), p3: task('p3') },
            private: {
                once: inGoal('once', 'g1'),
                often: inGoal('often', 'g2'),
                often2: inGoal('often2', 'g2'),
                idle: inGoal('idle', 'g3'),
            },
        }
        const goalWork = { 'private:g1': 1, 'private:g2': 4 }

        it('take at most 2 places, the goal with the most finished tasks first', () => {
            expect(Object.entries(propose(openTasksMap, { goalWork }))).toEqual([
                ['private:often', RULE_WORKED_ON_YESTERDAY],
                ['private:often2', RULE_WORKED_ON_YESTERDAY],
                ['product:p1', RULE_RANKED],
            ])
        })

        it('a held or Do later task leaves its place to the next one', () => {
            const later = { ...openTasksMap.private, often2: inGoal('often2', 'g2', { priority: 'do_later' }) }
            const proposal = propose({ ...openTasksMap, private: later }, { goalWork, held: ['private:often'] })
            expect(proposal).toEqual({
                'private:once': RULE_WORKED_ON_YESTERDAY,
                'product:p1': RULE_RANKED,
                'product:p2': RULE_RANKED,
            })
        })

        it('come after a milestone at risk, which keeps its own reason', () => {
            const goalsByProject = { private: { g2: goal('g2', dayAt(10, 23)) } }
            expect(propose(openTasksMap, { goalWork, goalsByProject })).toEqual({
                'private:often': RULE_MILESTONE_AT_RISK,
                'private:often2': RULE_MILESTONE_AT_RISK,
                'private:once': RULE_WORKED_ON_YESTERDAY,
            })
        })

        it('nothing known about yesterday: the project order as before', () => {
            const before = propose(openTasksMap)
            expect(Object.keys(before)).toEqual(['product:p1', 'product:p2', 'product:p3'])
            expect(propose(openTasksMap, { goalWork: {} })).toEqual(before)
        })

        it('counts own work only: no meetings, emails, recurring tasks, subtasks or tasks without a goal', () => {
            const done = fields => ({ projectId: 'private', parentGoalId: 'g1', recurrence: 'never', ...fields })
            expect(
                countGoalWork([
                    done(),
                    done({ recurrence: undefined }),
                    done({ projectId: 'product' }),
                    done({ calendarData: {} }),
                    done({ gmailData: {} }),
                    done({ recurrence: 'daily' }),
                    done({ recurrence: { type: 'weekly' } }),
                    done({ parentId: 'x' }),
                    done({ parentGoalId: null }),
                ])
            ).toEqual({ 'private:g1': 2, 'product:g1': 1 })
        })

        it('yesterday is the day before, on a Monday the Friday', () => {
            const dayFor = (month, day) =>
                getGoalWorkDay(new Date(2026, month, day, 9, 0).getTime()).format('YYYY-MM-DD')
            expect(dayFor(10, 23)).toBe('2026-11-20') // Monday
            expect(dayFor(10, 24)).toBe('2026-11-23')
            expect(dayFor(10, 22)).toBe('2026-11-21') // Sunday
        })
    })

    it('never proposes Do later, observed or held tasks', () => {
        const observed = { isObservedTask: true, dueDateByObserversIds: { u1: NOW }, priority: 'must_do' }
        expect(
            propose(
                {
                    product: {
                        later: task('later', { priority: 'do_later' }),
                        observed: task('observed', observed),
                        held: task('held'),
                        ok: task('ok'),
                    },
                },
                { held: ['product:held'], focusTaskId: 'observed' }
            )
        ).toEqual({ 'product:ok': RULE_RANKED })
    })

    it('the less postponed task comes first; being overdue longer changes nothing', () => {
        const often = Object.fromEntries(['a', 'b', 'c'].map(id => [id, task(id, { timesPostponed: 5 })]))
        const fresh = Object.fromEntries(['d', 'e', 'f'].map(id => [id, task(id, { dueDate: NOW - 60 * DAY })]))
        expect(Object.keys(propose({ product: { ...often, ...fresh } }))).toEqual([
            'product:d',
            'product:e',
            'product:f',
        ])
    })
})

describe('the Must list', () => {
    const openTasksMap = {
        client: { c1: task('c1', { name: 'c1' }) },
        product: {
            should: task('should', { priority: 'should_do' }),
            must: task('must', { priority: 'must_do' }),
            later: task('later', { priority: 'do_later' }),
            plain: task('plain'),
            observed: task('observed', { isObservedTask: true, dueDateByObserversIds: { u1: NOW } }),
        },
    }
    const { candidates, projectIds } = build(openTasksMap)
    const proposal = proposeMust(candidates)
    const keysOf = view => view.projects.map(project => project.rows.map(row => row.key))

    it('lists everything that is open, per project in sidebar order, inside one by priority as the task list', () => {
        const view = buildMustView(candidates, projectIds, proposal)
        expect(view.projects.map(({ projectId, mustCount }) => [projectId, mustCount])).toEqual([
            ['product', 3],
            ['client', 0],
        ])
        expect(keysOf(view)[0].slice(0, 3)).toEqual(['product:must', 'product:should', 'product:later'])
        expect(view.rows).toHaveLength(6)
        expect(view.mustCount).toBe(3)
    })

    describe('grouped by goal as in the task list', () => {
        const near = { id: 'm1', date: dayAt(10, 30), done: false }
        const far = { id: 'm2', date: dayAt(11, 31), done: false }
        const boardGoal = (id, milestone, fields) => ({
            ...goal(id, milestone.date),
            extendedName: `Goal ${id}`,
            startingMilestoneDate: milestone.date,
            progress: 40,
            assigneesIds: ['u1'],
            parentDoneMilestoneIds: [],
            sortIndexByMilestone: { [milestone.id]: 1 },
            ...fields,
        })
        const goalsByProject = {
            product: {
                gFar: boardGoal('gFar', far),
                gNear: boardGoal('gNear', near, { progress: 'DYNAMIC_PERCENT', dynamicProgress: 25 }),
                gOther: boardGoal('gOther', near, { assigneesIds: ['someone'] }),
            },
        }
        const tasks = {
            product: {
                general: task('general', { priority: 'must_do' }),
                far1: task('far1', { parentGoalId: 'gFar' }),
                other: task('other', { parentGoalId: 'gOther' }),
                near1: task('near1', { parentGoalId: 'gNear', sortIndex: 1 }),
                near2: task('near2', { parentGoalId: 'gNear', sortIndex: 2 }),
                near3: task('near3', { parentGoalId: 'gNear', sortIndex: 0, priority: 'should_do' }),
                hidden: task('hidden', { parentGoalId: 'noAccess' }),
            },
        }
        const milestones = {
            openMilestonesByProject: { product: [near, far] },
            doneMilestonesByProject: { product: [] },
        }
        const goalsOf = extra => {
            const day = build(tasks, { goalsByProject, ...milestones, ...extra })
            const [project] = buildMustView(day.candidates, day.projectIds, new Map()).projects
            expect(project.goals.flatMap(({ rows }) => rows)).toEqual(project.rows)
            return project.goals.map(({ goal: line, rows }) => [
                line && `${line.name} ${line.progress}%`,
                rows.map(row => row.candidate.taskId),
            ])
        }

        it('goals by milestone, your own first, general tasks last; priority, then list order inside', () => {
            expect(goalsOf()).toEqual([
                ['Goal gNear 25%', ['near3', 'near2', 'near1']],
                ['Goal gFar 40%', ['far1']],
                ['Goal gOther 40%', ['other']],
                [null, ['general', 'hidden']],
            ])
        })

        it('the group of the focus task comes first, and the focus task leads it', () => {
            const focus = goalsOf({ focusTaskId: 'hidden', focusProjectId: 'product' })
            expect(focus.map(([name]) => name)).toEqual([null, 'Goal gNear 25%', 'Goal gFar 40%', 'Goal gOther 40%'])
            expect(focus[0][1]).toEqual(['hidden', 'general'])
        })

        it('without loaded milestones everything is a general task, as in the list', () => {
            expect(goalsOf({ doneMilestonesByProject: {} }).map(([name]) => name)).toEqual([null])
        })
    })

    it('a tap changes the count but never moves a row', () => {
        const before = keysOf(buildMustView(candidates, projectIds, proposal))
        const view = buildMustView(candidates, projectIds, proposal, {
            'product:must': 'none',
            'client:c1': 'must_do',
        })
        expect(keysOf(view)).toEqual(before)
        expect(view.projects.map(project => project.mustCount)).toEqual([2, 1])
    })

    it('sends what is a Must and what is not, with Anna’s own proposal; observed tasks stay out', () => {
        const view = buildMustView(candidates, projectIds, proposal, {
            'product:must': 'none',
            'client:c1': 'must_do',
        })
        const byKey = Object.fromEntries(
            buildMustRequest(view).map(({ projectId, taskId, isObservedTask, ...rest }) => [taskId, rest])
        )
        expect(byKey).toEqual({
            must: { decision: 'keep', proposedTier: 'must', proposedRule: RULE_YOUR_MUST },
            should: {
                decision: 'plan',
                priority: 'must_do',
                estimateMinutes: 30,
                proposedTier: 'must',
                proposedRule: RULE_RANKED,
            },
            plain: {
                decision: 'plan',
                priority: 'must_do',
                estimateMinutes: 30,
                proposedTier: 'must',
                proposedRule: RULE_RANKED,
            },
            c1: { decision: 'plan', priority: 'must_do', estimateMinutes: 30, proposedTier: 'later' },
            later: { decision: 'keep', proposedTier: 'later' },
        })
    })

    it('Should: a stored one is shown, set and taken away like the Must; one priority per task', () => {
        const day = build({
            product: {
                s1: task('s1', { priority: 'should_do', sortIndex: 1 }),
                s2: task('s2', { priority: 'should_do', sortIndex: 2 }),
                watched: task('watched', {
                    isObservedTask: true,
                    dueDateByObserversIds: { u1: NOW },
                    priority: 'should_do',
                }),
                x: task('x'),
            },
        })
        const proposed = new Map([['product:s1', RULE_RANKED]])
        const viewOf = overrides => buildMustView(day.candidates, day.projectIds, proposed, overrides)
        const rowOf = (view, id) => view.rows.find(row => row.key === `product:${id}`)
        const initial = viewOf()
        expect(initial).toMatchObject({ mustCount: 1, shouldCount: 1 })
        expect(rowOf(initial, 'watched').priority).toBe('none')

        // Anna's Must taken away gives the stored Should back; a second tap takes that away too.
        expect(togglePriority(rowOf(initial, 's1'), 'must_do')).toBe('should_do')
        expect(togglePriority(rowOf(initial, 's2'), 'should_do')).toBe('none')
        expect(togglePriority(rowOf(initial, 's2'), 'must_do')).toBe('must_do')
        expect(togglePriority(rowOf(initial, 'x'), 'should_do')).toBe('should_do')

        const sent = buildMustRequest(viewOf({ 'product:s2': 'none', 'product:x': 'should_do' }))
        const byId = Object.fromEntries(sent.map(item => [item.taskId, [item.decision, item.priority]]))
        // Only a Should that was taken away says so: the server leaves a plain `keep` alone.
        expect(byId).toEqual({ s1: ['plan', 'must_do'], s2: ['keep', 'none'], x: ['plan', 'should_do'] })
    })

    it('taking all away covers every row, so a later proposal cannot fill the list again (AT-3359)', () => {
        const { candidates, projectIds } = build({
            product: {
                m: task('m', { priority: 'must_do' }),
                could: task('could', { priority: 'could_do' }),
                x: task('x'),
                o: task('o', { priority: 'must_do', isObservedTask: true, dueDateByObserversIds: { u1: NOW } }),
            },
        })
        const all = ['m', 'could', 'x'].map(id => `product:${id}`)
        const before = buildMustView(candidates, projectIds, new Map([['product:m', 'yourMust']]))
        expect(isEmptiedByUser(before)).toBe(false)
        const overrides = clearPriorities(before, {})
        expect(Object.keys(overrides).sort()).toEqual([...all].sort())
        const after = buildMustView(candidates, projectIds, new Map(all.map(key => [key, 'ranked'])), overrides)
        expect([after.mustCount, after.shouldCount, isEmptiedByUser(after)]).toEqual([0, 0, true])
        // Never anything there: not the user's doing, so a later proposal may still come.
        const plain = candidates.filter(candidate => candidate.taskId === 'x')
        expect(isEmptiedByUser(buildMustView(plain, projectIds, new Map()))).toBe(false)
    })

    it('a confirmed choice stands: only the stored Must tasks, no focus task, nobody else’s (AT-3359)', () => {
        const { candidates } = build(
            {
                product: {
                    m: task('m', { priority: 'must_do' }),
                    s: task('s', { priority: 'should_do' }),
                    focus: task('focus'),
                    o: task('o', { priority: 'must_do', isObservedTask: true, dueDateByObserversIds: { u1: NOW } }),
                },
            },
            { focusTaskId: 'focus' }
        )
        expect([...keepConfirmedMust(candidates)]).toEqual([['product:m', 'yourMust']])
    })

    it('a very long list never loses a task whose priority changes', () => {
        const many = Object.fromEntries(Array.from({ length: 600 }, (_, index) => [`t${index}`, task(`t${index}`)]))
        const long = build({ product: many, private: { last: task('last', { priority: 'must_do' }) } })
        const view = buildMustView(long.candidates, long.projectIds, proposeMust(long.candidates), {
            'private:last': 'none',
        })
        const sent = buildMustRequest(view)
        expect(sent.length).toBeLessThan(500) // MAX_PLAN_TASKS on the server
        expect(sent.find(item => item.taskId === 'last')).toMatchObject({ decision: 'keep' })
        expect(sent.filter(item => item.decision === 'plan')).toHaveLength(2)
    })
})
