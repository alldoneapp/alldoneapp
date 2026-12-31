import { useSelector } from 'react-redux'

import { getHomeMode, HOME_MODE_ASSISTANT } from '../../../utils/homeMode'

/**
 * Whoever has Home open the assistant ("Home opens" in the settings) writes to it there, so the app
 * shows neither the assistant line nor its Last comment. In the app mode the line is the way into the
 * assistant and stays.
 */
export default function useAssistantLineHidden() {
    return useSelector(state => getHomeMode(state.loggedUser) === HOME_MODE_ASSISTANT)
}
