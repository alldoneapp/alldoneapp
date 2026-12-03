import React, { useContext } from 'react'
import { useDispatch } from 'react-redux'

import Gold from '../../assets/svg/Gold'
import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'
import { navigateToSettings } from '../../redux/actions'
import NavigationService from '../../utils/NavigationService'
import { DV_TAB_SETTINGS_PREMIUM } from '../../utils/TabNavigationConstants'
import AnnaWorkspaceNavigationContext from './AnnaWorkspaceNavigationContext'

// The composer's refusal when the user has no Gold left. `AnnaConversation` keeps it in its error
// state as this marker instead of a sentence, so the notice can offer the way to more Gold.
export const ANNA_GOLD_REQUIRED = Object.freeze({ kind: 'anna_gold_required' })

/**
 * AT-3211: "You need Gold to talk with Anna" above the composer, with a way out. The button opens
 * Settings > Premium, the page that sells both the subscription and the one-time Gold pack, by the
 * same route the run-out-of-gold modal (`RunOutOfGoldAssistantModal`) and the header's Premium pill
 * use. Like a sidebar pick, it shows Alldone beside the chat (on a phone, in front of it), so the
 * conversation and the draft stay where they were. Outside the assistant shell the context is a
 * no-op and the app's navigation owns the view.
 */
export default function AnnaGoldNotice({ assistantName }) {
    const dispatch = useDispatch()
    const showAlldone = useContext(AnnaWorkspaceNavigationContext)

    const openPremium = () => {
        showAlldone()
        NavigationService.navigate('SettingsView')
        dispatch(navigateToSettings({ selectedNavItem: DV_TAB_SETTINGS_PREMIUM }))
    }

    return (
        <div className="anna-gold-notice">
            <span className="anna-gold-notice-coin" aria-hidden="true">
                <Gold width={28} height={28} id="annaGoldNotice" />
            </span>
            <p className="anna-gold-notice-text" role="alert">
                {translate(
                    "You're out of Gold for now. Get more with Premium or a one-time Gold pack to keep talking with %{assistantName}.",
                    { assistantName }
                )}
            </p>
            <button type="button" className="anna-gold-notice-cta" onClick={openPremium}>
                <Icon name="crown" size={16} color="currentColor" />
                <span>{translate('View Premium')}</span>
            </button>
        </div>
    )
}
