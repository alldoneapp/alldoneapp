// AT-3240: a VM question ("Claude needs your input before continuing.") is written into the VM's
// live status comment. The runner now re-dates that comment when the question is asked; these tests
// pin that the task chat then shows the question as the newest message, keeps later messages after
// it, and shows the same order after a reload (fresh listener and restored cache).
import React from 'react'
import renderer, { act } from 'react-test-renderer'
import useGetMessages from './useGetMessages'
import { commentOutbox } from '../../utils/backends/Chats/commentOutbox'
import { createAnnaMessageCache } from '../../components/Anna/annaMessageCache'

let mockNext
jest.mock('react-redux', () => ({
    useSelector: selector => selector({ loggedUser: { uid: 'user' } }),
    useDispatch: () => jest.fn(),
}))
jest.mock('../../redux/actions', () => ({}))
jest.mock('../../redux/store', () => ({ getState: () => ({ loggedUser: { uid: 'user' } }) }))
jest.mock('../../components/AdminPanel/Assistants/assistantsHelper', () => ({}))
jest.mock('../../utils/redux/loadingOperation', () => ({
    subscribeWithLoading: (_name, subscribe, next, { onError } = {}) => subscribe(next, onError || jest.fn()),
}))
jest.mock('../../utils/backends/Chats/chatsComments', () => ({
    watchComments: (_project, _type, _object, _key, _limit, next) => {
        mockNext = next
    },
}))
jest.mock('../../utils/backends/firestore', () => ({ unwatch: jest.fn() }))

let tree, messages
const Harness = ({ objectType = 'tasks', objectId = 'task', cache = null }) => {
    messages = useGetMessages(false, false, 'project', objectId, objectType, 50, cache)
    return null
}
const mount = props =>
    act(() => {
        tree = renderer.create(<Harness {...props} />)
    })
const ids = () => messages.map(message => message.id)

beforeEach(() => {
    localStorage.clear()
    commentOutbox.configure({ activeUser: () => 'user', canSend: () => false, send: jest.fn() })
})
afterEach(() => act(() => tree?.unmount()))

// The thread as the 08.12.2026 report had it: the VM status comment was created when the VM
// started, before the assistant's handoff reply and before anything said while the VM worked.
const request = { id: 'request', creatorId: 'user', created: 1000, commentText: 'Work on this in the VM' }
const vmWorking = {
    id: 'vm-status',
    creatorId: 'assistant',
    fromAssistant: true,
    created: 1001,
    commentText: '🖥️ Working with Claude in a VM…',
    assistantRun: { kind: 'vm_job', status: 'running' },
}
const handoff = { id: 'handoff', creatorId: 'assistant', fromAssistant: true, created: 1002, commentText: 'Handing…' }
const meanwhile = { id: 'meanwhile', creatorId: 'user', created: 1500, commentText: 'Also check the popup' }
// What writeStatusComment stores for awaiting_user: created = interaction.createdAt.
const vmQuestion = {
    ...vmWorking,
    created: 2000,
    commentText: '💬 Claude needs your input before continuing.',
    assistantRun: { kind: 'vm_job', status: 'awaiting_user', interaction: { kind: 'clarification', createdAt: 2000 } },
}
const later = { id: 'later', creatorId: 'user', created: 3000, commentText: 'Answer in a normal comment' }

it('shows a VM question that arrives after older messages as the newest message', () => {
    mount()
    act(() => mockNext([meanwhile, handoff, vmWorking, request]))
    expect(ids()).toEqual(['request', 'vm-status', 'handoff', 'meanwhile'])

    act(() => mockNext([vmQuestion, meanwhile, handoff, request]))
    expect(ids()).toEqual(['request', 'handoff', 'meanwhile', 'vm-status'])
    expect(messages[messages.length - 1].assistantRun.status).toBe('awaiting_user')
})

it('keeps messages written after the question below it, also after the run resumes', () => {
    mount()
    act(() => mockNext([later, vmQuestion, meanwhile, handoff, request]))
    expect(ids()).toEqual(['request', 'handoff', 'meanwhile', 'vm-status', 'later'])

    // Answering rewrites the same comment ("Resuming the VM task…") without touching created.
    const resumed = { ...vmQuestion, commentText: 'Resuming the VM task…', assistantRun: { status: 'running' } }
    act(() => mockNext([later, resumed, meanwhile, handoff, request]))
    expect(ids()).toEqual(['request', 'handoff', 'meanwhile', 'vm-status', 'later'])
})

it('keeps the question last after a reload, from a fresh listener and from a restored cache', () => {
    // Fresh listener: Firestore returns the page newest-first.
    mount()
    act(() => mockNext([vmQuestion, meanwhile, handoff, request]))
    expect(ids()).toEqual(['request', 'handoff', 'meanwhile', 'vm-status'])
    act(() => tree.unmount())

    // Task chats always reload from the listener. Anna threads (which can host a VM too) paint
    // first from a restored cache that may still hold the pre-question row; the cached snapshot
    // carries the re-dated one, which must replace it by id and re-sort, not keep its old slot.
    const objectId = 'AnnaChat20261208user'
    const scope = { userId: 'user', projectId: 'project', objectId, chatType: 'topics', limit: 50 }
    const cache = createAnnaMessageCache()
    cache.write(scope, [request, vmWorking, handoff, meanwhile])
    mount({ cache, objectType: 'topics', objectId })
    expect(ids()).toEqual(['request', 'vm-status', 'handoff', 'meanwhile'])
    act(() => mockNext([vmQuestion], { fromCache: true, hasPendingWrites: false }))
    expect(ids()).toEqual(['request', 'handoff', 'meanwhile', 'vm-status'])
})
