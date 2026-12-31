import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useSelector } from 'react-redux'
import Icon, { getIconGlyph } from '../Icon'
import AnnaTimestamp from './AnnaTimestamp'
import { isBrowserOffline } from '../../utils/connectionState'
import { translate } from '../../i18n/TranslationService'
import { loadAnnaActivityContent } from './annaActivityContent'
import { annaActivityHistory } from './annaActivityHistory'
import { getAnnaActivityAction, getAnnaActivityLabel } from './annaActivityText'
import { publishAnnaActivityContext } from './annaActivityContext'
import {
    getAnnaActivityBothTarget,
    getAnnaActivityObject,
    getAnnaActivityTarget,
    getAnnaActivityType,
} from './annaActivityGroups'
import { splitActivityPreview } from './annaActivityLinks'
import { getVmRunPreview, getVmWaitText, useAnnaActivityVmRuns, VM_RUN_LIVE } from './annaActivityVmRun'
import AnnaActivityMarkReadButton from './AnnaActivityMarkReadButton'
import AssistantAvatar from '../AdminPanel/Assistants/AssistantAvatar'
import useGetUserPresentationData from '../ContactsView/Utils/useGetUserPresentationData'
import { PROJECT_COLOR_SYSTEM } from '../../Themes/Modern/ProjectColors'
import { selectProjectColor, useForeignProject } from '../ChatsView/ChatDV/EditorView/messageProject'
import { getAnnaProjectTint } from './annaMessageBubble'

const isOffline = connectionState => connectionState === 'offline' || isBrowserOffline()

// Saved content first, then what this mount enriched. Every notice keeps its own history entry
// and its own assistant-context document; grouping changes only how they are drawn.
function useAnnaActivityContents(notices, onChange, context) {
    const userId = useSelector(state => state.loggedUser?.uid)
    const connectionState = useSelector(state => state.connectionState)
    const [resolved, setResolved] = useState({})
    const ids = notices.map(notice => notice.id).join('\n')
    const saved = useMemo(
        () => notices.map(notice => notice.content || annaActivityHistory.readNotice(userId, notice.id)?.content),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [userId, ids, ...notices.map(notice => notice.content)]
    )
    const savedContents = notices.map((notice, index) => resolved[`${userId}/${notice.id}`] || saved[index])
    // AT-3382: a VM's message changes after the card was saved (asked, answered, finished).
    const runs = useAnnaActivityVmRuns(notices, savedContents, { userId, enabled: !!userId })
    const contents = savedContents.map((content, index) => {
        const preview = getVmRunPreview(runs[index])
        return preview === undefined || !content ? content : { ...content, preview }
    })
    const contentsKey = contents.map(content => (content?.version === 1 ? JSON.stringify(content) : '')).join('\n')
    const runsKey = JSON.stringify(runs)
    // AT-3367: rows saved before the assistant's id was kept read it once, and only on a card that
    // shows the "Project · Actor" line.
    const showsActors = isForeignAnnaActivity(getAnnaActivityOrigin(notices, contents), context)
    const isComplete = content =>
        content?.version === 1 && (!showsActors || !content.actorName || content.actorAssistantId !== undefined)
    // AT-3382: rows saved before a VM's message was told apart read that once, too.
    const knowsVmRun = (notice, content) => notice.kind !== 'chat' || content.vmRun !== undefined

    useEffect(() => {
        if (!userId || isOffline(connectionState)) return
        notices.forEach((notice, index) => {
            if (notice.userId !== userId) return
            const content = contents[index]
            publishAnnaActivityContext(userId, {
                ...notice,
                ...(content?.version === 1
                    ? { content: { ...content, label: getAnnaActivityLabel({ ...notice, content }) } }
                    : {}),
            }).catch(() => {}) // Keep the timeline usable; a reconnect/remount retries the reference sync.
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId, ids, contentsKey, connectionState])

    useLayoutEffect(() => {
        // Cards mount together but their previews resolve independently. Correct the bottom
        // before paint so every late title or preview doesn't restart a scroll animation.
        // The same goes for the box of a VM that starts or stops waiting (AT-3382).
        onChange?.({ immediate: true })
    }, [contentsKey, runsKey, onChange])

    useEffect(() => {
        if (!userId || isOffline(connectionState)) return
        let active = true
        notices.forEach((notice, index) => {
            const content = contents[index]
            if (notice.userId !== userId || (isComplete(content) && knowsVmRun(notice, content))) return
            loadAnnaActivityContent(notice, userId).then(details => {
                if (!active || !details) return
                const enriched = annaActivityHistory.enrich(userId, notice, details)
                setResolved(previous => ({ ...previous, [`${userId}/${notice.id}`]: enriched.content }))
            })
        })
        return () => {
            active = false
        }
        // Not keyed on contents: one row resolving must not discard the loads of the others.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId, ids, connectionState, showsActors])

    // Once the run is over its outcome is saved, and the card stops following it.
    useEffect(() => {
        notices.forEach((notice, index) => {
            if (notice.userId !== userId || runs[index]?.state !== 'settled') return
            if (savedContents[index]?.vmRun !== VM_RUN_LIVE) return
            const { content } = annaActivityHistory.settleVmRun(
                userId,
                { ...notice, content: savedContents[index] },
                runs[index].preview
            )
            if (content) setResolved(previous => ({ ...previous, [`${userId}/${notice.id}`]: content }))
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId, ids, runsKey])

    return { contents, runs }
}

// Whose card this is: the object's project and everyone who acted on it, each once.
function getAnnaActivityOrigin(notices, contents) {
    const last = notices[notices.length - 1]
    return {
        projectId: getAnnaActivityObject(last)?.projectId || last.sourceProjectId,
        actors: [...new Set(contents.map(content => content?.actorName).filter(Boolean))],
    }
}

// AT-3382: who a card is from, and who only did something to its object. A card bundles everything that
// happened to one object, so it can hold a message of the task's assistant and a change by another one
// (Anna moved the workflow step, the CTO asks a question). Side by side in the header the two names said
// nothing about who does what. The header now names the authors of the messages; whoever only changed
// something is named at that change (`getActionCredit`). The thread's own assistant is left out of the
// header while someone else is there, unless the card shows her message. One name stays as it was.
export function getAnnaActivityHeaderActors(entries, context, shownEntry = null) {
    const names = list => [...new Set(list.map(entry => entry?.content?.actorName).filter(Boolean))]
    const authors = names(entries.filter(entry => entry.kind === 'chat'))
    const actors = authors.length ? authors : names(entries)
    const host = context?.assistantName?.trim()
    const others = actors.filter(name => name.trim() !== host)
    return others.length && shownEntry?.content?.actorName?.trim() !== host ? others : actors
}

// Who did it, when the header does not already say so.
const getActionCredit = (action, headerActors) =>
    action.actors.some(name => !headerActors.includes(name)) ? action.actors.join(', ') : ''

// The project's current name (it may have been renamed since the notice was saved), then the
// saved one; a project this session does not know is still named, never left blank.
function useAnnaActivityProjectName(notice, projectId) {
    const liveName = useSelector(state => (projectId ? state.loggedUserProjectsMap?.[projectId]?.name : '') || '')
    return liveName || notice.projectName || translate('Anna activity unknown project')
}

// AT-3367: the project as a chip in its own colour. Like everywhere else, a project without a valid
// colour has the default one; a project this session does not know stays neutral grey.
function ActivityProject({ projectId, name }) {
    const color = useSelector(state => selectProjectColor(state, projectId))
    const system = PROJECT_COLOR_SYSTEM[color]
    return (
        <span
            className="anna-activity-project"
            data-anna-activity-project-color={color || undefined}
            style={
                system && {
                    '--anna-project': system.MARKER,
                    '--anna-project-tint': system.PROJECT_ITEM_SECTION_ACTIVE,
                }
            }
        >
            <span className="anna-project-dot" aria-hidden="true" />
            <span className="anna-activity-meta-name">{name}</span>
        </span>
    )
}

// The picture follows the assistant's current profile (also of a project that is not loaded yet),
// with the generic avatar until then and for an assistant without one. The name says who it is.
function ActivityAssistantAvatar({ assistantId }) {
    const { photoURL, isUnknownUser } = useGetUserPresentationData(assistantId, { fromAssistant: true })
    return (
        <span className="anna-activity-avatar" aria-hidden="true">
            <AssistantAvatar photoURL={isUnknownUser ? '' : photoURL} assistantId={assistantId} size={18} />
        </span>
    )
}

// The separators are only heard (and kept in copied text): the chip and the avatars set the
// names apart on screen.
const MetaSeparator = ({ children }) => <span className="anna-activity-meta-separator">{children}</span>

function ActivityMeta({ projectId, projectName, actors, title }) {
    return (
        <span className="anna-activity-meta" title={title}>
            <ActivityProject projectId={projectId} name={projectName} />
            {actors.map(({ name, assistantId }, index) => (
                <React.Fragment key={name}>
                    <MetaSeparator>{index ? ', ' : ' · '}</MetaSeparator>
                    <span className="anna-activity-actor">
                        {assistantId ? <ActivityAssistantAvatar assistantId={assistantId} /> : null}
                        <span className="anna-activity-meta-name">{name}</span>
                    </span>
                </React.Fragment>
            ))}
        </span>
    )
}

function ActivityPreview({ text }) {
    return (
        <span className="anna-activity-preview">
            {splitActivityPreview(text).map((part, index) =>
                part.type === 'link' ? (
                    <span className="anna-activity-link" key={index} title={part.url}>
                        <Icon name="link" size={10} color="currentColor" />
                        <span className="anna-activity-link-label">{part.label}</span>
                    </span>
                ) : (
                    <React.Fragment key={index}>{part.text}</React.Fragment>
                )
            )}
        </span>
    )
}

// The actions of one row. Repeated state changes ("Notiz aktualisiert" twice, or the old German +
// English pair of one completion) read once; each chat message is distinct content, so those count.
// `text` names the action on its own (the title of a row that is not enriched yet); `label` is the
// small type tag at the bottom of a card (AT-3046: "💬 Antwort", "✓ Aufgabe als erledigt markiert").
export function summarizeAnnaActivityActions(entries) {
    const actions = []
    const feedActions = new Map()
    const authors = []
    let messages = 0
    // `actors` is everyone who did it, each once (AT-3382).
    const addActor = (actors, entry) => {
        const name = entry.content?.actorName
        if (name && !actors.includes(name)) actors.push(name)
    }
    entries.forEach(entry => {
        if (entry.kind === 'chat') {
            messages++
            addActor(authors, entry)
            return
        }
        const action = getAnnaActivityAction(entry)
        if (!feedActions.has(action)) {
            feedActions.set(action, { text: action, label: action, icon: 'check', actors: [] })
            actions.push(feedActions.get(action))
        }
        addActor(feedActions.get(action).actors, entry)
    })
    if (messages === 1)
        actions.push({
            text: translate('New chat message'),
            label: translate('Anna activity reply'),
            icon: 'message-circle',
            actors: authors,
        })
    if (messages > 1)
        actions.push({
            text: translate('Anna activity new messages', { count: messages }),
            label: translate('Anna activity replies', { count: messages }),
            icon: 'message-circle',
            actors: authors,
        })
    return actions
}

// The credit wraps under a long label instead of being cut off with it.
function ActivityAction({ action, credit }) {
    const icon = getIconGlyph(action.icon) || undefined
    if (!credit)
        return (
            <span className="anna-activity-action" title={action.label} data-icon={icon}>
                {action.label}
            </span>
        )
    return (
        <span
            className="anna-activity-action anna-activity-action-credited"
            title={`${action.label} · ${credit}`}
            data-icon={icon}
        >
            <span className="anna-activity-action-text">
                <span className="anna-activity-action-label">{`${action.label} `}</span>
                <span className="anna-activity-action-credit">{`· ${credit}`}</span>
            </span>
        </span>
    )
}

// AT-3382: the VM is blocked until the user answers. A box of its own directly under the title, before
// everything that merely happened. It is part of the card's link, which already opens the task's comment
// popup with the answer form, so the "button" is drawn, not a second control inside the link. The state
// is in words, never only in the colour, and the red edge stays what it is: unread.
function ActivityWait({ wait }) {
    return (
        <span className="anna-activity-wait" data-anna-activity-wait={wait.kind}>
            <span className="anna-activity-wait-status" data-icon={getIconGlyph('alert-circle') || undefined}>
                {wait.status}
            </span>
            {wait.detail ? (
                <span className="anna-activity-wait-detail" title={wait.detail}>
                    {wait.detail}
                </span>
            ) : null}
            {wait.more ? <span className="anna-activity-wait-more">{wait.more}</span> : null}
            <span className="anna-activity-wait-action">{wait.action}</span>
        </span>
    )
}

// AT-3046: "Project · Actor" repeats what the day divider already says for most rows. A card names
// them only when the row comes from another project, or from someone other than the thread's
// assistant. Without a context (a row drawn on its own) the line always shows.
export function isForeignAnnaActivity({ projectId, actors }, context) {
    if (!context) return true
    if (context.projectId && projectId && projectId !== context.projectId) return true
    const assistantName = context.assistantName?.trim()
    return actors.some(actor => actor.trim() !== assistantName)
}

// One card per row (AT-3046, variant C): the whole card is the link, the time sits in the title
// line, a red edge marks a row whose item is still unread (AT-3075: the red of the followed unread
// badges that created it; a grey one when read), and the type of the update is a small label at
// the bottom. An unread card with `onMarkRead` offers "Mark as read" beside its link (AT-3075).
// Every card starts with a grey badge naming its object type (AT-3087, `getAnnaActivityType`).
export function AnnaActivityGroup({ notices, onChange, unread = false, context = null, onMarkRead = null }) {
    const { contents, runs } = useAnnaActivityContents(notices, onChange, context)
    const entries = notices.map((notice, index) => ({ ...notice, content: contents[index] }))
    const last = entries[entries.length - 1]
    const objectName = [...entries].reverse().find(entry => entry.content?.objectName)?.content.objectName || ''
    // AT-3382: the message the VM waits in is shown as the box, not again as preview and "Reply". A
    // thread runs one VM at a time, so at most one of its runs is waiting.
    const waitingIndex = runs.findIndex(run => run?.state === 'waiting')
    const waitingEntry = waitingIndex < 0 ? null : entries[waitingIndex]
    const wait = getVmWaitText(runs[waitingIndex])
    const restEntries = entries.filter(entry => entry !== waitingEntry)
    const actions = summarizeAnnaActivityActions(restEntries)
    const actionsText = summarizeAnnaActivityActions(entries)
        .map(action => action.text)
        .join(' · ')
    const previewEntry = [...restEntries].reverse().find(entry => entry.content?.preview)
    const preview = previewEntry?.content.preview || ''
    const { projectId, actors: everyone } = getAnnaActivityOrigin(notices, contents)
    const actors = getAnnaActivityHeaderActors(entries, context, waitingEntry || previewEntry)
    const projectName = useAnnaActivityProjectName(last, projectId)
    // Project before people (AT-2906): rows from several projects are told apart before reading them.
    const metadata = [projectName, actors.join(', ')].filter(Boolean).join(' · ')
    const showMetadata = isForeignAnnaActivity({ projectId, actors: everyone }, context)
    // AT-3395: a card from another project than the thread's is tinted like its messages.
    const foreignProject = useForeignProject(projectId, context?.projectId)
    const target = getAnnaActivityTarget(entries)
    const markRead = unread && onMarkRead
    const cardTitle = objectName || actionsText
    const type = getAnnaActivityType(entries)
    const typeLabel = translate(type.label)

    return (
        <div
            className="anna-context-notice anna-activity-notice"
            data-anna-activity-count={entries.length > 1 ? entries.length : undefined}
            data-anna-activity-unread={unread ? '' : undefined}
            {...getAnnaProjectTint(foreignProject)}
        >
            <a
                href={target}
                data-anna-activity-link=""
                // AT-3372: where AnnaShell opens it instead while Both is on screen.
                data-anna-activity-both-path={getAnnaActivityBothTarget(entries) || undefined}
                className={`anna-activity-card${unread ? ' anna-activity-card-unread' : ''}${
                    markRead ? ' anna-activity-card-has-action' : ''
                }`}
            >
                {/* AT-3087: what the card is about (task, note, chat, …), on every card, before
                    the content. A grey badge drawn by CSS from the icon font, so it never reads as
                    one of the blue action labels or the read-state button. */}
                <span
                    className="anna-activity-type"
                    role="img"
                    aria-label={typeLabel}
                    title={typeLabel}
                    data-anna-activity-type={type.type}
                    data-icon={getIconGlyph(type.icon) || undefined}
                />
                <span className="anna-activity-content">
                    {showMetadata ? (
                        <ActivityMeta
                            projectId={projectId}
                            projectName={projectName}
                            title={metadata}
                            actors={actors.map(name => ({
                                name,
                                assistantId: contents.find(
                                    content => content?.actorName === name && content.actorAssistantId
                                )?.actorAssistantId,
                            }))}
                        />
                    ) : null}
                    <span className="anna-activity-head">
                        {/* Not enriched (yet, or unreadable): the action is the most useful title. */}
                        <span className="anna-activity-title" title={objectName || actionsText}>
                            {objectName || actionsText}
                        </span>
                        <AnnaTimestamp timestamp={last.created} dateKey={context?.dateKey} />
                    </span>
                    {wait ? <ActivityWait wait={wait} /> : null}
                    {preview ? <ActivityPreview text={preview} /> : null}
                    {objectName && actions.length ? (
                        <span className="anna-activity-actions">
                            {actions.map((action, index) => (
                                // One line with an ellipsis at the card's width (AT-2918); the
                                // title keeps the full text reachable. The type icon is the icon
                                // font's glyph drawn by CSS, so the label stays plain text.
                                <ActivityAction key={index} action={action} credit={getActionCredit(action, actors)} />
                            ))}
                        </span>
                    ) : null}
                </span>
            </a>
            {markRead ? (
                <AnnaActivityMarkReadButton
                    compact
                    className="anna-activity-mark-read"
                    onMarkRead={onMarkRead}
                    label={
                        cardTitle
                            ? translate('Anna activity mark read item', { title: cardTitle })
                            : translate('Anna activity mark read')
                    }
                />
            ) : null}
        </div>
    )
}

export default function AnnaActivityNotice({ notice, onChange }) {
    return <AnnaActivityGroup notices={[notice]} onChange={onChange} />
}
