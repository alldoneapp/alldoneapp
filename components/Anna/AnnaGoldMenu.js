import React, { useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'

import GoldArea from '../TopBar/GoldArea'
import QuotaBar from '../TopBar/QuotaBar/QuotaBar'
import PremiumBar from '../TopBar/PremiumBar/PremiumBar'
import TasksStatisticsArea from '../TopBar/TasksStatisticsArea'
import { PLAN_STATUS_PREMIUM } from '../Premium/PremiumHelper'
import AppPopover from '../UIComponents/ModalShell/AppPopover'
import useEscapeKey from '../../hooks/useEscapeKey'
import { hideFloatPopup, navigateToSettings, showFloatPopup } from '../../redux/actions'
import { DV_TAB_SETTINGS_PROFILE } from '../../utils/TabNavigationConstants'
import NavigationService from '../../utils/NavigationService'
import { translate } from '../../i18n/TranslationService'
import { KEEPS_CHAT_PROPS } from './annaKeepsChat'

/**
 * Assistant mode, desktop strip: the gold, right of the assistant. The strip's left side belongs to the
 * task pill there, so what stood beside the gold (the tasks done this month, the free quota or Premium)
 * opens below it with a click. Each entry leads where it always did, in the app: it acts first and then
 * leaves the chat (`onLeaveChat`; undefined where Alldone beside the chat shows it).
 */
export default function AnnaGoldMenu({ onLeaveChat }) {
    const dispatch = useDispatch()
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const premium = useSelector(state => state.loggedUser.premium?.status === PLAN_STATUS_PREMIUM)
    const [open, setOpen] = useState(false)
    const close = () => setOpen(false)
    useEscapeKey(close, { enabled: open })
    // Blocks the app's shortcuts while the menu is open, also when it goes with the strip.
    useEffect(() => {
        if (!open) return
        dispatch(showFloatPopup())
        return () => dispatch(hideFloatPopup())
    }, [open])

    if (isAnonymous) return null

    const openProfile = () => {
        dispatch(navigateToSettings({ selectedNavItem: DV_TAB_SETTINGS_PROFILE }))
        NavigationService.navigate('SettingsView')
    }
    // The entries navigate when pressed; the click then bubbles here.
    const leave = () => {
        close()
        onLeaveChat?.()
    }

    const menu = (
        <div
            className="anna-project-menu anna-gold-menu"
            role="dialog"
            aria-label={translate('Gold')}
            data-testid="anna-gold-menu"
            {...KEEPS_CHAT_PROPS}
        >
            <div className="anna-gold-menu-row">
                <span>{translate('Done tasks this month')}</span>
                <div onClick={leave}>
                    <TasksStatisticsArea compact />
                </div>
            </div>
            <div className="anna-gold-menu-row">
                <span>{translate(premium ? 'Premium' : 'Free quota')}</span>
                <div onClick={leave}>{premium ? <PremiumBar compact /> : <QuotaBar compact />}</div>
            </div>
            <button
                type="button"
                className="anna-gold-menu-profile"
                onClick={() => {
                    openProfile()
                    leave()
                }}
            >
                {translate('Open my profile')}
            </button>
        </div>
    )

    return (
        <div className="anna-gold" {...KEEPS_CHAT_PROPS}>
            <AppPopover
                content={menu}
                isOpen={open}
                onClickOutside={close}
                position={['bottom']}
                align="end"
                padding={8}
                useSheet={false}
            >
                <GoldArea containerStyle={goldStyle} onPress={() => setOpen(value => !value)} expanded={open} />
            </AppPopover>
        </div>
    )
}

const goldStyle = { marginRight: 0 }
