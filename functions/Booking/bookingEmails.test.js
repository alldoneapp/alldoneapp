'use strict'

jest.mock('firebase-admin', () => ({
    firestore: jest.fn(),
}))

jest.mock('sib-api-v3-sdk', () => ({
    ApiClient: { instance: { authentications: { 'api-key': {} } } },
    TransactionalEmailsApi: jest.fn(),
}))

jest.mock('../Users/usersFirestore', () => ({
    getUserData: jest.fn(),
}))

jest.mock('../envFunctionsHelper', () => ({
    getEnvFunctions: jest.fn(() => ({})),
}))

const {
    buildHostEmailHtml,
    buildHostRescheduledEmailHtml,
    buildVisitorEmailHtml,
    buildVisitorRescheduledEmailHtml,
    VISITOR_RESCHEDULE_EMAIL_SUBJECT,
} = require('./bookingEmails')

const JOIN_URL = 'https://meet.google.com/abc-defg-hij'

describe('booking email join links', () => {
    // The calendar insert does not send Google/Graph invitations, so this email
    // is the visitor's only reliable path to the meeting link.
    describe('visitor confirmation', () => {
        test('renders the join link as a row and a primary button', () => {
            const html = buildVisitorEmailHtml({
                visitorName: 'Visitor',
                hostName: 'Karsten Wysk',
                meetingTimeText: 'Thursday, June 18, 2026 · 09:00 – 09:30 (Europe/Berlin)',
                durationMinutes: 30,
                joinUrl: JOIN_URL,
            })

            expect(html).toContain('Join')
            expect(html).toContain(JOIN_URL)
            expect(html).toContain('Join the meeting')
            expect(html).toContain('Use the link below to join')
        })

        test('omits every join affordance when there is no link', () => {
            const html = buildVisitorEmailHtml({
                visitorName: 'Visitor',
                hostName: 'Karsten Wysk',
                meetingTimeText: 'Thursday, June 18, 2026 · 09:00 – 09:30 (Europe/Berlin)',
                durationMinutes: 30,
                joinUrl: '',
            })

            expect(html).not.toContain('Join the meeting')
            expect(html).not.toContain('meet.google.com')
            // Falls back to the original wording rather than promising a link.
            expect(html).toContain("You'll find it on your calendar")
        })

        test('escapes the join URL', () => {
            const html = buildVisitorEmailHtml({
                visitorName: 'Visitor',
                hostName: 'Host',
                joinUrl: 'https://meet.google.com/x?a=1&b="><script>alert(1)</script>',
            })

            expect(html).not.toContain('<script>')
            expect(html).toContain('&amp;')
        })
    })

    describe('host notification', () => {
        test('promotes the join link over the calendar link', () => {
            const html = buildHostEmailHtml({
                visitorName: 'Visitor',
                visitorEmail: 'visitor@example.com',
                durationMinutes: 30,
                eventHtmlLink: 'https://calendar.example/event-1',
                joinUrl: JOIN_URL,
            })

            expect(html).toContain('Join the meeting')
            expect(html).toContain(JOIN_URL)
            expect(html).not.toContain('View in your calendar')
        })

        test('keeps the calendar button when no join link exists', () => {
            const html = buildHostEmailHtml({
                visitorName: 'Visitor',
                visitorEmail: 'visitor@example.com',
                durationMinutes: 30,
                eventHtmlLink: 'https://calendar.example/event-1',
                joinUrl: '',
            })

            expect(html).toContain('View in your calendar')
            expect(html).not.toContain('Join the meeting')
        })

        test('renders neither button when the event has no links at all', () => {
            const html = buildHostEmailHtml({
                visitorName: 'Visitor',
                visitorEmail: 'visitor@example.com',
                durationMinutes: 30,
            })

            expect(html).not.toContain('View in your calendar')
            expect(html).not.toContain('Join the meeting')
        })
    })
})

// Security audit 2026-11 (#10): the visitor mail goes to an address an unauthenticated caller typed.
describe('visitor confirmation content', () => {
    test('does not echo the note and cuts long names short', () => {
        const html = buildVisitorEmailHtml({
            visitorName: 'V'.repeat(200),
            hostName: 'Buy cheap pills at spam.example '.repeat(10),
            note: 'Click https://phish.example now',
            meetingTimeText: 'Thursday',
            durationMinutes: 30,
            joinUrl: '',
        })
        expect(html).not.toContain('phish.example')
        expect(html).not.toContain('V'.repeat(61))
        expect(html).not.toContain('spam.example '.repeat(3))
    })

    test('uses a fixed subject, never the host-chosen display name', async () => {
        jest.resetModules()
        const sendTransacEmail = jest.fn().mockResolvedValue({})
        jest.doMock('sib-api-v3-sdk', () => ({
            ApiClient: { instance: { authentications: { 'api-key': {} } } },
            TransactionalEmailsApi: jest.fn(() => ({ sendTransacEmail })),
        }))
        jest.doMock('../envFunctionsHelper', () => ({ getEnvFunctions: () => ({ SIB_API_KEY: 'key' }) }))
        const emails = require('./bookingEmails')
        await emails.sendBookingConfirmationToVisitor({
            visitorName: 'Visitor',
            visitorEmail: 'visitor@example.com',
            hostName: 'WIN A PRIZE at spam.example',
            start: '2026-06-18T09:00:00+02:00',
            end: '2026-06-18T09:30:00+02:00',
            timeZone: 'Europe/Berlin',
            durationMinutes: 30,
            joinUrl: '',
        })
        expect(sendTransacEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Your meeting is confirmed' }))
    })
})

describe('reschedule links and rescheduled emails', () => {
    const RESCHEDULE_URL = 'https://my.alldone.app/meet/karsten-wysk/reschedule/abc123def456ghi789'

    test('renders Change meeting time button in visitor confirmation email when rescheduleUrl is provided', () => {
        const html = buildVisitorEmailHtml({
            visitorName: 'Visitor',
            hostName: 'Karsten Wysk',
            meetingTimeText: 'Thursday, June 18, 2026 · 09:00 – 09:30 (Europe/Berlin)',
            durationMinutes: 30,
            joinUrl: JOIN_URL,
            rescheduleUrl: RESCHEDULE_URL,
        })

        expect(html).toContain('Join the meeting')
        expect(html).toContain('Change meeting time')
        expect(html).toContain(RESCHEDULE_URL)
        expect(html).not.toContain('reply to this email')
    })

    test('renders Change meeting time button in visitor email even without joinUrl', () => {
        const html = buildVisitorEmailHtml({
            visitorName: 'Visitor',
            hostName: 'Karsten Wysk',
            meetingTimeText: 'Thursday, June 18, 2026 · 09:00 – 09:30 (Europe/Berlin)',
            durationMinutes: 30,
            joinUrl: '',
            rescheduleUrl: RESCHEDULE_URL,
        })

        expect(html).not.toContain('Join the meeting')
        expect(html).toContain('Change meeting time')
        expect(html).toContain(RESCHEDULE_URL)
    })

    test('renders Change meeting time button in host notification email when rescheduleUrl is provided', () => {
        const html = buildHostEmailHtml({
            visitorName: 'Visitor',
            visitorEmail: 'visitor@example.com',
            durationMinutes: 30,
            eventHtmlLink: 'https://calendar.example/event-1',
            joinUrl: JOIN_URL,
            rescheduleUrl: RESCHEDULE_URL,
        })

        expect(html).toContain('Join the meeting')
        expect(html).toContain('Change meeting time')
        expect(html).toContain(RESCHEDULE_URL)
    })

    test('builds visitor rescheduled email with new and previous times, no note echo, and fixed subject', async () => {
        const html = buildVisitorRescheduledEmailHtml({
            visitorName: 'V'.repeat(100),
            hostName: 'Karsten Wysk',
            meetingTimeText: 'Friday, June 19, 2026 · 11:00 – 11:30 (Europe/Berlin)',
            previousMeetingTimeText: 'Thursday, June 18, 2026 · 09:00 – 09:30 (Europe/Berlin)',
            durationMinutes: 30,
            joinUrl: JOIN_URL,
            rescheduleUrl: RESCHEDULE_URL,
        })

        expect(html).toContain('Your meeting has been rescheduled')
        expect(html).toContain('New time')
        expect(html).toContain('Friday, June 19, 2026 · 11:00 – 11:30 (Europe/Berlin)')
        expect(html).toContain('Previous time')
        expect(html).toContain('Thursday, June 18, 2026 · 09:00 – 09:30 (Europe/Berlin)')
        expect(html).toContain('Change meeting time')
        expect(html).toContain(RESCHEDULE_URL)
        expect(html).not.toContain('V'.repeat(61))

        jest.resetModules()
        const sendTransacEmail = jest.fn().mockResolvedValue({})
        jest.doMock('sib-api-v3-sdk', () => ({
            ApiClient: { instance: { authentications: { 'api-key': {} } } },
            TransactionalEmailsApi: jest.fn(() => ({ sendTransacEmail })),
        }))
        jest.doMock('../envFunctionsHelper', () => ({ getEnvFunctions: () => ({ SIB_API_KEY: 'key' }) }))
        const emails = require('./bookingEmails')
        await emails.sendBookingRescheduledToVisitor({
            visitorName: 'Visitor',
            visitorEmail: 'visitor@example.com',
            hostName: 'WIN A PRIZE',
            start: '2026-06-19T11:00:00+02:00',
            end: '2026-06-19T11:30:00+02:00',
            previousStart: '2026-06-18T09:00:00+02:00',
            previousEnd: '2026-06-18T09:30:00+02:00',
            timeZone: 'Europe/Berlin',
            durationMinutes: 30,
            joinUrl: JOIN_URL,
            rescheduleUrl: RESCHEDULE_URL,
        })
        expect(sendTransacEmail).toHaveBeenCalledWith(
            expect.objectContaining({ subject: VISITOR_RESCHEDULE_EMAIL_SUBJECT })
        )
    })

    test('builds host rescheduled email with previous time, new time, and change link', () => {
        const html = buildHostRescheduledEmailHtml({
            visitorName: 'Alice',
            visitorEmail: 'alice@example.com',
            note: 'Agenda notes',
            meetingTimeText: 'Friday, June 19, 2026 · 11:00 – 11:30 (Europe/Berlin)',
            previousMeetingTimeText: 'Thursday, June 18, 2026 · 09:00 – 09:30 (Europe/Berlin)',
            durationMinutes: 30,
            eventHtmlLink: 'https://calendar.example/event-1',
            joinUrl: JOIN_URL,
            rescheduleUrl: RESCHEDULE_URL,
        })

        expect(html).toContain('Meeting rescheduled')
        expect(html).toContain('New time')
        expect(html).toContain('Previous time')
        expect(html).toContain('Agenda notes')
        expect(html).toContain('Change meeting time')
        expect(html).toContain(RESCHEDULE_URL)
    })
})
