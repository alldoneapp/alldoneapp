import { useCallback, useEffect, useRef, useState } from 'react'

import { runHttpsCallableFunction } from '../utils/backends/firestore'

// Also in functions/WhatsApp/assistantPhoneNumber.js.
const PHONE_NUMBER_DISPLAY = '+49 304 173 5050'
// A new phone number is in the store before the server has it.
const PHONE_SAVE_DELAY_MS = 2000

/**
 * The number under which the logged-in user calls the assistant by telephone. It includes the user's own PIN,
 * which the server creates the first time (functions/WhatsApp/phoneCallPin.js).
 *
 * `status`: `loading`, `active`, `locked` (too many wrong PINs), `no_phone` (the user's own number is missing or
 * belongs to several accounts) or `error`. Only `active` has a `dialString`; `display` is always there.
 */
export default function useAssistantPhoneNumber(phone) {
    const [state, setState] = useState({ status: 'loading' })
    const lastRequest = useRef(0)

    const load = useCallback(
        async (action = 'get') => {
            const request = ++lastRequest.current
            const isCurrent = () => lastRequest.current === request
            const ask = async () => (await runHttpsCallableFunction('phoneCallNumberSecondGen', { action })) || {}
            setState({ status: 'loading' })
            try {
                let result = await ask()
                if (result.status === 'no_phone' && phone && isCurrent()) {
                    await new Promise(resolve => setTimeout(resolve, PHONE_SAVE_DELAY_MS))
                    if (isCurrent()) result = await ask()
                }
                if (isCurrent()) setState(result)
            } catch (error) {
                if (isCurrent()) setState({ status: 'error' })
            }
        },
        [phone]
    )

    useEffect(() => {
        if (phone) load()
        else setState({ status: 'no_phone' })
        return () => {
            lastRequest.current++
        }
    }, [load, phone])

    const { status, phoneNumber, pin } = state
    return {
        status,
        display: pin ? `${PHONE_NUMBER_DISPLAY},${pin}` : PHONE_NUMBER_DISPLAY,
        dialString: pin ? `${phoneNumber},${pin}` : null,
        retry: () => load(),
        renew: () => load('renew'),
    }
}

/** What to tell the user when there is no number to copy. */
export const getAssistantPhoneNumberHint = (status, phone) =>
    ({
        loading: 'Loading',
        locked: 'Assistant phone number locked',
        no_phone: phone ? 'Assistant phone number not unique' : 'Assistant phone number needs phone',
        error: 'Assistant phone number error',
    })[status] || 'Assistant phone number save'
