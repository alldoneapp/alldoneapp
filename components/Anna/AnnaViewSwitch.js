import React, { createContext } from 'react'
import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'

// AnnaShell hands the switch to Alldone's phone bar (TopBarMobile) through this: null on desktop,
// where the strip carries it.
export const AnnaViewSwitchContext = createContext(null)

// The icons-only switch: two 34px buttons, a 2px gap, 2px padding and a 1px border (anna.css).
export const ANNA_VIEW_SWITCH_WIDTH = 76
export const ANNA_VIEW_SWITCH_HEIGHT = 38

/**
 * Switches between the assistant and the app: in the desktop strip (AnnaTopStrip), on phones
 * (TopBarMobile), and stacked vertically in the iPhone Duo status column. Order: Assistant first
 * (avatar on the left / top), App second (tasks icon + open-task count on the right / bottom),
 * and optional Both third when `canSplit` is enabled.
 * `layout` is what is in front: `chat`, `alldone`, `split`, or null for another screen than Alldone.
 */
export default function AnnaViewSwitch({
    layout,
    canSplit = false,
    assistantName,
    photo,
    openTasksAmount = 0,
    onSelect,
    iconsOnly = false,
}) {
    const tasksLabel = translate('%{count} open tasks today', { count: openTasksAmount })
    const chatLabel = translate('Only %{assistantName}', { assistantName })
    const appPressed = layout === 'alldone' || (!canSplit && layout === 'split')
    const chatPressed = layout === 'chat' || (!canSplit && layout === 'split')
    return (
        <div
            className={`anna-strip-switch${iconsOnly ? ' anna-view-switch-icons' : ''}`}
            role="group"
            aria-label={translate('Assistant view')}
        >
            <button
                type="button"
                aria-pressed={chatPressed}
                aria-label={chatLabel}
                title={chatLabel}
                data-anna-layout="chat"
                onClick={() => onSelect('chat')}
            >
                <span className="anna-strip-avatar" aria-hidden="true">
                    {photo ? <img src={photo} alt="" /> : assistantName.charAt(0)}
                </span>
                {!iconsOnly && <span className="anna-strip-name">{assistantName}</span>}
            </button>
            <button
                type="button"
                aria-pressed={appPressed}
                aria-label={iconsOnly ? translate('App') : undefined}
                title={tasksLabel}
                data-anna-layout="alldone"
                onClick={() => onSelect('alldone')}
            >
                <Icon name="grid" size={iconsOnly ? 20 : 16} color="currentColor" />
                {!iconsOnly && <span>{translate('App')}</span>}
            </button>
            {canSplit && (
                <button
                    type="button"
                    aria-pressed={layout === 'split'}
                    aria-label={iconsOnly ? translate('Both') : undefined}
                    title={iconsOnly ? translate('Both') : undefined}
                    data-anna-layout="split"
                    onClick={() => onSelect('split')}
                >
                    <Icon name="columns" size={iconsOnly ? 20 : 16} color="currentColor" />
                    {!iconsOnly && <span>{translate('Both')}</span>}
                </button>
            )}
        </div>
    )
}
