import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { SCREEN_LOADERS } from './screenLoaders'
import Spinner from '../UIComponents/Spinner'
import Button from '../UIControls/Button'
import { themed } from '../../Themes/colorMode'
import { translate } from '../../i18n/TranslationService'
import { reloadIntoLatestBundle } from '../../utils/serviceWorkerActivation'

// A screen that is ready sooner never shows the spinner, so opening one does not flicker.
export const SPINNER_DELAY_MS = 250

const loadedByName = new Map()
const pendingByName = new Map()

/** Loads a screen's file once. A failed load is forgotten, so the next call tries again. */
export const loadScreen = name => {
    if (loadedByName.has(name)) return Promise.resolve(loadedByName.get(name))
    if (!pendingByName.has(name)) {
        const pending = Promise.resolve()
            .then(SCREEN_LOADERS[name])
            .then(module => {
                loadedByName.set(name, module.default)
                return module.default
            })
            .finally(() => pendingByName.delete(name))
        pendingByName.set(name, pending)
    }
    return pendingByName.get(name)
}

// What people open from the task board. The rest loads on the first visit.
export const PRELOADED_SCREENS = [
    'TaskDetailedView',
    'CalendarGrid',
    'ChatDetailedView',
    'ChatsView',
    'NotesDetailedView',
    'NotesView',
    'GoalsView',
    'ContactsView',
]

const whenIdle = callback => {
    if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(callback, { timeout: 3000 })
        return () => window.cancelIdleCallback(id)
    }
    // Safari has no idle callback.
    const timer = setTimeout(callback, 200)
    return () => clearTimeout(timer)
}

/**
 * Loads the common screens one after the other while the app is idle, so that opening one later does
 * not wait. Returns a function that stops it. A failure is left to the visit, which tries again.
 */
export const preloadScreens = (names = PRELOADED_SCREENS) => {
    let stopped = false
    let cancelIdle = null
    const next = index => {
        if (stopped || index >= names.length) return
        cancelIdle = whenIdle(() => {
            loadScreen(names[index])
                .catch(() => {})
                .then(() => next(index + 1))
        })
    }
    next(0)
    return () => {
        stopped = true
        if (cancelIdle) cancelIdle()
    }
}

function ScreenPlaceholder({ failed, onRetry, containerStyle, textStyle }) {
    const [showSpinner, setShowSpinner] = useState(false)
    useEffect(() => {
        const timer = setTimeout(() => setShowSpinner(true), SPINNER_DELAY_MS)
        return () => clearTimeout(timer)
    }, [])

    if (failed) {
        return (
            <View style={[localStyles.container, containerStyle]} testID="lazy-screen-failed">
                <Text style={[localStyles.text, textStyle]}>{translate('Screen could not be loaded')}</Text>
                <Button title={translate('Try again')} onPress={onRetry} buttonStyle={localStyles.button} />
            </View>
        )
    }
    return (
        <View style={[localStyles.container, containerStyle]} testID="lazy-screen-loading">
            {showSpinner && <Spinner containerSize={48} spinnerSize={32} />}
        </View>
    )
}

/**
 * A component that stands for the screen `name` and loads it on first render. Once loaded (by an
 * earlier visit or by `preloadScreens`), it renders the screen in the same pass, like a static import.
 * `containerStyle` and `textStyle` fit what shows until then to its place (AppCalendar.js).
 * A function declaration: Button reaches the text fields, and through them AppCalendar.js, which calls
 * this while this file is still loading its imports.
 */
export function createLazyScreen(name, { containerStyle, textStyle } = {}) {
    function LazyScreen(props) {
        const [Screen, setScreen] = useState(() => loadedByName.get(name) || null)
        const [failed, setFailed] = useState(false)
        const retried = useRef(false)

        useEffect(() => {
            if (Screen || failed) return
            let active = true
            loadScreen(name).then(
                // A component is a function too: hand it over inside one, or React would call it.
                loaded => active && setScreen(() => loaded),
                error => {
                    console.warn('Could not load screen', name, error?.message || error)
                    if (active) setFailed(true)
                }
            )
            return () => {
                active = false
            }
        }, [Screen, failed])

        // Back online, a screen that failed offline loads by itself.
        useEffect(() => {
            if (!failed) return
            const retry = () => setFailed(false)
            window.addEventListener('online', retry)
            return () => window.removeEventListener('online', retry)
        }, [failed])

        if (Screen) return <Screen {...props} />
        const onRetry = () => {
            // Failing again while online means the file is gone: a release replaced it. Only the new
            // release has the screen.
            if (retried.current && navigator.onLine !== false) return reloadIntoLatestBundle()
            retried.current = true
            setFailed(false)
        }
        return (
            <ScreenPlaceholder
                failed={failed}
                onRetry={onRetry}
                containerStyle={containerStyle}
                textStyle={textStyle}
            />
        )
    }
    LazyScreen.displayName = `LazyScreen(${name})`
    return LazyScreen
}

export const __resetLazyScreensForTests = () => {
    loadedByName.clear()
    pendingByName.clear()
}

const localStyles = StyleSheet.create({
    container: {
        flex: 1,
        minHeight: 200,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
    },
    button: {
        alignSelf: 'center',
    },
    text: {
        fontFamily: 'Roboto-Regular',
        fontSize: 16,
        lineHeight: 24,
        textAlign: 'center',
        color: themed.Text02,
        marginBottom: 16,
    },
})
