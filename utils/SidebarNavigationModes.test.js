import fs from 'fs'
import path from 'path'

import {
    DEFAULT_SIDEBAR_NAVIGATION_MODE,
    LEGACY_SIDEBAR_NAVIGATION_ADVANCED,
    LEGACY_SIDEBAR_NAVIGATION_SIMPLE,
    SIDEBAR_NAVIGATION_PEOPLE,
    SIDEBAR_NAVIGATION_SECTIONS_TOP,
    SIDEBAR_NAVIGATION_SIMPLE,
    getSidebarNavigationMode,
    isPeopleSidebarNavigation,
    isSectionsTopSidebarNavigation,
    isSimpleSidebarNavigation,
} from './SidebarNavigationModes'

const ROOT = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8')

// AT-3281: "Anna on top" is the navigation of every account. Whatever an account has stored (nothing,
// garbage, or a retired pick an old client wrote) resolves to it at runtime, with its sections unless
// the people variant is picked.
describe('sidebar navigation (AT-3281)', () => {
    it('defaults to "Anna on top"', () => {
        expect(DEFAULT_SIDEBAR_NAVIGATION_MODE).toBe(SIDEBAR_NAVIGATION_SECTIONS_TOP)
    })

    it.each([
        undefined,
        null,
        '',
        'unknown',
        42,
        { mode: 'simple' },
        LEGACY_SIDEBAR_NAVIGATION_SIMPLE,
        LEGACY_SIDEBAR_NAVIGATION_ADVANCED,
        SIDEBAR_NAVIGATION_SECTIONS_TOP,
    ])('gives an account with a stored %p mode "Anna on top"', mode => {
        expect(getSidebarNavigationMode(mode)).toBe(SIDEBAR_NAVIGATION_SECTIONS_TOP)
        expect(isSectionsTopSidebarNavigation(mode)).toBe(true)
        expect(isSimpleSidebarNavigation(mode)).toBe(false)
        expect(isPeopleSidebarNavigation(mode)).toBe(false)
    })

    it('keeps a picked people variant, which is "Anna on top" in everything but the rows', () => {
        expect(getSidebarNavigationMode(SIDEBAR_NAVIGATION_PEOPLE)).toBe(SIDEBAR_NAVIGATION_PEOPLE)
        expect(isPeopleSidebarNavigation(SIDEBAR_NAVIGATION_PEOPLE)).toBe(true)
        expect(isSectionsTopSidebarNavigation(SIDEBAR_NAVIGATION_PEOPLE)).toBe(true)
        expect(isSimpleSidebarNavigation(SIDEBAR_NAVIGATION_PEOPLE)).toBe(false)
    })

    it('keeps the retired values apart from the internal shared-link mode', () => {
        expect(LEGACY_SIDEBAR_NAVIGATION_SIMPLE).toBe('simple')
        expect(LEGACY_SIDEBAR_NAVIGATION_ADVANCED).toBe('advanced')
        expect(SIDEBAR_NAVIGATION_SIMPLE).not.toBe(LEGACY_SIDEBAR_NAVIGATION_SIMPLE)
    })

    it('gives the internal shared-link mode the simple sidebar', () => {
        expect(getSidebarNavigationMode(SIDEBAR_NAVIGATION_SIMPLE)).toBe(SIDEBAR_NAVIGATION_SIMPLE)
        expect(isSimpleSidebarNavigation(SIDEBAR_NAVIGATION_SIMPLE)).toBe(true)
        expect(isSectionsTopSidebarNavigation(SIDEBAR_NAVIGATION_SIMPLE)).toBe(false)
    })
})

// No migration (AT-3281, decided with the user): nothing stamps a mode in, and only the "Sidebar shows"
// setting writes one.
describe('the stored sidebar navigation is left alone (AT-3281)', () => {
    it('mapUserData keeps a missing mode unset instead of filling in a default', () => {
        const source = read('utils/backends/firestore.js')
        const body = source.slice(source.indexOf('export function mapUserData'))
        const line = body.split('\n').find(text => text.includes('sidebarNavigationMode:'))

        expect(line.trim()).toBe('sidebarNavigationMode: user.sidebarNavigationMode || null,')
    })

    it('a new user document is created without a mode', () => {
        const source = read('components/ContactsView/Utils/ContactsHelper.js')
        const body = source.slice(source.indexOf('export const getNewDefaultUser'))
        const end = body.indexOf('\nexport ', 1)

        expect(body.slice(0, end > 0 ? end : undefined)).not.toContain('sidebarNavigationMode')
    })

    it('only the setter of the "Sidebar shows" setting writes the mode to Firestore', () => {
        const writers = []
        const walk = dir => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
                const full = path.join(dir, entry.name)
                if (entry.isDirectory()) walk(full)
                else if (/\.js$/.test(entry.name) && !/\.test\.js$/.test(entry.name)) {
                    const text = fs.readFileSync(full, 'utf8')
                    if (/\.(update|set)\([^)]*sidebarNavigationMode/s.test(text)) {
                        writers.push(path.relative(ROOT, full))
                    }
                }
            }
        }
        ;['components', 'utils', 'redux', 'functions'].forEach(dir => walk(path.join(ROOT, dir)))

        expect(writers).toEqual(['utils/backends/Users/usersFirestore.js'])
    })

    it('Settings does not offer the retired navigations any more', () => {
        const source = read('components/SettingsView/Customizations/Customizations.js')

        expect(source).not.toMatch(/SidebarNavigation/)
        expect(
            fs.existsSync(path.join(ROOT, 'components/SettingsView/Customizations/Properties/SidebarNavigation.js'))
        ).toBe(false)
        for (const lang of ['en', 'de', 'es']) {
            const keys = Object.keys(JSON.parse(read(`i18n/translations/${lang}.json`)))
            expect(keys).not.toEqual(expect.arrayContaining(['Simple navigation']))
            expect(keys).not.toEqual(expect.arrayContaining(['Advanced navigation']))
        }
    })

    it('anonymous viewers of shared links keep the simple sidebar (decided 2026-11-23)', () => {
        const source = read('utils/SharedHelper.js')
        const body = source.slice(source.indexOf('export const ANONYMOUS_USER_DATA'))

        expect(body).toContain('sidebarNavigationMode: SIDEBAR_NAVIGATION_SIMPLE,')
    })
})
