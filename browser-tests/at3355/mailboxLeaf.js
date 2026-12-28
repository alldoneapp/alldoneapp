// The mailbox: every action is recorded, nothing leaves the page.
const record = (name, ...args) => {
    window.__calls = [...(window.__calls || []), { name, args }]
}
export const performEmailLineAction = async (connectionId, action) => record('mailbox', connectionId, action)
export const syncEmailCommentsReadState = async () => {}
export const resetEmailCommentReadSyncCooldown = () => {}
export const isEmailAuthExpiredError = () => false
export const fetchEmailLineSummary = async () => null
export const invalidateEmailLineSummaryCooldown = () => {}
export const reconcileEmailLineLabelCount = () => {}
export const getCachedEmailLineSections = () => null
export const cacheEmailLineSections = () => {}
export const listEmailLineMessages = async () => ({ messages: [] })
export const submitEmailLabelFeedback = async () => {}
export const performEmailLineSweepInBackground = async () => {}
export const fetchEmailLineMessageStates = async () => ({})
