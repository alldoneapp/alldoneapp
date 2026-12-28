import { resolveAnnaLink, shouldDeferPresentation } from './annaNavigation'
import { resolveAnnaMode } from '../../utils/annaMode'

describe('Anna entry and navigation', () => {
    it('supports an explicit assistant view on each environment while keeping ordinary URLs unchanged', () => {
        expect(resolveAnnaMode({ hostname: 'my.alldone.app', search: '?anna=1' })).toBe(false)
        expect(resolveAnnaMode({ hostname: 'my.alldone.app', search: '?assistant=1' })).toBe(true)
        expect(resolveAnnaMode({ hostname: 'my.alldone.app', search: '' })).toBe(false)
        expect(resolveAnnaMode({ hostname: 'alldonestaging.web.app', search: '?assistant=1' })).toBe(true)
        expect(resolveAnnaMode({ hostname: 'anna.alldone.app', search: '' })).toBe(true)
        expect(resolveAnnaMode({ hostname: 'anna.alldone.app', search: '?assistant=0' })).toBe(false)
        expect(resolveAnnaMode({ hostname: 'anna.alldone.app.evil.test' })).toBe(false)
    })
    it('accepts legacy local preview links without overriding the URL with stored preferences', () => {
        expect(resolveAnnaMode({ hostname: 'localhost', search: '?anna=1' })).toBe(true)
        expect(resolveAnnaMode({ hostname: 'localhost', search: '' })).toBe(false)
        expect(resolveAnnaMode({ hostname: 'localhost', search: '?anna=0' })).toBe(false)
        expect(resolveAnnaMode({ hostname: 'localhost', search: '?anna=1&assistant=0' })).toBe(false)
    })
    it('opens canonical alldone object links in the workspace', () => {
        expect(resolveAnnaLink('https://my.alldone.app/projects/p1/notes/n1/editor', 'https://anna.alldone.app')).toBe(
            '/projects/p1/notes/n1/editor'
        )
    })
    it.each([
        '/updates/followed',
        '/projects/chats/followed',
        '/projects/p1/user/u1/updates/followed',
        '/projects/p1/user/u1/chats/followed',
        '/projects/p1/artifacts/a1',
        '/projects/p1/artifacts/a1/chat',
    ])('opens activity feature links in the workspace: %s', path => {
        expect(resolveAnnaLink(path, 'https://my.alldone.app')).toBe(path)
    })
    it.each([
        'https://evil.test/projects/tasks/open',
        'javascript:alert(1)',
        '//my.alldone.app.evil.test/projects/tasks/open',
        '/logout',
        '/projects/p1/tasks/t1/properties/extra',
        '/projects/p1/artifacts/a1/extra',
    ])('does not intercept unsafe or unsupported link %s', href => {
        expect(resolveAnnaLink(href, 'https://anna.alldone.app')).toBeNull()
    })
    // AT-3316: the iOS shell serves the app from capacitor://localhost. There `window.location.origin`
    // is 'capacitor://localhost' while `URL.origin` of a link on that scheme is 'null', so no link of
    // the shell itself passed the origin check, and a chip's hosting-origin link must pass too.
    describe('inside the iOS shell (capacitor://localhost)', () => {
        const SHELL = 'capacitor://localhost'
        it.each([
            ['a relative activity card link', '/projects/p1/tasks/t1/chat'],
            ['a link resolved against the shell', 'capacitor://localhost/projects/p1/tasks/t1/chat'],
            ['a chip anchored at the hosting URL', 'https://my.alldone.app/projects/p1/tasks/t1/chat'],
        ])('opens %s in Anna', (_label, href) => {
            expect(resolveAnnaLink(href, SHELL)).toBe('/projects/p1/tasks/t1/chat')
        })
        it('opens a chip anchored at a staging hosting URL when that is the app link origin', () => {
            const staging = 'https://alldonestaging.web.app'
            expect(resolveAnnaLink(`${staging}/projects/p1/tasks/t1/chat`, SHELL, staging)).toBe(
                '/projects/p1/tasks/t1/chat'
            )
            expect(resolveAnnaLink(`${staging}/projects/p1/tasks/t1/chat`, SHELL)).toBeNull()
        })
        it.each([
            'https://evil.test/projects/p1/tasks/t1/chat',
            'capacitor://evil.test/projects/p1/tasks/t1/chat',
            '//my.alldone.app.evil.test/projects/p1/tasks/t1/chat',
            'javascript:alert(1)',
            '/logout',
        ])('still leaves %s alone', href => {
            expect(resolveAnnaLink(href, SHELL)).toBeNull()
        })
    })
    it('holds new presentations while pinned or editing', () => {
        expect(shouldDeferPresentation({ pinned: true, editing: false })).toBe(true)
        expect(shouldDeferPresentation({ pinned: false, editing: true })).toBe(true)
        expect(shouldDeferPresentation({ pinned: false, editing: false })).toBe(false)
    })
})
