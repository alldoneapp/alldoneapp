import { URL_NOT_MATCH } from '../URLSystemTrigger'
import NavigationService from '../../utils/NavigationService'

export const URL_BOOKING_MEET = 'BOOKING_MEET'
export const URL_BOOKING_RESCHEDULE = 'BOOKING_RESCHEDULE'

class URLsBookingTrigger {
    static getRegexList = () => {
        return {
            [URL_BOOKING_MEET]: new RegExp('^/meet/(?<slug>[a-zA-Z0-9-]+)$'),
            [URL_BOOKING_RESCHEDULE]: new RegExp(
                '^/meet/(?<slug>[a-zA-Z0-9-]+)/reschedule/(?<rescheduleToken>[A-Za-z0-9_-]{16,128})$'
            ),
        }
    }

    static match = rawPathname => {
        const pathname = String(rawPathname || '')
            .split('?')[0]
            .split('#')[0]
        const regexList = URLsBookingTrigger.getRegexList()
        for (let key in regexList) {
            const matchObj = pathname.match(regexList[key])
            if (matchObj) return { key, matches: matchObj }
        }
        return URL_NOT_MATCH
    }

    static trigger = (navigation, pathname) => {
        const matchedObj = URLsBookingTrigger.match(pathname)
        if (matchedObj.key === URL_BOOKING_MEET || matchedObj.key === URL_BOOKING_RESCHEDULE) {
            const { slug, rescheduleToken = '' } = matchedObj.matches.groups
            // The same booking URL is processed more than once on boot: the app routes it before
            // Firebase auth has even answered, and the auth callback (anonymous or logged in)
            // processes the initial URL again afterwards. Every navigate remounts the screen, so
            // without this guard the booking page would re-fetch its page and slots for nothing.
            const currentState = NavigationService.getCurrentState()
            if (
                currentState &&
                currentState.routeName === 'MeetingBooking' &&
                currentState.params &&
                currentState.params.slug === slug &&
                (currentState.params.rescheduleToken || '') === rescheduleToken
            ) {
                return
            }
            return navigation.navigate('MeetingBooking', rescheduleToken ? { slug, rescheduleToken } : { slug })
        }
    }
}

export default URLsBookingTrigger
