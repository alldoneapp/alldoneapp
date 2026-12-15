/** @jest-environment jsdom */

import React from 'react'
import { Animated } from 'react-native'
import { act, fireEvent, render, screen } from '@testing-library/react'

jest.mock('../../Icon', () => () => null)
jest.mock('../../../i18n/TranslationService', () => ({ translate: text => text }))
// The column's claim reads the shell's insets itself; each test sets them with setInsets.
let mockInsets = { top: 0, right: 0, bottom: 0, left: 0 }
jest.mock('../../../utils/safeAreaInsets', () => ({
    ...jest.requireActual('../../../utils/safeAreaInsets'),
    getSafeAreaInsets: () => mockInsets,
}))

import SheetStatusColumn, { SHEET_COLUMN_CLOSE, SHEET_COLUMN_PRIMARY, useSheetStatusColumn } from './SheetStatusColumn'
import { StatusColumnSlot } from '../../TopBar/StatusColumn/DetailViewStatusColumn'
import { resetStatusColumnClaims } from '../../TopBar/StatusColumn/useStatusColumn'
import {
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    STATUS_COLUMN_TOP_CHANGE_EVENT,
} from '../../TopBar/StatusColumn/statusColumnLayout'

// The iPhone Duo's outer display: the status-bar column is the right safe-area inset (84pt).
const DUO = { top: 0, right: 84, bottom: 34, left: 0 }
const PHONE = { top: 47, right: 0, bottom: 34, left: 0 }

function Sheet({ insets, isOpen = true, onClose = () => {}, children }) {
    mockInsets = insets
    const column = useSheetStatusColumn({ safeAreaInsets: insets, isOpen })
    const progress = React.useRef(new Animated.Value(1)).current
    return (
        <SheetStatusColumn column={column} progress={progress} isExiting={!isOpen} keyboardInset={0} onClose={onClose}>
            <div data-testid="sheet-card">{children}</div>
        </SheetStatusColumn>
    )
}

const CloseInSheet = ({ onPress }) => (
    <StatusColumnSlot slot={SHEET_COLUMN_CLOSE}>
        {size => <button type="button" data-testid={size ? 'close-in-column' : 'close-in-card'} onClick={onPress} />}
    </StatusColumnSlot>
)

describe('SheetStatusColumn', () => {
    afterEach(() => {
        delete window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]
        act(() => resetStatusColumnClaims())
    })

    it('changes nothing without a status-bar column', () => {
        render(
            <Sheet insets={PHONE}>
                <CloseInSheet />
            </Sheet>
        )

        expect(screen.queryByTestId('sheet-status-column-close')).toBeNull()
        expect(screen.getByTestId('close-in-card')).toBeTruthy()
    })

    it('moves the popup close button into the column capsule', () => {
        const onPress = jest.fn()
        render(
            <Sheet insets={DUO}>
                <CloseInSheet onPress={onPress} />
            </Sheet>
        )

        const capsule = screen.getByTestId('sheet-status-column-close')
        const close = screen.getByTestId('close-in-column')
        expect(capsule.contains(close)).toBe(true)
        expect(screen.queryByTestId('sheet-card').contains(close)).toBe(false)
        // The popup's own button stands there, so the fallback × does not.
        expect(screen.queryByTestId('sheet-status-column-close-button')).toBeNull()
        fireEvent.click(close)
        expect(onPress).toHaveBeenCalled()
    })

    it('gives a popup without a close button a × that closes the sheet', () => {
        const onClose = jest.fn()
        render(<Sheet insets={DUO} onClose={onClose} />)

        fireEvent.click(screen.getByTestId('sheet-status-column-close-button'))
        expect(onClose).toHaveBeenCalled()
    })

    it('shows the primary slot only when the popup fills it', () => {
        const { rerender } = render(<Sheet insets={DUO} />)
        expect(screen.getByTestId('sheet-status-column-primary').style.display).toBe('none')

        rerender(
            <Sheet insets={DUO}>
                <StatusColumnSlot slot={SHEET_COLUMN_PRIMARY}>
                    {size => <span data-testid={size ? 'primary-in-column' : 'primary-in-card'} />}
                </StatusColumnSlot>
            </Sheet>
        )
        const primary = screen.getByTestId('sheet-status-column-primary')
        expect(primary.contains(screen.getByTestId('primary-in-column'))).toBe(true)
        expect(primary.style.display).not.toBe('none')
    })

    // Karsten (2026-12-14): the × and the ✓ "dont have same size and are not aligned". The ✓ was the
    // "+"'s 56px, centred 42px from the edge; the × capsule is 50px wide, centred at 48 under the
    // system glyphs.
    it("gives the ✓ the × capsule's width and centre line", () => {
        render(
            <Sheet insets={DUO}>
                <StatusColumnSlot slot={SHEET_COLUMN_PRIMARY}>{() => <span />}</StatusColumnSlot>
            </Sheet>
        )
        const close = screen.getByTestId('sheet-status-column-close').style
        const primary = screen.getByTestId('sheet-status-column-primary').style
        expect(primary.width).toBe(close.width)
        expect(primary.right).toBe(close.right)
        expect(parseFloat(close.right) + parseFloat(close.width) / 2).toBe(48)
        // Centred vertically where the lowered 56px "+" sits (18 + (56 - 50) / 2 = 21px).
        expect(primary.bottom).toBe('21px')
    })

    it('gives the column to the sheet opened last and back when it closes', () => {
        const Two = ({ innerOpen }) => (
            <>
                <Sheet insets={DUO}>
                    <span data-testid="outer" />
                </Sheet>
                {innerOpen && (
                    <Sheet insets={DUO}>
                        <span data-testid="inner" />
                    </Sheet>
                )}
            </>
        )
        const { rerender } = render(<Two innerOpen={false} />)
        expect(screen.getAllByTestId('sheet-status-column-close')).toHaveLength(1)

        rerender(<Two innerOpen />)
        expect(screen.getAllByTestId('sheet-status-column-close')).toHaveLength(1)

        rerender(<Two innerOpen={false} />)
        expect(screen.getAllByTestId('sheet-status-column-close')).toHaveLength(1)
    })

    it('keeps the sheet mounted when it takes the column', () => {
        const mounts = jest.fn()
        const Probe = () => {
            React.useEffect(() => mounts(), [])
            return null
        }
        render(
            <Sheet insets={DUO}>
                <Probe />
            </Sheet>
        )
        // Remounting the sheet would detach its Animated views and stop the open animation at 0.
        expect(mounts).toHaveBeenCalledTimes(1)
    })

    it('follows live native status-column top updates when a Live Activity expands the status bar', () => {
        render(<Sheet insets={DUO} />)

        act(() => {
            window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = 214
            window.dispatchEvent(new Event(STATUS_COLUMN_TOP_CHANGE_EVENT))
        })

        expect(screen.getByTestId('sheet-status-column-close').style.top).toBe('214px')
    })
})
