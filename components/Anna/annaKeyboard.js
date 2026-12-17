/**
 * AT-3308: a plain Enter on a focused button, the key that activates it.
 *
 * Every mounted composer editor (CustomTextInput3) listens for keydown on the whole document and
 * cancels each Enter, wherever the focus is, so a native button anywhere beside an open chat never
 * receives the click the browser would synthesise from Enter (Space still works). Buttons that must
 * work from the keyboard beside the chat (the floating "Latest messages" pill and the chat card's
 * floating X) act on this in their own `onKeyDown`, which React runs before that document listener,
 * and `preventDefault` themselves so the browser's own click never doubles the action.
 */
export const isEnterActivation = event =>
    event.key === 'Enter' &&
    !event.repeat &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.nativeEvent?.isComposing
