import React, { useEffect, useRef, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import Icon from '../Icon'
import AppPopover from '../UIComponents/ModalShell/AppPopover'
import useEscapeKey from '../../hooks/useEscapeKey'
import { hideFloatPopup, showFloatPopup } from '../../redux/actions'
import { pickNewFocusTask, updateFocusedTask } from '../../utils/backends/Tasks/tasksFirestore'
import { annaActivityPreview } from './annaActivityText'
import { rerollFocusTask } from './annaFocusReroll'
import AnnaTasksPreview from './AnnaTasksPreview'
import { KEEPS_CHAT_PROPS } from './annaKeepsChat'
import { translate } from '../../i18n/TranslationService'
import { selectTodayInboxState, TODAY_INBOX_EMPTY } from '../../utils/Tasks/todayInboxState'

const NOTICE_MS = 4000

// The preview opens when the mouse rests on the pill, not when it only passes over it, and stays long
// enough after it left to cross the gap between the pill and the preview.
export const HOVER_OPEN_MS = 120
export const HOVER_CLOSE_MS = 250
// A tap also "enters" the pill; only a real pointer that can hover opens the preview.
const canHover = event => event.pointerType !== 'touch'

// AT-3067: the slot-machine roll while a focus task is being searched. It rolls fast for at least
// MIN_TICKS, keeps rolling until the pick has answered and (for a pick) the new task is shown, at
// most LAND_WAIT_TICKS after the answer, then slows down over SLOW_TICKS_MS and lands.
// AT-3085: the names flickered by every 70 ms, too fast to read; they now change every 130 ms with
// about the same overall length (MIN_TICKS ≈ 1 s, LAND_WAIT_TICKS ≈ 3.1 s). The reel item's CSS
// slide-in (anna-focus-reel-fast in anna.css) lasts one tick, so keep the two in step.
export const FAST_TICK_MS = 130
export const MIN_TICKS = 8
export const LAND_WAIT_TICKS = 24
export const SLOW_TICKS_MS = [170, 230, 300, 380]
export const LANDING_MS = 700
const MAX_REEL_NAMES = 30

const prefersReducedMotion = () => {
    try {
        return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    } catch (_) {
        return false
    }
}

const reelName = name => annaActivityPreview(name || '', 80)

/**
 * Assistant mode: the one pill at the left of the top bar (AnnaTopStrip, on phones TopBarMobile). It shows the user's focus task
 * (`loggedUser.inFocusTaskId`, read through InFocusTaskWatcher's `taskInFocus`): the focus icon, a
 * tag of its project (color dot and name, cut off at a maximum width in anna.css), the task's name;
 * then how many tasks are open today (`amount`, the Home badge's number). Without a focus task it says
 * "Tasks today".
 *
 * The mouse over it unfolds the preview (AnnaTasksPreview); a click or tap goes straight to the task list of
 * All projects, at the focus task the pill shows (`onOpen`, AT-3403), else at its top (`onShowAll`). From the
 * keyboard the arrow down opens the preview, Enter the list. In it: the focus task and the next five tasks as the task list shows them, the buttons to
 * pick a focus task or another one, and the way to the whole list (`onShowAll`). A task there calls
 * `onOpen({ taskId, projectId })` and becomes the focus task (`updateFocusedTask`, like the list's focus button): AnnaShell leaves the chat for the app's open task list and scrolls it
 * to the task. Its link's own target is the task, for a modified click (a new tab); AnnaShell's link
 * interception skips it (`data-anna-open-in-app`).
 *
 * AT-3067: "Show a different focus task" swaps the focus task for the next one the pick would choose,
 * skipping every task already passed over in this session and starting over once all of today's tasks
 * have been shown (annaFocusReroll.js). While a pick or a swap searches, the pill rolls through the
 * candidates' names like a slot machine (static text under reduced motion) and lands on the new task.
 * One search at a time; with no alternative, offline or on an error the current task stays and a short
 * notice says why (in the preview while it is open, else under the pill).
 *
 * AT-3057: when nothing is left for today across all projects (Empty Inbox), it celebrates that
 * instead of asking for more work; a click opens the task list. The decision comes from the
 * authoritative today count (`selectTodayInboxState`), never from the missing focus task: while that
 * count is loading or incomplete, or while a focus task id is set but its task is not loaded yet, the
 * header keeps its normal behaviour. As soon as a task is due today again the pill is back.
 */
export default function AnnaFocusTask({ amount = 0, onOpen, onShowAll, getViewport }) {
    const dispatch = useDispatch()
    const userId = useSelector(state => state.loggedUser.uid)
    const focusTaskId = useSelector(state => state.loggedUser.inFocusTaskId)
    const focusProjectId = useSelector(state => state.loggedUser.inFocusTaskProjectId)
    const defaultProjectId = useSelector(state => state.loggedUser.defaultProjectId)
    const firstProjectId = useSelector(state => state.loggedUserProjects?.[0]?.id)
    const task = useSelector(state => state.taskInFocus)
    const project = useSelector(state => (focusProjectId ? state.loggedUserProjectsMap?.[focusProjectId] : null))
    const todayInbox = useSelector(selectTodayInboxState)
    // 'idle' | 'rolling' (searching, the reel turns) | 'landing' (the new task drops in)
    const [phase, setPhase] = useState('idle')
    const [tick, setTick] = useState(0)
    const [notice, setNotice] = useState('')
    const [previewOpen, setPreviewOpen] = useState(false)
    const runRef = useRef(null)
    const shownTaskIdRef = useRef(null)

    const focused = focusTaskId && focusProjectId && task?.id === focusTaskId && !task.done ? task : null
    shownTaskIdRef.current = focused?.id || null
    // A focus id whose task has not arrived yet is unresolved, not "no focus task": keep the normal pill.
    const focusSettled = !focusTaskId || (task?.id === focusTaskId && !!task.done)
    const celebrating = phase !== 'rolling' && !focused && todayInbox === TODAY_INBOX_EMPTY && focusSettled

    const open = previewOpen && !celebrating
    const pillRef = useRef(null)
    const previewRef = useRef(null)
    const hoverTimer = useRef(null)
    const openedByKeyboard = useRef(false)
    const stopHoverTimer = () => clearTimeout(hoverTimer.current)
    useEffect(() => stopHoverTimer, [])
    const setPreviewSoon = (value, delay) => {
        stopHoverTimer()
        hoverTimer.current = setTimeout(() => setPreviewOpen(value), delay)
    }
    const closePreview = () => {
        stopHoverTimer()
        setPreviewOpen(false)
    }
    const closeWithKeyboard = () => {
        if (previewRef.current?.contains(document.activeElement)) pillRef.current?.focus()
        closePreview()
    }
    const showAll = () => {
        closePreview()
        onShowAll?.()
    }
    // AT-3403: the pill names the focus task, so it leads to it. On touch it is the only way there, the preview
    // needs a mouse. While another one is searched the pill shows no settled task, so only the list opens.
    const openFromPill = () => {
        if (!focused || phase === 'rolling') return showAll()
        closePreview()
        onOpen?.({ taskId: focused.id, projectId: focusProjectId })
    }
    useEscapeKey(closeWithKeyboard, { enabled: open })
    // Opened with the arrow key, the preview takes the focus; under the mouse it leaves it where it is.
    useEffect(() => {
        if (!open || !openedByKeyboard.current) return
        openedByKeyboard.current = false
        const frame = requestAnimationFrame(() => previewRef.current?.querySelector('a, button')?.focus())
        return () => cancelAnimationFrame(frame)
    }, [open])
    // Blocks the app's shortcuts while the preview is open, also when it goes with the header.
    useEffect(() => {
        if (!open) return
        dispatch(showFloatPopup())
        return () => dispatch(hideFloatPopup())
    }, [open])
    // The inbox emptied under the open preview: it must not come back by itself with the next task.
    useEffect(() => {
        if (celebrating) setPreviewOpen(false)
    }, [celebrating])

    useEffect(() => {
        if (!notice) return
        const timer = setTimeout(() => setNotice(''), NOTICE_MS)
        return () => clearTimeout(timer)
    }, [notice])

    useEffect(() => {
        if (phase !== 'rolling') return
        const run = runRef.current
        if (!run) return
        if (run.slow > SLOW_TICKS_MS.length) {
            runRef.current = null
            setPhase(run.result?.status === 'picked' ? 'landing' : 'idle')
            if (run.result?.notice) setNotice(run.result.notice)
            return
        }
        const delay = run.slow > 0 ? SLOW_TICKS_MS[run.slow - 1] : FAST_TICK_MS
        const timer = setTimeout(() => {
            run.ticks += 1
            if (run.result) run.ticksSinceResult += 1
            if (run.slow > 0) run.slow += 1
            else if (readyToLand(run, shownTaskIdRef.current)) run.slow = 1
            setTick(value => value + 1)
        }, delay)
        return () => clearTimeout(timer)
    }, [phase, tick])

    useEffect(() => {
        if (phase !== 'landing') return
        const timer = setTimeout(() => setPhase('idle'), LANDING_MS)
        return () => clearTimeout(timer)
    }, [phase])

    const startRoll = (kind, seedNames, request) => {
        if (phase !== 'idle' || runRef.current) return
        const run = {
            kind,
            fromTaskId: focused?.id || null,
            names: seedNames.filter(Boolean),
            result: null,
            ticks: 0,
            ticksSinceResult: 0,
            slow: 0,
        }
        const addCandidates = candidates => {
            for (const candidate of candidates || []) {
                const name = reelName(candidate?.name)
                if (name && !run.names.includes(name) && run.names.length < MAX_REEL_NAMES) run.names.push(name)
            }
        }
        runRef.current = run
        setNotice('')
        setTick(0)
        setPhase('rolling')
        request(addCandidates).then(result => {
            run.result = result
        })
    }

    const swap = () => {
        if (!userId || !focused) return
        const fromTaskId = focused.id
        const fromProjectId = focusProjectId
        startRoll('swap', [reelName(focused.name)], async onCandidates => {
            try {
                const { status, startedOver } = await rerollFocusTask({
                    userId,
                    taskId: fromTaskId,
                    projectId: fromProjectId,
                    onCandidates,
                })
                if (status === 'picked' || status === 'offline') {
                    return {
                        status: 'picked',
                        notice: startedOver ? translate('You have seen every task for today – starting over') : '',
                    }
                }
                if (status === 'none') return { status, notice: translate('No other open task for today') }
                return { status }
            } catch (error) {
                return {
                    status: 'error',
                    notice:
                        error?.code === 'offline'
                            ? translate('You are offline. Reconnect to get a different focus task.')
                            : translate('The focus task could not be picked. Please try again.'),
                }
            }
        })
    }

    const pick = () => {
        const projectId = focusProjectId || defaultProjectId || firstProjectId
        if (!userId || !projectId) return
        startRoll('get', [], async onCandidates => {
            try {
                const found = await pickNewFocusTask(projectId, userId, { onCandidates })
                return found ? { status: 'picked' } : { status: 'none', notice: translate('No open task for today') }
            } catch (_) {
                return { status: 'error', notice: translate('The focus task could not be picked. Please try again.') }
            }
        })
    }

    // A task chosen in the preview is the one to work on now: it becomes the focus task, as with the
    // list's own focus button, and the list opens at it.
    const openTask = (target, chosen) => {
        closePreview()
        if (userId && chosen.id !== focused?.id) {
            updateFocusedTask(userId, target.projectId, chosen, null, null).catch(error =>
                console.error('The task could not be set as the focus task', error)
            )
        }
        onOpen?.(target)
    }

    if (celebrating) {
        const label = translate('Congrats - you have reached empty inbox across all your projects')
        return (
            <button
                type="button"
                className="anna-focus-empty-inbox"
                {...KEEPS_CHAT_PROPS}
                aria-label={`${label}. ${translate('Open task list')}`}
                title={label}
                onClick={onShowAll}
            >
                <span className="anna-focus-empty-inbox-icon" aria-hidden="true">
                    <Icon name="check-circle" size={16} color="currentColor" />
                </span>
                <span className="anna-focus-task-name" role="status">
                    {translate('Empty inbox for today – well done!')}
                </span>
            </button>
        )
    }

    const searching = translate('Finding a focus task…')
    const rolling = phase === 'rolling'
    const run = rolling ? runRef.current : null
    const countLabel = translate('%{count} open tasks today', { count: amount })
    const projectName = project?.name?.trim() || ''
    const name = focused ? annaActivityPreview(focused.name || '', 160) || translate('Task') : ''
    const focusLabel = projectName
        ? translate('Focus task in %{projectName}: %{taskName}', { projectName, taskName: name })
        : translate('Focus task: %{taskName}', { taskName: name })
    const label = `${focused ? `${focusLabel} – ${countLabel}` : countLabel}. ${translate('Open task list')}`

    const renderContent = () => {
        if (rolling) {
            const names = run?.names || []
            const reelText = !prefersReducedMotion() && names.length ? names[tick % names.length] : searching
            return (
                <span className="anna-focus-task anna-focus-task-rolling">
                    <span className="anna-focus-radar" aria-hidden="true">
                        <Icon name="crosshair" size={16} color="currentColor" />
                    </span>
                    <span className="anna-focus-reel" aria-hidden="true">
                        {/* AT-3085: keyed by the text, so the item only slides in when the text changes.
                            Keyed by the tick, the static "Finding a focus task…" restarted its slide-in
                            from above on every tick and so sat above the pill's middle most of the time. */}
                        <span key={reelText} className="anna-focus-reel-item">
                            {reelText}
                        </span>
                    </span>
                </span>
            )
        }
        if (!focused) {
            return (
                <span className="anna-focus-task">
                    <Icon name="check-square" size={16} color="currentColor" />
                    <span className="anna-focus-task-name">{translate('Tasks today')}</span>
                </span>
            )
        }
        return (
            <span className="anna-focus-task">
                <Icon name="crosshair" size={16} color="currentColor" />
                {!!projectName && (
                    <span className="anna-focus-task-project">
                        <span
                            aria-hidden="true"
                            className="anna-project-dot"
                            style={project.color ? { background: project.color } : undefined}
                        />
                        <span className="anna-focus-task-project-name">{projectName}</span>
                    </span>
                )}
                <span className="anna-focus-task-name">{name}</span>
            </span>
        )
    }

    const pillClass = [
        'anna-focus-pill',
        rolling && 'anna-focus-rolling',
        run?.slow && 'anna-focus-rolling-slow',
        phase === 'landing' && 'anna-focus-landed',
    ]
        .filter(Boolean)
        .join(' ')

    return (
        <div className="anna-focus" {...KEEPS_CHAT_PROPS}>
            <AppPopover
                content={
                    <div
                        ref={previewRef}
                        onPointerEnter={stopHoverTimer}
                        onPointerLeave={event => canHover(event) && setPreviewSoon(false, HOVER_CLOSE_MS)}
                    >
                        <AnnaTasksPreview
                            amount={amount}
                            focused={focused}
                            focusProjectId={focusProjectId}
                            searching={rolling}
                            notice={notice}
                            onOpenTask={openTask}
                            onShowAll={showAll}
                            onSwap={swap}
                            onPick={pick}
                        />
                    </div>
                }
                isOpen={open}
                onClickOutside={closePreview}
                position={['bottom', 'top']}
                align="start"
                padding={6}
                getViewport={getViewport}
                useSheet={false}
            >
                <button
                    ref={pillRef}
                    type="button"
                    className={pillClass}
                    data-testid="anna-tasks-pill"
                    aria-label={label}
                    aria-keyshortcuts="ArrowDown"
                    aria-expanded={open}
                    aria-busy={rolling || undefined}
                    onPointerEnter={event => canHover(event) && setPreviewSoon(true, HOVER_OPEN_MS)}
                    onPointerLeave={event => canHover(event) && setPreviewSoon(false, HOVER_CLOSE_MS)}
                    onKeyDown={event => {
                        if (event.key !== 'ArrowDown') return
                        event.preventDefault()
                        stopHoverTimer()
                        openedByKeyboard.current = true
                        setPreviewOpen(true)
                    }}
                    onClick={openFromPill}
                >
                    {renderContent()}
                    <span className={`anna-tasks-today-count${amount === 0 ? ' anna-tasks-today-count-empty' : ''}`}>
                        {amount}
                    </span>
                    <span className="anna-focus-chevron" aria-hidden="true">
                        <Icon name="chevron-down" size={14} color="currentColor" />
                    </span>
                </button>
            </AppPopover>
            {/* The button's name is its label, so the search is announced beside it. */}
            {rolling && (
                <span className="anna-call-sr-only" role="status">
                    {searching}
                </span>
            )}
            {!!notice && !open && (
                <span className="anna-focus-notice" role="status">
                    {notice}
                </span>
            )}
        </div>
    )
}

/**
 * Whether the roll may start slowing down: the pick has answered, the reel has turned long enough to
 * be seen, and a picked task is on screen (or it has been waited for long enough).
 */
function readyToLand(run, shownTaskId) {
    if (!run.result || run.ticks < MIN_TICKS) return false
    if (run.result.status !== 'picked') return true
    if (shownTaskId && shownTaskId !== run.fromTaskId) return true
    return run.ticksSinceResult >= LAND_WAIT_TICKS
}
