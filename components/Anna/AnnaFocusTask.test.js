import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { pickDifferentFocusTask, pickNewFocusTask, updateFocusedTask } from '../../utils/backends/Tasks/tasksFirestore'
import AnnaFocusTask, { FAST_TICK_MS, HOVER_CLOSE_MS, HOVER_OPEN_MS, LAND_WAIT_TICKS, MIN_TICKS } from './AnnaFocusTask'
import { resetFocusRerollSession } from './annaFocusReroll'

jest.mock('react-redux', () => ({ useSelector: jest.fn(), useDispatch: jest.fn() }))
jest.mock('../../redux/actions', () => ({
    showFloatPopup: () => ({ type: 'show float popup' }),
    hideFloatPopup: () => ({ type: 'hide float popup' }),
}))
// The preview's own list is covered by AnnaTasksPreview.test.js and todayTasksPreview.test.js.
jest.mock('./todayTasksPreview', () => ({}))
let mockProjects = []
jest.mock('./useTodayTasksPreview', () => () => ({ loading: false, projects: mockProjects }))
jest.mock('../UIComponents/ModalShell/AppPopover', () => ({ children, content, isOpen, onClickOutside }) => (
    <>
        {children}
        {isOpen && <div data-popover="">{content}</div>}
        {isOpen && <button data-outside="" onClick={onClickOutside} />}
    </>
))
jest.mock('../../utils/backends/Tasks/tasksFirestore', () => ({
    pickNewFocusTask: jest.fn(),
    pickDifferentFocusTask: jest.fn(),
    updateFocusedTask: jest.fn(() => Promise.resolve()),
}))
jest.mock('../Icon', () => ({ name }) => <i data-icon={name} />)

let container
let root
const onOpen = jest.fn()
const onShowAll = jest.fn()
const dispatch = jest.fn()
const render = state => {
    useSelector.mockImplementation(selector =>
        selector({
            loggedUser: {
                uid: 'u1',
                defaultProjectId: 'home',
                inFocusTaskId: '',
                inFocusTaskProjectId: '',
                ...state.loggedUser,
            },
            loggedUserProjects: state.projects ?? [{ id: 'first' }],
            loggedUserProjectsMap: state.projectsMap ?? {},
            taskInFocus: state.taskInFocus ?? null,
            sidebarNumbers: state.sidebarNumbers,
        })
    )
    act(() => root.render(<AnnaFocusTask amount={state.amount ?? 3} onOpen={onOpen} onShowAll={onShowAll} />))
}
const pill = () => container.querySelector('button.anna-focus-pill')
const preview = () => container.querySelector('[data-testid="anna-tasks-preview"]')
// React derives pointerenter/pointerleave from over/out; jsdom has no PointerEvent.
const pointer = (type, target, pointerType = 'mouse') =>
    act(() => {
        const event = new MouseEvent(type, { bubbles: true, relatedTarget: document.body })
        Object.defineProperty(event, 'pointerType', { value: pointerType })
        target.dispatchEvent(event)
    })
const wait = ms => act(() => jest.advanceTimersByTime(ms))
const openPreview = () => {
    if (preview()) return
    pointer('pointerover', pill())
    wait(HOVER_OPEN_MS)
}
// The pick button and the "different task" button are in the preview.
const button = () => container.querySelector('button.anna-tasks-preview-pick')
const reroll = () => container.querySelector('button.anna-tasks-preview-swap')
const celebration = () => container.querySelector('button.anna-focus-empty-inbox')
// The pill while it shows a focus task.
const focusPill = () => (!rolling() && pill()?.querySelector('[data-icon="crosshair"]') ? pill() : null)
const notice = () => container.querySelector('.anna-tasks-preview-notice, .anna-focus-notice')
const rolling = () => container.querySelector('.anna-focus-rolling')
const reelText = () => container.querySelector('.anna-focus-reel-item')?.textContent
// The roll is driven by chained timeouts, each set after the previous tick has rendered.
const advance = ms => {
    for (let elapsed = 0; elapsed < ms; elapsed += 10) act(() => jest.advanceTimersByTime(10))
}
const rollUntilDone = () => {
    for (let elapsed = 0; elapsed < 10000 && rolling(); elapsed += 10) act(() => jest.advanceTimersByTime(10))
    expect(rolling()).toBeNull()
}

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    jest.clearAllMocks()
    mockProjects = []
    useDispatch.mockReturnValue(dispatch)
    jest.useFakeTimers()
    resetFocusRerollSession()
    window.matchMedia = jest.fn(() => ({ matches: false }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    jest.useRealTimers()
    delete window.matchMedia
})

describe('the focus task in the assistant header', () => {
    const FOCUSED = {
        loggedUser: { inFocusTaskId: 't1', inFocusTaskProjectId: 'p1' },
        taskInFocus: { id: 't1', name: 'Call **Ben** about the offer', done: false },
        projectsMap: { p1: { id: 'p1', name: 'JTL Software - Project Juno', color: '#ff7a00' } },
        amount: 12,
    }

    it('is one pill: focus icon, tag of the project, plain name, today’s open tasks, chevron', () => {
        render(FOCUSED)
        expect(container.querySelectorAll('button')).toHaveLength(1)
        expect([...pill().querySelector('.anna-focus-task').children].map(c => c.className || c.dataset.icon)).toEqual([
            'crosshair',
            'anna-focus-task-project',
            'anna-focus-task-name',
        ])
        const tag = pill().querySelector('.anna-focus-task-project')
        expect(tag.textContent).toBe('JTL Software - Project Juno')
        expect(tag.querySelector('.anna-project-dot').style.background).toBe('rgb(255, 122, 0)')
        expect(pill().querySelector('.anna-focus-task-name').textContent).toBe('Call Ben about the offer')
        expect(pill().querySelector('.anna-tasks-today-count').textContent).toBe('12')
        expect(pill().querySelector('[data-icon="chevron-down"]')).toBeTruthy()
        expect(pill().getAttribute('aria-label')).toBe(
            'Focus task in JTL Software - Project Juno: Call Ben about the offer – 12 open tasks today. Open task list'
        )
    })

    it('shows no tag while the project is not known yet', () => {
        render({ ...FOCUSED, projectsMap: {} })
        expect(container.querySelector('.anna-focus-task-project')).toBeNull()
        expect(pill().getAttribute('aria-label')).toBe(
            'Focus task: Call Ben about the offer – 12 open tasks today. Open task list'
        )
    })

    it('unfolds the preview under the mouse, which blocks the shortcuts, and closes it on a click outside or Escape', () => {
        render(FOCUSED)
        expect(pill().getAttribute('aria-expanded')).toBe('false')
        openPreview()
        expect(preview()).toBeTruthy()
        expect(pill().getAttribute('aria-expanded')).toBe('true')
        expect(dispatch).toHaveBeenLastCalledWith({ type: 'show float popup' })
        expect(onOpen).not.toHaveBeenCalled()

        act(() => container.querySelector('[data-outside]').click())
        expect(preview()).toBeNull()
        expect(dispatch).toHaveBeenLastCalledWith({ type: 'hide float popup' })

        openPreview()
        act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
        expect(preview()).toBeNull()

        // Gone with the header: the shortcuts must work again.
        openPreview()
        dispatch.mockClear()
        render({ ...FOCUSED, amount: 11 })
        expect(dispatch).not.toHaveBeenCalled()
        act(() => root.render(null))
        expect(dispatch).toHaveBeenLastCalledWith({ type: 'hide float popup' })
    })

    it.each([
        ['another focus task', FOCUSED],
        ['none', {}],
    ])('opens a task tapped in the preview and leaves the focus task alone (AT-3440; before: %s)', (_name, state) => {
        const chosen = { id: 't2', name: 'Send the offer', done: false }
        const goals = [{ key: 'general', goal: null, tasks: [chosen] }]
        mockProjects = [{ projectId: 'p2', sections: [{ key: 'main', type: 'main', hasGoals: false, goals }] }]
        render(state)
        openPreview()
        const link = [...preview().querySelectorAll('a')].find(a => a.textContent === 'Send the offer')
        const click = init =>
            act(() => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })))
        // A new tab changes nothing here.
        click({ metaKey: true })
        expect(onOpen).not.toHaveBeenCalled()
        click()
        for (const write of [updateFocusedTask, pickNewFocusTask, pickDifferentFocusTask])
            expect(write).not.toHaveBeenCalled()
        expect(onOpen.mock.calls).toEqual([[{ taskId: 't2', projectId: 'p2' }]])
        expect(preview()).toBeNull()
    })

    // AT-3403: on touch there is no preview, so the pill itself has to lead to the task it shows.
    it.each(['mouse', 'touch'])('leads straight to its focus task in the list on a %s press', pointerType => {
        render(FOCUSED)
        pointer('pointerover', pill(), pointerType)
        act(() => pill().click())
        expect(onOpen.mock.calls).toEqual([[{ taskId: 't1', projectId: 'p1' }]])
        expect(onShowAll).not.toHaveBeenCalled()
        // It already is the focus task.
        expect(updateFocusedTask).not.toHaveBeenCalled()
        wait(1000)
        expect(preview()).toBeNull()
    })

    it('never opens the preview for a finger, and closes it when the pill is clicked', () => {
        render(FOCUSED)
        pointer('pointerover', pill(), 'touch')
        wait(1000)
        expect(preview()).toBeNull()

        openPreview()
        act(() => pill().click())
        expect(onOpen).toHaveBeenCalledTimes(1)
        expect(preview()).toBeNull()
    })

    it.each([
        ['there is no focus task', {}],
        ['the focus task is not loaded yet', { ...FOCUSED, taskInFocus: null }],
        ['the focus task is done', { ...FOCUSED, taskInFocus: { ...FOCUSED.taskInFocus, done: true } }],
    ])('opens the task list alone while %s', (_name, state) => {
        render(state)
        act(() => pill().click())
        expect(onShowAll).toHaveBeenCalledTimes(1)
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('opens the task list alone while another focus task is searched', async () => {
        pickDifferentFocusTask.mockReturnValue(new Promise(() => {}))
        render(FOCUSED)
        openPreview()
        await act(async () => reroll().click())
        expect(rolling()).toBeTruthy()
        act(() => pill().click())
        expect(onShowAll).toHaveBeenCalledTimes(1)
        expect(onOpen).not.toHaveBeenCalled()
    })

    it('ignores a mouse that only passes, and stays open on the way into the preview', () => {
        render(FOCUSED)
        pointer('pointerover', pill())
        wait(HOVER_OPEN_MS - 20)
        pointer('pointerout', pill())
        wait(1000)
        expect(preview()).toBeNull()

        openPreview()
        pointer('pointerout', pill())
        wait(HOVER_CLOSE_MS - 20)
        pointer('pointerover', preview())
        wait(1000)
        expect(preview()).toBeTruthy()

        pointer('pointerout', preview())
        wait(HOVER_CLOSE_MS)
        expect(preview()).toBeNull()
    })

    it('opens from the keyboard with the arrow down, takes the focus and gives it back on Escape', () => {
        render(FOCUSED)
        pill().focus()
        act(() => pill().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
        wait(50)
        expect(preview().contains(document.activeElement)).toBe(true)
        act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
        expect(preview()).toBeNull()
        expect(document.activeElement).toBe(pill())
    })

    it('hands a task of the preview, or the whole list, to the shell and closes the preview', () => {
        render(FOCUSED)
        openPreview()
        const link = preview().querySelector('a')
        act(() => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })))
        expect(onOpen).toHaveBeenCalledWith({ taskId: 't1', projectId: 'p1' })
        expect(preview()).toBeNull()
        // It already is the focus task.
        expect(updateFocusedTask).not.toHaveBeenCalled()

        openPreview()
        act(() => preview().querySelector('[data-testid="anna-tasks-show-all"]').click())
        expect(onShowAll).toHaveBeenCalledTimes(1)
        expect(preview()).toBeNull()
    })

    it('says "Tasks today" and offers to pick one when there is no focus task, a stale one, or a done one', () => {
        render({})
        expect(pill().querySelector('.anna-focus-task-name').textContent).toBe('Tasks today')
        expect(pill().getAttribute('aria-label')).toBe('3 open tasks today. Open task list')
        openPreview()
        expect(button().textContent).toBe('Get a focus task')
        expect(reroll()).toBeNull()
        render({
            loggedUser: { inFocusTaskId: 't2', inFocusTaskProjectId: 'p1' },
            taskInFocus: { id: 't1', name: 'Old focus' },
        })
        expect(button()).toBeTruthy()
        render({
            loggedUser: { inFocusTaskId: 't1', inFocusTaskProjectId: 'p1' },
            taskInFocus: { id: 't1', name: 'Finished', done: true },
        })
        expect(button()).toBeTruthy()
        render(FOCUSED)
        expect(button()).toBeNull()
        expect(reroll()).toBeTruthy()
    })

    it('picks a focus task like completing one does, starting in the default project, rolling meanwhile', async () => {
        let finish
        pickNewFocusTask.mockReturnValue(new Promise(resolve => (finish = resolve)))
        render({})
        openPreview()
        await act(async () => button().click())
        expect(pickNewFocusTask).toHaveBeenCalledWith('home', 'u1', { onCandidates: expect.any(Function) })
        // AT-3067: the search shows as a rolling pill, announced once to screen readers.
        expect(button().disabled).toBe(true)
        expect(rolling().getAttribute('aria-busy')).toBe('true')
        expect(container.querySelector('.anna-focus > [role="status"]').textContent).toBe('Finding a focus task…')
        // No candidates known yet: the reel says what it is doing.
        expect(reelText()).toBe('Finding a focus task…')

        // Candidate names roll through the pill like a slot machine.
        act(() =>
            pickNewFocusTask.mock.calls[0][2].onCandidates([
                { id: 'a', name: 'Call **Ben**' },
                { id: 'b', name: 'Pay invoice' },
            ])
        )
        const seen = new Set()
        for (let i = 0; i < 6; i++) {
            advance(FAST_TICK_MS)
            seen.add(reelText())
        }
        expect([...seen].sort()).toEqual(['Call Ben', 'Pay invoice'])

        await act(async () => finish(true))
        // It keeps rolling until the picked task is there, then lands on it.
        expect(rolling()).toBeTruthy()
        render({
            loggedUser: { inFocusTaskId: 'b', inFocusTaskProjectId: 'home' },
            taskInFocus: { id: 'b', name: 'Pay invoice', done: false },
        })
        rollUntilDone()
        expect(focusPill().textContent).toContain('Pay invoice')
        expect(container.querySelector('.anna-focus-pill').className).toContain('anna-focus-landed')
        advance(800)
        expect(container.querySelector('.anna-focus-pill').className).not.toContain('anna-focus-landed')
    })

    // AT-3085: the roll was too fast to read and the waiting text sat above the pill's middle.
    it('rolls at a readable pace for about as long as before', () => {
        expect(FAST_TICK_MS).toBeGreaterThanOrEqual(120)
        // At least about a second of rolling, at most about three more seconds waiting for the task.
        expect(FAST_TICK_MS * MIN_TICKS).toBeGreaterThanOrEqual(1000)
        expect(FAST_TICK_MS * MIN_TICKS).toBeLessThan(1500)
        expect(FAST_TICK_MS * LAND_WAIT_TICKS).toBeLessThan(3500)
    })

    it('keeps the waiting text in place instead of sliding it in again on every tick', async () => {
        pickNewFocusTask.mockReturnValue(new Promise(() => {}))
        render({})
        openPreview()
        await act(async () => button().click())
        const item = container.querySelector('.anna-focus-reel-item')
        expect(item.textContent).toBe('Finding a focus task…')
        for (let i = 0; i < 5; i++) advance(FAST_TICK_MS)
        // The same element: its slide-in animation is not restarted, so it stays centred.
        expect(container.querySelector('.anna-focus-reel-item')).toBe(item)

        // Names slide in, one per tick, once candidates are known.
        act(() =>
            pickNewFocusTask.mock.calls[0][2].onCandidates([
                { id: 'a', name: 'Call Ben' },
                { id: 'b', name: 'Pay invoice' },
            ])
        )
        advance(FAST_TICK_MS)
        const first = container.querySelector('.anna-focus-reel-item')
        advance(FAST_TICK_MS)
        expect(container.querySelector('.anna-focus-reel-item')).not.toBe(first)
    })

    it('says so when no open task is left for today, and when the pick fails', async () => {
        pickNewFocusTask.mockResolvedValueOnce(false)
        render({})
        openPreview()
        await act(async () => button().click())
        rollUntilDone()
        expect(notice().textContent).toBe('No open task for today')

        pickNewFocusTask.mockRejectedValueOnce(new Error('offline'))
        await act(async () => button().click())
        rollUntilDone()
        expect(notice().textContent).toBe('The focus task could not be picked. Please try again.')
    })
})

// AT-3067: a button beside the focus task in the preview swaps it for a different one.
describe('a different focus task from the assistant header', () => {
    const FOCUSED = {
        loggedUser: { inFocusTaskId: 't1', inFocusTaskProjectId: 'p1' },
        taskInFocus: { id: 't1', name: 'Call Ben', done: false },
        projectsMap: { p1: { id: 'p1', name: 'Privat', color: '#4c8bf5' } },
    }
    const focusOn = (id, name) => ({
        ...FOCUSED,
        loggedUser: { inFocusTaskId: id, inFocusTaskProjectId: 'p1' },
        taskInFocus: { id, name, done: false },
    })

    beforeEach(() => {
        render(FOCUSED)
        openPreview()
    })

    it('is its own labelled button, outside the task link', () => {
        expect(reroll().getAttribute('aria-label')).toBe('Show a different focus task')
        expect(reroll().getAttribute('title')).toBe('Show a different focus task')
        expect(reroll().getAttribute('type')).toBe('button')
        expect(reroll().closest('a')).toBeNull()
        expect(reroll().querySelector('[data-icon="refresh-cw"]')).toBeTruthy()
    })

    it('rolls, ignores more clicks meanwhile, lands on the new task and skips the old one next time', async () => {
        let finish
        pickDifferentFocusTask.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
        render(FOCUSED)
        await act(async () => reroll().click())

        expect(pickDifferentFocusTask).toHaveBeenCalledTimes(1)
        expect(pickDifferentFocusTask).toHaveBeenCalledWith('u1', {
            taskId: 't1',
            projectId: 'p1',
            skippedTaskIds: [],
            onCandidates: expect.any(Function),
        })
        // The pill rolls; the button stays in place, but does not work.
        expect(rolling()).toBeTruthy()
        expect(reroll().disabled).toBe(true)
        // The current task is in the reel from the start.
        expect(reelText()).toBe('Call Ben')
        await act(async () => reroll().click())
        expect(pickDifferentFocusTask).toHaveBeenCalledTimes(1)

        await act(async () => finish('picked'))
        render(focusOn('t2', 'Write offer'))
        rollUntilDone()
        expect(focusPill().textContent).toContain('Write offer')
        expect(notice()).toBeNull()
        advance(800)

        // The next click skips Call Ben as well.
        pickDifferentFocusTask.mockResolvedValueOnce('picked')
        await act(async () => reroll().click())
        expect(pickDifferentFocusTask).toHaveBeenLastCalledWith('u1', {
            taskId: 't2',
            projectId: 'p1',
            skippedTaskIds: ['t1'],
            onCandidates: expect.any(Function),
        })
    })

    it('keeps rolling at least a moment, even when the pick answers at once', async () => {
        pickDifferentFocusTask.mockResolvedValueOnce('picked')
        render(FOCUSED)
        await act(async () => reroll().click())
        render(focusOn('t2', 'Write offer'))
        advance(500)
        expect(rolling()).toBeTruthy()
        rollUntilDone()
        expect(focusPill().textContent).toContain('Write offer')
    })

    it('tells the user when it starts over after every task for today was shown', async () => {
        pickDifferentFocusTask.mockResolvedValueOnce('picked')
        render(FOCUSED)
        await act(async () => reroll().click())
        render(focusOn('t2', 'Write offer'))
        rollUntilDone()
        advance(800)

        // t1 is skipped; nothing else is left, so it starts over and lands on t1 again.
        pickDifferentFocusTask.mockResolvedValueOnce('none').mockResolvedValueOnce('picked')
        await act(async () => reroll().click())
        render(FOCUSED)
        rollUntilDone()
        expect(pickDifferentFocusTask.mock.calls.slice(1).map(([, options]) => options.skippedTaskIds)).toEqual([
            ['t1'],
            [],
        ])
        expect(focusPill().textContent).toContain('Call Ben')
        expect(notice().getAttribute('role')).toBe('status')
        // Said once: in the open preview, not under the pill as well.
        expect(container.querySelector('.anna-focus-notice')).toBeNull()
        expect(notice().textContent).toBe('You have seen every task for today – starting over')
        advance(4100)
        expect(notice()).toBeNull()
    })

    it('keeps the current task when there is no other one', async () => {
        pickDifferentFocusTask.mockResolvedValueOnce('none')
        render(FOCUSED)
        await act(async () => reroll().click())
        rollUntilDone()
        expect(focusPill().textContent).toContain('Call Ben')
        expect(notice().textContent).toBe('No other open task for today')
        expect(reroll().disabled).toBe(false)

        // With the preview closed meanwhile, the reason is under the pill.
        pickDifferentFocusTask.mockResolvedValue('none')
        await act(async () => reroll().click())
        act(() => container.querySelector('[data-outside]').click())
        rollUntilDone()
        expect(container.querySelector('.anna-focus-notice').textContent).toBe('No other open task for today')
    })

    it('explains offline and other failures, keeping the current task', async () => {
        pickDifferentFocusTask.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'offline' }))
        render(FOCUSED)
        await act(async () => reroll().click())
        rollUntilDone()
        expect(focusPill().textContent).toContain('Call Ben')
        expect(notice().textContent).toBe('You are offline. Reconnect to get a different focus task.')

        pickDifferentFocusTask.mockRejectedValueOnce(new Error('permission-denied'))
        await act(async () => reroll().click())
        rollUntilDone()
        expect(notice().textContent).toBe('The focus task could not be picked. Please try again.')
    })

    it('says nothing when a focus the user set by hand took over', async () => {
        pickDifferentFocusTask.mockResolvedValueOnce('superseded')
        render(FOCUSED)
        await act(async () => reroll().click())
        render(focusOn('t9', 'Chosen by hand'))
        rollUntilDone()
        expect(focusPill().textContent).toContain('Chosen by hand')
        expect(notice()).toBeNull()
    })

    it('does not roll names under reduced motion', async () => {
        window.matchMedia = jest.fn(query => ({ matches: query.includes('reduce') }))
        pickDifferentFocusTask.mockReturnValueOnce(new Promise(() => {}))
        render(FOCUSED)
        await act(async () => reroll().click())
        act(() => pickDifferentFocusTask.mock.calls[0][1].onCandidates([{ id: 't2', name: 'Write offer' }]))
        for (let i = 0; i < 4; i++) {
            advance(FAST_TICK_MS)
            expect(reelText()).toBe('Finding a focus task…')
        }
    })
})

// AT-3057: with nothing left for today the header celebrates instead of offering the pick.
describe('the empty inbox in the assistant header', () => {
    // Loaded counts (no `loading` key) with an entry for every project of the user.
    const EMPTY = { first: {}, second: { u1: 0, someoneElse: 4 } }
    const PROJECTS = [{ id: 'first' }, { id: 'second' }]

    it('keeps the pill while a task is due today (non-empty inbox)', () => {
        render({ projects: PROJECTS, sidebarNumbers: { first: { u1: 2 }, second: {} } })
        expect(pill().textContent).toContain('Tasks today')
        expect(celebration()).toBeNull()
    })

    it('celebrates instead of offering the pick when today is genuinely empty', () => {
        render({ projects: PROJECTS, sidebarNumbers: EMPTY })
        expect(pill()).toBeNull()
        expect(focusPill()).toBeNull()
        expect(celebration().querySelector('[role="status"]').textContent).toBe('Empty inbox for today – well done!')
        expect(celebration().getAttribute('title')).toBe(
            'Congrats - you have reached empty inbox across all your projects.'
        )
        expect(celebration().querySelector('[data-icon="check-circle"]')).toBeTruthy()
        // No "0", no preview: a click opens the task list.
        expect(container.querySelector('.anna-tasks-today-count')).toBeNull()
        act(() => celebration().click())
        expect(onShowAll).toHaveBeenCalledTimes(1)
        expect(preview()).toBeNull()
    })

    it('closes an open preview for good when the inbox empties', () => {
        render({ projects: PROJECTS, sidebarNumbers: { first: { u1: 1 }, second: {} } })
        openPreview()
        render({ projects: PROJECTS, sidebarNumbers: EMPTY })
        expect(preview()).toBeNull()
        render({ projects: PROJECTS, sidebarNumbers: { first: { u1: 1 }, second: {} } })
        expect(pill()).toBeTruthy()
        expect(preview()).toBeNull()
    })

    it('never mistakes loading or incomplete counts for an empty inbox', () => {
        // The initial store, a project still loading, a torn-down count, no count at all.
        for (const sidebarNumbers of [
            { loading: true },
            { ...EMPTY, loading: true },
            { loading: false },
            undefined,
            // The counts still describe an older, smaller project list.
            { first: {} },
        ]) {
            render({ projects: PROJECTS, sidebarNumbers })
            expect(celebration()).toBeNull()
            expect(pill().textContent).toContain('Tasks today')
        }
        // No projects loaded yet either.
        render({ projects: [], sidebarNumbers: {} })
        expect(celebration()).toBeNull()
        expect(pill()).toBeTruthy()
    })

    it('does not celebrate while the focus task is set but not loaded yet', () => {
        render({
            projects: PROJECTS,
            sidebarNumbers: EMPTY,
            loggedUser: { inFocusTaskId: 't1', inFocusTaskProjectId: 'first' },
        })
        expect(celebration()).toBeNull()
        expect(pill()).toBeTruthy()
    })

    it('keeps showing an open focus task even when the today count is zero', () => {
        render({
            projects: PROJECTS,
            sidebarNumbers: EMPTY,
            loggedUser: { inFocusTaskId: 't1', inFocusTaskProjectId: 'first' },
            taskInFocus: { id: 't1', name: 'Call Ben', done: false },
        })
        expect(focusPill()).toBeTruthy()
        expect(celebration()).toBeNull()
    })

    it('follows the transitions: loading → empty → a task appears → focused → done → empty', () => {
        render({ projects: PROJECTS, sidebarNumbers: { loading: true } })
        expect(pill()).toBeTruthy()

        render({ projects: PROJECTS, sidebarNumbers: EMPTY })
        expect(celebration()).toBeTruthy()
        expect(pill()).toBeNull()

        // A task due today arrives: the normal pick is back at once.
        render({ projects: PROJECTS, sidebarNumbers: { ...EMPTY, second: { u1: 1 } } })
        expect(celebration()).toBeNull()
        expect(pill().textContent).toContain('Tasks today')

        // It is picked: the focus task shows as before.
        render({
            projects: PROJECTS,
            sidebarNumbers: { ...EMPTY, second: { u1: 1 } },
            loggedUser: { inFocusTaskId: 't9', inFocusTaskProjectId: 'second' },
            taskInFocus: { id: 't9', name: 'Last one', done: false },
        })
        expect(focusPill().textContent).toContain('Last one')
        expect(celebration()).toBeNull()

        // Completed, and it was the last one for today: celebrate, even before the focus is cleared.
        render({
            projects: PROJECTS,
            sidebarNumbers: EMPTY,
            loggedUser: { inFocusTaskId: 't9', inFocusTaskProjectId: 'second' },
            taskInFocus: { id: 't9', name: 'Last one', done: true },
        })
        expect(focusPill()).toBeNull()
        expect(celebration()).toBeTruthy()

        render({ projects: PROJECTS, sidebarNumbers: EMPTY })
        expect(celebration()).toBeTruthy()
    })
})
