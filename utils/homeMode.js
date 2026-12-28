// AT-3356: the mode a person works in, stored in `users/{uid}.homeMode`. It decides what the Home
// button opens, which view the app starts in, and where clearing the last unread messages of the Chats
// list leads (AT-3380, ChatsView/lastUnreadRedirect.js):
// - assistant ("agent first"): the assistant's chat
// - app ("app first"): the open tasks of all projects (after the unread messages: the last task list)
// Only the "Home opens" setting (SettingsView/Customizations/Properties/HomeMode.js) changes it.
// Opening or leaving the chat never does: then Home could only ever lead to the view already shown.
export const HOME_MODE_ASSISTANT = 'assistant'
export const HOME_MODE_APP = 'app'

// For new accounts (getNewDefaultUser) and for everyone who has not set a mode.
export const DEFAULT_HOME_MODE = HOME_MODE_ASSISTANT

export const getHomeMode = user => {
    if (user?.isAnonymous) return HOME_MODE_APP
    return [HOME_MODE_ASSISTANT, HOME_MODE_APP].includes(user?.homeMode) ? user.homeMode : DEFAULT_HOME_MODE
}
