import { getSavedAnnaLayout } from './annaMode'

// AT-3356: the mode a person works in, stored in `users/{uid}.homeMode`. It decides what the Home
// button opens and which view the app starts in:
// - assistant ("agent first"): the assistant's chat
// - app ("app first"): the open tasks of all projects
export const HOME_MODE_ASSISTANT = 'assistant'
export const HOME_MODE_APP = 'app'

// New accounts start with the assistant (getNewDefaultUser).
export const DEFAULT_HOME_MODE = HOME_MODE_ASSISTANT

export const getStoredHomeMode = user =>
    [HOME_MODE_ASSISTANT, HOME_MODE_APP].includes(user?.homeMode) ? user.homeMode : null

// Accounts from before the field have no mode until they pick one. Theirs is the view this device
// last showed, which is what it already starts in (restoreAnnaLayout), so nothing changes for them.
export const getHomeMode = user => {
    if (user?.isAnonymous) return HOME_MODE_APP
    const stored = getStoredHomeMode(user)
    if (stored) return stored
    return ['chat', 'split'].includes(getSavedAnnaLayout()) ? HOME_MODE_ASSISTANT : HOME_MODE_APP
}
