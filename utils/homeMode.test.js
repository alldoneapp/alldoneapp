import fs from 'fs'
import path from 'path'
import { DEFAULT_HOME_MODE, getHomeMode } from './homeMode'

const LAYOUT_KEY = 'anna-mobile-layout:v1'

afterEach(() => window.localStorage.clear())

it('reads the set mode, and is the assistant where none is set', () => {
    expect(DEFAULT_HOME_MODE).toBe('assistant')
    expect(getHomeMode({ homeMode: 'app' })).toBe('app')
    expect(getHomeMode({ homeMode: 'assistant' })).toBe('assistant')
    expect(getHomeMode({ homeMode: 'both' })).toBe('assistant')
    expect(getHomeMode({ homeMode: null })).toBe('assistant')
    expect(getHomeMode({})).toBe('assistant')
})

it('never depends on the view the device last showed', () => {
    ;['chat', 'split', 'alldone'].forEach(layout => {
        window.localStorage.setItem(LAYOUT_KEY, layout)
        expect(getHomeMode({ uid: 'u1' })).toBe('assistant')
        expect(getHomeMode({ homeMode: 'app' })).toBe('app')
    })
})

it('has no assistant home for anonymous visitors', () => {
    expect(getHomeMode({ isAnonymous: true, homeMode: 'assistant' })).toBe('app')
})

// firestore.js is too heavy to import here (as in SidebarNavigationModes.test.js).
it('mapUserData carries the mode and leaves a missing one unset', () => {
    const source = fs.readFileSync(path.join(__dirname, 'backends/firestore.js'), 'utf8')
    const body = source.slice(source.indexOf('export function mapUserData'))
    expect(body).toContain('homeMode: user.homeMode || null')
})
