// AT-3189: "Remove from project" keeps the member's content by default. Deleting it is a separate,
// unchecked opt-in (member themselves or project creator only) that needs a second confirmation,
// which Enter cannot give.
// Follow-up: the removal is a server operation. The dialog shows progress until the server reports
// it completed, "still finishing" for a slow or interrupted call, and an actionable failure.
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

let mockLoggedUid = 'actor'
const mockProject = { id: 'p', creatorId: 'creator', userIds: ['creator', 'actor', 'removed'] }

jest.mock('react-redux', () => ({
    useSelector: fn => fn({ smallScreenNavigation: true, loggedUser: { uid: mockLoggedUid } }),
}))
jest.mock('../../../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => ({ administratorUser: { uid: 'admin' } }) },
}))
jest.mock('../../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { getProjectById: () => mockProject },
}))
jest.mock('../../../../utils/BackendBridge', () => ({ __esModule: true, default: { removeProject: jest.fn() } }))
jest.mock('../../../../utils/HelperFunctions', () => ({ applyPopoverWidth: () => ({}) }))
jest.mock('../../../../utils/backends/firestore', () => ({
    reloadApp: jest.fn(),
    unwatch: jest.fn(),
    watchProject: jest.fn(),
}))
let mockOperationIds = 0
jest.mock('../../../../utils/backends/Projects/projectMemberRemoval', () => ({
    MEMBER_REMOVAL_STATES: { COMPLETED: 'completed', FAILED: 'failed', PENDING: 'pending' },
    MEMBER_REMOVAL_SLOW_AFTER_MS: 20000,
    runProjectMemberRemoval: jest.fn(),
    createMemberRemovalOperationId: () => `op-generated-${++mockOperationIds}`,
    canDeleteMemberContent: (project, actorId, removedUserId) =>
        actorId === removedUserId || actorId === project.creatorId,
}))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../../Icon', () => {
    const { Text } = require('react-native')
    return function MockIcon({ name }) {
        return <Text>{`icon:${name}`}</Text>
    }
})
jest.mock('../../../UIControls/Button', () => {
    const { Text, TouchableOpacity } = require('react-native')
    return function MockButton({ title, onPress, disabled }) {
        return (
            <TouchableOpacity
                onPress={onPress}
                disabled={disabled}
                accessibilityRole="button"
                testID={`button:${title}`}
            >
                <Text>{title}</Text>
            </TouchableOpacity>
        )
    }
})

import { reloadApp } from '../../../../utils/backends/firestore'
import { runProjectMemberRemoval } from '../../../../utils/backends/Projects/projectMemberRemoval'
import KickUserConfirmPopup from './KickUserConfirmPopup'

// A removal the test settles by hand, like a server operation that takes its time.
let settle
let lastRun
const deferRemoval = () => {
    runProjectMemberRemoval.mockImplementation(
        (params, options) =>
            new Promise(resolve => {
                lastRun = { params, options }
                settle = resolve
            })
    )
}
const finishWith = async outcome => {
    await act(async () => {
        settle(outcome)
    })
}
const isDisabled = title => {
    const node = screen.getByTestId(`button:${title}`)
    return node.getAttribute('aria-disabled') === 'true' || node.hasAttribute('disabled')
}

const hidePopup = jest.fn()
const renderPopup = (userId = 'removed') =>
    render(<KickUserConfirmPopup projectId="p" userId={userId} hidePopup={hidePopup} />)
const press = async text => {
    await act(async () => {
        fireEvent.click(screen.getByText(text))
    })
}

beforeEach(() => {
    jest.clearAllMocks()
    mockLoggedUid = 'actor'
    deferRemoval()
})
afterEach(cleanup)

describe('KickUserConfirmPopup', () => {
    it('says content is kept, shows progress, and reports success only after the server completed', async () => {
        renderPopup()
        expect(screen.getByText('memberRemoval remove title')).toBeTruthy()
        expect(screen.getByText('memberRemoval remove body')).toBeTruthy()
        expect(screen.queryByTestId('kick-user-delete-content-toggle')).toBeNull()

        await press('memberRemoval remove button')
        expect(runProjectMemberRemoval).toHaveBeenCalledWith(
            { projectId: 'p', userId: 'removed', deleteContent: false, operationId: 'op-generated-1' },
            expect.objectContaining({ signal: expect.anything(), onUpdate: expect.any(Function) })
        )

        // In progress: announced politely, nothing to press, no success yet.
        const status = screen.getByTestId('kick-user-removal-status')
        expect(status.getAttribute('role')).toBe('status')
        expect(status.getAttribute('aria-busy')).toBe('true')
        expect(screen.getByText('memberRemoval progress removing title')).toBeTruthy()
        expect(screen.getByText('memberRemoval progress body')).toBeTruthy()
        expect(isDisabled('Close')).toBe(true)
        expect(screen.queryByText('memberRemoval done removed title')).toBeNull()
        expect(hidePopup).not.toHaveBeenCalled()

        await finishWith({ state: 'completed' })
        expect(screen.getByText('memberRemoval done removed title')).toBeTruthy()
        expect(screen.getByText('memberRemoval done kept body')).toBeTruthy()
        expect(hidePopup).not.toHaveBeenCalled()

        await press('memberRemoval done button')
        expect(hidePopup).toHaveBeenCalled()
        expect(reloadApp).not.toHaveBeenCalled()
    })

    it('cannot be submitted twice: Enter or a second press during the operation starts nothing', async () => {
        renderPopup()
        await press('memberRemoval remove button')
        await act(async () => {
            fireEvent.keyDown(document, { key: 'Enter' })
        })
        expect(screen.queryByText('memberRemoval remove button')).toBeNull()
        expect(runProjectMemberRemoval).toHaveBeenCalledTimes(1)
    })

    it('offers deletion to the project creator unchecked, and a plain remove keeps content', async () => {
        mockLoggedUid = 'creator'
        renderPopup()
        const toggle = screen.getByTestId('kick-user-delete-content-toggle')
        expect(toggle.getAttribute('aria-checked')).toBe('false')
        expect(screen.getByText('icon:square')).toBeTruthy()

        await press('memberRemoval remove button')
        expect(lastRun.params).toMatchObject({ deleteContent: false })
    })

    it('asks for a second, irreversible confirmation before deleting, and Enter does not confirm it', async () => {
        mockLoggedUid = 'creator'
        renderPopup()
        await act(async () => {
            fireEvent.click(screen.getByTestId('kick-user-delete-content-toggle'))
        })
        await press('memberRemoval continue button')

        expect(runProjectMemberRemoval).not.toHaveBeenCalled()
        expect(screen.getByText('memberRemoval confirm title')).toBeTruthy()
        expect(screen.getByText('memberRemoval confirm body')).toBeTruthy()

        await act(async () => {
            fireEvent.keyDown(document, { key: 'Enter' })
        })
        expect(runProjectMemberRemoval).not.toHaveBeenCalled()

        await press('memberRemoval delete button')
        expect(lastRun.params).toMatchObject({ deleteContent: true })
        expect(screen.getByText('memberRemoval progress deleting body')).toBeTruthy()

        await finishWith({ state: 'completed' })
        expect(screen.getByText('memberRemoval done deleted body')).toBeTruthy()
    })

    it('goes back from the deletion confirmation without removing anyone', async () => {
        mockLoggedUid = 'creator'
        renderPopup()
        await act(async () => {
            fireEvent.click(screen.getByTestId('kick-user-delete-content-toggle'))
        })
        await press('memberRemoval continue button')
        await press('Back')

        expect(runProjectMemberRemoval).not.toHaveBeenCalled()
        expect(hidePopup).not.toHaveBeenCalled()
        expect(screen.getByText('memberRemoval remove title')).toBeTruthy()
    })

    it('uses leave copy, and a member leaving starts over without the project once it is done', async () => {
        mockLoggedUid = 'removed'
        renderPopup('removed')
        expect(screen.getByText('memberRemoval leave title')).toBeTruthy()
        expect(screen.getByText('memberRemoval delete own option')).toBeTruthy()

        await press('memberRemoval leave button')
        expect(lastRun.params).toMatchObject({ userId: 'removed', deleteContent: false })
        expect(screen.getByText('memberRemoval progress leaving title')).toBeTruthy()

        await finishWith({ state: 'completed' })
        expect(screen.getByText('memberRemoval done left title')).toBeTruthy()
        expect(reloadApp).not.toHaveBeenCalled()
        await press('memberRemoval done button')
        expect(hidePopup).toHaveBeenCalled()
        expect(reloadApp).toHaveBeenCalled()
    })

    it('shows an interrupted connection as pending, not as an error, and lets the user close', async () => {
        renderPopup()
        await press('memberRemoval remove button')
        await act(async () => {
            lastRun.options.onUpdate({ state: 'pending', ambiguous: true })
        })
        expect(screen.getByText('memberRemoval pending title')).toBeTruthy()
        expect(screen.getByText('memberRemoval pending connection body')).toBeTruthy()
        expect(screen.getByTestId('kick-user-removal-status').getAttribute('role')).toBe('status')
        expect(screen.queryByText('memberRemoval failed title')).toBeNull()
        expect(isDisabled('Close')).toBe(false)

        await press('Close')
        expect(lastRun.options.signal.aborted).toBe(true)
        expect(hidePopup).toHaveBeenCalled()
    })

    it('says the server is still finishing when the operation takes long', async () => {
        jest.useFakeTimers()
        try {
            renderPopup()
            await press('memberRemoval remove button')
            await act(async () => {
                jest.advanceTimersByTime(20000)
            })
            expect(screen.getByText('memberRemoval pending title')).toBeTruthy()
            expect(screen.getByText('memberRemoval pending body')).toBeTruthy()
        } finally {
            jest.useRealTimers()
        }
    })

    it('reports a failed cleanup as an alert and retries the same operation', async () => {
        renderPopup()
        await press('memberRemoval remove button')
        await finishWith({ state: 'failed', reason: 'cleanup_failed', retryable: true, membershipRemoved: true })

        const status = screen.getByTestId('kick-user-removal-status')
        expect(status.getAttribute('role')).toBe('alert')
        expect(screen.getByText('memberRemoval failed partial title')).toBeTruthy()
        expect(screen.getByText('memberRemoval error cleanup failed')).toBeTruthy()
        expect(screen.queryByText('memberRemoval done removed title')).toBeNull()

        await press('memberRemoval retry button')
        expect(runProjectMemberRemoval).toHaveBeenCalledTimes(2)
        expect(runProjectMemberRemoval.mock.calls[1][0]).toEqual(runProjectMemberRemoval.mock.calls[0][0])
        await finishWith({ state: 'completed' })
        expect(screen.getByText('memberRemoval done removed title')).toBeTruthy()
    })

    it('explains a refusal without offering a pointless retry', async () => {
        renderPopup()
        await press('memberRemoval remove button')
        await finishWith({ state: 'failed', reason: 'already_removed', retryable: false })
        expect(screen.getByText('memberRemoval failed title')).toBeTruthy()
        expect(screen.getByText('memberRemoval error already removed')).toBeTruthy()
        expect(screen.queryByText('memberRemoval retry button')).toBeNull()
        await press('Close')
        expect(hidePopup).toHaveBeenCalled()
    })
})
