import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { ActivityIndicator, StyleSheet, Text } from 'react-native'
import { useSelector } from 'react-redux'

import ChatsEmailConnectionStatus from './ChatsEmailConnectionStatus'
import { runHttpsCallableFunction } from '../../utils/backends/firestore'
import { watchGmailLabelingConfigs } from '../../utils/backends/Gmail/gmailLabelingFirestore'
import SettingsHelper from '../SettingsView/SettingsHelper'
import NavigationService from '../../utils/NavigationService'
import { DV_TAB_SETTINGS_INTEGRATIONS } from '../../utils/TabNavigationConstants'
import { setLanguage } from '../../i18n/TranslationService'
import { resetEscapeStack } from '../../utils/escapeStack'
import { setUndoActionBarHeight } from '../Undo/undoActionBarOccupancy'

jest.mock('react-redux', () => ({ useSelector: jest.fn() }))
jest.mock('../Icon', () => 'Icon')
jest.mock('../../utils/backends/firestore', () => ({ runHttpsCallableFunction: jest.fn() }))
jest.mock('../../utils/backends/Gmail/gmailLabelingFirestore', () => ({ watchGmailLabelingConfigs: jest.fn() }))
jest.mock('../SettingsView/SettingsHelper', () => ({ __esModule: true, default: { processURLSettingsTab: jest.fn() } }))
jest.mock('../../URLSystem/Settings/URLsSettings', () => ({
    __esModule: true,
    default: { getPath: () => 'settings/integrations' },
    URL_SETTINGS_INTEGRATIONS: 'SETTINGS_INTEGRATIONS',
}))

const connectionId = 'email_google_aaaaaaaa'
let loggedUser

function renderStatus() {
    let tree
    act(() => {
        tree = renderer.create(<ChatsEmailConnectionStatus />)
    })
    return tree
}

function expandStatus(tree) {
    const compact = tree.root.findByProps({ testID: 'chats-email-connection-status-compact' })
    act(() => {
        compact.props.onPress()
    })
}

const statusText = tree =>
    tree.root
        .findAllByType(Text)
        .flatMap(node => node.props.children)
        .filter(value => typeof value === 'string')
        .join(' ')

beforeEach(() => {
    jest.clearAllMocks()
    setUndoActionBarHeight(0)
    loggedUser = {
        uid: 'user1',
        premium: { status: 'premium' },
        emailConnections: { [connectionId]: { provider: 'google', emailAddress: 'a@gmail.com' } },
    }
    setLanguage('en')
    watchGmailLabelingConfigs.mockImplementation((userId, onChange) => {
        onChange({ [`gmailLabeling_${connectionId}`]: { enabled: true, syncIntervalMinutes: 60 } })
        return jest.fn()
    })
    useSelector.mockImplementation(selector => selector({ loggedUser }))
})

afterEach(() => {
    resetEscapeStack()
    setUndoActionBarHeight(0)
})

test('starts as a compact loading pill at bottom-left, expands on click, and clears once verified', async () => {
    let resolveCheck
    runHttpsCallableFunction.mockReturnValue(new Promise(resolve => (resolveCheck = resolve)))

    const tree = renderStatus()
    expect(runHttpsCallableFunction).toHaveBeenCalledWith('checkConnectionHealthSecondGen', {
        connectionIds: [connectionId],
    })
    expect(statusText(tree)).toContain('Checking email connections')
    expect(statusText(tree)).not.toContain('Background check: about every 60 minutes.')
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1)

    expandStatus(tree)
    expect(statusText(tree)).toContain('Checking email connections')
    expect(statusText(tree)).toContain('Background check: about every 60 minutes.')
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1)

    await act(async () => {
        resolveCheck({ results: [{ connectionId, status: 'connected' }] })
    })

    expect(tree.toJSON()).toBeNull()
})

test('shows an uncertain result when the check fails, without claiming the account is disconnected', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    runHttpsCallableFunction.mockRejectedValue(new Error('offline'))

    const tree = renderStatus()
    await act(async () => {})

    expect(statusText(tree)).toContain('Could not verify email connections')
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0)
    warn.mockRestore()
})

test('shows a reconnect instruction when the provider confirms an expired grant', async () => {
    runHttpsCallableFunction.mockResolvedValue({ results: [{ connectionId, status: 'reconnect_required' }] })

    const tree = renderStatus()
    await act(async () => {})

    expect(statusText(tree)).toContain('Reconnect email in Settings > Integrations')
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0)
})

test('does not run or show a check without an email account', () => {
    loggedUser = { emailConnections: {}, apisConnected: {} }

    const tree = renderStatus()

    expect(runHttpsCallableFunction).not.toHaveBeenCalled()
    expect(watchGmailLabelingConfigs).not.toHaveBeenCalled()
    expect(tree.toJSON()).toBeNull()
})

test('displays changes to the configured cadence when expanded and opens Integrations', () => {
    runHttpsCallableFunction.mockReturnValue(new Promise(() => {}))
    let onChange
    watchGmailLabelingConfigs.mockImplementation((userId, callback) => {
        onChange = callback
        return jest.fn()
    })
    const tree = renderStatus()
    expandStatus(tree)
    expect(statusText(tree)).toContain('Loading background check settings')
    act(() => onChange({ [`gmailLabeling_${connectionId}`]: { enabled: true, syncIntervalMinutes: 90 } }))
    expect(statusText(tree)).toContain('about every 90 minutes')
    act(() => onChange({ [`gmailLabeling_${connectionId}`]: { enabled: true, syncIntervalMinutes: 5 } }))
    expect(statusText(tree)).toContain('about every 30 minutes')

    const link = tree.root.findAllByType(Text).find(node => node.props.accessibilityRole === 'link')
    expect(link.props.href).toBe('/settings/integrations')
    const preventDefault = jest.fn()
    act(() => link.props.onPress({ preventDefault }))
    expect(preventDefault).toHaveBeenCalled()
    expect(SettingsHelper.processURLSettingsTab).toHaveBeenCalledWith(NavigationService, DV_TAB_SETTINGS_INTEGRATIONS)
})

test.each([
    [{}, 'not configured'],
    [{ [`gmailLabeling_${connectionId}`]: { enabled: false, syncIntervalMinutes: 60 } }, 'disabled'],
])('does not advertise a cadence for missing or disabled configuration', (configs, expected) => {
    runHttpsCallableFunction.mockReturnValue(new Promise(() => {}))
    watchGmailLabelingConfigs.mockImplementation((userId, callback) => {
        callback(configs)
        return jest.fn()
    })
    const tree = renderStatus()
    expandStatus(tree)
    expect(statusText(tree)).toContain(expected)
    expect(statusText(tree)).not.toContain('about every')
})

test('renders German cadence and settings link when expanded, including differing cadences per account', () => {
    setLanguage('de')
    const secondId = 'email_google_bbbbbbbb'
    loggedUser.emailConnections[secondId] = { provider: 'google', emailAddress: 'b@gmail.com' }
    runHttpsCallableFunction.mockReturnValue(new Promise(() => {}))
    watchGmailLabelingConfigs.mockImplementation((userId, callback) => {
        callback({
            [`gmailLabeling_${connectionId}`]: { enabled: true, syncIntervalMinutes: 45 },
            [`gmailLabeling_${secondId}`]: { enabled: true, syncIntervalMinutes: 120 },
        })
        return jest.fn()
    })
    const tree = renderStatus()
    expect(statusText(tree)).toContain('E-Mail-Verbindungen werden geprüft…')
    expandStatus(tree)
    expect(statusText(tree)).toContain('a@gmail.com: Hintergrundprüfung: ca. alle 45 Minuten.')
    expect(statusText(tree)).toContain('b@gmail.com: Hintergrundprüfung: ca. alle 120 Minuten.')
    expect(statusText(tree)).toContain('Einstellungen → Integrationen')
})

test('does not advertise automatic checking for a revoked connection', async () => {
    runHttpsCallableFunction.mockResolvedValue({ results: [{ connectionId, status: 'reconnect_required' }] })
    const tree = renderStatus()
    await act(async () => {})
    expandStatus(tree)
    expect(statusText(tree)).toContain('paused until the account is reconnected')
    expect(statusText(tree)).not.toContain('about every')
})

test('renders sticky at bottom-left, collapses back from expanded, and closes cleanly', () => {
    const unsubscribe = jest.fn()
    runHttpsCallableFunction.mockReturnValue(new Promise(() => {}))
    watchGmailLabelingConfigs.mockImplementation((userId, onChange) => {
        onChange({ [`gmailLabeling_${connectionId}`]: { enabled: true, syncIntervalMinutes: 60 } })
        return unsubscribe
    })

    const tree = renderStatus()
    const overlay = tree.root.findByProps({ testID: 'chats-email-connection-status-overlay' })
    const overlayStyle = StyleSheet.flatten(overlay.props.style)
    expect(overlayStyle.pointerEvents).toBe('box-none')
    expect(overlayStyle.position).toBe('absolute')
    expect(overlayStyle.alignItems).toBe('flex-start')
    expect(overlayStyle.left).toBe(24)
    expect(overlayStyle.bottom).toBe(24)

    expandStatus(tree)
    const collapseButton = tree.root.findByProps({ testID: 'chats-email-connection-status-collapse' })
    expect(collapseButton.props.accessibilityRole).toBe('button')

    act(() => {
        collapseButton.props.onPress()
    })
    expect(tree.root.findByProps({ testID: 'chats-email-connection-status-compact' })).toBeTruthy()

    const closeButton = tree.root.findByProps({ testID: 'chats-email-connection-status-close' })
    expect(closeButton.props.accessibilityRole).toBe('button')
    expect(closeButton.props.accessibilityLabel).toBe('Close')

    act(() => {
        closeButton.props.onPress()
    })

    expect(tree.toJSON()).toBeNull()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
})

test('lifts above the Undo notification when UndoActionBar is visible and returns when it hides', () => {
    runHttpsCallableFunction.mockReturnValue(new Promise(() => {}))

    const tree = renderStatus()
    const getBottom = () =>
        StyleSheet.flatten(tree.root.findByProps({ testID: 'chats-email-connection-status-overlay' }).props.style)
            .bottom

    expect(getBottom()).toBe(24)

    act(() => {
        setUndoActionBarHeight(48)
    })
    expect(getBottom()).toBe(84)

    act(() => {
        setUndoActionBarHeight(64)
    })
    expect(getBottom()).toBe(100)

    act(() => {
        setUndoActionBarHeight(0)
    })
    expect(getBottom()).toBe(24)
})

test('closes on Escape when expanded, without swallowing Escape while compact', () => {
    runHttpsCallableFunction.mockReturnValue(new Promise(() => {}))
    const tree = renderStatus()

    act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(tree.toJSON()).not.toBeNull()

    expandStatus(tree)
    act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(tree.toJSON()).toBeNull()
})

test('stays closed on uncertain finish, but surfaces a newly discovered reconnect_required result', async () => {
    let resolveCheck
    runHttpsCallableFunction.mockReturnValue(new Promise(resolve => (resolveCheck = resolve)))

    const tree = renderStatus()
    act(() => {
        tree.root.findByProps({ testID: 'chats-email-connection-status-close' }).props.onPress()
    })
    expect(tree.toJSON()).toBeNull()

    await act(async () => {
        resolveCheck({ results: [{ connectionId, status: 'reconnect_required' }] })
    })

    expect(statusText(tree)).toContain('Reconnect email in Settings > Integrations')

    act(() => {
        tree.root.findByProps({ testID: 'chats-email-connection-status-close' }).props.onPress()
    })
    expect(tree.toJSON()).toBeNull()
})

test('stays closed when dismissed while checking and the check fails with unknown status', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    let rejectCheck
    runHttpsCallableFunction.mockReturnValue(new Promise((_resolve, reject) => (rejectCheck = reject)))

    const tree = renderStatus()
    act(() => {
        tree.root.findByProps({ testID: 'chats-email-connection-status-close' }).props.onPress()
    })
    expect(tree.toJSON()).toBeNull()

    await act(async () => {
        rejectCheck(new Error('offline'))
    })

    expect(tree.toJSON()).toBeNull()
    warn.mockRestore()
})

test('stays closed when dismissed while authInvalid is already set and reconnect_required resolves', async () => {
    loggedUser.emailConnections[connectionId].authInvalid = true
    let resolveCheck
    runHttpsCallableFunction.mockReturnValue(new Promise(resolve => (resolveCheck = resolve)))

    const tree = renderStatus()
    act(() => {
        tree.root.findByProps({ testID: 'chats-email-connection-status-close' }).props.onPress()
    })
    expect(tree.toJSON()).toBeNull()

    await act(async () => {
        resolveCheck({ results: [{ connectionId, status: 'reconnect_required' }] })
    })

    expect(tree.toJSON()).toBeNull()
})
