/** @jest-environment jsdom */

import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { InStatusColumnSlotContext } from '../TopBar/StatusColumn/statusColumnSlotContext'
import DvSearchButton from './DvSearchButton'

const mockDispatch = jest.fn()
jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: selector => selector({ loggedUser: { sidebarExpanded: false } }),
}))
jest.mock('../Icon', () => ({ name }) => <span data-testid={name} />)
jest.mock('../../i18n/TranslationService', () => ({ translate: () => 'Suche' }))
jest.mock('../../redux/actions', () => ({
    setSearchText: text => ({ text }),
    showGlobalSearchPopup: flag => ({ flag }),
}))

it('keeps search named but icon-only in the Duo column even with the wide detail layout', () => {
    const { rerender } = render(<DvSearchButton />)
    expect(screen.getByText('Suche')).toBeTruthy()

    rerender(
        <InStatusColumnSlotContext.Provider value={true}>
            <DvSearchButton />
        </InStatusColumnSlotContext.Provider>
    )
    expect(screen.queryByText('Suche')).toBeNull()
    expect(screen.getByTestId('search')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Suche' }))
    expect(mockDispatch.mock.calls).toEqual([[{ text: '' }], [{ flag: false }]])
})
