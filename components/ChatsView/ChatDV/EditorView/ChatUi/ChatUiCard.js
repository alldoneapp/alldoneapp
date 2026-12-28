import React, { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import moment from 'moment'

import { colors } from '../../../../styles/global'
import { translate } from '../../../../../i18n/TranslationService'
import ChatUiObjectCard from './ChatUiObjectCard'
import ChatUiForm from './ChatUiForm'
import ChatUiDayPlanRows from './ChatUiDayPlanRows'
import ChatUiLink from './ChatUiLink'
import { ChatUiKpi, ChatUiTable } from './ChatUiData'
import { useChatUiReply } from './chatUiReply'
import { pressChatCard } from './chatUiPress'
import { chatUiErrorText } from './chatUiErrors'
import { translateCount } from '../../../../TaskListView/DailyPlan/dailyPlanText'
import { actionLabel, describeHostAction } from './chatUiHost'
import { loadChatUiChart } from './loadChatUiChart'
import { CHAT_UI_ACCENT, CHAT_UI_DANGER, CHAT_UI_FILL } from './chatUiColors'
import { isTaskCardAction, taskActionFits, taskCardStateOf, useLiveTask } from './chatUiTaskWorkflow'
import { openTaskPostponePicker, postponedText } from './chatUiPostpone'
import {
    IRREVERSIBLE_ACTIONS,
    MAX_RENDER_DEPTH,
    REPLY_ACTION,
    actionNameOf,
    cardStateOf,
    childIdsOf,
    isFinalState,
    isHostAction,
    newerState,
    readChatUiSurface,
    resolveText,
} from './chatUiModel'
import './chatUi.css'

// A card is drawn for the page. In a popup, whose content keeps the light palette in dark mode, the
// first marker brings the page's palette back (docs/claude/dark-mode.md); the second is chatUi.css's.
const SURFACE_DATASET = { adPagePalette: 'true', adChatUi: 'true' }

// A press that crashed mid-run leaves a `running` claim the server releases after this long
// (RUNNING_STALE_MS in functions/Assistant/chatUi/chatUiState.js); then the card may be pressed again.
const RUNNING_STALE_MS = 10 * 60 * 1000

const currentUserId = () => {
    try {
        return require('../../../../../redux/store').default.getState().loggedUser?.uid || ''
    } catch (_) {
        return ''
    }
}

/**
 * A chat card (AT-3209): the A2UI surface an assistant's answer carries (`ui`, or one of the
 * `toolCards` the server attached), drawn from our own catalog with the app's own components.
 *
 * Every press goes to the server first (chatUiPress.js), which records it on the answer as this
 * card's entry of `uiState`, first answer wins. From then on the card is read-only for everyone and
 * after every reload: "Answered by <name>: <label>", or what an action did. A reply (a chip, a reply
 * button, a form) is then posted as the person's own message under the id the server chose, so it
 * appears once even when the post is retried. Actions (complete a task, send a draft, …) run on the
 * server as the person who pressed; the card shows the server's own wording of what they do, never
 * the model's, and an action in somebody's own mailbox, calendar or plan is theirs alone.
 *
 * Any member who can read the chat may answer. `uiState` is the whole map of the answer; the card
 * picks its own entry by surface id.
 */
export default function ChatUiCard({ ui, uiState, projectId, objectType, objectId, commentId, assistantId }) {
    const surface = useMemo(() => readChatUiSurface(ui), [ui])
    const reply = useChatUiReply({ projectId, objectType, objectId, assistantId })
    // `busy`: the component being pressed; `state`: what the last press returned (the snapshot that
    // carries it may come later); `last`: the last press, for "Try again".
    const [local, setLocal] = useState({ busy: null, error: '', state: null, last: null })
    const [Chart, setChart] = useState(null)
    // AT-3243: the task whose Postpone popup this card opened, with the due date it had then, so the
    // card can say where the task went once a date was picked (nothing while open or cancelled).
    const [picker, setPicker] = useState(null)
    const pickedTask = useLiveTask(picker?.projectId, picker?.taskId, !!picker)
    const mounted = useRef(true)
    useEffect(
        () => () => {
            mounted.current = false
        },
        []
    )
    const hasChart = !!surface && [...surface.byId.values()].some(component => component.component === 'Chart')
    useEffect(() => {
        if (!hasChart || Chart) return
        loadChatUiChart()
            .then(module => mounted.current && setChart(() => module.default))
            .catch(() => {})
    }, [hasChart, Chart])

    if (!surface) return null

    const actions = ui?.actions && typeof ui.actions === 'object' ? ui.actions : {}
    const state = newerState(cardStateOf(uiState, surface.surfaceId), local.state)
    const me = currentUserId()
    const running = state?.status === 'running' && Date.now() - Number(state.at || 0) < RUNNING_STALE_MS
    const locked = isFinalState(state) || running || !!local.busy
    const update = values => mounted.current && setLocal(current => ({ ...current, ...values }))
    const blockedBy = spec => (spec?.personal && spec.ownerUserId && spec.ownerUserId !== me ? spec : null)

    // One press: record it on the server, then post the reply if it was one.
    const press = async (componentId, values, { isReply = false, force = false } = {}) => {
        if ((locked && !force) || local.busy) return
        update({ busy: componentId, error: '', last: { componentId, values, isReply } })
        try {
            // Refuse before recording when the reply could not be posted (offline, no Gold, a call).
            if (isReply) await reply(null, { checkOnly: true })
            const response = await pressChatCard({
                projectId,
                objectType,
                objectId,
                commentId,
                surfaceId: surface.surfaceId,
                componentId,
                values,
            })
            if (response?.state) update({ state: response.state })
            if (response?.reply?.text) await reply(response.reply.text, { id: response.reply.messageId })
            update({ busy: null, last: null })
        } catch (error) {
            update({ busy: null, error: error?.message || translate('chat_ui_send_failed') })
        }
    }
    const retry = () => local.last && press(local.last.componentId, local.last.values, { ...local.last, force: true })

    // AT-3243: a task button needs no line that repeats the task when the card shows that very task
    // right above it (the tool card for create_task / update_task). Only when it is the ONE task on
    // the card: with several, or none, the line is what tells which task a button acts on.
    const shownTaskKey = singleShownTaskKey(surface)
    const repeatsShownTask = (component, name) => {
        if (!shownTaskKey || !isTaskCardAction(name)) return false
        const context = component.action?.event?.context || {}
        return `${context.projectId}/${context.taskId}` === shownTaskKey
    }
    const isCompactTaskButton = childId => {
        const component = surface.byId.get(childId)
        if (component?.component !== 'Button') return false
        const name = actionNameOf(component)
        return isHostAction(name) && actions[childId]?.name === name && repeatsShownTask(component, name)
    }

    // AT-3243: Postpone lets the person pick the date in the app's Postpone popup. Opening writes
    // nothing and the card records no outcome; the popup saves the date (or nothing, on cancel).
    const openPostponePicker = (component, task) => {
        if (locked || local.busy || !task) return
        const projectId = component.action?.event?.context?.projectId
        if (openTaskPostponePicker({ projectId, task })) {
            update({ error: '' })
            setPicker({ projectId, taskId: task.id, dueDate: task.dueDate })
        }
    }

    const hostLine = (spec, name, description = describeHostAction(spec)) => {
        const blocked = blockedBy(spec)
        return (
            <>
                <Text style={styles.host} testID="chat-ui-host">
                    {description}
                </Text>
                {IRREVERSIBLE_ACTIONS.has(name) && !isFinalState(state) && (
                    <Text style={styles.caption}>{translate('chat_ui_cannot_undo')}</Text>
                )}
                {!!blocked && !isFinalState(state) && (
                    <Text style={styles.caption} testID="chat-ui-only-owner">
                        {translate('chat_ui_only_owner', { name: blocked.ownerName || '' })}
                    </Text>
                )}
            </>
        )
    }

    // AT-3241: a task action (Done, Postpone, hand to the first workflow step) is shown only while it
    // fits where the task stands NOW, for this viewer, so an older card never offers Done on a task in
    // its workflow. Once the card has an outcome (or a press is running) it stays as it was pressed.
    // `view` is the element, or a function of the live task (null while the card is locked).
    const gateTaskAction = (component, name, spec, view) => {
        const draw = task => (typeof view === 'function' ? view(task) : view)
        if (!isTaskCardAction(name) || locked) return draw(null)
        const context = component.action?.event?.context || {}
        return (
            <ChatUiTaskActionGate
                projectId={context.projectId}
                taskId={context.taskId}
                name={name}
                spec={spec}
                viewerUid={me}
            >
                {draw}
            </ChatUiTaskActionGate>
        )
    }

    const actionButton = ({
        id,
        label,
        variant = 'default',
        onPress,
        disabled,
        testID = 'chat-ui-button',
        accessibilityLabel,
        accessibilityHint,
    }) => {
        const chosen = state?.componentId === id || local.busy === id
        return (
            <TouchableOpacity
                key={`${id}:${label}`}
                style={[styles.button, styles[`button_${variant}`], disabled && !chosen && styles.disabled]}
                onPress={onPress}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                accessibilityLabel={accessibilityLabel}
                accessibilityHint={accessibilityHint}
                testID={testID}
            >
                <Text style={[styles.buttonText, styles[`buttonText_${variant}`]]}>{label}</Text>
            </TouchableOpacity>
        )
    }

    const renderNode = (id, depth, path) => {
        const component = surface.byId.get(id)
        // A card the validator let through has no cycles and no deep nesting; an older or edited one
        // might, and then that branch is simply not drawn.
        if (!component || depth > MAX_RENDER_DEPTH || path.has(id)) return null
        const nextPath = new Set(path).add(id)
        const children = itemStyle =>
            childIdsOf(component).map(childId => (
                <View key={childId} style={itemStyle}>
                    {renderNode(childId, depth + 1, nextPath)}
                </View>
            ))

        switch (component.component) {
            case 'Card':
                return (
                    <View style={styles.card} testID="chat-ui-card">
                        {renderNode(component.child, depth + 1, nextPath)}
                    </View>
                )
            case 'Column': {
                // AT-3243: task buttons that follow each other (Done, Postpone, hand to a step) share
                // one row and wrap when the card is narrow.
                const groups = []
                childIdsOf(component).forEach(childId => {
                    const compact = isCompactTaskButton(childId)
                    const last = groups[groups.length - 1]
                    if (compact && last?.compact) last.ids.push(childId)
                    else groups.push({ compact, ids: [childId] })
                })
                return (
                    <View style={styles.column}>
                        {groups.map(group =>
                            group.compact ? (
                                <View
                                    key={group.ids.join('|')}
                                    style={[styles.stackItem, styles.actionRow]}
                                    testID="chat-ui-task-actions"
                                >
                                    {group.ids.map(childId => (
                                        <React.Fragment key={childId}>
                                            {renderNode(childId, depth + 1, nextPath)}
                                        </React.Fragment>
                                    ))}
                                </View>
                            ) : (
                                <View key={group.ids[0]} style={styles.stackItem}>
                                    {renderNode(group.ids[0], depth + 1, nextPath)}
                                </View>
                            )
                        )}
                    </View>
                )
            }
            case 'Row':
                return <View style={styles.row}>{children(styles.rowItem)}</View>
            case 'Text': {
                const text = resolveText(component.text, surface.dataModel)
                if (!text) return null
                const variant = component.variant || 'body'
                return (
                    <Text
                        style={[styles.text, styles[`text_${variant}`]]}
                        accessibilityRole={variant === 'title' ? 'header' : undefined}
                    >
                        {text}
                    </Text>
                )
            }
            case 'ObjectCard':
                return (
                    <ChatUiObjectCard
                        objectType={component.objectType}
                        projectId={component.projectId}
                        objectId={component.objectId}
                        versionId={component.versionId}
                        cardCreatedAt={ui?.createdAt}
                    />
                )
            case 'ObjectList': {
                const items = Array.isArray(component.items) ? component.items : []
                return (
                    <View style={styles.column} testID="chat-ui-object-list">
                        {items.map((item, index) => (
                            <View key={`${item?.projectId}/${item?.objectId}/${index}`} style={styles.listItem}>
                                <ChatUiObjectCard
                                    objectType={component.objectType}
                                    projectId={item?.projectId}
                                    objectId={item?.objectId}
                                />
                            </View>
                        ))}
                    </View>
                )
            }
            case 'ChoicePicker': {
                const options = Array.isArray(component.options) ? component.options : []
                return (
                    <View style={styles.chips} accessibilityRole="radiogroup">
                        {options.map((option, index) => {
                            const label = resolveText(option?.label, surface.dataModel)
                            if (!label) return null
                            const chosen =
                                (state?.componentId === id &&
                                    (state.value === option.value || (!state.value && state.label === label))) ||
                                (local.busy === id && local.last?.values?.value === option.value)
                            return (
                                <TouchableOpacity
                                    key={`${id}:${index}`}
                                    style={[
                                        styles.chip,
                                        chosen && styles.chipChosen,
                                        locked && !chosen && styles.disabled,
                                    ]}
                                    onPress={() => press(id, { value: option.value }, { isReply: true })}
                                    disabled={locked}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: chosen, disabled: locked }}
                                    testID="chat-ui-choice"
                                >
                                    <Text style={[styles.chipText, chosen && styles.chipTextChosen]}>{label}</Text>
                                </TouchableOpacity>
                            )
                        })}
                    </View>
                )
            }
            case 'Button': {
                const name = actionNameOf(component)
                if (isHostAction(name)) {
                    // The server's wording of what it does and a fixed label; the model's label is
                    // not shown, so a card cannot put "Yes" on a button that sends an email.
                    const spec = actions[id]
                    if (!spec || spec.name !== name) return null
                    const picksDate = name === 'postponeTask'
                    const compact = repeatsShownTask(component, name)
                    return gateTaskAction(component, name, spec, task => {
                        const button = actionButton({
                            id,
                            label: actionLabel(name, spec),
                            variant: component.variant || 'default',
                            onPress: picksDate ? () => openPostponePicker(component, task) : () => press(id),
                            disabled: locked || !!blockedBy(spec) || (picksDate && !task),
                            // Without its line the button still names its task for a screen reader.
                            accessibilityLabel: compact
                                ? picksDate
                                    ? translate('chat_ui_host_postponeTask_pick', { task: spec.host?.taskName || '' })
                                    : describeHostAction(spec) || undefined
                                : undefined,
                            accessibilityHint: picksDate ? translate('chat_ui_postpone_pick_hint') : undefined,
                        })
                        if (compact) return button
                        return (
                            <View style={styles.action}>
                                {hostLine(
                                    spec,
                                    name,
                                    // Not "to tomorrow": the date is picked in the popup.
                                    picksDate
                                        ? translate('chat_ui_host_postponeTask_pick', {
                                              task: spec.host?.taskName || '',
                                          })
                                        : undefined
                                )}
                                {button}
                            </View>
                        )
                    })
                }
                if (name !== REPLY_ACTION) return null
                const labelComponent = surface.byId.get(component.child)
                const label =
                    labelComponent?.component === 'Text' ? resolveText(labelComponent.text, surface.dataModel) : ''
                // A button posts its own label, never a hidden `userMessage` (cards stored before
                // 2026-12-03 may still carry one): what the person tapped is what goes out in their name.
                if (!label) return null
                return actionButton({
                    id,
                    label,
                    variant: component.variant || 'default',
                    onPress: () => press(id, undefined, { isReply: true }),
                    disabled: locked,
                })
            }
            case 'ConfirmCard': {
                const name = actionNameOf(component)
                const spec = actions[id]
                if (!isHostAction(name) || !spec || spec.name !== name) return null
                const disabled = locked || !!blockedBy(spec)
                return gateTaskAction(
                    component,
                    name,
                    spec,
                    <View style={styles.confirm} testID="chat-ui-confirm">
                        <Text style={[styles.text, styles.text_body]}>
                            {resolveText(component.text, surface.dataModel)}
                        </Text>
                        <View style={styles.hostBox}>{hostLine(spec, name)}</View>
                        {/* The tasks behind the counts, for the owner who decides about them (AT-3354). */}
                        {name === 'applyDayPlan' && !blockedBy(spec) && !isFinalState(state) && (
                            <ChatUiDayPlanRows host={spec.host} />
                        )}
                        <View style={styles.row}>
                            {actionButton({
                                id,
                                label: translate('chat_ui_approve'),
                                variant: 'primary',
                                onPress: () => press(id, { decision: 'approve' }),
                                disabled,
                                testID: 'chat-ui-approve',
                            })}
                            <View style={styles.rowGap} />
                            {actionButton({
                                id: `${id}:reject`,
                                label: translate('chat_ui_reject'),
                                onPress: () => press(id, { decision: 'reject' }),
                                disabled,
                                testID: 'chat-ui-reject',
                            })}
                        </View>
                    </View>
                )
            }
            case 'Form': {
                const name = actionNameOf(component) || REPLY_ACTION
                const spec = name === REPLY_ACTION ? null : actions[id]
                if (name !== REPLY_ACTION && (!spec || spec.name !== name)) return null
                return (
                    <View>
                        {!!spec && hostLine(spec, name)}
                        <ChatUiForm
                            component={component}
                            dataModel={surface.dataModel}
                            chatProjectId={projectId}
                            submitLabel={spec ? actionLabel(name) : translate('chat_ui_submit')}
                            disabled={locked || !!blockedBy(spec)}
                            onSubmit={values => press(id, values, { isReply: !spec })}
                        />
                    </View>
                )
            }
            case 'Chart':
                return (
                    <View>
                        {Chart ? <Chart component={component} /> : <View style={styles.chartPlaceholder} />}
                        {!!ui?.createdAt && (
                            <Text style={styles.caption}>
                                {translate('chat_ui_as_of', { time: moment(ui.createdAt).format('D MMM YYYY, HH:mm') })}
                            </Text>
                        )}
                    </View>
                )
            case 'Kpi':
                return <ChatUiKpi component={component} dataModel={surface.dataModel} />
            case 'Table':
                return <ChatUiTable component={component} dataModel={surface.dataModel} />
            case 'Link':
                return <ChatUiLink component={component} dataModel={surface.dataModel} />
            default:
                // A component this app does not know (a newer catalog): skip it, keep the rest.
                return null
        }
    }

    const outcome = state ? outcomeText(state, actions) : ''
    const postponed = picker && pickedTask.status === 'ready' ? postponedText(picker.dueDate, pickedTask.task) : ''
    const undoSpec = state?.status === 'done' && state.undo && !state.undone ? actions[state.componentId] : null
    const canUndo = !!undoSpec && undoSpec.ownerUserId === me
    return (
        <View style={styles.surface} dataSet={SURFACE_DATASET} testID="chat-ui-surface">
            {renderNode('root', 0, new Set())}
            {!!local.busy && <Text style={styles.status}>{translate('chat_ui_sending')}</Text>}
            {!local.busy && !!postponed && (
                <Text style={styles.status} accessibilityLiveRegion="polite" testID="chat-ui-postponed">
                    {postponed}
                </Text>
            )}
            {!local.busy && !!outcome && (
                <Text style={[styles.status, state.status === 'failed' && styles.error]} testID="chat-ui-outcome">
                    {outcome}
                </Text>
            )}
            {canUndo && !local.busy && (
                <TouchableOpacity
                    style={styles.inlineButton}
                    onPress={() => press(state.componentId, { undo: true }, { force: true })}
                    accessibilityRole="button"
                    testID="chat-ui-undo"
                >
                    <Text style={styles.inlineButtonText}>{translate('chat_ui_undo')}</Text>
                </TouchableOpacity>
            )}
            {!!local.error && !local.busy && (
                <View style={styles.errorRow}>
                    <Text style={styles.error}>{local.error}</Text>
                    {!!local.last && (
                        <TouchableOpacity onPress={retry} accessibilityRole="button" testID="chat-ui-retry">
                            <Text style={styles.inlineButtonText}>{translate('chat_ui_try_again')}</Text>
                        </TouchableOpacity>
                    )}
                </View>
            )}
        </View>
    )
}

/** Draws a task action only while it fits the live task for the viewer (AT-3241). */
function ChatUiTaskActionGate({ projectId, taskId, name, spec, viewerUid, children }) {
    const { status, task } = useLiveTask(projectId, taskId)
    if (status !== 'ready') return null
    const state = taskCardStateOf(projectId, task)
    return taskActionFits(name, spec, task, state, viewerUid) ? children(task) : null
}

/** `projectId/taskId` of the one task a card shows as an ObjectCard, or '' (none, several, a list). */
function singleShownTaskKey(surface) {
    const tasks = []
    for (const component of surface.byId.values()) {
        if (component.component === 'ObjectList' && component.objectType === 'task') return ''
        if (component.component === 'ObjectCard' && component.objectType === 'task') tasks.push(component)
    }
    return tasks.length === 1 ? `${tasks[0].projectId}/${tasks[0].objectId}` : ''
}

function outcomeText(state, actions) {
    const name = state.by?.name || ''
    if (state.status === 'running') return translate('chat_ui_running')
    if (state.status === 'failed') {
        return translate('chat_ui_failed', {
            error: chatUiErrorText(state.errorReason, state.errorVars, state.error || ''),
        })
    }
    if (state.kind === 'reply') return translate('chat_ui_answered_by', { name, label: state.label || '' })
    if (state.kind === 'reject') return translate('chat_ui_rejected_by', { name })
    const what = describeHostAction(actions[state.componentId], state.result) || state.result?.text || state.label || ''
    // AT-3354: tasks of a day plan card that changed after the card was made were left alone.
    const skipped = state.action === 'applyDayPlan' ? Number(state.result?.skippedCount) || 0 : 0
    const done = `${translate('chat_ui_done_by', { name })}: ${what}${
        skipped ? ` · ${translateCount('dailyPlan applied with skipped', skipped)}` : ''
    }`
    return state.undone ? `${done} · ${translate('chat_ui_undone_by', { name: state.undone.by?.name || '' })}` : done
}

const styles = StyleSheet.create({
    surface: {
        marginTop: 8,
        maxWidth: 520,
    },
    card: {
        padding: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.SurfaceRaised,
    },
    column: {
        flexDirection: 'column',
    },
    stackItem: {
        marginBottom: 8,
    },
    row: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
    },
    rowItem: {
        marginRight: 8,
        marginBottom: 8,
    },
    rowGap: {
        width: 8,
    },
    listItem: {
        marginBottom: 6,
    },
    text: {
        color: colors.Text01,
    },
    text_title: {
        fontSize: 16,
        fontWeight: '600',
    },
    text_body: {
        fontSize: 14,
        lineHeight: 20,
    },
    text_caption: {
        fontSize: 12,
        color: colors.Text03,
    },
    chips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginBottom: -8,
    },
    chip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        marginRight: 8,
        marginBottom: 8,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: CHAT_UI_ACCENT,
        backgroundColor: 'transparent',
    },
    chipChosen: {
        borderColor: CHAT_UI_FILL,
        backgroundColor: CHAT_UI_FILL,
    },
    chipText: {
        color: CHAT_UI_ACCENT,
        fontSize: 14,
    },
    chipTextChosen: {
        color: '#ffffff',
    },
    action: {
        flexDirection: 'column',
        alignItems: 'flex-start',
    },
    actionRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 8,
        rowGap: 8,
    },
    host: {
        marginBottom: 6,
        fontSize: 13,
        lineHeight: 18,
        color: colors.Text02,
    },
    hostBox: {
        marginVertical: 8,
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderLeftWidth: 3,
        borderLeftColor: CHAT_UI_ACCENT,
        backgroundColor: colors.Surface,
    },
    confirm: {
        flexDirection: 'column',
    },
    caption: {
        marginBottom: 6,
        fontSize: 12,
        color: colors.Text03,
    },
    chartPlaceholder: {
        height: 200,
    },
    button: {
        alignSelf: 'flex-start',
        maxWidth: '100%',
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 4,
    },
    button_primary: {
        // Same height as an outlined button next to it in a row of task actions (AT-3243).
        borderWidth: 1,
        borderColor: CHAT_UI_FILL,
        backgroundColor: CHAT_UI_FILL,
    },
    button_default: {
        borderWidth: 1,
        borderColor: CHAT_UI_ACCENT,
        backgroundColor: 'transparent',
    },
    button_borderless: {
        paddingHorizontal: 0,
        backgroundColor: 'transparent',
    },
    buttonText: {
        fontSize: 14,
    },
    buttonText_primary: {
        color: '#ffffff',
    },
    buttonText_default: {
        color: CHAT_UI_ACCENT,
    },
    buttonText_borderless: {
        color: CHAT_UI_ACCENT,
    },
    disabled: {
        opacity: 0.5,
    },
    status: {
        marginTop: 6,
        fontSize: 12,
        color: colors.Text03,
    },
    errorRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        marginTop: 6,
    },
    error: {
        marginRight: 8,
        fontSize: 12,
        color: CHAT_UI_DANGER,
    },
    inlineButton: {
        alignSelf: 'flex-start',
        marginTop: 4,
    },
    inlineButtonText: {
        fontSize: 12,
        color: CHAT_UI_ACCENT,
    },
})
