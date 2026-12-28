import React, { useState } from 'react'
import { TouchableOpacity } from 'react-native'
import { useSelector } from 'react-redux'

import AppPopover from '../../UIComponents/ModalShell/AppPopover'
import useEscapeKey from '../../../hooks/useEscapeKey'
import Icon from '../../Icon'
import QuotaBar, { QUOTA_BAR_MOBILE } from '../QuotaBar/QuotaBar'
import PremiumBar from '../PremiumBar/PremiumBar'
import TasksStatisticsArea from '../TasksStatisticsArea'
import GoldArea from '../GoldArea'
import { PLAN_STATUS_PREMIUM } from '../../Premium/PremiumHelper'
import { SELECTED_TOP_BAR_ICON_COLOR } from '../topBarNavSelection'
import { PAGE_PALETTE_SCOPE_ATTRIBUTE } from '../../../Themes/colorMode'
import { KEEPS_CHAT_DATASET } from '../../Anna/annaKeepsChat'
import './statusColumnMorePanel.css'

/**
 * The ⋯ in the iPhone Duo's status-bar column (StatusColumnBar). Outside the column the ⋯ opens the
 * statistics strip under the top bar row (TopBarMobile `expandSecondaryBar`). In the column that row
 * is gone, so the strip opened alone at the page's top edge, a whole screen above the button: easy to
 * miss, and it read as "the ⋯ does nothing" (2026-12-14). Here the same statistics open as a glass
 * panel right beside the button instead. A second tap, a tap outside, Escape, or opening one of the
 * statistics closes it. In the row across the top (AT-3318, `panelPosition="bottom"`) it opens below.
 */
export default function StatusColumnMoreButton({
    style,
    selectedStyle,
    color,
    showGold = false,
    panelPosition = 'left',
}) {
    const premiumStatus = useSelector(state => state.loggedUser.premium.status)
    const [open, setOpen] = useState(false)
    const close = () => setOpen(false)
    useEscapeKey(close, { enabled: open })

    const panel = (
        // Both statistics navigate when pressed; the click then bubbles here and closes the panel.
        // The panel is glass like the column's capsules, so its tokens keep their page meaning: a popover
        // otherwise hands its content the light palette in dark mode (Themes/colorMode.js).
        // The outer frame is transparent room for the glass's shadow: the popover container clips to
        // its own box (overflow: hidden), and in WebKit, so on the iPhone, a shadow cut at that box
        // showed the round panel inside a grey square (2026-12-14). The frame also is the 12px gap
        // to the button, which is why the popover itself has no padding.
        <div
            className="status-column-more-frame"
            data-testid="status-column-more-panel"
            {...{ [PAGE_PALETTE_SCOPE_ATTRIBUTE]: 'true' }}
            onClick={close}
        >
            <div className="status-column-more-panel">
                {showGold && <GoldArea />}
                <TasksStatisticsArea compact />
                {premiumStatus === PLAN_STATUS_PREMIUM ? (
                    <PremiumBar size={QUOTA_BAR_MOBILE} />
                ) : (
                    <QuotaBar size={QUOTA_BAR_MOBILE} compact />
                )}
            </div>
        </div>
    )

    return (
        <AppPopover
            content={panel}
            isOpen={open}
            onClickOutside={close}
            position={[panelPosition]}
            align={panelPosition === 'bottom' ? 'end' : 'center'}
            padding={0}
            useSheet={false}
        >
            <TouchableOpacity
                style={[style, open && selectedStyle]}
                onPress={() => setOpen(value => !value)}
                accessible={false}
                dataSet={KEEPS_CHAT_DATASET}
                testID="top-bar-more-button"
            >
                <Icon size={24} name={'more-vertical'} color={open ? SELECTED_TOP_BAR_ICON_COLOR : color} />
            </TouchableOpacity>
        </AppPopover>
    )
}
