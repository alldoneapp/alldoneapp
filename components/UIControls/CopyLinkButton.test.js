/** @jest-environment jsdom */

import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'

const mockIcons = []
jest.mock('../Icon', () => props => {
    mockIcons.push(props.name)
    return <span data-testid={`icon-${props.name}`} />
})
jest.mock('react-tooltip', () => () => null)
jest.mock('react-redux', () => ({ useSelector: selector => selector({ loggedUser: { sidebarExpanded: false } }) }))
const mockCopy = jest.fn()
jest.mock('../../utils/HelperFunctions', () => ({ copyTextToClipboard: (...args) => mockCopy(...args) }))
jest.mock('../../i18n/TranslationService', () => ({ translate: text => text }))

import CopyLinkButton, { COPIED_FEEDBACK_MS } from './CopyLinkButton'

// The "Link copied" tooltip only opens on a mouse click; on a phone, and in the iPhone Duo's column,
// the tap showed nothing at all (2026-12-14). The icon turns into a ✓ for a moment instead.
describe('CopyLinkButton', () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it('copies the link and shows a check mark for a moment', () => {
        render(<CopyLinkButton />)
        expect(screen.getByTestId('icon-link')).toBeTruthy()

        fireEvent.click(screen.getByTestId('copy-link-button'))
        expect(mockCopy).toHaveBeenCalledWith(window.location)
        expect(screen.getByTestId('icon-check')).toBeTruthy()

        act(() => jest.advanceTimersByTime(COPIED_FEEDBACK_MS))
        expect(screen.getByTestId('icon-link')).toBeTruthy()
    })
})
