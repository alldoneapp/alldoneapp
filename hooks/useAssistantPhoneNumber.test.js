/**
 * @jest-environment jsdom
 */
import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('../utils/backends/firestore', () => ({ runHttpsCallableFunction: jest.fn() }))

import { runHttpsCallableFunction } from '../utils/backends/firestore'
import useAssistantPhoneNumber, { getAssistantPhoneNumberHint } from './useAssistantPhoneNumber'

const ACTIVE = { status: 'active', phoneNumber: '+493041735050', pin: '12345678' }
const NO_PHONE = { status: 'no_phone', phoneNumber: '+493041735050', pin: null }

let current
const Probe = ({ phone }) => {
    current = useAssistantPhoneNumber(phone)
    return null
}
const render = async phone => {
    let tree
    await act(async () => {
        tree = renderer.create(<Probe phone={phone} />)
    })
    return tree
}

describe('useAssistantPhoneNumber', () => {
    beforeEach(() => runHttpsCallableFunction.mockReset())
    afterEach(() => jest.useRealTimers())

    it('has the complete number without any setup', async () => {
        runHttpsCallableFunction.mockResolvedValue(ACTIVE)
        await render('+491')
        expect(runHttpsCallableFunction).toHaveBeenCalledTimes(1)
        expect(runHttpsCallableFunction).toHaveBeenCalledWith('phoneCallNumberSecondGen', { action: 'get' })
        expect(current).toMatchObject({
            status: 'active',
            display: '+49 304 173 5050,12345678',
            dialString: '+493041735050,12345678',
        })
    })

    it('does not ask the server without a phone number, and does so once there is one', async () => {
        const tree = await render('')
        expect(runHttpsCallableFunction).not.toHaveBeenCalled()
        expect(current).toMatchObject({ status: 'no_phone', display: '+49 304 173 5050', dialString: null })

        // The server does not know the new number yet when it is asked first.
        jest.useFakeTimers()
        runHttpsCallableFunction.mockResolvedValueOnce(NO_PHONE).mockResolvedValueOnce(ACTIVE)
        await act(async () => tree.update(<Probe phone="+491" />))
        await act(async () => jest.advanceTimersByTimeAsync(2000))
        expect(current.status).toBe('active')
    })

    it('replaces a locked PIN and recovers from an error', async () => {
        runHttpsCallableFunction.mockResolvedValueOnce({ status: 'locked', phoneNumber: '+493041735050', pin: null })
        await render('+491')
        expect(current).toMatchObject({ status: 'locked', dialString: null })

        runHttpsCallableFunction.mockRejectedValueOnce(new Error('internal'))
        await act(async () => current.renew())
        expect(runHttpsCallableFunction).toHaveBeenLastCalledWith('phoneCallNumberSecondGen', { action: 'renew' })
        expect(current.status).toBe('error')

        runHttpsCallableFunction.mockResolvedValueOnce(ACTIVE)
        await act(async () => current.retry())
        expect(current.status).toBe('active')
    })

    it('says why there is no number', () => {
        expect(getAssistantPhoneNumberHint('no_phone', '')).toBe('Assistant phone number needs phone')
        expect(getAssistantPhoneNumberHint('no_phone', '+491')).toBe('Assistant phone number not unique')
    })
})
