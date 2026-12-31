import React from 'react'
import renderer, { act } from 'react-test-renderer'

import ChatUnreadEmailsSource from './ChatUnreadEmailsSource'
import { useRegisterUnreadLinkedEmails } from './unreadEmailArchiveContext'

let mockAccess = true
jest.mock('react-redux', () => ({ useSelector: selector => selector({ loggedUser: { uid: 'u1' } }) }))
jest.mock('../../utils/SharedHelper', () => ({ __esModule: true, default: { accessGranted: () => mockAccess } }))
jest.mock('../../hooks/Chats/useGetUnreadChatMessages', () => () => ({ messages: ['message'] }))
jest.mock('./ChatDV/linkedEmailActions', () => ({ getLinkedEmailsFromMessages: () => [{ messageId: 'm1' }] }))
jest.mock('./unreadEmailArchiveContext', () => ({ useRegisterUnreadLinkedEmails: jest.fn() }))

const mount = () => {
    let tree
    act(() => {
        tree = renderer.create(
            <ChatUnreadEmailsSource projectId="p1" chat={{ id: 'c1', type: 'topics' }} unreadCommentIds={['1']} />
        )
    })
    return tree
}

beforeEach(() => {
    mockAccess = true
    useRegisterUnreadLinkedEmails.mockClear()
})

it('hands unread emails to the read sync, but offers none to "Archive emails" (AT-3448)', () => {
    expect(mount().toJSON()).toBeNull()
    expect(useRegisterUnreadLinkedEmails).toHaveBeenCalledWith('p1:c1', 'p1', [], [{ messageId: 'm1' }])
})

it('syncs nothing for someone without access', () => {
    mockAccess = false
    mount()
    expect(useRegisterUnreadLinkedEmails).toHaveBeenCalledWith('p1:c1', 'p1', [], [])
})
