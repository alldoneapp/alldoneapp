import { createContext, useCallback, useContext } from 'react'

import { translate } from '../../../../../i18n/TranslationService'

// A card's `reply` action posts its text as the clicking person's own message, exactly as if they
// had typed it, so it is visible in the thread and the assistant answers it like any message.
// A surface with its own send path (Anna's conversation queue) provides it here; every other chat
// sends through the same createObjectMessage call as its composer.
export const ChatUiReplyContext = createContext(null)

// Required lazily, like the browser approval card's backend: a static import pulls the redux store
// and the Firebase client into every suite that renders a chat message.
const chatsComments = () => require('../../../../../utils/backends/Chats/chatsComments')
const helperFunctions = () => require('../../../../Feeds/Utils/HelperFunctions')
const reduxStore = () => require('../../../../../redux/store').default
const connectionState = () => require('../../../../../utils/connectionState')

export function useChatUiReply({ projectId, objectType, objectId, assistantId }) {
    const provided = useContext(ChatUiReplyContext)
    return useCallback(
        async text => {
            if (provided) return provided(text)
            if (connectionState().isBrowserOffline()) {
                const error = new Error(translate('chat_ui_offline'))
                error.code = 'offline'
                throw error
            }
            const user = reduxStore().getState().loggedUser || {}
            if (!(user.gold > 0)) throw new Error(translate('chat_ui_need_gold'))
            const { STAYWARD_COMMENT } = helperFunctions()
            return chatsComments().createObjectMessage(
                projectId,
                objectId,
                text,
                objectType,
                objectType === 'tasks' ? STAYWARD_COMMENT : null,
                null,
                null,
                false,
                // The card's own assistant answers the reply, as it would a typed message to it.
                true,
                assistantId || null
            )
        },
        [provided, projectId, objectType, objectId, assistantId]
    )
}
