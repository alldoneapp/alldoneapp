import fs from 'fs'
import path from 'path'
import { DEFAULT_HOME_MODE, getHomeMode, getStoredHomeMode } from './homeMode'

const LAYOUT_KEY = 'anna-mobile-layout:v1'

afterEach(() => window.localStorage.clear())

it('starts new accounts in the assistant mode', () => {
    expect(DEFAULT_HOME_MODE).toBe('assistant')
})

it('reads only the two known modes', () => {
    expect(getStoredHomeMode({ homeMode: 'app' })).toBe('app')
    expect(getStoredHomeMode({ homeMode: 'assistant' })).toBe('assistant')
    expect(getStoredHomeMode({ homeMode: 'both' })).toBeNull()
    expect(getStoredHomeMode({})).toBeNull()
    expect(getStoredHomeMode(null)).toBeNull()
})

it('prefers the saved mode over what the device last showed', () => {
    window.localStorage.setItem(LAYOUT_KEY, 'chat')
    expect(getHomeMode({ homeMode: 'app' })).toBe('app')
    window.localStorage.setItem(LAYOUT_KEY, 'alldone')
    expect(getHomeMode({ homeMode: 'assistant' })).toBe('assistant')
})

it.each([
    ['chat', 'assistant'],
    ['split', 'assistant'],
    ['alldone', 'app'],
    [null, 'app'],
])('for an account without a mode, a device that last showed %s means %s', (layout, mode) => {
    if (layout) window.localStorage.setItem(LAYOUT_KEY, layout)
    expect(getHomeMode({ uid: 'u1' })).toBe(mode)
})

it('has no assistant home for anonymous visitors', () => {
    window.localStorage.setItem(LAYOUT_KEY, 'chat')
    expect(getHomeMode({ isAnonymous: true, homeMode: 'assistant' })).toBe('app')
})

// firestore.js is too heavy to import here (as in SidebarNavigationModes.test.js).
it('mapUserData carries the mode and leaves a missing one unset', () => {
    const source = fs.readFileSync(path.join(__dirname, 'backends/firestore.js'), 'utf8')
    const body = source.slice(source.indexOf('export function mapUserData'))
    expect(body).toContain('homeMode: user.homeMode || null')
})
