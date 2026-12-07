import { getHostingUrl, runHttpsCallableFunction } from '../firestore'

export const getBookingSettings = async () => {
    return await runHttpsCallableFunction('getBookingSettingsSecondGen', {})
}

export const saveBookingSettings = async settings => {
    return await runHttpsCallableFunction('saveBookingSettingsSecondGen', { settings })
}

const getPublicBookingApiBase = () => {
    const hostingUrl = getHostingUrl ? getHostingUrl().replace(/\/+$/, '') : ''
    if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin
    return hostingUrl
}

const parseJsonResponse = async response => {
    const payload = await response.json().catch(() => ({}))
    if (!response.ok || payload.success === false) {
        throw new Error(payload.error || payload.message || 'Booking request failed')
    }
    return payload
}

export const getPublicBookingPage = async slug => {
    const response = await fetch(`${getPublicBookingApiBase()}/api/booking/page/${encodeURIComponent(slug)}`)
    return await parseJsonResponse(response)
}

export const getPublicBookingSlots = async ({ slug, start, end, timeZone, durationMinutes }) => {
    const params = new URLSearchParams({
        slug,
        start,
        end,
        timeZone,
    })
    if (durationMinutes) params.set('durationMinutes', String(durationMinutes))
    const response = await fetch(`${getPublicBookingApiBase()}/api/booking/slots?${params.toString()}`)
    return await parseJsonResponse(response)
}

export const bookPublicMeeting = async payload => {
    const response = await fetch(`${getPublicBookingApiBase()}/api/booking/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Labels the booking as made on the web page (AT-3161); agents calling the API directly
        // are labelled for the host as such. Only a label, never an access decision.
        body: JSON.stringify({ ...payload, client: 'alldone-web' }),
    })
    return await parseJsonResponse(response)
}

export const getPublicBookingForReschedule = async ({ slug, token }) => {
    const response = await fetch(`${getPublicBookingApiBase()}/api/booking/reschedule/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, token }),
    })
    return await parseJsonResponse(response)
}

export const getRescheduleBookingSlots = async ({ slug, token, start, end, timeZone, durationMinutes }) => {
    const response = await fetch(`${getPublicBookingApiBase()}/api/booking/reschedule/slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            slug,
            token,
            start,
            end,
            timeZone,
            ...(durationMinutes ? { durationMinutes } : {}),
        }),
    })
    return await parseJsonResponse(response)
}

export const reschedulePublicMeeting = async payload => {
    const response = await fetch(`${getPublicBookingApiBase()}/api/booking/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, client: 'alldone-web' }),
    })
    return await parseJsonResponse(response)
}
