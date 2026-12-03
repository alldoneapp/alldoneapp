import { translate } from '../../../../../i18n/TranslationService'
import { chatUiErrorText } from './chatUiErrors'
import { offlineError } from './chatUiReply'

// One press on a chat card goes to `chatUiActionSecondGen` (functions/Assistant/chatUi/
// chatUiActionCallable.js). The request names only WHERE it was pressed; what happens is read from
// the stored card on the server. The answer is `{ ok, status, state, alreadyAnswered, reply }`:
// `state` is the card's saved outcome, `reply` ({ text, messageId }) is set when the press was this
// person's reply, which the card then posts under that id.
//
// Required lazily for the same reason as chatUiReply.js.
const firestoreBackend = () => require('../../../../../utils/backends/firestore')
const connectionState = () => require('../../../../../utils/connectionState')

export async function pressChatCard({ projectId, objectType, objectId, commentId, surfaceId, componentId, values }) {
    // Online only: fail at once with code 'offline' instead of waiting for the SDK's timeout.
    if (connectionState().isBrowserOffline()) throw offlineError()
    try {
        return await firestoreBackend().runHttpsCallableFunction('chatUiActionSecondGen', {
            projectId,
            objectType,
            objectId,
            commentId,
            surfaceId,
            componentId,
            ...(values ? { values } : {}),
        })
    } catch (error) {
        if (error?.code === 'offline') throw offlineError()
        // The server names the failure (`details.reason`); its English message is the fallback.
        const message = typeof error?.message === 'string' && error.message ? error.message : ''
        const text = chatUiErrorText(error?.details?.reason, error?.details?.vars, message)
        throw Object.assign(new Error(text || translate('chat_ui_send_failed')), { code: error?.code || '' })
    }
}
