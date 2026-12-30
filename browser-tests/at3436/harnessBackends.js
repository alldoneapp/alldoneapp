// Records what the controls of the All projects line would have sent to the backend (see setup.js).
const record =
    name =>
    async (...args) => {
        window.__backendCalls.push({ name, args })
    }
window.__backendCalls = []

export const markMessagesAsRead = record('markMessagesAsRead')
export const archiveAndMarkReadLinkedEmails = record('archiveAndMarkReadLinkedEmails')
export const syncEmailCommentsReadState = async () => {}
export const updateShowAllProjectsByTime = record('updateShowAllProjectsByTime')
