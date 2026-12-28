import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import AnnaTasksPreview from './AnnaTasksPreview'

let mockPreview
jest.mock('./useTodayTasksPreview', () => () => mockPreview)
jest.mock('./todayTasksPreview', () => ({
    SECTION_MAIN: 'main',
    SECTION_MENTION: 'mention',
    SECTION_SUGGESTED: 'suggested',
    SECTION_WORKFLOW: 'workflow',
    SECTION_CALENDAR: 'calendar',
}))
jest.mock('react-redux', () => ({
    useSelector: selector =>
        selector({
            loggedUserProjectsMap: { p1: { name: 'Work', color: '#ff7a00' }, p2: { name: 'Private' } },
            dateFormat: undefined,
        }),
}))
jest.mock('../Icon', () => ({ name }) => <i data-icon={name} />)

let container
let root
const props = { amount: 9, focused: null, focusProjectId: null, searching: false, notice: '' }
const handlers = { onOpenTask: jest.fn(), onShowAll: jest.fn(), onSwap: jest.fn(), onPick: jest.fn() }
const render = extra => act(() => root.render(<AnnaTasksPreview {...props} {...handlers} {...extra} />))
const lines = () =>
    [...container.querySelectorAll('h3, h4, .anna-tasks-preview-section, li')].map(
        node => `${node.tagName.toLowerCase()} ${node.textContent}`
    )

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    jest.clearAllMocks()
    mockPreview = {
        loading: false,
        projects: [
            {
                projectId: 'p1',
                sections: [
                    {
                        type: 'main',
                        key: 'main',
                        hasGoals: true,
                        goals: [
                            {
                                key: 'g1',
                                goal: { id: 'g1', name: 'Launch' },
                                tasks: [{ id: 't1', name: 'Write **offer**' }],
                            },
                            { key: '-', goal: null, tasks: [{ id: 't2', name: 'Call Ben' }] },
                        ],
                    },
                    {
                        type: 'suggested',
                        key: 's',
                        hasGoals: false,
                        goals: [{ key: '-', goal: null, tasks: [{ id: 't3', name: 'Idea' }] }],
                    },
                ],
            },
            {
                projectId: 'p2',
                sections: [
                    {
                        type: 'main',
                        key: 'main',
                        hasGoals: false,
                        goals: [{ key: '-', goal: null, tasks: [{ id: 't4', name: 'Groceries' }] }],
                    },
                ],
            },
        ],
    }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
})

describe('the preview of today’s tasks', () => {
    it('heads projects, goals and other sections; general tasks only beside goals', () => {
        render()
        expect(lines()).toEqual([
            'h3 Work',
            'h4 Launch',
            'li Write offer',
            'h4 General tasks',
            'li Call Ben',
            'div Suggested',
            'li Idea',
            'h3 Private',
            'li Groceries',
        ])
        expect(container.querySelector('[data-testid="anna-tasks-show-all"]').textContent).toBe('Show all 9 tasks')
    })

    it('marks the focus task and offers a different one only there', () => {
        render({ focused: { id: 't2', name: 'Call Ben' }, focusProjectId: 'p1' })
        const marked = container.querySelectorAll('li[aria-current="true"]')
        expect(marked).toHaveLength(1)
        expect(marked[0].textContent).toBe('Call Ben')
        expect(container.querySelectorAll('.anna-tasks-preview-swap')).toHaveLength(1)
        // Every other task has a checkbox in the same place, so no row starts with a gap.
        expect([...container.querySelectorAll('li a > span:first-child i')].map(icon => icon.dataset.icon)).toEqual([
            'square',
            'crosshair',
            'square',
            'square',
        ])
        act(() => marked[0].querySelector('button').click())
        expect(handlers.onSwap).toHaveBeenCalledTimes(1)
        expect(container.querySelector('.anna-tasks-preview-pick')).toBeNull()
    })

    it('puts a focus task that is not in today’s list first', () => {
        render({ focused: { id: 'f', name: 'Next week' }, focusProjectId: 'p2' })
        expect(lines().slice(0, 3)).toEqual(['h3 Private', 'li Next week', 'h3 Work'])
    })

    it('opens a task in the list; a modified click keeps the browser’s new tab', () => {
        render()
        const link = container.querySelector('a')
        expect(link.getAttribute('href')).toBe('/projects/p1/tasks/t1/properties')
        // AnnaShell's link interception would open it on the screen beside the chat instead.
        expect(link.hasAttribute('data-anna-open-in-app')).toBe(true)
        const click = init => {
            const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
            act(() => link.dispatchEvent(event))
            return event
        }
        expect(click().defaultPrevented).toBe(true)
        expect(handlers.onOpenTask).toHaveBeenCalledWith(
            { taskId: 't1', projectId: 'p1' },
            expect.objectContaining({ id: 't1' })
        )
        handlers.onOpenTask.mockClear()
        expect(click({ metaKey: true }).defaultPrevented).toBe(false)
        expect(handlers.onOpenTask).not.toHaveBeenCalled()
    })

    it('shows the time of a meeting, the loading state and an empty day', () => {
        mockPreview.projects = [
            {
                projectId: 'p2',
                sections: [
                    {
                        type: 'calendar',
                        key: 'c',
                        hasGoals: false,
                        goals: [
                            {
                                key: '-',
                                goal: null,
                                tasks: [
                                    {
                                        id: 'm',
                                        name: 'Standup',
                                        calendarData: { start: { dateTime: '2026-12-28T09:30:00Z' } },
                                    },
                                    { id: 'd', name: 'Holiday', calendarData: { start: { date: '2026-12-28' } } },
                                ],
                            },
                        ],
                    },
                ],
            },
        ]
        render()
        expect(lines()).toEqual(['h3 Private', 'div Calendar', 'li 09:30Standup', 'li Holiday'])
        mockPreview = { loading: true, projects: [] }
        render()
        expect(container.querySelector('[aria-busy="true"]').textContent).toBe('Loading...')
        mockPreview = { loading: false, projects: [] }
        render({ amount: 0 })
        expect(container.querySelector('.anna-tasks-preview-empty').textContent).toBe('No open task for today')
        expect(container.querySelector('[data-testid="anna-tasks-show-all"]').textContent).toBe('Open task list')
    })
})
