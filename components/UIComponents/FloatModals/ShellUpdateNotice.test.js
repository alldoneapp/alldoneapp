import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockPreparing = false
const mockListeners = new Set()
jest.mock('../../../utils/shellOtaUpdater', () => ({
    isPreparingShellUpdate: () => mockPreparing,
    subscribeShellUpdatePreparation: listener => {
        mockListeners.add(listener)
        return () => mockListeners.delete(listener)
    },
}))
jest.mock('../Spinner', () => 'Spinner')
jest.mock('../../../i18n/TranslationService', () => ({ translate: key => key }))

import ShellUpdateNotice, { SHELL_UPDATE_NOTICE_DELAY_MS } from './ShellUpdateNotice'

const setPreparing = value =>
    act(() => {
        mockPreparing = value
        mockListeners.forEach(listener => listener())
    })
const advance = ms => act(() => jest.advanceTimersByTime(ms))

describe('ShellUpdateNotice', () => {
    let view
    beforeEach(() => {
        jest.useFakeTimers()
        mockPreparing = false
        act(() => {
            view = renderer.create(<ShellUpdateNotice />)
        })
    })
    afterEach(() => {
        act(() => view.unmount())
        jest.useRealTimers()
    })

    it('covers the app at once and says why when the switch takes longer', () => {
        expect(view.toJSON()).toBeNull()
        setPreparing(true)
        expect(view.toJSON()).not.toBeNull()
        expect(JSON.stringify(view.toJSON())).not.toContain('Preparing update')
        advance(SHELL_UPDATE_NOTICE_DELAY_MS)
        expect(JSON.stringify(view.toJSON())).toContain('Preparing update')
    })

    it('goes away when the switch did not happen', () => {
        setPreparing(true)
        advance(SHELL_UPDATE_NOTICE_DELAY_MS)
        setPreparing(false)
        expect(view.toJSON()).toBeNull()
    })
})
