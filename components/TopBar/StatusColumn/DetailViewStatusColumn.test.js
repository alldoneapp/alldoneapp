/** @jest-environment jsdom */

import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'

jest.mock('../../Icon', () => () => null)
jest.mock('../../CapacitorShell/ShellInsetPainter', () => ({ SYSTEM_INSET_PAINT_Z_INDEX: 100 }))
let mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
jest.mock('../../../utils/safeAreaInsets', () => ({
    ...jest.requireActual('../../../utils/safeAreaInsets'),
    getSafeAreaInsets: () => mockInsets,
}))

import DetailViewStatusColumn, {
    DETAIL_COLUMN_ACTIONS,
    DETAIL_COLUMN_BACK,
    DETAIL_COLUMN_PRIMARY,
    StatusColumnSlot,
    useDetailViewInColumn,
} from './DetailViewStatusColumn'
import useStatusColumn, { resetStatusColumnClaims } from './useStatusColumn'
import { useInStatusColumnSlot } from './statusColumnSlotContext'

const DUO = { top: 0, right: 84, bottom: 34, left: 0 }

const Header = ({ onBack, enabled = true }) => (
    <DetailViewStatusColumn enabled={enabled}>
        <div data-testid="header">
            <StatusColumnSlot slot={DETAIL_COLUMN_BACK}>
                {size => (
                    <button type="button" data-testid={size ? 'back-in-column' : 'back-in-header'} onClick={onBack} />
                )}
            </StatusColumnSlot>
            <InColumnProbe />
        </div>
    </DetailViewStatusColumn>
)

const InColumnProbe = () => <span data-testid={useDetailViewInColumn() ? 'header-in-column' : 'header-in-row'} />

describe('DetailViewStatusColumn', () => {
    beforeEach(() => {
        window.innerWidth = 466
        window.innerHeight = 678
    })
    afterEach(() => {
        mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
        act(() => resetStatusColumnClaims())
    })

    it('leaves the header as it is without a status-bar column', () => {
        render(<Header />)

        expect(screen.getByTestId('back-in-header')).toBeTruthy()
        expect(screen.getByTestId('header-in-row')).toBeTruthy()
    })

    it('puts the back button into the column on the iPhone Duo', () => {
        mockInsets = DUO
        const onBack = jest.fn()
        render(<Header onBack={onBack} />)

        const back = screen.getByTestId('back-in-column')
        expect(screen.getByTestId('header').contains(back)).toBe(false)
        expect(screen.getByTestId(`status-column-${DETAIL_COLUMN_BACK}`).contains(back)).toBe(true)
        fireEvent.click(back)
        expect(onBack).toHaveBeenCalled()
    })

    const Topic = () => (
        <DetailViewStatusColumn withPrimary actionCount={1}>
            <div data-testid="composer">
                <StatusColumnSlot slot={DETAIL_COLUMN_PRIMARY}>
                    <button type="button" data-testid="send" />
                </StatusColumnSlot>
            </div>
        </DetailViewStatusColumn>
    )

    it('leaves room for the global add button below Send while reading', () => {
        mockInsets = DUO
        render(<Topic />)
        const primary = screen.getByTestId('status-column-primary')
        expect(primary.contains(screen.getByTestId('send'))).toBe(true)
        expect(primary.style.bottom).toBe('86px')
    })

    it('keeps Send inline if the keyboard and a live activity leave too little room for both actions', () => {
        mockInsets = DUO
        window.innerHeight = 320
        window.__alldoneStatusColumnTop = 214
        document.documentElement.classList.add('app-keyboard-visible')
        try {
            render(<Topic />)
            expect(screen.getByTestId('composer').contains(screen.getByTestId('send'))).toBe(true)
        } finally {
            delete window.__alldoneStatusColumnTop
            document.documentElement.classList.remove('app-keyboard-visible')
        }
    })

    it('hides a capsule nothing fills', () => {
        mockInsets = DUO
        render(<Header />)

        expect(screen.getByTestId(`status-column-${DETAIL_COLUMN_BACK}`).style.display).not.toBe('none')
        expect(screen.getByTestId(`status-column-${DETAIL_COLUMN_ACTIONS}`).style.display).toBe('none')
    })

    it('keeps the header in its row where the view does not use the column (fullscreen)', () => {
        mockInsets = DUO
        render(<Header enabled={false} />)

        expect(screen.getByTestId('back-in-header')).toBeTruthy()
    })

    // "Link kopieren" did not fit the 50px capsule (2026-12-14): buttons drop their labels there.
    const LabelProbe = () => <span data-testid={useInStatusColumnSlot() ? 'icon-only' : 'with-label'} />
    const Actions = () => (
        <DetailViewStatusColumn>
            <StatusColumnSlot slot={DETAIL_COLUMN_ACTIONS}>
                <LabelProbe />
            </StatusColumnSlot>
        </DetailViewStatusColumn>
    )

    it('tells the buttons in a column capsule to drop their labels', () => {
        mockInsets = DUO
        render(<Actions />)

        expect(
            screen.getByTestId(`status-column-${DETAIL_COLUMN_ACTIONS}`).contains(screen.getByTestId('icon-only'))
        ).toBe(true)
    })

    it('keeps the labels in the header row', () => {
        render(<Actions />)

        expect(screen.getByTestId('with-label')).toBeTruthy()
    })

    // A header button that opens a bottom sheet hands the column to the sheet (SheetStatusColumn).
    // Unmounting the capsules then unmounted the button and closed its sheet at once (2026-12-14).
    const Sheet = () => {
        useStatusColumn()
        return null
    }
    let mounts = 0
    const Counted = () => {
        React.useEffect(() => {
            mounts += 1
        }, [])
        return <button type="button" data-testid="sheet-opener" />
    }
    const WithSheet = ({ sheet }) => (
        <>
            <DetailViewStatusColumn>
                <StatusColumnSlot slot={DETAIL_COLUMN_ACTIONS}>
                    <Counted />
                </StatusColumnSlot>
            </DetailViewStatusColumn>
            {sheet && <Sheet />}
        </>
    )

    it('keeps its buttons mounted, only hidden, while a sheet holds the column', () => {
        mockInsets = DUO
        mounts = 0
        const { rerender } = render(<WithSheet sheet={false} />)
        const bar = () => screen.getByTestId('status-column-bar')
        expect(bar().style.display).not.toBe('none')
        // The first render puts the button in place and then moves it into the column.
        const mountsInColumn = mounts

        rerender(<WithSheet sheet />)
        expect(bar().style.display).toBe('none')
        expect(bar().contains(screen.getByTestId('sheet-opener'))).toBe(true)

        rerender(<WithSheet sheet={false} />)
        expect(bar().style.display).not.toBe('none')
        expect(mounts).toBe(mountsInColumn)
    })
})
