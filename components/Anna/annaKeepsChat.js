// The top bars' controls belong to the app: in assistant mode a click on one leaves the chat first
// (AnnaShell). What carries this mark does not: the task pill and the gold menu open over the chat and
// leave it themselves where they lead into the app, the phone's ⋯ only opens the row below it. Their
// popovers need it too: a portal's clicks pass the bar's capture handler as React children.
export const KEEPS_CHAT_PROPS = { 'data-anna-keeps-chat': 'true' }
export const KEEPS_CHAT_DATASET = { annaKeepsChat: 'true' }

export const keepsChat = event => !!event?.target?.closest?.('[data-anna-keeps-chat]')
