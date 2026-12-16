import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider, useSelector } from 'react-redux'

import TaskFiltersLine from '../../components/TaskListView/PriorityFilters/TaskFiltersLine'
import {
    filterOpenTasksSectionsByPriority,
    filterOpenTasksSectionsByType,
} from '../../components/TaskListView/PriorityFilters/taskPriorityFilterHelper'
import store from './store'

// Synthetic data only. Each "day" is what the board shows for the displayed day: one date section
// laid out like utils/backends/openTasks.js builds it (main = 3, workflow = 6, calendar = 10).
// AT-3301: email ("message") tasks are rows of the main list, carry `gmailData` (Email badge, shown
// as ✉ here) and are priority-sorted together with the other main tasks; there is no Messages section. ?mobile for the phone width; ?allProjects renders the "All projects" view (no
// projectId, two projects, the filter line counting across both — as in the real app).
const params = new URLSearchParams(window.location.search)
const mobile = params.has('mobile')
const allProjects = params.has('allProjects')
const PROJECTS = allProjects
    ? [
          { id: 'product', name: 'Alldone Product' },
          { id: 'team', name: 'Alldone Team' },
      ]
    : [{ id: 'product', name: 'Alldone Product' }]
const instanceKey = projectId => `${projectId}user-1`

const task = (id, name, priority = 'none', minutes = 30, projectId = 'product') => ({
    id,
    name,
    priority,
    projectId,
    stepHistory: [-1],
    estimations: { [-1]: minutes },
})
const PRIORITY_RANK = { none: 0, do_later: 1, could_do: 2, should_do: 3, must_do: 4 }
const asEmail = t => ({ ...t, gmailData: { messageId: `msg-${t.id}` }, userIds: ['user-1'] })
// Like openTasks.js: email tasks join the main list's goal groups, which are sorted by priority
// (stable, so equal priorities keep their order).
const mergeMessagesIntoMain = (main, messages) => {
    const merged = main.map(([goalId, tasks]) => [goalId, [...tasks]])
    messages.forEach(([goalId, tasks]) => {
        const group = merged.find(([id]) => id === goalId)
        if (group) group[1].push(...tasks.map(asEmail))
        else merged.push([goalId, tasks.map(asEmail)])
    })
    merged.forEach(group => {
        group[1] = group[1]
            .map((t, index) => ({ t, index }))
            .sort((a, b) => PRIORITY_RANK[b.t.priority] - PRIORITY_RANK[a.t.priority] || a.index - b.index)
            .map(({ t }) => t)
    })
    return merged
}
const section = ({ main: plainMain = [], workflow = [], calendar = [], messages = [] }) => {
    const main = mergeMessagesIntoMain(plainMain, messages)
    const s = ['0', 0, 0, main, [], [], workflow, [], [], [], calendar, []]
    let amount = 0
    let estimation = 0
    ;[main, calendar].forEach(groups =>
        groups.forEach(([, tasks]) =>
            tasks.forEach(t => {
                amount++
                estimation += t.estimations[-1]
            })
        )
    )
    workflow.forEach(([, goals]) => goals.forEach(([, tasks]) => tasks.forEach(() => amount++)))
    s[1] = amount
    s[2] = estimation
    return s
}

const DAYS = {
    mixed: {
        label: 'Thu 3 Dec — calendar + messages',
        sections: [
            section({
                main: [
                    [
                        '0',
                        [
                            task('t1', 'Review MR for AT-3207', 'must_do', 45),
                            task('t2', 'Write release notes', 'should_do', 30),
                            task('t3', 'Pricing page copy', 'none', 60),
                        ],
                    ],
                ],
                workflow: [['user-2', [['0', [task('w1', 'Approve Juno roadmap draft', 'could_do', 15)]]]]],
                calendar: [
                    [
                        '0',
                        [
                            task('c1', '10:00 Weekly product sync', 'none', 60),
                            task('c2', '11:30 1:1 Karla', 'must_do', 30),
                            task('c3', '15:00 Follow-up Erik', 'none', 45),
                        ],
                    ],
                ],
                messages: [
                    [
                        '0',
                        [
                            task('m1', 'Re: Board opportunity — reply to John', 'should_do', 15),
                            task('m2', 'Telekom: contract confirmation', 'none', 5),
                        ],
                    ],
                ],
            }),
        ],
    },
    messagesOnly: {
        label: 'Fri 4 Dec — messages only',
        sections: [
            section({
                main: [
                    [
                        '0',
                        [task('f1', 'Prepare DPE feedback call', 'must_do', 30), task('f2', 'Tax documents', 'none')],
                    ],
                ],
                messages: [['0', [task('fm1', 'Kita: forms for January', 'should_do', 10)]]],
            }),
        ],
    },
    // AT-3208 follow-up: a day without regular tasks — only meetings and mails.
    noRegular: {
        label: 'Mon 7 Dec — calendar + messages, no regular tasks',
        sections: [
            section({
                calendar: [['0', [task('rc1', '09:00 Juno planning', 'must_do', 60)]]],
                messages: [['0', [task('rm1', 'Re: Hy Consulting offer', 'should_do', 10)]]],
            }),
        ],
    },
    calendarOnly: {
        label: 'Sat 5 Dec — calendar only, no priorities',
        sections: [
            section({
                main: [['0', [task('s1', 'Buy present for Sabine', 'none', 30)]]],
                calendar: [['0', [task('sc1', '16:00 Birthday Sabine', 'none', 120)]]],
            }),
        ],
    },
    neither: {
        label: 'Sun 6 Dec — neither type',
        sections: [
            section({
                main: [
                    [
                        '0',
                        [
                            task('n1', 'Plan Christmas Garden trip', 'should_do', 20),
                            task('n2', 'Weekly review', 'none', 30),
                        ],
                    ],
                ],
            }),
        ],
    },
}

// Second project for the "All projects" view (synthetic, projectId 'team').
const TEAM_DAYS = {
    mixed: [
        section({
            main: [['0', [task('tt1', 'Meeting-cost counter prototype', 'must_do', 60, 'team')]]],
            calendar: [['0', [task('tc1', '14:00 Roadmap sync', 'none', 30, 'team')]]],
        }),
    ],
    messagesOnly: [section({ messages: [['0', [task('tm1', 'Re: Scoreboard numbers', 'none', 10, 'team')]]] })],
    noRegular: [],
    calendarOnly: [],
    neither: [section({ main: [['0', [task('tn1', 'Growth scoreboard update', 'none', 20, 'team')]]] })],
}

const showDay = key => {
    window.__day = key
    const openTasksStore = { [instanceKey('product')]: DAYS[key].sections }
    if (allProjects) openTasksStore[instanceKey('team')] = TEAM_DAYS[key]
    store.dispatch({ type: 'harness/merge', state: { openTasksStore } })
}
window.__showDay = showDay
window.__store = store
store.dispatch({
    type: 'harness/merge',
    state: {
        smallScreenNavigation: mobile,
        ...(allProjects
            ? { selectedProjectIndex: -1, loggedUser: { uid: 'user-1', projectIds: PROJECTS.map(p => p.id) } }
            : {}),
    },
})
showDay(params.get('day') || 'mixed')

const SECTION_VIEW = [
    { index: 3, title: 'Tasks', grouped: false },
    { index: 6, title: 'Workflow', grouped: true },
    { index: 10, title: '📅 Calendar', grouped: false },
]
const PRIORITY_DOT = { must_do: '#e03131', should_do: '#f08c00', could_do: '#1c7ed6', do_later: '#868e96' }

// Same chain as utils/backends/openTasks.js#filterOpTasks: type → priority (→ VM), AND across groups.
const useFilteredSections = projectId => {
    const sections = useSelector(state => state.openTasksStore[instanceKey(projectId)] || [])
    const types = useSelector(state => state.taskTypeFilters)
    const priorities = useSelector(state => state.taskPriorityFilters)
    let filtered = sections
    if (types.length > 0) filtered = filterOpenTasksSectionsByType(filtered, types)
    if (priorities.length > 0) filtered = filterOpenTasksSectionsByPriority(filtered, priorities, {})
    return filtered
}

const TaskRows = () => (
    <div data-testid="task-list">
        {PROJECTS.map(project => (
            <ProjectRows key={project.id} project={project} />
        ))}
    </div>
)

// Like OpenTasksByProject: in "All projects" a project without matching rows is hidden while a filter
// is active (the selected-project view keeps its today section).
const ProjectRows = ({ project }) => {
    const filtered = useFilteredSections(project.id)
    const dayKey = useSelector(() => window.__day)
    if (allProjects && filtered.length === 0) return null
    return (
        <div data-testid={`project-${project.id}`}>
            {allProjects && <div style={styles.projectTitle}>{project.name}</div>}
            {filtered.map(day => (
                <div key={day[0]}>
                    <div data-testid="day-header" style={styles.dayHeader}>
                        {DAYS[window.__day].label} · <span data-testid="day-amount">{day[1]}</span> tasks
                    </div>
                    {SECTION_VIEW.map(({ index, title, grouped }) => {
                        const tasks = grouped
                            ? (day[index] || []).flatMap(([, goals]) => goals.flatMap(([, ts]) => ts))
                            : (day[index] || []).flatMap(([, ts]) => ts)
                        if (tasks.length === 0) return null
                        return (
                            <div key={index} data-testid={`list-section-${index}`} style={styles.section}>
                                <div style={styles.sectionTitle}>{title}</div>
                                {tasks.map(t => (
                                    <div key={t.id} data-testid={`row-${t.id}`} style={styles.row}>
                                        <span
                                            style={{ ...styles.dot, background: PRIORITY_DOT[t.priority] || '#dee2e6' }}
                                        />
                                        {t.gmailData && (
                                            <span data-testid={`email-badge-${t.id}`} style={styles.emailBadge}>
                                                ✉ Email
                                            </span>
                                        )}
                                        {t.name}
                                    </div>
                                ))}
                            </div>
                        )
                    })}
                </div>
            ))}
            {filtered.length === 0 && <div data-testid="no-rows">No tasks match</div>}
            <span hidden>{dayKey}</span>
        </div>
    )
}

const styles = {
    projectTitle: { font: '500 16px Roboto-Medium', color: '#04142f', marginTop: 12 },
    dayHeader: { font: '500 14px Roboto-Medium', color: '#04142f', margin: '8px 0 4px' },
    section: { marginTop: 8 },
    sectionTitle: { font: '12px Roboto-Regular', color: '#8a94a6', margin: '4px 0' },
    row: {
        display: 'flex',
        alignItems: 'center',
        font: '14px Roboto-Regular',
        color: '#04142f',
        padding: '7px 0',
        borderBottom: '1px solid #f1f3f4',
    },
    dot: { width: 10, height: 10, borderRadius: 5, marginRight: 10, flex: 'none' },
    emailBadge: {
        font: '11px Roboto-Regular',
        color: '#5b6b84',
        background: '#eef1f6',
        borderRadius: 4,
        padding: '1px 5px',
        marginRight: 8,
        flex: 'none',
    },
}

const DaySwitch = () => {
    const [day, setDay] = React.useState(window.__day)
    return (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            {Object.keys(DAYS).map(key => (
                <button
                    key={key}
                    data-testid={`day-${key}`}
                    onClick={() => {
                        showDay(key)
                        setDay(key)
                    }}
                    style={{ fontWeight: day === key ? 700 : 400 }}
                >
                    {key}
                </button>
            ))}
        </div>
    )
}

const App = () => (
    <Provider store={store}>
        <div style={{ maxWidth: mobile ? 390 : 1000, padding: 16, boxSizing: 'border-box' }}>
            <DaySwitch />
            <div style={{ font: '500 18px Roboto-Medium', color: '#04142f' }}>
                {allProjects ? 'All projects' : 'Alldone Product'}
            </div>
            <TaskFiltersLine projectId={allProjects ? undefined : 'product'} />
            <TaskRows />
        </div>
    </Provider>
)
createRoot(document.getElementById('root')).render(<App />)
