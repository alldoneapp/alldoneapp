'use strict'

const moment = require('moment-timezone')
const SibApiV3Sdk = require('sib-api-v3-sdk')
const { getUserData } = require('../Users/usersFirestore')
const { getEnvFunctions } = require('../envFunctionsHelper')

const NO_REPLY_SENDER = { email: 'noreply@alldone.app', name: 'Alldone.app' }
const EXCLUDED_EMAIL = 'alldoneapp@exdream.com'
const ALLDONE_MARKETING_URL = 'https://alldone.app'

function resolveTransactApi() {
    const { SIB_API_KEY } = getEnvFunctions()
    if (!SIB_API_KEY) return null
    const defaultClient = SibApiV3Sdk.ApiClient.instance
    defaultClient.authentications['api-key'].apiKey = SIB_API_KEY
    return new SibApiV3Sdk.TransactionalEmailsApi()
}

function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

function formatMeetingTime(start, end, timeZone) {
    const zone = timeZone && moment.tz.zone(timeZone) ? timeZone : 'UTC'
    const startMoment = moment.parseZone(start).tz(zone)
    const endMoment = moment.parseZone(end).tz(zone)
    if (!startMoment.isValid() || !endMoment.isValid()) return ''
    const datePart = startMoment.format('dddd, MMMM D, YYYY')
    const timePart = `${startMoment.format('HH:mm')} – ${endMoment.format('HH:mm')}`
    return `${datePart} · ${timePart} (${zone})`
}

function buildDetailRow(label, valueHtml) {
    return (
        `<tr>` +
        `<td style="padding: 6px 0; color: #6b7280; font-size: 14px; vertical-align: top; white-space: nowrap;">${escapeHtml(
            label
        )}</td>` +
        `<td style="padding: 6px 0 6px 16px; color: #111827; font-size: 14px; vertical-align: top;">${valueHtml}</td>` +
        `</tr>`
    )
}

// A conferencing link is only rendered when the calendar provider actually
// created one; bookings on a tenant that blocks Meet/Teams simply omit the row.
function buildJoinRow(joinUrl) {
    if (!joinUrl) return ''
    return buildDetailRow(
        'Join',
        `<a href="${escapeHtml(joinUrl)}" style="color: #2563eb; text-decoration: none; word-break: break-all;">` +
            `${escapeHtml(joinUrl)}</a>`
    )
}

function buildPrimaryButtonLink(url, label, extraStyle = '') {
    if (!url) return ''
    return (
        `<a href="${escapeHtml(url)}" ` +
        `style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; ` +
        `font-size: 14px; font-weight: 600; padding: 12px 22px; border-radius: 8px;${extraStyle}">${escapeHtml(label)}</a>`
    )
}

function buildSecondaryButtonLink(url, label, extraStyle = '') {
    if (!url) return ''
    return (
        `<a href="${escapeHtml(url)}" ` +
        `style="display: inline-block; background: #ffffff; color: #2563eb; border: 1px solid #d1d5db; ` +
        `text-decoration: none; font-size: 14px; font-weight: 600; padding: 11px 20px; border-radius: 8px;${extraStyle}">${escapeHtml(
            label
        )}</a>`
    )
}

function buildActionButtons({ primaryUrl = '', primaryLabel = '', secondaryUrl = '', secondaryLabel = '' } = {}) {
    const hasPrimary = Boolean(primaryUrl && primaryLabel)
    const hasSecondary = Boolean(secondaryUrl && secondaryLabel)
    if (!hasPrimary && !hasSecondary) return ''

    const parts = []
    if (hasPrimary) {
        parts.push(
            buildPrimaryButtonLink(
                primaryUrl,
                primaryLabel,
                hasSecondary ? ' margin-right: 12px; margin-bottom: 8px;' : ''
            )
        )
    }
    if (hasSecondary) {
        parts.push(buildSecondaryButtonLink(secondaryUrl, secondaryLabel, hasPrimary ? ' margin-bottom: 8px;' : ''))
    }
    return `<div style="margin: 28px 0 8px 0;">${parts.join('')}</div>`
}

function buildHostEmailHtml({
    visitorName,
    visitorEmail,
    note,
    meetingTimeText,
    durationMinutes,
    eventHtmlLink,
    joinUrl,
    bookedViaText = '',
    rescheduleUrl = '',
}) {
    const rows = [
        buildDetailRow('Name', escapeHtml(visitorName)),
        buildDetailRow(
            'Email',
            `<a href="mailto:${escapeHtml(visitorEmail)}" style="color: #2563eb; text-decoration: none;">${escapeHtml(
                visitorEmail
            )}</a>`
        ),
    ]
    if (meetingTimeText) rows.push(buildDetailRow('When', escapeHtml(meetingTimeText)))
    if (Number.isFinite(durationMinutes)) rows.push(buildDetailRow('Duration', `${durationMinutes} minutes`))
    // AT-3161: the host should know when an AI agent, not the person, filled in the form.
    if (bookedViaText) rows.push(buildDetailRow('Booked via', escapeHtml(bookedViaText)))
    const joinRow = buildJoinRow(joinUrl)
    if (joinRow) rows.push(joinRow)
    if (note) {
        rows.push(buildDetailRow('Note', escapeHtml(note).replace(/\n/g, '<br />')))
    }

    // The join link is what the host actually needs at meeting time, so it wins
    // the primary button when there is one.
    const actionButtons = buildActionButtons({
        primaryUrl: joinUrl || eventHtmlLink,
        primaryLabel: joinUrl ? 'Join the meeting' : 'View in your calendar',
        secondaryUrl: rescheduleUrl,
        secondaryLabel: 'Change meeting time',
    })

    return (
        `<div style="background: #f3f4f6; padding: 32px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">` +
        `<div style="max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">` +
        `<h1 style="margin: 0 0 8px 0; font-size: 20px; color: #111827;">New meeting booked</h1>` +
        `<p style="margin: 0 0 24px 0; font-size: 15px; color: #4b5563; line-height: 1.5;">` +
        `${escapeHtml(visitorName)} just booked a meeting with you through your Alldone.app booking link. ` +
        `It has been added to your calendar.` +
        `</p>` +
        `<table style="width: 100%; border-collapse: collapse;">${rows.join('')}</table>` +
        actionButtons +
        `</div>` +
        `<p style="max-width: 520px; margin: 20px auto 0 auto; text-align: center; font-size: 12px; color: #9ca3af;">` +
        `Sent by Alldone.app` +
        `</p>` +
        `</div>`
    )
}

function buildHostRescheduledEmailHtml({
    visitorName,
    visitorEmail,
    note,
    meetingTimeText,
    previousMeetingTimeText = '',
    durationMinutes,
    eventHtmlLink,
    joinUrl,
    rescheduleUrl = '',
}) {
    const rows = [
        buildDetailRow('Name', escapeHtml(visitorName)),
        buildDetailRow(
            'Email',
            `<a href="mailto:${escapeHtml(visitorEmail)}" style="color: #2563eb; text-decoration: none;">${escapeHtml(
                visitorEmail
            )}</a>`
        ),
    ]
    if (meetingTimeText) rows.push(buildDetailRow('New time', escapeHtml(meetingTimeText)))
    if (previousMeetingTimeText) {
        rows.push(
            buildDetailRow(
                'Previous time',
                `<span style="color: #6b7280; text-decoration: line-through;">${escapeHtml(
                    previousMeetingTimeText
                )}</span>`
            )
        )
    }
    if (Number.isFinite(durationMinutes)) rows.push(buildDetailRow('Duration', `${durationMinutes} minutes`))
    const joinRow = buildJoinRow(joinUrl)
    if (joinRow) rows.push(joinRow)
    if (note) {
        rows.push(buildDetailRow('Note', escapeHtml(note).replace(/\n/g, '<br />')))
    }

    const actionButtons = buildActionButtons({
        primaryUrl: joinUrl || eventHtmlLink,
        primaryLabel: joinUrl ? 'Join the meeting' : 'View in your calendar',
        secondaryUrl: rescheduleUrl,
        secondaryLabel: 'Change meeting time',
    })

    return (
        `<div style="background: #f3f4f6; padding: 32px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">` +
        `<div style="max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">` +
        `<h1 style="margin: 0 0 8px 0; font-size: 20px; color: #111827;">Meeting rescheduled</h1>` +
        `<p style="margin: 0 0 24px 0; font-size: 15px; color: #4b5563; line-height: 1.5;">` +
        `${escapeHtml(visitorName)} changed the time of your meeting booked through your Alldone.app booking link. ` +
        `Your calendar event has been updated.` +
        `</p>` +
        `<table style="width: 100%; border-collapse: collapse;">${rows.join('')}</table>` +
        actionButtons +
        `</div>` +
        `<p style="max-width: 520px; margin: 20px auto 0 auto; text-align: center; font-size: 12px; color: #9ca3af;">` +
        `Sent by Alldone.app` +
        `</p>` +
        `</div>`
    )
}

/**
 * Notify the meeting host by email when someone books a slot through their public
 * booking link. Fails soft: any error is logged and swallowed so it never blocks
 * the booking response or the calendar event creation.
 */
async function sendBookingNotificationToHost({
    userId,
    visitorName,
    visitorEmail,
    note,
    start,
    end,
    timeZone,
    durationMinutes,
    eventHtmlLink,
    joinUrl,
    bookedViaText = '',
    rescheduleUrl = '',
}) {
    try {
        const hostData = (await getUserData(userId)) || {}
        const hostEmail = hostData.notificationEmail || hostData.email
        if (!hostEmail || hostEmail === EXCLUDED_EMAIL) return

        const transactApi = resolveTransactApi()
        if (!transactApi) {
            console.log('sendBookingNotificationToHost: missing SIB_API_KEY, skipping host notification email')
            return
        }

        const meetingTimeText = formatMeetingTime(start, end, timeZone)
        const htmlContent = buildHostEmailHtml({
            visitorName,
            visitorEmail,
            note,
            meetingTimeText,
            durationMinutes,
            eventHtmlLink,
            joinUrl,
            bookedViaText,
            rescheduleUrl,
        })

        const sendSmtpEmail = {
            sender: NO_REPLY_SENDER,
            to: [{ email: hostEmail }],
            replyTo: { email: visitorEmail, name: visitorName },
            subject: `New meeting booked: ${visitorName}`,
            htmlContent,
            headers: { Connection: 'keep-alive' },
        }

        await transactApi.sendTransacEmail(sendSmtpEmail)
    } catch (error) {
        console.log('sendBookingNotificationToHost: failed to send host notification email')
        console.log(error)
    }
}

async function sendBookingRescheduledToHost({
    userId,
    visitorName,
    visitorEmail,
    note,
    start,
    end,
    previousStart,
    previousEnd,
    timeZone,
    durationMinutes,
    eventHtmlLink,
    joinUrl,
    rescheduleUrl = '',
}) {
    try {
        const hostData = (await getUserData(userId)) || {}
        const hostEmail = hostData.notificationEmail || hostData.email
        if (!hostEmail || hostEmail === EXCLUDED_EMAIL) return

        const transactApi = resolveTransactApi()
        if (!transactApi) {
            console.log('sendBookingRescheduledToHost: missing SIB_API_KEY, skipping host reschedule email')
            return
        }

        const meetingTimeText = formatMeetingTime(start, end, timeZone)
        const previousMeetingTimeText =
            previousStart && previousEnd ? formatMeetingTime(previousStart, previousEnd, timeZone) : ''
        const htmlContent = buildHostRescheduledEmailHtml({
            visitorName,
            visitorEmail,
            note,
            meetingTimeText,
            previousMeetingTimeText,
            durationMinutes,
            eventHtmlLink,
            joinUrl,
            rescheduleUrl,
        })

        const sendSmtpEmail = {
            sender: NO_REPLY_SENDER,
            to: [{ email: hostEmail }],
            replyTo: { email: visitorEmail, name: visitorName },
            subject: `Meeting rescheduled: ${visitorName}`,
            htmlContent,
            headers: { Connection: 'keep-alive' },
        }

        await transactApi.sendTransacEmail(sendSmtpEmail)
    } catch (error) {
        console.log('sendBookingRescheduledToHost: failed to send host reschedule email')
        console.log(error)
    }
}

function buildAlldonePitchFooter() {
    return (
        `<div style="max-width: 520px; margin: 16px auto 0 auto; background: #ffffff; border-radius: 12px; ` +
        `padding: 20px 24px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">` +
        `<p style="margin: 0 0 6px 0; font-size: 14px; font-weight: 600; color: #111827;">Booked with Alldone</p>` +
        `<p style="margin: 0 0 12px 0; font-size: 13px; color: #6b7280; line-height: 1.5;">` +
        `Alldone is an AI Chief of Staff that handles your meetings, email, tasks, and projects — ` +
        `so scheduling like this just happens for you.` +
        `</p>` +
        `<a href="${ALLDONE_MARKETING_URL}" ` +
        `style="display: inline-block; font-size: 13px; font-weight: 600; color: #2563eb; text-decoration: none;">` +
        `Get your own AI Chief of Staff →</a>` +
        `</div>`
    )
}

// Security audit 2026-11 (#10): this mail goes to an address the (unauthenticated) booker typed, so
// it carries as little caller-chosen text as possible: no note echo, and names cut short.
const VISITOR_EMAIL_NAME_MAX = 60
const VISITOR_EMAIL_SUBJECT = 'Your meeting is confirmed'
const VISITOR_RESCHEDULE_EMAIL_SUBJECT = 'Your meeting has been rescheduled'
const shortName = value => {
    const text = String(value || '').trim()
    return text.length > VISITOR_EMAIL_NAME_MAX ? `${text.slice(0, VISITOR_EMAIL_NAME_MAX)}…` : text
}

function buildVisitorEmailHtml({
    visitorName: rawVisitorName,
    hostName,
    meetingTimeText,
    durationMinutes,
    joinUrl,
    rescheduleUrl = '',
}) {
    const safeHostName = escapeHtml(shortName(hostName)) || 'your host'
    const visitorName = shortName(rawVisitorName)
    const rows = []
    rows.push(buildDetailRow('With', safeHostName))
    if (meetingTimeText) rows.push(buildDetailRow('When', escapeHtml(meetingTimeText)))
    if (Number.isFinite(durationMinutes)) rows.push(buildDetailRow('Duration', `${durationMinutes} minutes`))
    const joinRow = buildJoinRow(joinUrl)
    if (joinRow) rows.push(joinRow)

    // This email is the visitor's only reliable channel: the calendar insert
    // does not send Google/Graph invitations, so if the link is not here the
    // visitor has to hunt for it in their own calendar copy.
    const intro = joinUrl
        ? rescheduleUrl
            ? `Hi ${escapeHtml(visitorName) || 'there'}, your meeting with ${safeHostName} is booked. ` +
              `Use the link below to join at the scheduled time, or change the meeting time anytime.`
            : `Hi ${escapeHtml(visitorName) || 'there'}, your meeting with ${safeHostName} is booked. ` +
              `Use the link below to join at the scheduled time, and reply to this email if you need to make a change.`
        : rescheduleUrl
          ? `Hi ${escapeHtml(visitorName) || 'there'}, your meeting with ${safeHostName} is booked. ` +
            `You'll find it on your calendar, and you can change the meeting time anytime using the button below.`
          : `Hi ${escapeHtml(visitorName) || 'there'}, your meeting with ${safeHostName} is booked. ` +
            `You'll find it on your calendar and can reply to this email if you need to make a change.`

    const actionButtons = buildActionButtons({
        primaryUrl: joinUrl,
        primaryLabel: 'Join the meeting',
        secondaryUrl: rescheduleUrl,
        secondaryLabel: 'Change meeting time',
    })

    return (
        `<div style="background: #f3f4f6; padding: 32px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">` +
        `<div style="max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">` +
        `<h1 style="margin: 0 0 8px 0; font-size: 20px; color: #111827;">Your meeting is confirmed</h1>` +
        `<p style="margin: 0 0 24px 0; font-size: 15px; color: #4b5563; line-height: 1.5;">` +
        intro +
        `</p>` +
        `<table style="width: 100%; border-collapse: collapse;">${rows.join('')}</table>` +
        actionButtons +
        `</div>` +
        buildAlldonePitchFooter() +
        `</div>`
    )
}

function buildVisitorRescheduledEmailHtml({
    visitorName: rawVisitorName,
    hostName,
    meetingTimeText,
    previousMeetingTimeText = '',
    durationMinutes,
    joinUrl,
    rescheduleUrl = '',
}) {
    const safeHostName = escapeHtml(shortName(hostName)) || 'your host'
    const visitorName = shortName(rawVisitorName)
    const rows = []
    rows.push(buildDetailRow('With', safeHostName))
    if (meetingTimeText) rows.push(buildDetailRow('New time', escapeHtml(meetingTimeText)))
    if (previousMeetingTimeText) {
        rows.push(
            buildDetailRow(
                'Previous time',
                `<span style="color: #6b7280; text-decoration: line-through;">${escapeHtml(
                    previousMeetingTimeText
                )}</span>`
            )
        )
    }
    if (Number.isFinite(durationMinutes)) rows.push(buildDetailRow('Duration', `${durationMinutes} minutes`))
    const joinRow = buildJoinRow(joinUrl)
    if (joinRow) rows.push(joinRow)

    const intro = joinUrl
        ? `Hi ${escapeHtml(visitorName) || 'there'}, your meeting with ${safeHostName} has been moved to a new time. ` +
          `Use the link below to join at the scheduled time, or change the meeting time again anytime.`
        : `Hi ${escapeHtml(visitorName) || 'there'}, your meeting with ${safeHostName} has been moved to a new time. ` +
          `You'll find the updated time on your calendar, and you can change the meeting time again anytime below.`

    const actionButtons = buildActionButtons({
        primaryUrl: joinUrl,
        primaryLabel: 'Join the meeting',
        secondaryUrl: rescheduleUrl,
        secondaryLabel: 'Change meeting time',
    })

    return (
        `<div style="background: #f3f4f6; padding: 32px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">` +
        `<div style="max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">` +
        `<h1 style="margin: 0 0 8px 0; font-size: 20px; color: #111827;">Your meeting has been rescheduled</h1>` +
        `<p style="margin: 0 0 24px 0; font-size: 15px; color: #4b5563; line-height: 1.5;">` +
        intro +
        `</p>` +
        `<table style="width: 100%; border-collapse: collapse;">${rows.join('')}</table>` +
        actionButtons +
        `</div>` +
        buildAlldonePitchFooter() +
        `</div>`
    )
}

/**
 * Confirm the booking to the visitor who booked the slot, with a short footer
 * pitching Alldone. Fails soft: any error is logged and swallowed so it never
 * blocks the booking response or the calendar event creation.
 */
async function sendBookingConfirmationToVisitor({
    visitorName,
    visitorEmail,
    hostName,
    note,
    start,
    end,
    timeZone,
    durationMinutes,
    joinUrl,
    rescheduleUrl = '',
}) {
    try {
        if (!visitorEmail || visitorEmail === EXCLUDED_EMAIL) return

        const transactApi = resolveTransactApi()
        if (!transactApi) {
            console.log('sendBookingConfirmationToVisitor: missing SIB_API_KEY, skipping visitor confirmation email')
            return
        }

        const meetingTimeText = formatMeetingTime(start, end, timeZone)
        const htmlContent = buildVisitorEmailHtml({
            visitorName,
            hostName,
            meetingTimeText,
            durationMinutes,
            joinUrl,
            rescheduleUrl,
        })

        // A fixed subject: the host's display name is chosen by whoever made the booking page.
        const sendSmtpEmail = {
            sender: NO_REPLY_SENDER,
            to: [{ email: visitorEmail }],
            subject: VISITOR_EMAIL_SUBJECT,
            htmlContent,
            headers: { Connection: 'keep-alive' },
        }

        await transactApi.sendTransacEmail(sendSmtpEmail)
    } catch (error) {
        console.log('sendBookingConfirmationToVisitor: failed to send visitor confirmation email')
        console.log(error)
    }
}

async function sendBookingRescheduledToVisitor({
    visitorName,
    visitorEmail,
    hostName,
    start,
    end,
    previousStart,
    previousEnd,
    timeZone,
    durationMinutes,
    joinUrl,
    rescheduleUrl = '',
}) {
    try {
        if (!visitorEmail || visitorEmail === EXCLUDED_EMAIL) return

        const transactApi = resolveTransactApi()
        if (!transactApi) {
            console.log('sendBookingRescheduledToVisitor: missing SIB_API_KEY, skipping visitor reschedule email')
            return
        }

        const meetingTimeText = formatMeetingTime(start, end, timeZone)
        const previousMeetingTimeText =
            previousStart && previousEnd ? formatMeetingTime(previousStart, previousEnd, timeZone) : ''
        const htmlContent = buildVisitorRescheduledEmailHtml({
            visitorName,
            hostName,
            meetingTimeText,
            previousMeetingTimeText,
            durationMinutes,
            joinUrl,
            rescheduleUrl,
        })

        const sendSmtpEmail = {
            sender: NO_REPLY_SENDER,
            to: [{ email: visitorEmail }],
            subject: VISITOR_RESCHEDULE_EMAIL_SUBJECT,
            htmlContent,
            headers: { Connection: 'keep-alive' },
        }

        await transactApi.sendTransacEmail(sendSmtpEmail)
    } catch (error) {
        console.log('sendBookingRescheduledToVisitor: failed to send visitor reschedule email')
        console.log(error)
    }
}

module.exports = {
    sendBookingNotificationToHost,
    sendBookingRescheduledToHost,
    sendBookingConfirmationToVisitor,
    sendBookingRescheduledToVisitor,
    formatMeetingTime,
    buildHostEmailHtml,
    buildHostRescheduledEmailHtml,
    buildVisitorEmailHtml,
    buildVisitorRescheduledEmailHtml,
    VISITOR_EMAIL_SUBJECT,
    VISITOR_RESCHEDULE_EMAIL_SUBJECT,
}
