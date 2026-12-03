import { createContext, useCallback, useContext } from 'react'

import { translate } from '../../../../../i18n/TranslationService'

// A card's reply (a chip, a reply button, a form sent as a reply) posts its text as the pressing
// person's own message, exactly as if they had typed it, so it is visible in the thread and the
// assistant answers it like any message. A surface with its own send path (Anna's conversation
// queue) provides it here; every other chat sends through the same createObjectMessage call as its
// composer.
//
// The provided function and the default one take `(text, { id, checkOnly })`:
//   checkOnly – only run the checks that would refuse the post (offline, Gold, a call in progress)
//               and throw their reason; the card does this BEFORE it records the answer, so an answer
//               is not recorded that cannot be posted;
//   id        – the message id the server chose when it recorded the answer (chatUiActionSecondGen),
//               so a retried post writes the same message once (commitCommentOnce skips an existing
//               id, and the assistant run for one message id runs once).
export const ChatUiReplyContext = createContext(null)

// Required lazily, like the browser approval card's backend: a static import pulls the redux store
// and the Firebase client into every suite that renders a chat message.
const chatsComments = () => require('../../../../../utils/backends/Chats/chatsComments')
const helperFunctions = () => require('../../../../Feeds/Utils/HelperFunctions')
const reduxStore = () => require('../../../../../redux/store').default
const connectionState = () => require('../../../../../utils/connectionState')

export const offlineError = () => Object.assign(new Error(translate('chat_ui_offline')), { code: 'offline' })

export function useChatUiReply({ projectId, objectType, objectId, assistantId }) {
    const provided = useContext(ChatUiReplyContext)
    return useCallback(
        async (text, options = {}) => {
            if (provided) return provided(text, options)
            if (connectionState().isBrowserOffline()) throw offlineError()
            const user = reduxStore().getState().loggedUser || {}
            if (!(user.gold > 0)) throw new Error(translate('chat_ui_need_gold'))
            if (options.checkOnly) return null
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
                // The card's own assistant answers the reply, as it would a typed message to it. A card
                // an MCP client posted has no assistant (AT-3209): its reply is like any typed message,
                // and the thread's own setting decides whether an assistant answers.
                assistantId ? true : null,
                assistantId || null,
                null,
                options.id ? { id: options.id } : null
            )
        },
        [provided, projectId, objectType, objectId, assistantId]
    )
}
