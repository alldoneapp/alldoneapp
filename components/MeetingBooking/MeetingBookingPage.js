import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import moment from 'moment-timezone'

import Button from '../UIControls/Button'
import Icon from '../Icon'
import styles, { colors, hexColorToRGBa } from '../styles/global'
import { setLanguage, translate } from '../../i18n/TranslationService'
import { BOOKING_LANGUAGES, getInitialBookingLanguage, persistBookingLanguage } from './bookingLanguage'
import {
    bookPublicMeeting,
    getPublicBookingForReschedule,
    getPublicBookingPage,
    getPublicBookingSlots,
    getRescheduleBookingSlots,
    reschedulePublicMeeting,
} from '../../utils/backends/Booking/bookingFirestore'
import useSafeAreaOverlayPadding from '../../hooks/useSafeAreaOverlayPadding'
import useWindowSize from '../../utils/useWindowSize'
import { getSafeAreaViewportHeightCap } from '../../utils/modalSafeArea'

import { adaptiveColor, themed } from '../../Themes/colorMode'
import { AGENT_API_STATES, WINDOW_API_NAME } from '../../utils/browserAgent/browserAgentApi'
import { installPublicBookingAgentApi } from '../../utils/browserAgent/publicBookingAgentApi'
import { ensureWebMcpOriginTrialToken } from '../../utils/browserAgent/webMcpOriginTrial'
import { buildBookingAgentPrompt, copyBookingText } from './bookingAgentPrompt'

const PUBLIC_BOOKING_DAYS_TO_SHOW = 31
const AGENT_PROMPT_COPY_FEEDBACK_MS = 2000

// The timezone picker overlay's existing per-side gap, and the card's fixed
// height cap. Both are now floors/ceilings resolved against the safe area.
const TIMEZONE_PICKER_OVERLAY_GAP = { top: 24, right: 24, bottom: 24, left: 24 }
const TIMEZONE_PICKER_MAX_HEIGHT = 520

function buildPublicBookingDays({ timeZone, allowSameDayBooking, includeWeekends, now = moment() }) {
    const firstBookableDayOffset = allowSameDayBooking ? 0 : 1
    return Array.from({ length: PUBLIC_BOOKING_DAYS_TO_SHOW }, (_, index) =>
        moment(now)
            .tz(timeZone)
            .add(index + firstBookableDayOffset, 'days')
            .startOf('day')
    ).filter(day => includeWeekends || (day.day() !== 0 && day.day() !== 6))
}

// AT-3161: external AI agents pointed at this page get its booking tools (window.alldone, WebMCP),
// with no sign-in. A signed-in user's full tool set already on the page (the page was opened inside
// the app) is left alone; on a directly opened link the app's own bridge stands aside.
export function usePublicBookingAgentApi(slug) {
    useEffect(() => {
        if (typeof window === 'undefined' || !slug) return undefined
        const existing = window[WINDOW_API_NAME]
        if (existing && existing.state === AGENT_API_STATES.READY) return undefined

        ensureWebMcpOriginTrialToken()
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        let dispose = null
        installPublicBookingAgentApi({
            win: window,
            slug,
            origin: window.location.origin,
            signal: controller ? controller.signal : undefined,
            onError: (error, toolName) =>
                console.warn('[BookingAgentApi] WebMCP registration failed', toolName || '', error?.message || error),
        }).then(disposeApi => {
            if (controller && controller.signal.aborted) disposeApi()
            else dispose = disposeApi
        })
        return () => {
            if (controller) controller.abort()
            if (dispose) dispose()
        }
    }, [slug])
}

function formatZoneLabel(zone) {
    if (!zone) return ''
    const offset = moment.tz(zone).format('Z')
    const friendly = zone.replace(/_/g, ' ')
    return `${friendly} (GMT${offset})`
}

function getFirstName(name) {
    return String(name || '')
        .trim()
        .split(/\s+/)[0]
}

function extractRescheduleToken(url) {
    const match = String(url || '').match(/\/reschedule\/([A-Za-z0-9_-]{16,128})(?:[?#]|$)/)
    return match ? match[1] : ''
}

export default function MeetingBookingPage({ navigation }) {
    const slug = navigation.getParam('slug') || ''
    const routeRescheduleToken = navigation.getParam('rescheduleToken') || ''
    const [activeRescheduleToken, setActiveRescheduleToken] = useState(routeRescheduleToken)
    const isRescheduleMode = Boolean(activeRescheduleToken)
    const [language, setBookingLanguage] = useState(() => {
        const initialLanguage = getInitialBookingLanguage()
        setLanguage(initialLanguage)
        return initialLanguage
    })
    const [page, setPage] = useState(null)
    const [existingBooking, setExistingBooking] = useState(null)
    const [slots, setSlots] = useState([])
    const [selectedDay, setSelectedDay] = useState(null)
    const [selectedDuration, setSelectedDuration] = useState(30)
    const [selectedSlot, setSelectedSlot] = useState(null)
    const [visitorName, setVisitorName] = useState('')
    const [visitorEmail, setVisitorEmail] = useState('')
    const [note, setNote] = useState('')
    const [loadingPage, setLoadingPage] = useState(true)
    const [loadingSlots, setLoadingSlots] = useState(false)
    const [booking, setBooking] = useState(false)
    const [error, setError] = useState('')
    const [errorTranslationKey, setErrorTranslationKey] = useState('')
    const [pageUnavailable, setPageUnavailable] = useState(false)
    const [success, setSuccess] = useState(null)
    const [displayTimeZone, setDisplayTimeZone] = useState(null)
    const [pickerOpen, setPickerOpen] = useState(false)
    usePublicBookingAgentApi(isRescheduleMode ? '' : slug)

    useEffect(() => {
        setActiveRescheduleToken(routeRescheduleToken)
    }, [routeRescheduleToken])

    // The host's timezone drives availability (working hours + day boundaries) and is
    // always sent to the backend. The visitor's timezone is the default for display so
    // they see times in their own local time. They can switch the display to the host's.
    const visitorTimeZone = useMemo(() => moment.tz.guess() || 'UTC', [])
    const hostTimeZone = page?.settings?.timeZone || visitorTimeZone
    const activeTimeZone = displayTimeZone || visitorTimeZone

    // Unless the host opted in, today is not offered at all — the server refuses same-day
    // slots anyway, so showing today would only ever render an empty day. Both sides read a
    // missing value as false, which keeps booking links created before this setting existed
    // on the no-same-day rule.
    const allowSameDayBooking = page?.settings?.allowSameDayBooking === true
    // The availability engine already treats a missing value as false. Mirror that here so
    // legacy booking links do not show weekend cards that can never return a slot.
    const includeWeekends = page?.settings?.includeWeekends === true

    const days = useMemo(() => {
        return buildPublicBookingDays({
            timeZone: hostTimeZone,
            allowSameDayBooking,
            includeWeekends,
        })
    }, [hostTimeZone, allowSameDayBooking, includeWeekends])

    const changeLanguage = nextLanguage => {
        setLanguage(nextLanguage)
        setBookingLanguage(nextLanguage)
        persistBookingLanguage(nextLanguage)
    }

    const clearError = () => {
        setError('')
        setErrorTranslationKey('')
    }

    const setTranslatedError = translationKey => {
        setError('')
        setErrorTranslationKey(translationKey)
    }

    useEffect(() => {
        const loadPage = async () => {
            setLoadingPage(true)
            clearError()
            setPageUnavailable(false)
            setSuccess(null)
            try {
                const result = activeRescheduleToken
                    ? await getPublicBookingForReschedule({ slug, token: activeRescheduleToken })
                    : await getPublicBookingPage(slug)
                const loadedPage = result.page
                const loadedBooking = activeRescheduleToken ? result.booking || null : null
                setPage(loadedPage)
                setExistingBooking(loadedBooking)
                const durations = loadedPage?.settings?.availableDurations || [30]
                const preferredDuration = loadedBooking?.durationMinutes
                setSelectedDuration(
                    preferredDuration && durations.includes(preferredDuration)
                        ? preferredDuration
                        : durations.includes(30)
                          ? 30
                          : durations[0]
                )
                const pageZone = loadedPage?.settings?.timeZone || moment.tz.guess() || 'UTC'
                const initialDays = buildPublicBookingDays({
                    timeZone: pageZone,
                    allowSameDayBooking: loadedPage?.settings?.allowSameDayBooking === true,
                    includeWeekends: loadedPage?.settings?.includeWeekends === true,
                })
                let initialDay = initialDays[0] || null
                if (loadedBooking?.start) {
                    const bookingDay = moment(loadedBooking.start).tz(pageZone)
                    const matchingDay = initialDays.find(day => day.isSame(bookingDay, 'day'))
                    if (matchingDay) initialDay = matchingDay
                }
                setSelectedDay(initialDay)
            } catch (loadError) {
                setPage(null)
                setExistingBooking(null)
                setPageUnavailable(true)
                if (loadError.message) setError(loadError.message)
                else
                    setTranslatedError(activeRescheduleToken ? 'Reschedule link unavailable' : 'Booking page not found')
            } finally {
                setLoadingPage(false)
            }
        }
        loadPage()
    }, [slug, activeRescheduleToken])

    useEffect(() => {
        if (page && typeof document !== 'undefined') {
            document.title = translate(
                isRescheduleMode ? 'Change meeting time document title' : 'Book a meeting document title',
                {
                    name: page.profile?.displayName || 'Alldone',
                }
            )
        }
    }, [page, language, isRescheduleMode])

    useEffect(() => {
        if (!page || !selectedDay) return
        if (isRescheduleMode && existingBooking && existingBooking.canReschedule === false) return
        const loadSlots = async () => {
            setLoadingSlots(true)
            setSelectedSlot(null)
            clearError()
            try {
                const now = moment().tz(hostTimeZone)
                const dayStart = selectedDay.clone().tz(hostTimeZone).startOf('day')
                // For today, start from the current time so past slots aren't offered.
                const start = dayStart.isSame(now, 'day') && now.isAfter(dayStart) ? now : dayStart
                const end = selectedDay.clone().tz(hostTimeZone).endOf('day')
                const result = isRescheduleMode
                    ? await getRescheduleBookingSlots({
                          slug,
                          token: activeRescheduleToken,
                          start: start.format(),
                          end: end.format(),
                          timeZone: hostTimeZone,
                          durationMinutes: selectedDuration,
                      })
                    : await getPublicBookingSlots({
                          slug,
                          start: start.format(),
                          end: end.format(),
                          timeZone: hostTimeZone,
                          durationMinutes: selectedDuration,
                      })
                setSlots(result.options || [])
            } catch (slotsError) {
                setSlots([])
                if (slotsError.message) setError(slotsError.message)
                else setTranslatedError('Could not load available times')
            } finally {
                setLoadingSlots(false)
            }
        }
        loadSlots()
    }, [
        page,
        selectedDay,
        selectedDuration,
        slug,
        hostTimeZone,
        isRescheduleMode,
        activeRescheduleToken,
        existingBooking,
    ])

    const onBook = async () => {
        if (!selectedSlot) {
            setTranslatedError('Choose a time first')
            return
        }
        if (!isRescheduleMode && (!visitorName.trim() || !visitorEmail.trim())) {
            setTranslatedError('Enter your name and email')
            return
        }

        setBooking(true)
        clearError()
        try {
            if (isRescheduleMode) {
                const result = await reschedulePublicMeeting({
                    slug,
                    token: activeRescheduleToken,
                    start: selectedSlot.start,
                    end: selectedSlot.end,
                    timeZone: activeTimeZone,
                    durationMinutes: selectedDuration,
                })
                setExistingBooking(prev =>
                    prev
                        ? {
                              ...prev,
                              start: result.start,
                              end: result.end,
                              durationMinutes: result.durationMinutes || selectedDuration,
                              canReschedule: true,
                          }
                        : prev
                )
                setSuccess({ ...result, rescheduled: true })
            } else {
                const result = await bookPublicMeeting({
                    slug,
                    start: selectedSlot.start,
                    end: selectedSlot.end,
                    timeZone: hostTimeZone,
                    durationMinutes: selectedDuration,
                    visitorName,
                    visitorEmail,
                    note,
                })
                setSuccess(result)
            }
        } catch (bookError) {
            if (bookError.message) setError(bookError.message)
            else
                setTranslatedError(
                    isRescheduleMode ? 'Could not reschedule this meeting' : 'Could not book this meeting'
                )
        } finally {
            setBooking(false)
        }
    }

    const openRescheduleFromSuccess = rescheduleUrl => {
        const token = extractRescheduleToken(rescheduleUrl)
        if (token) {
            if (typeof window !== 'undefined' && window.history?.replaceState) {
                window.history.replaceState({}, '', `/meet/${page?.slug || slug}/reschedule/${token}`)
            }
            setSuccess(null)
            setSelectedSlot(null)
            setActiveRescheduleToken(token)
        } else if (typeof window !== 'undefined' && rescheduleUrl) {
            window.location.href = rescheduleUrl
        }
    }

    if (loadingPage) {
        return <BookingPageSkeleton />
    }

    const displayedError = errorTranslationKey ? translate(errorTranslationKey) : error

    if (!page || pageUnavailable) {
        return (
            <View style={localStyles.centered}>
                <LanguageSelector language={language} onSelect={changeLanguage} />
                <Text style={localStyles.title}>
                    {translate(isRescheduleMode ? 'Reschedule link unavailable' : 'Booking page unavailable')}
                </Text>
                <Text style={localStyles.meta}>
                    {displayedError ||
                        translate(
                            isRescheduleMode
                                ? 'This reschedule link is invalid or has expired.'
                                : 'This booking link is not active.'
                        )}
                </Text>
            </View>
        )
    }

    if (isRescheduleMode && existingBooking && existingBooking.canReschedule === false) {
        const currentStart = moment(existingBooking.start).tz(activeTimeZone).locale(language)
        const currentEnd = moment(existingBooking.end).tz(activeTimeZone).locale(language)
        const reasonText =
            existingBooking.reason === 'already_started'
                ? translate('This meeting has already started and can no longer be rescheduled.')
                : translate('This meeting can no longer be rescheduled.')
        return (
            <View style={localStyles.centered}>
                <View style={localStyles.successCard} testID="booking-not-reschedulable">
                    <LanguageSelector language={language} onSelect={changeLanguage} />
                    <Text style={localStyles.successTitle}>{translate('Meeting cannot be rescheduled')}</Text>
                    <View style={localStyles.successWhen}>
                        <Text style={localStyles.successWhenDate}>{currentStart.format('dddd, D MMMM')}</Text>
                        <Text style={localStyles.successWhenTime}>
                            {`${currentStart.format('HH:mm')} – ${currentEnd.format('HH:mm')}`}
                        </Text>
                        <Text style={localStyles.successWhenZone}>{formatZoneLabel(activeTimeZone)}</Text>
                    </View>
                    <Text style={localStyles.successDescription}>{reasonText}</Text>
                    <Button
                        testID="booking-book-new-button"
                        title={translate('Book a new meeting')}
                        onPress={() => {
                            const nextSlug = page.slug || slug
                            if (typeof window !== 'undefined' && window.history?.replaceState) {
                                window.history.replaceState({}, '', `/meet/${nextSlug}`)
                            }
                            setActiveRescheduleToken('')
                            setExistingBooking(null)
                        }}
                        buttonStyle={localStyles.successButton}
                    />
                </View>
            </View>
        )
    }

    if (success) {
        const when = moment(success.start).tz(activeTimeZone).locale(language)
        const whenEnd = success.end ? moment(success.end).tz(activeTimeZone).locale(language) : null
        const previousWhen = success.previousStart
            ? moment(success.previousStart).tz(activeTimeZone).locale(language)
            : null
        const previousWhenEnd = success.previousEnd
            ? moment(success.previousEnd).tz(activeTimeZone).locale(language)
            : null
        const isRescheduledSuccess = success.rescheduled === true
        return (
            <View style={localStyles.centered}>
                <View style={localStyles.successCard}>
                    <LanguageSelector language={language} onSelect={changeLanguage} />
                    <View style={localStyles.successBadge}>
                        <Text style={localStyles.successBadgeCheck}>✓</Text>
                    </View>
                    <Text style={localStyles.successTitle}>
                        {translate(isRescheduledSuccess ? 'Meeting rescheduled' : 'Meeting booked')}
                    </Text>
                    <View style={localStyles.successWhen}>
                        <Text style={localStyles.successWhenDate}>{when.format('dddd, D MMMM')}</Text>
                        <Text style={localStyles.successWhenTime}>
                            {whenEnd && isRescheduledSuccess
                                ? `${when.format('HH:mm')} – ${whenEnd.format('HH:mm')}`
                                : when.format('HH:mm')}
                        </Text>
                        <Text style={localStyles.successWhenZone}>{formatZoneLabel(activeTimeZone)}</Text>
                    </View>
                    {isRescheduledSuccess && previousWhen && (
                        <Text testID="booking-previous-time" style={localStyles.previousTimeText}>
                            {`${translate('Previous time')}: ${previousWhen.format('dddd, D MMMM')} · ${previousWhen.format(
                                'HH:mm'
                            )}${previousWhenEnd ? ` – ${previousWhenEnd.format('HH:mm')}` : ''}`}
                        </Text>
                    )}
                    <Text style={localStyles.successDescription}>{translate('Alldone booking success pitch')}</Text>
                    <Button
                        title={translate('Try out alldone.app')}
                        onPress={() => {
                            if (typeof window !== 'undefined') window.location.href = 'https://alldone.app'
                        }}
                        buttonStyle={localStyles.successButton}
                    />
                    {isRescheduledSuccess ? (
                        <Button
                            testID="booking-reschedule-again-button"
                            type="secondary"
                            title={translate('Change time again')}
                            onPress={() => {
                                setSuccess(null)
                                setSelectedSlot(null)
                            }}
                            buttonStyle={localStyles.successSecondaryButton}
                        />
                    ) : (
                        !!success.rescheduleUrl && (
                            <Button
                                testID="booking-reschedule-button"
                                type="secondary"
                                title={translate('Change meeting time')}
                                onPress={() => openRescheduleFromSuccess(success.rescheduleUrl)}
                                buttonStyle={localStyles.successSecondaryButton}
                            />
                        )
                    )}
                </View>
            </View>
        )
    }

    const availableDurations = page.settings.availableDurations || [page.settings.durationMinutes || 30]
    const currentBookingStart =
        isRescheduleMode && existingBooking?.start
            ? moment(existingBooking.start).tz(activeTimeZone).locale(language)
            : null
    const currentBookingEnd =
        isRescheduleMode && existingBooking?.end
            ? moment(existingBooking.end).tz(activeTimeZone).locale(language)
            : null
    const currentBookingStartMs =
        isRescheduleMode && existingBooking?.start ? moment(existingBooking.start).valueOf() : null
    const currentBookingEndMs = isRescheduleMode && existingBooking?.end ? moment(existingBooking.end).valueOf() : null

    return (
        <View style={localStyles.root}>
            <ScrollView style={localStyles.page} contentContainerStyle={localStyles.content}>
                <LanguageSelector language={language} onSelect={changeLanguage} />
                <View style={localStyles.header}>
                    {!!page.profile?.photoURL && <Image source={page.profile.photoURL} style={localStyles.avatar} />}
                    <View style={localStyles.headerText}>
                        <Text style={localStyles.title}>
                            {translate(isRescheduleMode ? 'Change meeting time with' : 'Book a meeting with', {
                                name: page.profile?.displayName,
                            })}
                        </Text>
                        <Text style={localStyles.meta}>{selectedDuration} min</Text>
                    </View>
                </View>

                {isRescheduleMode && currentBookingStart ? (
                    <View style={localStyles.currentBookingCard} testID="booking-current-meeting">
                        <Text style={localStyles.currentBookingLabel}>{translate('Current meeting time')}</Text>
                        <Text style={localStyles.currentBookingWhen}>
                            {`${currentBookingStart.format('dddd, D MMMM')} · ${currentBookingStart.format('HH:mm')}${
                                currentBookingEnd ? ` – ${currentBookingEnd.format('HH:mm')}` : ''
                            }`}
                        </Text>
                        <Text style={localStyles.currentBookingMeta}>
                            {`${formatZoneLabel(activeTimeZone)}${
                                existingBooking?.durationMinutes ? ` · ${existingBooking.durationMinutes} min` : ''
                            }`}
                        </Text>
                    </View>
                ) : (
                    <>
                        <BookingAgentHint slug={page.slug || slug} />
                        <BookingHumanHint />
                    </>
                )}

                <View style={localStyles.timeZoneBar}>
                    <Text style={localStyles.timeZoneLabel}>{translate('Times shown in')}</Text>
                    <TouchableOpacity
                        testID="booking-timezone-select"
                        style={localStyles.timeZoneSelect}
                        onPress={() => setPickerOpen(true)}
                    >
                        <Text style={localStyles.timeZoneSelectText}>{formatZoneLabel(activeTimeZone)}</Text>
                        <Text style={localStyles.timeZoneCaret}>▾</Text>
                    </TouchableOpacity>
                </View>

                <View style={localStyles.section}>
                    <Text style={localStyles.sectionTitle}>{translate('Choose duration')}</Text>
                    <View style={localStyles.durationRow}>
                        {availableDurations.map(duration => {
                            const active = selectedDuration === duration
                            return (
                                <TouchableOpacity
                                    key={duration}
                                    style={[localStyles.durationButton, active && localStyles.durationButtonActive]}
                                    onPress={() => setSelectedDuration(duration)}
                                >
                                    <Text style={[localStyles.durationText, active && localStyles.durationTextActive]}>
                                        {translate(`${duration} minute duration`)}
                                    </Text>
                                </TouchableOpacity>
                            )
                        })}
                    </View>
                </View>

                <View style={localStyles.section}>
                    <Text style={localStyles.sectionTitle}>{translate('Choose a day')}</Text>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={localStyles.dayList}
                    >
                        {days.map(day => {
                            const active = selectedDay && day.isSame(selectedDay, 'day')
                            return (
                                <TouchableOpacity
                                    key={day.format('YYYY-MM-DD')}
                                    testID={`booking-day-${day.format('YYYY-MM-DD')}`}
                                    style={[localStyles.dayButton, active && localStyles.dayButtonActive]}
                                    onPress={() => setSelectedDay(day)}
                                >
                                    <Text style={[localStyles.dayName, active && localStyles.dayTextActive]}>
                                        {day.clone().locale(language).format('ddd')}
                                    </Text>
                                    <Text style={[localStyles.dayNumber, active && localStyles.dayTextActive]}>
                                        {day.format('D')}
                                    </Text>
                                    <Text style={[localStyles.dayMonth, active && localStyles.dayTextActive]}>
                                        {day.clone().locale(language).format('MMM')}
                                    </Text>
                                </TouchableOpacity>
                            )
                        })}
                    </ScrollView>
                </View>

                <View style={localStyles.section}>
                    <Text style={localStyles.sectionTitle}>{translate('Choose a time')}</Text>
                    {loadingSlots ? (
                        <AvailabilityLoadingCard />
                    ) : slots.length === 0 ? (
                        <Text style={localStyles.meta}>{translate('No times are available on this day.')}</Text>
                    ) : (
                        <View style={localStyles.slotGrid}>
                            {slots.map(slot => {
                                const isCurrentSlot =
                                    isRescheduleMode &&
                                    currentBookingStartMs !== null &&
                                    currentBookingEndMs !== null &&
                                    moment(slot.start).valueOf() === currentBookingStartMs &&
                                    moment(slot.end).valueOf() === currentBookingEndMs
                                const active = !isCurrentSlot && selectedSlot?.start === slot.start
                                const slotMoment = moment(slot.start).tz(activeTimeZone).locale(language)
                                // When the display timezone shifts a slot onto a different calendar
                                // day than the selected (host) day, show the date so it isn't misread.
                                const crossesDay = slotMoment.format('YYYY-MM-DD') !== selectedDay.format('YYYY-MM-DD')
                                return (
                                    <TouchableOpacity
                                        key={slot.start}
                                        testID={`booking-slot-${slot.start}`}
                                        disabled={isCurrentSlot}
                                        style={[
                                            localStyles.slotButton,
                                            active && localStyles.slotButtonActive,
                                            isCurrentSlot && localStyles.slotButtonCurrent,
                                        ]}
                                        onPress={() => {
                                            if (!isCurrentSlot) setSelectedSlot(slot)
                                        }}
                                    >
                                        <Text
                                            style={[
                                                localStyles.slotText,
                                                active && localStyles.slotTextActive,
                                                isCurrentSlot && localStyles.slotTextCurrent,
                                            ]}
                                        >
                                            {slotMoment.format('HH:mm')}
                                        </Text>
                                        {isCurrentSlot ? (
                                            <Text style={localStyles.slotCurrentLabel}>{translate('Current')}</Text>
                                        ) : (
                                            crossesDay && (
                                                <Text
                                                    style={[localStyles.slotDate, active && localStyles.slotTextActive]}
                                                >
                                                    {slotMoment.format('MMM D')}
                                                </Text>
                                            )
                                        )}
                                    </TouchableOpacity>
                                )
                            })}
                        </View>
                    )}
                </View>

                {!isRescheduleMode && (
                    <View style={localStyles.section}>
                        <Text style={localStyles.sectionTitle}>{translate('Your details')}</Text>
                        <TextInput
                            testID="booking-name-input"
                            value={visitorName}
                            onChangeText={setVisitorName}
                            placeholder={translate('Name')}
                            style={localStyles.input}
                        />
                        <TextInput
                            testID="booking-email-input"
                            value={visitorEmail}
                            onChangeText={setVisitorEmail}
                            placeholder={translate('Email')}
                            style={localStyles.input}
                            autoCapitalize="none"
                        />
                        <TextInput
                            testID="booking-note-input"
                            value={note}
                            onChangeText={setNote}
                            placeholder={translate('Optional note')}
                            style={[localStyles.input, localStyles.noteInput]}
                            multiline
                        />
                    </View>
                )}

                {!!displayedError && <Text style={localStyles.error}>{displayedError}</Text>}
                <Button
                    testID="booking-confirm-button"
                    title={translate(isRescheduleMode ? 'Confirm new time' : 'Confirm meeting')}
                    onPress={onBook}
                    processing={booking}
                    processingTitle={translate(isRescheduleMode ? 'Updating meeting' : 'Booking')}
                    disabled={booking}
                    buttonStyle={localStyles.confirmButton}
                />
            </ScrollView>
            {pickerOpen && (
                <TimeZonePicker
                    activeTimeZone={activeTimeZone}
                    visitorTimeZone={visitorTimeZone}
                    hostTimeZone={hostTimeZone}
                    hostName={getFirstName(page.profile?.displayName)}
                    onSelect={zone => {
                        setDisplayTimeZone(zone)
                        setPickerOpen(false)
                    }}
                    onClose={() => setPickerOpen(false)}
                />
            )}
        </View>
    )
}

// How many lines of the prompt the info box shows. The whole prompt stays in the DOM (an agent reading
// the page gets all of it) and is copied in full; a failed copy shows it all for copying by hand.
const AGENT_PROMPT_PREVIEW_LINES = 3

// AT-3161: tells visitors they can hand this page to their own AI agent, with a ready prompt.
// A compact, always visible info box under the heading (Karsten, 2026-11-26 follow-up). It used to be
// a "Book with your AI agent" expander: a button with a chevron that agents read as a booking action,
// so an agent driving the page with browser tools tried to open it and stopped at the approval gate.
// Now its label is neutral, nothing expands, and "Copy prompt" is its only action.
export function BookingAgentHint({ slug }) {
    const [copyState, setCopyState] = useState('idle') // 'idle' | 'copied' | 'failed'
    const resetTimer = useRef(null)
    useEffect(() => () => clearTimeout(resetTimer.current), [])

    const prompt = buildBookingAgentPrompt(slug)
    const titleId = 'booking-agent-info-title'

    const onCopy = async () => {
        clearTimeout(resetTimer.current)
        const copied = await copyBookingText(prompt)
        setCopyState(copied ? 'copied' : 'failed')
        // A failure stays until the next try: the visitor needs the hint to copy by hand.
        if (copied) resetTimer.current = setTimeout(() => setCopyState('idle'), AGENT_PROMPT_COPY_FEEDBACK_MS)
    }

    return (
        <View style={localStyles.agentInfo} testID="booking-agent-hint" role="note" aria-labelledby={titleId}>
            <View style={localStyles.agentInfoHeader}>
                <Icon name="info" size={16} color={colors.Text03} style={localStyles.agentInfoIcon} />
                <Text nativeID={titleId} testID="booking-agent-info-title" style={localStyles.agentInfoTitle}>
                    {translate('Booking agent info title')}
                </Text>
            </View>
            <Text style={localStyles.agentInfoText}>{translate('Booking agent info description')}</Text>
            <View style={localStyles.agentPromptBox}>
                <Text
                    testID="booking-agent-prompt"
                    style={localStyles.agentPromptText}
                    numberOfLines={copyState === 'failed' ? undefined : AGENT_PROMPT_PREVIEW_LINES}
                    selectable
                >
                    {prompt}
                </Text>
            </View>
            <View style={localStyles.agentInfoActions}>
                <Button
                    testID="booking-agent-prompt-copy"
                    type="secondary"
                    icon={copyState === 'copied' ? 'check' : 'copy'}
                    iconSize={16}
                    iconGap={8}
                    title={translate(copyState === 'copied' ? 'Copied' : 'Copy prompt')}
                    onPress={onCopy}
                    accessible
                    role="button"
                    buttonStyle={localStyles.agentCopyButton}
                />
                <Text
                    testID="booking-agent-prompt-copy-status"
                    aria-live="polite"
                    style={[localStyles.agentCopyStatus, copyState === 'failed' && localStyles.agentCopyStatusError]}
                >
                    {copyState === 'copied'
                        ? translate('Prompt copied')
                        : copyState === 'failed'
                          ? translate('Could not copy the prompt')
                          : ''}
                </Text>
            </View>
        </View>
    )
}

// AT-3161 follow-up (Karsten, 2026-11-26): right under the "For AI agents" box, a short note that people
// book on this page itself, so the agent box does not read as the only way. Same quiet note style, no action.
export function BookingHumanHint() {
    const titleId = 'booking-human-info-title'
    return (
        <View
            style={[localStyles.agentInfo, localStyles.humanInfo]}
            testID="booking-human-hint"
            role="note"
            aria-labelledby={titleId}
        >
            <View style={localStyles.agentInfoHeader}>
                <Icon name="user" size={16} color={colors.Text03} style={localStyles.agentInfoIcon} />
                <Text nativeID={titleId} testID="booking-human-info-title" style={localStyles.agentInfoTitle}>
                    {translate('Booking human info title')}
                </Text>
            </View>
            <Text testID="booking-human-info-description" style={localStyles.agentInfoText}>
                {translate('Booking human info description')}
            </Text>
        </View>
    )
}

const LANGUAGE_LABEL_KEYS = {
    en: 'English',
    de: 'German',
    es: 'Spanish',
}

function LanguageSelector({ language, onSelect }) {
    return (
        <View style={localStyles.languageSelector} accessibilityLabel={translate('Language')}>
            {BOOKING_LANGUAGES.map(option => {
                const active = option === language
                return (
                    <TouchableOpacity
                        key={option}
                        testID={`booking-language-${option}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={[localStyles.languageButton, active && localStyles.languageButtonActive]}
                        onPress={() => onSelect(option)}
                    >
                        <Text style={[localStyles.languageText, active && localStyles.languageTextActive]}>
                            {translate(LANGUAGE_LABEL_KEYS[option])}
                        </Text>
                    </TouchableOpacity>
                )
            })}
        </View>
    )
}

const MAX_TIMEZONE_RESULTS = 60

function TimeZonePicker({ activeTimeZone, visitorTimeZone, hostTimeZone, hostName, onSelect, onClose }) {
    // AT-2339: the overlay's flat 24px padding is narrower than a 47-59px
    // inset, so the card's edges sat under the status bar / landscape cutout.
    // Minimum semantics keep the 24px gap everywhere it already cleared.
    const safeAreaOverlayPadding = useSafeAreaOverlayPadding(TIMEZONE_PICKER_OVERLAY_GAP)
    const [, windowHeight] = useWindowSize()
    const [query, setQuery] = useState('')

    const allZones = useMemo(() => moment.tz.names(), [])
    const normalizedQuery = query.trim().toLowerCase()
    const filteredZones = useMemo(() => {
        if (!normalizedQuery) return allZones
        return allZones.filter(zone => zone.toLowerCase().replace(/_/g, ' ').includes(normalizedQuery))
    }, [allZones, normalizedQuery])
    const visibleZones = filteredZones.slice(0, MAX_TIMEZONE_RESULTS)
    const hiddenCount = filteredZones.length - visibleZones.length

    const quickOptions = []
    quickOptions.push({ zone: visitorTimeZone, label: translate('Your time') })
    if (hostTimeZone !== visitorTimeZone) {
        quickOptions.push({ zone: hostTimeZone, label: translate('Host time', { name: hostName }) })
    }

    const renderZoneRow = (zone, hint) => {
        const active = zone === activeTimeZone
        return (
            <TouchableOpacity
                key={`${hint || 'zone'}-${zone}`}
                testID={`booking-timezone-option-${zone}`}
                style={[localStyles.pickerRow, active && localStyles.pickerRowActive]}
                onPress={() => onSelect(zone)}
            >
                <Text style={[localStyles.pickerRowText, active && localStyles.pickerRowTextActive]} numberOfLines={1}>
                    {formatZoneLabel(zone)}
                </Text>
                <View style={localStyles.pickerRowRight}>
                    {!!hint && (
                        <Text style={[localStyles.pickerRowHint, active && localStyles.pickerRowHintActive]}>
                            {hint}
                        </Text>
                    )}
                    {active && <Text style={localStyles.pickerRowCheck}>✓</Text>}
                </View>
            </TouchableOpacity>
        )
    }

    return (
        <View style={[localStyles.pickerOverlay, safeAreaOverlayPadding]}>
            <TouchableOpacity style={localStyles.pickerBackdrop} activeOpacity={1} onPress={onClose} />
            <View
                style={[
                    localStyles.pickerCard,
                    // A fixed 520 cap can still exceed a landscape phone
                    // viewport, which the overlay padding alone cannot fix.
                    { maxHeight: Math.min(TIMEZONE_PICKER_MAX_HEIGHT, getSafeAreaViewportHeightCap(windowHeight, 1)) },
                ]}
            >
                <View style={localStyles.pickerHeader}>
                    <Text style={localStyles.pickerTitle}>{translate('Select timezone')}</Text>
                    <TouchableOpacity testID="booking-timezone-close" onPress={onClose} style={localStyles.pickerClose}>
                        <Text style={localStyles.pickerCloseText}>✕</Text>
                    </TouchableOpacity>
                </View>
                <TextInput
                    testID="booking-timezone-search"
                    value={query}
                    onChangeText={setQuery}
                    placeholder={translate('Search timezone')}
                    placeholderTextColor={colors.Text03}
                    style={localStyles.pickerSearch}
                    autoFocus
                />
                <ScrollView style={localStyles.pickerList} keyboardShouldPersistTaps="handled">
                    {!normalizedQuery && quickOptions.map(option => renderZoneRow(option.zone, option.label))}
                    {!normalizedQuery && <View style={localStyles.pickerDivider} />}
                    {visibleZones.map(zone => renderZoneRow(zone))}
                    {hiddenCount > 0 && (
                        <Text style={localStyles.pickerHint}>
                            {translate('Refine search to see more timezones', { count: hiddenCount })}
                        </Text>
                    )}
                    {filteredZones.length === 0 && (
                        <Text style={localStyles.pickerHint}>{translate('No timezones match your search')}</Text>
                    )}
                </ScrollView>
            </View>
        </View>
    )
}

function useShimmer() {
    const pulse = useRef(new Animated.Value(0)).current

    useEffect(() => {
        if (process.env.NODE_ENV === 'test') return undefined
        const animation = Animated.loop(
            Animated.sequence([
                Animated.timing(pulse, { toValue: 1, duration: 850, useNativeDriver: false }),
                Animated.timing(pulse, { toValue: 0, duration: 850, useNativeDriver: false }),
            ])
        )
        animation.start()
        return () => animation.stop()
    }, [pulse])

    return pulse
}

function SkeletonBlock({ style, opacity }) {
    return <Animated.View style={[localStyles.skeletonBlock, style, { opacity }]} />
}

function BookingPageSkeleton() {
    const pulse = useShimmer()
    const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0.9] })

    return (
        <ScrollView
            testID="booking-loading-skeleton"
            style={localStyles.page}
            contentContainerStyle={localStyles.content}
        >
            <View style={localStyles.skeletonHeader}>
                <SkeletonBlock style={localStyles.skeletonAvatar} opacity={opacity} />
                <View style={localStyles.skeletonHeaderText}>
                    <SkeletonBlock style={localStyles.skeletonTitleLine} opacity={opacity} />
                    <SkeletonBlock style={localStyles.skeletonMetaLine} opacity={opacity} />
                </View>
            </View>

            <View style={localStyles.section}>
                <SkeletonBlock style={localStyles.skeletonSectionTitle} opacity={opacity} />
                <View style={localStyles.durationRow}>
                    {[0, 1, 2].map(index => (
                        <SkeletonBlock key={index} style={localStyles.skeletonDuration} opacity={opacity} />
                    ))}
                </View>
            </View>

            <View style={localStyles.section}>
                <SkeletonBlock style={localStyles.skeletonSectionTitle} opacity={opacity} />
                <View style={localStyles.skeletonDayRow}>
                    {[0, 1, 2, 3, 4, 5].map(index => (
                        <SkeletonBlock key={index} style={localStyles.skeletonDay} opacity={opacity} />
                    ))}
                </View>
            </View>

            <View style={localStyles.section}>
                <SkeletonBlock style={localStyles.skeletonSectionTitle} opacity={opacity} />
                <AvailabilityLoadingCard />
            </View>
        </ScrollView>
    )
}

function AvailabilityLoadingCard() {
    const pulse = useRef(new Animated.Value(0)).current

    useEffect(() => {
        if (process.env.NODE_ENV === 'test') return undefined
        const animation = Animated.loop(
            Animated.sequence([
                Animated.timing(pulse, {
                    toValue: 1,
                    duration: 700,
                    useNativeDriver: false,
                }),
                Animated.timing(pulse, {
                    toValue: 0,
                    duration: 700,
                    useNativeDriver: false,
                }),
            ])
        )
        animation.start()
        return () => animation.stop()
    }, [pulse])

    const cardScale = pulse.interpolate({
        inputRange: [0, 1],
        outputRange: [0.985, 1],
    })
    const highlightOpacity = pulse.interpolate({
        inputRange: [0, 1],
        outputRange: [0.25, 0.75],
    })
    const secondDotOpacity = pulse.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: [0.35, 1, 0.35],
    })
    const thirdDotOpacity = pulse.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: [0.2, 0.45, 1],
    })

    return (
        <Animated.View style={[localStyles.availabilityLoader, { transform: [{ scale: cardScale }] }]}>
            <View style={localStyles.loaderTimeline}>
                <Animated.View style={[localStyles.loaderNowMarker, { opacity: highlightOpacity }]} />
                <View style={localStyles.loaderHour} />
                <View style={[localStyles.loaderHour, localStyles.loaderHourShort]} />
                <View style={localStyles.loaderHour} />
            </View>
            <View style={localStyles.loaderTextArea}>
                <Text style={localStyles.loaderTitle}>{translate('Checking calendar availability')}</Text>
                <Text style={localStyles.loaderSubtitle}>{translate('Finding the best open slots')}</Text>
                <View style={localStyles.loaderDots}>
                    <Animated.View style={[localStyles.loaderDot, { opacity: highlightOpacity }]} />
                    <Animated.View style={[localStyles.loaderDot, { opacity: secondDotOpacity }]} />
                    <Animated.View style={[localStyles.loaderDot, { opacity: thirdDotOpacity }]} />
                </View>
            </View>
        </Animated.View>
    )
}

const localStyles = StyleSheet.create({
    page: {
        flex: 1,
        backgroundColor: adaptiveColor('#F7F8FA'),
    },
    content: {
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
        padding: 24,
    },
    centered: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        backgroundColor: adaptiveColor('#F7F8FA'),
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 24,
    },
    // The "For AI agents" info box: quiet surface, no accent color, so it reads as a note, not a CTA.
    agentInfo: {
        marginTop: -8,
        marginBottom: 16,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: themed.Surface,
    },
    // The "For humans" note under it: same look, 8px below the agent box (its 16px bottom margin minus 8).
    humanInfo: {
        marginTop: -8,
    },
    agentInfoHeader: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    agentInfoIcon: {
        marginRight: 6,
    },
    agentInfoTitle: {
        ...styles.subtitle2,
        color: colors.Text02,
        flexShrink: 1,
    },
    agentInfoText: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 4,
    },
    agentPromptBox: {
        marginTop: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 6,
        backgroundColor: adaptiveColor('#F7F8FA'),
    },
    agentPromptText: {
        ...styles.caption1,
        color: colors.Text02,
    },
    agentInfoActions: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        marginTop: 10,
    },
    agentCopyButton: {
        marginRight: 12,
    },
    agentCopyStatus: {
        ...styles.caption2,
        color: colors.Text03,
        flexShrink: 1,
    },
    agentCopyStatusError: {
        color: colors.UtilityRed200,
    },
    languageSelector: {
        flexDirection: 'row',
        alignSelf: 'flex-end',
        padding: 3,
        marginBottom: 20,
        borderRadius: 8,
        backgroundColor: colors.Grey200,
    },
    languageButton: {
        paddingVertical: 6,
        paddingHorizontal: 10,
        borderRadius: 6,
    },
    languageButtonActive: {
        backgroundColor: themed.Surface,
    },
    languageText: {
        ...styles.caption2,
        color: colors.Text03,
    },
    languageTextActive: {
        color: colors.Primary300,
    },
    avatar: {
        width: 64,
        height: 64,
        borderRadius: 32,
        backgroundColor: colors.Text03,
        marginRight: 16,
    },
    headerText: {
        flex: 1,
    },
    title: {
        ...styles.title5,
        color: colors.Text01,
    },
    meta: {
        ...styles.body2,
        color: colors.Text03,
        marginTop: 4,
    },
    successCard: {
        width: '100%',
        maxWidth: 460,
        alignItems: 'center',
        backgroundColor: themed.Surface,
        borderRadius: 16,
        paddingVertical: 40,
        paddingHorizontal: 32,
        boxShadow: '0px 12px 28px rgba(0,0,0,0.08)',
    },
    successBadge: {
        width: 64,
        height: 64,
        borderRadius: 32,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.UtilityGreen100,
        marginBottom: 20,
    },
    successBadgeCheck: {
        fontSize: 32,
        lineHeight: 38,
        color: colors.UtilityGreen200,
    },
    successTitle: {
        ...styles.title4,
        color: colors.Text01,
        textAlign: 'center',
    },
    successWhen: {
        alignItems: 'center',
        alignSelf: 'stretch',
        marginTop: 20,
        paddingVertical: 16,
        paddingHorizontal: 20,
        borderRadius: 12,
        backgroundColor: colors.UtilityBlue,
    },
    successWhenDate: {
        ...styles.subtitle1,
        color: colors.Primary300,
        textAlign: 'center',
    },
    successWhenTime: {
        ...styles.title4,
        color: colors.Text01,
        marginTop: 2,
    },
    successWhenZone: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 4,
        textAlign: 'center',
    },
    successDescription: {
        ...styles.body2,
        color: colors.Text02,
        textAlign: 'center',
        marginTop: 24,
        maxWidth: 360,
    },
    successButton: {
        alignSelf: 'center',
        marginTop: 24,
    },
    successSecondaryButton: {
        alignSelf: 'center',
        marginTop: 12,
    },
    previousTimeText: {
        ...styles.caption2,
        color: colors.Text03,
        textAlign: 'center',
        marginTop: 12,
    },
    currentBookingCard: {
        marginTop: -8,
        marginBottom: 16,
        paddingVertical: 14,
        paddingHorizontal: 16,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Primary100,
        backgroundColor: colors.UtilityBlue,
    },
    currentBookingLabel: {
        ...styles.caption2,
        color: colors.Primary300,
        marginBottom: 4,
    },
    currentBookingWhen: {
        ...styles.subtitle1,
        color: colors.Text01,
    },
    currentBookingMeta: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 2,
    },
    section: {
        marginTop: 20,
    },
    sectionTitle: {
        ...styles.subtitle1,
        color: colors.Text01,
        marginBottom: 10,
    },
    dayList: {
        paddingVertical: 2,
    },
    dayButton: {
        width: 68,
        height: 72,
        borderWidth: 1,
        borderColor: colors.Grey300,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 8,
        backgroundColor: themed.Surface,
    },
    dayButtonActive: {
        borderColor: colors.Primary100,
        backgroundColor: colors.UtilityBlue,
    },
    dayName: {
        ...styles.caption2,
        color: colors.Text03,
    },
    dayNumber: {
        ...styles.title6,
        color: colors.Text01,
        marginTop: 3,
    },
    dayMonth: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 1,
    },
    dayTextActive: {
        color: colors.Primary300,
    },
    durationRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginHorizontal: -4,
    },
    timeZoneBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: themed.Surface,
        marginBottom: 4,
    },
    timeZoneLabel: {
        ...styles.body2,
        color: colors.Text02,
        marginRight: 12,
    },
    timeZoneSelect: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Primary100,
        backgroundColor: colors.UtilityBlue,
        flexShrink: 1,
    },
    timeZoneSelectText: {
        ...styles.subtitle2,
        color: colors.Primary300,
        marginRight: 8,
    },
    timeZoneCaret: {
        ...styles.caption2,
        color: colors.Primary300,
    },
    root: {
        flex: 1,
    },
    pickerOverlay: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        zIndex: 1000,
    },
    pickerBackdrop: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: hexColorToRGBa(colors.Text03, 0.24),
    },
    pickerCard: {
        width: '100%',
        maxWidth: 440,
        maxHeight: 520,
        backgroundColor: themed.Surface,
        borderRadius: 14,
        padding: 20,
        boxShadow: '0px 16px 32px rgba(0,0,0,0.20)',
    },
    pickerHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 16,
    },
    pickerTitle: {
        ...styles.title5,
        color: colors.Text01,
    },
    pickerClose: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.Grey200,
    },
    pickerCloseText: {
        ...styles.subtitle2,
        color: colors.Text02,
    },
    pickerSearch: {
        height: 44,
        borderWidth: 1,
        borderColor: colors.Grey300,
        borderRadius: 8,
        paddingHorizontal: 14,
        color: colors.Text01,
        backgroundColor: colors.Grey100,
        marginBottom: 12,
    },
    pickerList: {
        flexGrow: 0,
    },
    pickerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: 44,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 8,
    },
    pickerRowActive: {
        backgroundColor: colors.UtilityBlue,
    },
    pickerRowText: {
        ...styles.body2,
        color: colors.Text01,
        flexShrink: 1,
    },
    pickerRowTextActive: {
        ...styles.subtitle2,
        color: colors.Primary300,
    },
    pickerRowRight: {
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 12,
    },
    pickerRowHint: {
        ...styles.caption2,
        color: colors.Text02,
        backgroundColor: colors.Grey200,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 10,
        overflow: 'hidden',
    },
    pickerRowHintActive: {
        color: '#FFFFFF',
        backgroundColor: colors.Primary100,
    },
    pickerRowCheck: {
        ...styles.subtitle1,
        color: colors.Primary100,
        marginLeft: 10,
    },
    pickerDivider: {
        height: 1,
        backgroundColor: colors.Grey300,
        marginVertical: 8,
    },
    pickerHint: {
        ...styles.caption2,
        color: colors.Text03,
        paddingVertical: 10,
        paddingHorizontal: 12,
    },
    slotDate: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 2,
    },
    skeletonBlock: {
        backgroundColor: colors.Grey300,
        borderRadius: 6,
    },
    skeletonHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 24,
    },
    skeletonAvatar: {
        width: 64,
        height: 64,
        borderRadius: 32,
        marginRight: 16,
    },
    skeletonHeaderText: {
        flex: 1,
    },
    skeletonTitleLine: {
        height: 22,
        width: '70%',
        borderRadius: 5,
    },
    skeletonMetaLine: {
        height: 14,
        width: '40%',
        borderRadius: 4,
        marginTop: 10,
    },
    skeletonSectionTitle: {
        height: 16,
        width: 140,
        borderRadius: 4,
        marginBottom: 12,
    },
    skeletonDuration: {
        width: 92,
        height: 40,
        borderRadius: 4,
        margin: 4,
    },
    skeletonDayRow: {
        flexDirection: 'row',
    },
    skeletonDay: {
        width: 68,
        height: 72,
        borderRadius: 6,
        marginRight: 8,
    },
    durationButton: {
        minWidth: 92,
        height: 40,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey300,
        alignItems: 'center',
        justifyContent: 'center',
        margin: 4,
        backgroundColor: themed.Surface,
    },
    durationButtonActive: {
        borderColor: colors.Primary100,
        backgroundColor: colors.UtilityBlue,
    },
    durationText: {
        ...styles.subtitle2,
        color: colors.Text02,
    },
    durationTextActive: {
        color: colors.Primary300,
    },
    slotGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginHorizontal: -4,
    },
    availabilityLoader: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 112,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: themed.Surface,
        padding: 16,
    },
    loaderTimeline: {
        width: 76,
        height: 76,
        borderRadius: 6,
        backgroundColor: adaptiveColor('#F7F8FA'),
        padding: 10,
        justifyContent: 'space-between',
        marginRight: 16,
        overflow: 'hidden',
    },
    loaderNowMarker: {
        position: 'absolute',
        top: 31,
        left: 8,
        right: 8,
        height: 14,
        borderRadius: 7,
        backgroundColor: colors.Primary300,
    },
    loaderHour: {
        height: 8,
        borderRadius: 4,
        backgroundColor: colors.Grey300,
    },
    loaderHourShort: {
        width: '62%',
    },
    loaderTextArea: {
        flex: 1,
    },
    loaderTitle: {
        ...styles.subtitle1,
        color: colors.Text01,
    },
    loaderSubtitle: {
        ...styles.body2,
        color: colors.Text03,
        marginTop: 4,
    },
    loaderDots: {
        flexDirection: 'row',
        marginTop: 12,
    },
    loaderDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: colors.Primary300,
        marginRight: 6,
    },
    slotButton: {
        width: 96,
        minHeight: 40,
        paddingVertical: 4,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey300,
        alignItems: 'center',
        justifyContent: 'center',
        margin: 4,
        backgroundColor: themed.Surface,
    },
    slotButtonActive: {
        borderColor: colors.Primary100,
        backgroundColor: colors.UtilityBlue,
    },
    slotButtonCurrent: {
        borderColor: colors.Grey300,
        backgroundColor: colors.Grey200,
        opacity: 0.75,
    },
    slotText: {
        ...styles.subtitle2,
        color: colors.Text02,
    },
    slotTextActive: {
        color: colors.Primary300,
    },
    slotTextCurrent: {
        color: colors.Text03,
    },
    slotCurrentLabel: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 2,
    },
    input: {
        height: 44,
        borderWidth: 1,
        borderColor: colors.Grey300,
        borderRadius: 4,
        paddingHorizontal: 12,
        marginBottom: 10,
        backgroundColor: themed.Surface,
        color: colors.Text01,
    },
    noteInput: {
        minHeight: 88,
        paddingTop: 10,
    },
    error: {
        ...styles.body2,
        color: colors.UtilityRed200,
        marginTop: 12,
    },
    confirmButton: {
        alignSelf: 'flex-start',
        marginTop: 16,
    },
})
