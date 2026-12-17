import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import AppPopover from '../UIComponents/ModalShell/AppPopover'
import Icon from '../Icon'
import useEscapeKey from '../../hooks/useEscapeKey'
import { useProjectsData } from '../../hooks/useProjectData'
import { PROJECT_DATA_ASSISTANTS } from '../../utils/InitialLoad/projectDataLoader'
import { hideFloatPopup, showFloatPopup } from '../../redux/actions'
import { translate } from '../../i18n/TranslationService'
import ClearTextButton, { clearNativeTextField } from '../UIControls/ClearTextButton'
import { getAnnaAssistantChoices } from './annaProjectSelection'

export { getAnnaAssistantChoices }

// A list this long is easier to filter than to scroll.
export const ANNA_PROJECT_SEARCH_THRESHOLD = 8
const EMPTY = []

// AT-3024: the automatic choice is not a project and has no stored name. It reads "All projects"
// (2026-11-16, was "Automatic"): the assistant answers across all of them and picks the project.
const choiceName = choice => (choice.isAutomatic ? translate('All projects') : choice.name)

const assistantLabel = choice => {
    const name = choice.assistant?.displayName?.trim() || translate('Assistant')
    if (choice.isAutomatic) return `${name} · ${translate('Automatic project description')}`
    if (choice.isDefault) return `${name} · ${translate('Default project')}`
    if (choice.isProjectAssistant) return name
    return translate('%{assistantName} (default assistant)', { assistantName: name })
}

// AT-3034: the assistant variant (top left of the sidebar) names the assistant first and
// says where it answers underneath.
const assistantName = choice => choice.assistant?.displayName?.trim() || translate('Assistant')
const projectLabel = choice => {
    if (choice.isAutomatic) return translate('Automatic project description')
    if (choice.isDefault) return `${choice.name} · ${translate('Default project')}`
    return choice.name
}

/**
 * Whether the switcher shows at all: it needs a second choice and the active one among them.
 * AT-3047: the sidebar header asks this to decide whether the assistant's name is the picker.
 */
export const canSwitchAnnaProject = (choices = [], activeProjectId = null) =>
    choices.length >= 2 && choices.some(choice => choice.id === activeProjectId)

// The project's color dot; "Automatic" shows the same icon as in the add-task picker.
const ChoiceMark = ({ choice }) =>
    choice.isAutomatic ? (
        <span aria-hidden="true" className="anna-project-auto-icon">
            <Icon name="cpu" size={14} color="currentColor" />
        </span>
    ) : (
        <span
            aria-hidden="true"
            className="anna-project-dot"
            style={choice.color ? { background: choice.color } : undefined}
        />
    )

/**
 * AT-2903 — the project chip (default `variant="project"`), formerly in the assistant chat
 * composer; AT-3055 removed it from there and nothing renders this variant now. The selected
 * project decides which daily chat the next message goes to, and with it which
 * assistant answers. Opens inside the chat pane, like the attachment menu.
 *
 * AT-3034 — `variant="assistant"` is the same choice, offered as "who answers": a chevron beside
 * the assistant's name at the top left of the sidebar, listing assistants (see
 * `getAnnaAssistantChoices`). Picking one selects its project, exactly like the chip.
 *
 * AT-3047 — with `name`, the assistant variant's trigger is the assistant's name plus the
 * chevron, one button, so the whole name opens the picker (not only the small chevron).
 *
 * AT-3056 — with `avatar` (phones), the trigger is the assistant's avatar with the down-chevron, a
 * 44px-high button without the name, so the focus task beside it keeps the room. The chevron says it
 * is a picker (AT-3056 follow-up). The accessible label and the title still carry the full `name`.
 */
export default function AnnaProjectSwitcher({
    variant = 'project',
    choices: allChoices = EMPTY,
    activeProjectId,
    onSelect,
    disabled = false,
    busy = false,
    getViewport,
    name,
    avatar,
    showName = false,
    position,
}) {
    const dispatch = useDispatch()
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const searchRef = useRef(null)
    const byAssistant = variant === 'assistant'
    const choices = useMemo(
        () => (byAssistant ? getAnnaAssistantChoices(allChoices, activeProjectId) : allChoices),
        [byAssistant, allChoices, activeProjectId]
    )
    const active = choices.find(choice => choice.id === activeProjectId)
    const ids = useMemo(() => allChoices.filter(choice => !choice.isAutomatic).map(choice => choice.id), [allChoices])
    // Project assistants load on demand (AT-2386). Only the open list needs all of them.
    useProjectsData(ids, PROJECT_DATA_ASSISTANTS, { enabled: open })

    const close = () => {
        if (!open) return
        setOpen(false)
        setQuery('')
        dispatch(hideFloatPopup())
    }
    useEscapeKey(close, { enabled: open })
    useEffect(() => {
        if (open && disabled) close()
    }, [open, disabled])
    const openRef = useRef(open)
    openRef.current = open
    // Release the shortcut block if the composer unmounts with the menu open.
    useEffect(
        () => () => {
            if (openRef.current) dispatch(hideFloatPopup())
        },
        []
    )

    // Gate on every project, not the assistant list: who has an assistant of their own is only
    // known once the open menu has loaded them (AT-2386).
    if (!canSwitchAnnaProject(allChoices, activeProjectId) || !active) return null

    const toggle = () => {
        if (open) return close()
        if (disabled) return
        setOpen(true)
        dispatch(showFloatPopup())
    }
    const pick = projectId => {
        close()
        if (projectId !== activeProjectId) onSelect?.(projectId)
    }
    const needle = query.trim().toLowerCase()
    const filtered = needle
        ? choices.filter(
              choice =>
                  choiceName(choice).toLowerCase().includes(needle) ||
                  (choice.assistant?.displayName || '').toLowerCase().includes(needle)
          )
        : choices
    const menuLabel = translate(byAssistant ? 'Choose assistant for this chat' : 'Choose project for this chat')
    const label = byAssistant
        ? translate('Assistant: %{assistantName}', { assistantName: name || assistantName(active) })
        : translate('Project: %{projectName}', { projectName: choiceName(active) })
    const title = disabled
        ? translate(
              byAssistant
                  ? 'Finish the call and stay online to change the assistant'
                  : 'Finish the call or dictation and stay online to change the project'
          )
        : `${label} – ${menuLabel}`
    const searchLabel = translate(byAssistant ? 'Search assistants' : 'Search projects')

    const menu = (
        <div className="anna-project-menu" role="dialog" aria-label={menuLabel}>
            {choices.length >= ANNA_PROJECT_SEARCH_THRESHOLD && (
                <div className="anna-project-search-field">
                    <input
                        ref={searchRef}
                        className="anna-project-search"
                        type="search"
                        autoFocus
                        value={query}
                        placeholder={searchLabel}
                        aria-label={searchLabel}
                        onChange={event => setQuery(event.target.value)}
                        onKeyDown={event => {
                            // The chat editor submits on Enter at document level.
                            if (event.key !== 'Enter') return
                            event.preventDefault()
                            event.stopPropagation()
                            if (filtered[0]) pick(filtered[0].id)
                        }}
                    />
                    {/* AT-3314: the shared one-tap clear, instead of the browser's own search ×
                        (hover/focus-only on desktop, missing on iPhone). */}
                    {query !== '' && (
                        <ClearTextButton
                            className="anna-project-search-clear"
                            onClear={() => clearNativeTextField(searchRef.current)}
                        />
                    )}
                </div>
            )}
            <ul
                className="anna-project-options"
                role="listbox"
                aria-label={translate(byAssistant ? 'Assistants' : 'Projects')}
            >
                {filtered.map(choice => {
                    const selected = choice.id === activeProjectId
                    return (
                        <li key={choice.id} role="option" aria-selected={selected}>
                            <button
                                type="button"
                                className={`anna-project-option${selected ? ' anna-project-option-selected' : ''}`}
                                onClick={() => pick(choice.id)}
                            >
                                <ChoiceMark choice={choice} />
                                <span className="anna-project-option-text">
                                    <strong>{byAssistant ? assistantName(choice) : choiceName(choice)}</strong>
                                    <span>
                                        {byAssistant ? projectLabel(choice) : assistantLabel(choice)}
                                        {choice.isShared && ` · ${translate('Visible to project members')}`}
                                    </span>
                                </span>
                                {selected && <Icon name="check" size={16} color="currentColor" />}
                            </button>
                        </li>
                    )
                })}
            </ul>
            {filtered.length === 0 && (
                <p className="anna-muted">{translate(byAssistant ? 'No assistants found' : 'No projects found')}</p>
            )}
        </div>
    )

    const composerMode = byAssistant && !!avatar && showName
    const popoverPosition = position || (byAssistant ? ['bottom', 'top'] : ['top', 'bottom'])

    return (
        <AppPopover
            content={menu}
            isOpen={open}
            onClickOutside={close}
            position={popoverPosition}
            align="start"
            padding={6}
            getViewport={getViewport}
            useSheet={false}
        >
            {byAssistant ? (
                <button
                    type="button"
                    className={`anna-assistant-picker${
                        composerMode
                            ? ' anna-assistant-picker-composer'
                            : avatar
                              ? ' anna-assistant-picker-avatar'
                              : name
                                ? ' anna-assistant-picker-named'
                                : ' anna-pane-toggle'
                    }${busy ? ' anna-project-chip-busy' : ''}`}
                    aria-label={label}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-busy={busy || undefined}
                    title={title}
                    disabled={disabled}
                    onClick={toggle}
                >
                    {composerMode ? (
                        <>
                            {avatar}
                            {name && <strong className="anna-brand">{name}</strong>}
                        </>
                    ) : (
                        avatar || (name && <strong className="anna-brand">{name}</strong>)
                    )}
                    <span aria-hidden="true" className="anna-assistant-picker-chevron">
                        <Icon name="chevron-down" size={composerMode ? 14 : 16} color="currentColor" />
                    </span>
                </button>
            ) : (
                <button
                    type="button"
                    className={`anna-project-chip${busy ? ' anna-project-chip-busy' : ''}`}
                    aria-label={label}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-busy={busy || undefined}
                    title={title}
                    disabled={disabled}
                    onClick={toggle}
                >
                    <ChoiceMark choice={active} />
                    <span className="anna-project-chip-name">{choiceName(active)}</span>
                    <Icon name="chevron-down" size={14} color="currentColor" />
                </button>
            )}
        </AppPopover>
    )
}
