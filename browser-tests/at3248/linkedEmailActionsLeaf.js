// Use real email extraction but never contact a mailbox in the browser fixture.
export * from '../../components/ChatsView/ChatDV/linkedEmailActions.js'

export const archiveAndMarkReadLinkedEmails = async emails => {
    window.__archived = emails.map(email => email.messageId)
}
