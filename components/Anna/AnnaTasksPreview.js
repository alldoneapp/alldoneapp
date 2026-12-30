import React from 'react'
import moment from 'moment'
import { useSelector } from 'react-redux'

import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'
import { getTimeFormatForDateFormat } from '../../utils/dateTimeFormats'
import { annaActivityPreview } from './annaActivityText'
import {
    SECTION_CALENDAR,
    SECTION_MAIN,
    SECTION_MENTION,
    SECTION_SUGGESTED,
    SECTION_WORKFLOW,
} from './todayTasksPreview'
import useTodayTasksPreview from './useTodayTasksPreview'
import { KEEPS_CHAT_PROPS } from './annaKeepsChat'

const SECTION_LABELS = {
    [SECTION_MENTION]: 'mentioned',
    [SECTION_SUGGESTED]: 'Suggested',
    [SECTION_WORKFLOW]: 'Workflow',
    [SECTION_CALENDAR]: 'Calendar task filter',
}

const plainName = object => annaActivityPreview(object?.extendedName || object?.name || '', 160)

const meetingTime = (task, dateFormat) => {
    const start = task.calendarData?.start?.dateTime
    return start ? moment(start).format(getTimeFormatForDateFormat(dateFormat)) : ''
}

/**
 * The preview under the top bar's task pill (AnnaFocusTask): the focus task and the next five
 * tasks of today, under their projects and goals in the order of the task list (useTodayTasksPreview).
 * Without a focus task it starts at the top and offers to pick one. A task becomes the focus task
 * and opens the task list at its row (AnnaFocusTask); "Show all" opens the list itself.
 *
 * `focused`: the loaded focus task, `focusProjectId` its project. `searching`: a focus task is being
 * picked, so neither pick button works. Mount it only while it is open: it listens to the tasks.
 */
export default function AnnaTasksPreview({
    amount,
    focused,
    focusProjectId,
    searching,
    notice,
    onOpenTask,
    onShowAll,
    onSwap,
    onPick,
}) {
    const projectsById = useSelector(state => state.loggedUserProjectsMap)
    const dateFormat = useSelector(state => state.dateFormat)
    const { loading, projects } = useTodayTasksPreview()

    const isFocus = task => task.id === focused?.id
    const focusIsListed = projects.some(({ sections }) =>
        sections.some(({ goals }) => goals.some(({ tasks }) => tasks.some(isFocus)))
    )
    const swapLabel = translate('Show a different focus task')

    const renderTask = (task, projectId) => {
        const name = plainName(task) || translate('Task')
        const time = meetingTime(task, dateFormat)
        const open = event => {
            // A modified click keeps the browser's own handling (a new tab).
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            onOpenTask({ taskId: task.id, projectId }, task)
        }
        return (
            <li
                key={task.id}
                className={`anna-tasks-preview-row${isFocus(task) ? ' anna-tasks-preview-focus' : ''}`}
                aria-current={isFocus(task) || undefined}
            >
                <a
                    className="anna-tasks-preview-task"
                    href={`/projects/${projectId}/tasks/${task.id}/properties`}
                    data-anna-open-in-app=""
                    title={name}
                    onClick={open}
                >
                    {/* The box only says "task", as in the list; checking it off happens there. */}
                    <span className="anna-tasks-preview-mark" aria-hidden="true">
                        <Icon name={isFocus(task) ? 'crosshair' : 'square'} size={16} color="currentColor" />
                    </span>
                    {!!time && <span className="anna-tasks-preview-time">{time}</span>}
                    <span className="anna-tasks-preview-name">{name}</span>
                </a>
                {isFocus(task) && (
                    <button
                        type="button"
                        className="anna-tasks-preview-swap"
                        disabled={searching}
                        aria-label={swapLabel}
                        title={swapLabel}
                        onClick={onSwap}
                    >
                        <Icon name="refresh-cw" size={14} color="currentColor" />
                    </button>
                )}
            </li>
        )
    }

    const renderProject = (projectId, children) => {
        const project = projectsById?.[projectId]
        return (
            <section key={projectId} className="anna-tasks-preview-project" data-project-id={projectId}>
                <h3 className="anna-tasks-preview-project-name">
                    <span
                        aria-hidden="true"
                        className="anna-project-dot"
                        style={project?.color ? { background: project.color } : undefined}
                    />
                    <span>{project?.name || ''}</span>
                </h3>
                {children}
            </section>
        )
    }

    return (
        <div
            className="anna-project-menu anna-tasks-preview"
            {...KEEPS_CHAT_PROPS}
            role="dialog"
            aria-label={translate('Tasks today')}
            data-testid="anna-tasks-preview"
        >
            {!focused && (
                <button type="button" className="anna-tasks-preview-pick" disabled={searching} onClick={onPick}>
                    <Icon name="crosshair" size={16} color="currentColor" />
                    <span>{translate(searching ? 'Finding a focus task…' : 'Get a focus task')}</span>
                </button>
            )}
            {!!notice && (
                <p className="anna-tasks-preview-notice" role="status">
                    {notice}
                </p>
            )}
            <div className="anna-tasks-preview-list" aria-busy={loading}>
                {/* The focus task can be missing below, e.g. when it is due later or only observed. */}
                {!loading &&
                    !!focused &&
                    !focusIsListed &&
                    renderProject(focusProjectId, <ul>{renderTask(focused, focusProjectId)}</ul>)}
                {projects.map(({ projectId, sections }) =>
                    renderProject(
                        projectId,
                        sections.map(({ key, type, hasGoals, goals }) => (
                            <React.Fragment key={key}>
                                {type !== SECTION_MAIN && (
                                    <div className="anna-tasks-preview-section">{translate(SECTION_LABELS[type])}</div>
                                )}
                                {goals.map(group => (
                                    <div key={group.key} className="anna-tasks-preview-goal">
                                        {/* As in the list: general tasks have a header only beside goals. */}
                                        {(!!group.goal || hasGoals) && (
                                            <h4 className="anna-tasks-preview-goal-name">
                                                {!!group.goal && <Icon name="target" size={14} color="currentColor" />}
                                                <span>
                                                    {group.goal ? plainName(group.goal) : translate('General tasks')}
                                                </span>
                                            </h4>
                                        )}
                                        <ul>{group.tasks.map(task => renderTask(task, projectId))}</ul>
                                    </div>
                                ))}
                            </React.Fragment>
                        ))
                    )
                )}
                {loading && <p className="anna-tasks-preview-empty">{translate('Loading')}</p>}
                {!loading && !focused && projects.length === 0 && (
                    <p className="anna-tasks-preview-empty">{translate('No open task for today')}</p>
                )}
            </div>
            <button
                type="button"
                className="anna-tasks-preview-all"
                data-testid="anna-tasks-show-all"
                onClick={onShowAll}
            >
                {amount > 0 ? translate('Show all %{count} tasks', { count: amount }) : translate('Open task list')}
            </button>
        </div>
    )
}
