// AT-3189: "Remove from project" keeps the member's content by default. Deleting it is a separate,
// unchecked opt-in (member themselves or project creator only) that needs a second confirmation,
// which Enter cannot give.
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
jest.mock('../../../../utils/backends/firestore', () => ({ unwatch: jest.fn(), watchProject: jest.fn() }))
jest.mock('../../../../utils/backends/Users/usersFirestore', () => ({
    kickUserFromProject: jest.fn(async () => {}),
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
            <TouchableOpacity onPress={onPress} disabled={disabled} accessibilityRole="button">
                <Text>{title}</Text>
            </TouchableOpacity>
        )
    }
})

import { kickUserFromProject } from '../../../../utils/backends/Users/usersFirestore'
import KickUserConfirmPopup from './KickUserConfirmPopup'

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
})
afterEach(cleanup)

describe('KickUserConfirmPopup', () => {
    it('says content is kept and removes without deleting for a regular member', async () => {
        renderPopup()
        expect(screen.getByText('memberRemoval remove title')).toBeTruthy()
        expect(screen.getByText('memberRemoval remove body')).toBeTruthy()
        expect(screen.queryByTestId('kick-user-delete-content-toggle')).toBeNull()

        await press('memberRemoval remove button')
        expect(kickUserFromProject).toHaveBeenCalledWith('p', 'removed', { deleteContent: false })
        expect(hidePopup).toHaveBeenCalled()
    })

    it('offers deletion to the project creator unchecked, and a plain remove keeps content', async () => {
        mockLoggedUid = 'creator'
        renderPopup()
        const toggle = screen.getByTestId('kick-user-delete-content-toggle')
        expect(toggle.getAttribute('aria-checked')).toBe('false')
        expect(screen.getByText('icon:square')).toBeTruthy()

        await press('memberRemoval remove button')
        expect(kickUserFromProject).toHaveBeenCalledWith('p', 'removed', { deleteContent: false })
    })

    it('asks for a second, irreversible confirmation before deleting, and Enter does not confirm it', async () => {
        mockLoggedUid = 'creator'
        renderPopup()
        await act(async () => {
            fireEvent.click(screen.getByTestId('kick-user-delete-content-toggle'))
        })
        await press('memberRemoval continue button')

        expect(kickUserFromProject).not.toHaveBeenCalled()
        expect(screen.getByText('memberRemoval confirm title')).toBeTruthy()
        expect(screen.getByText('memberRemoval confirm body')).toBeTruthy()

        await act(async () => {
            fireEvent.keyDown(document, { key: 'Enter' })
        })
        expect(kickUserFromProject).not.toHaveBeenCalled()

        await press('memberRemoval delete button')
        expect(kickUserFromProject).toHaveBeenCalledWith('p', 'removed', { deleteContent: true })
    })

    it('goes back from the deletion confirmation without removing anyone', async () => {
        mockLoggedUid = 'creator'
        renderPopup()
        await act(async () => {
            fireEvent.click(screen.getByTestId('kick-user-delete-content-toggle'))
        })
        await press('memberRemoval continue button')
        await press('Back')

        expect(kickUserFromProject).not.toHaveBeenCalled()
        expect(hidePopup).not.toHaveBeenCalled()
        expect(screen.getByText('memberRemoval remove title')).toBeTruthy()
    })

    it('uses leave copy and lets a member leaving opt into deleting their own content', async () => {
        mockLoggedUid = 'removed'
        renderPopup('removed')
        expect(screen.getByText('memberRemoval leave title')).toBeTruthy()
        expect(screen.getByText('memberRemoval delete own option')).toBeTruthy()

        await press('memberRemoval leave button')
        expect(kickUserFromProject).toHaveBeenCalledWith('p', 'removed', { deleteContent: false })
    })
})
