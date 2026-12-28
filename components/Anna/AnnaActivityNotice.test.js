import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import AnnaActivityNotice, { AnnaActivityGroup, getAnnaActivityHeaderActors } from './AnnaActivityNotice'
import { annaActivityHistory } from './annaActivityHistory'
import { loadAnnaActivityContent } from './annaActivityContent'
import { publishAnnaActivityContext } from './annaActivityContext'
import { setLanguage } from '../../i18n/TranslationService'

let mockState, root, container, notice
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock('./annaActivityContext', () => ({ publishAnnaActivityContext: jest.fn(async () => {}) }))
jest.mock('../Icon', () => ({ __esModule: true, default: () => <i />, getIconGlyph: name => `<${name}>` }))
jest.mock('./annaActivityContent', () => ({ loadAnnaActivityContent: jest.fn() }))
const mockProfile = jest.fn()
jest.mock('../ContactsView/Utils/useGetUserPresentationData', () => ({
    __esModule: true,
    default: (...args) => mockProfile(...args),
}))
jest.mock('../AdminPanel/Assistants/AssistantAvatar', () => ({
    __esModule: true,
    default: ({ photoURL, assistantId, size }) => (
        <img data-avatar={assistantId} data-photo={photoURL} width={size} alt="" />
    ),
}))
// The comments of the VM runs a card follows (AT-3382), by path.
const mockListeners = {}
const mockUnsubscribe = jest.fn()
jest.mock('../../utils/backends/firestore', () => ({
    getDb: () => ({
        doc: path => ({
            onSnapshot: (next, error) => {
                mockListeners[path] = { next: data => next({ data: () => data }), error }
                return () => {
                    mockUnsubscribe(path)
                    delete mockListeners[path]
                }
            },
        }),
    }),
}))
jest.mock('../../utils/connectionState', () => ({ isBrowserOffline: () => false }))
const details = {
    version: 1,
    objectName: 'Sprintplanung',
    actorName: 'Anna Alldone',
    preview: 'Review fertig. Zwei offene Punkte.',
    // Not a VM's message (AT-3382). Every message read from the chat says so.
    vmRun: '',
}
const render = () => act(async () => root.render(<AnnaActivityNotice notice={notice} />))
beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    publishAnnaActivityContext.mockClear()
    mockState = { loggedUser: { uid: 'u1' }, connectionState: 'online', dateFormat: 'DD.MM.YYYY' }
    notice = annaActivityHistory.append('u1', {
        id: 'chat/p1/chat1/message1',
        kind: 'chat',
        sourceProjectId: 'p1',
        projectId: 'home',
        chatId: 'anna',
        created: 1000,
        path: '/projects/p1/user/u1/chats/followed',
        projectName: 'Familie',
    })
    loadAnnaActivityContent.mockReset().mockResolvedValue(details)
    setLanguage('de')
    container = document.createElement('div')
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    setLanguage('en')
})

it('renders a meaningful linked preview and persists it unchanged for later offline reading', async () => {
    await render()
    // The object is the title; what happened to it is a small type label (AT-2906, AT-3046).
    expect(container.querySelector('.anna-activity-title').textContent).toBe('Sprintplanung')
    expect(container.querySelector('.anna-activity-actions').textContent).toBe('Antwort')
    expect(container.querySelector('.anna-activity-preview').textContent).toBe(details.preview)
    expect(container.querySelector('.anna-activity-meta').textContent).toBe('Familie · Anna Alldone')
    // A thread whose type is not known yet opens its own chat object, never the followed chats
    // inbox (which crashed on cold projects, AT-2906).
    expect(container.querySelector('a').getAttribute('href')).toBe('/projects/p1/chats/chat1/chat')
    expect(container.querySelector('a').hasAttribute('data-anna-activity-link')).toBe(true)
    expect(publishAnnaActivityContext).toHaveBeenLastCalledWith(
        'u1',
        expect.objectContaining({
            id: notice.id,
            content: expect.objectContaining({ label: 'Neue Chatnachricht: Sprintplanung', preview: details.preview }),
        })
    )
    expect(annaActivityHistory.read('u1')[0]).toMatchObject({ created: 1000, chatId: 'anna', content: details })
    // The parent still holds the original notice when this row is remounted while offline.
    expect(notice.content).toBeUndefined()
    act(() => root.unmount())
    root = createRoot(container)
    mockState.connectionState = 'offline'
    loadAnnaActivityContent.mockClear()
    publishAnnaActivityContext.mockClear()
    await render()
    expect(container.textContent).toContain(details.preview)
    expect(loadAnnaActivityContent).not.toHaveBeenCalled()
    expect(publishAnnaActivityContext).not.toHaveBeenCalled()
})

it('keeps a useful fallback on failure and enriches on reconnect', async () => {
    loadAnnaActivityContent.mockResolvedValue(null)
    await render()
    expect(container.textContent).toContain('Neue Chatnachricht')
    expect(container.textContent).toContain('Familie')
    mockState.connectionState = 'offline'
    await render()
    loadAnnaActivityContent.mockResolvedValue(details)
    mockState.connectionState = 'online'
    await render()
    expect(container.textContent).toContain(details.preview)
})

it('ignores a late response after switching accounts', async () => {
    let finish
    loadAnnaActivityContent.mockReturnValue(
        new Promise(resolve => {
            finish = resolve
        })
    )
    await render()
    mockState.loggedUser = { uid: 'other' }
    await render()
    await act(async () => finish(details))
    expect(container.textContent).not.toContain(details.preview)
    expect(annaActivityHistory.read('u1')[0].content).toBeUndefined()
    expect(annaActivityHistory.read('other')).toEqual([])
})

const feedNotice = (feedId, created, entryText, objectId = 'task1') =>
    annaActivityHistory.append('u1', {
        id: `feed/p1/tasks/${objectId}/${feedId}`,
        kind: 'feed',
        sourceProjectId: 'p1',
        projectId: 'home',
        chatId: 'anna',
        created,
        path: '/projects/p1/user/u1/updates/followed',
        projectName: 'Alldone Team',
        entryText,
    })

describe('one row per object (AT-2906)', () => {
    const renderGroup = notices => act(async () => root.render(<AnnaActivityGroup notices={notices} />))
    const taskDetails = {
        version: 1,
        objectName: 'Vorstellungsgespräch üben basierend auf einer Jobanzeige',
        actorName: 'Karsten Wysk',
        preview: '',
    }

    it('shows a completion once, in the user language, even when the old English duplicate was saved', async () => {
        loadAnnaActivityContent.mockResolvedValue(taskDetails)
        await renderGroup([
            feedNotice('status', 1000, 'checked task as Done'),
            feedNotice('legacy', 1001, 'marked as complete'),
        ])
        expect(container.querySelectorAll('.anna-activity-notice')).toHaveLength(1)
        expect(container.querySelector('.anna-activity-title').textContent).toBe(taskDetails.objectName)
        expect(container.querySelector('.anna-activity-actions').textContent).toBe('Aufgabe als erledigt markiert')
        expect(container.querySelector('.anna-activity-meta').textContent).toBe('Alldone Team · Karsten Wysk')
        expect(container.querySelector('a').getAttribute('href')).toBe('/projects/p1/tasks/task1/properties')
        // Every arrival still reaches the assistant context on its own.
        expect(publishAnnaActivityContext.mock.calls.map(([, published]) => published.id)).toEqual(
            expect.arrayContaining(['feed/p1/tasks/task1/status', 'feed/p1/tasks/task1/legacy'])
        )
    })

    it('opens the chat of the object for a new message and shows links as compact chips', async () => {
        loadAnnaActivityContent.mockImplementation(async item =>
            item.kind === 'chat'
                ? {
                      ...taskDetails,
                      objectType: 'tasks',
                      preview: 'Release ist live. Deployment: https://github.com/kwkrass/alldone_team/actions/runs/42.',
                  }
                : taskDetails
        )
        const chat = annaActivityHistory.append('u1', {
            id: 'chat/p1/task1/message1',
            kind: 'chat',
            sourceProjectId: 'p1',
            projectId: 'home',
            chatId: 'anna',
            created: 1002,
            path: '/projects/p1/user/u1/chats/followed',
            projectName: 'Alldone Team',
        })
        await renderGroup([feedNotice('status', 1000, 'checked task as Done'), chat])
        expect(container.querySelector('a').getAttribute('href')).toBe('/projects/p1/tasks/task1/chat')
        expect([...container.querySelectorAll('.anna-activity-action')].map(chip => chip.textContent)).toEqual([
            'Aufgabe als erledigt markiert',
            'Antwort',
        ])
        const link = container.querySelector('.anna-activity-link')
        expect(link.textContent).toBe('GitHub · Actions')
        expect(link.getAttribute('title')).toBe('https://github.com/kwkrass/alldone_team/actions/runs/42')
        expect(container.querySelector('.anna-activity-preview').textContent).toBe(
            'Release ist live. Deployment: GitHub · Actions.'
        )
    })
})

describe('the project and the people come first (AT-2906)', () => {
    const renderGroup = notices => act(async () => root.render(<AnnaActivityGroup notices={notices} />))
    const firstLine = () => container.querySelector('.anna-activity-content').firstElementChild
    const lines = () => [...container.querySelector('.anna-activity-content').children].map(node => node.className)

    it('is the first line, project then name, above title, preview and type label', async () => {
        loadAnnaActivityContent.mockResolvedValue({ ...details, actorName: 'Karsten Wysk' })
        await render()
        expect(firstLine().className).toBe('anna-activity-meta')
        expect(firstLine().textContent).toBe('Familie · Karsten Wysk')
        // AT-3046: title and time share a line; the type label sits at the bottom of the card.
        expect(lines()).toEqual([
            'anna-activity-meta',
            'anna-activity-head',
            'anna-activity-preview',
            'anna-activity-actions',
        ])
    })

    it('is still the first line before the row is enriched, and when enrichment fails', async () => {
        loadAnnaActivityContent.mockResolvedValue(null)
        await render()
        expect(firstLine().className).toBe('anna-activity-meta')
        expect(firstLine().textContent).toBe('Familie')
        expect(lines()).toEqual(['anna-activity-meta', 'anna-activity-head'])
        expect(container.querySelector('.anna-activity-head > .anna-activity-title').textContent).toBe(
            'Neue Chatnachricht'
        )
    })

    it('names every actor of a grouped row once, after the project', async () => {
        loadAnnaActivityContent.mockImplementation(async item => ({
            version: 1,
            objectName: 'Release',
            actorName: item.id.endsWith('/a') ? 'Karsten Wysk' : 'Anna Alldone',
            preview: '',
        }))
        await renderGroup([feedNotice('a', 1000, 'x'), feedNotice('b', 1001, 'y'), feedNotice('c', 1002, 'z')])
        expect(firstLine().textContent).toBe('Alldone Team · Karsten Wysk, Anna Alldone')
    })

    it("uses the project's current name, and never leaves the project blank", async () => {
        loadAnnaActivityContent.mockResolvedValue(details)
        mockState.loggedUserProjectsMap = { p1: { id: 'p1', index: 0, name: 'Familie (neu)' } }
        await render()
        expect(firstLine().textContent).toBe('Familie (neu) · Anna Alldone')
        act(() => root.unmount())
        root = createRoot(container)
        mockState.loggedUserProjectsMap = {}
        await act(async () => root.render(<AnnaActivityNotice notice={{ ...notice, projectName: '' }} />))
        expect(firstLine().textContent).toBe('Unbekanntes Projekt · Anna Alldone')
    })
})

describe('long action chips stay within the row (AT-2918)', () => {
    const renderGroup = notices => act(async () => root.render(<AnnaActivityGroup notices={notices} />))
    const goalName =
        'bewerbungs-helfer mit anschreiben / lebenslauf feedback etc. / get regularly new job offers and track them'

    it('keeps the full goal-link text in the chip and its title, so CSS may ellipsise it', async () => {
        loadAnnaActivityContent.mockResolvedValue({
            version: 1,
            objectName: 'Judy Job auf Story-Pattern',
            actorName: 'Anna Alldone',
            preview: '',
            actionKey: 'Anna activity linked goal',
            actionParams: { name: goalName },
        })
        await renderGroup([feedNotice('goal', 1000, 'linked goal')])
        const chip = container.querySelector('.anna-activity-action')
        expect(chip.textContent).toBe(`Mit Ziel verknüpft: ${goalName}`)
        expect(chip.getAttribute('title')).toBe(chip.textContent)
        // Still one link to the object; the chip is not a separate click target.
        expect(container.querySelectorAll('a')).toHaveLength(1)
        expect(chip.closest('a').hasAttribute('data-anna-activity-link')).toBe(true)
    })

    it('titles the action fallback before the row is enriched', async () => {
        loadAnnaActivityContent.mockResolvedValue(null)
        await render()
        const title = container.querySelector('.anna-activity-title')
        expect(title.getAttribute('title')).toBe('Neue Chatnachricht')
    })

    it('puts a preview link label in its own span so it can ellipsise', async () => {
        loadAnnaActivityContent.mockResolvedValue({
            ...details,
            preview: 'Siehe https://gitlab.com/alldonegmbh/alldone/-/merge_requests/2918',
        })
        await render()
        const label = container.querySelector('.anna-activity-link > .anna-activity-link-label')
        expect(label.textContent).toBe('GitLab · MR !2918')
    })
})

describe('cards (AT-3046, variant C)', () => {
    const here = { projectId: 'p1', assistantName: 'Anna Alldone' }
    const renderCard = props => act(async () => root.render(<AnnaActivityGroup notices={[notice]} {...props} />))

    it('is one link with the time in its title line and no arrow', async () => {
        await renderCard({ context: here })
        const card = container.querySelector('.anna-activity-notice > a.anna-activity-card')
        expect(card.hasAttribute('data-anna-activity-link')).toBe(true)
        expect(container.querySelectorAll('a')).toHaveLength(1)
        expect(card.querySelector('.anna-activity-head > time').textContent).not.toBe('')
        // The Icon mock renders <i>: the old trailing arrow is gone, the type icon is drawn by CSS.
        expect(card.querySelector('i')).toBeNull()
        expect(card.querySelector('.anna-activity-action').getAttribute('data-icon')).toBe('<message-circle>')
        expect(card.querySelector('.anna-activity-action').textContent).toBe('Antwort')
    })

    it("hides project and assistant when both are the thread's own", async () => {
        await renderCard({ context: here })
        expect(container.querySelector('.anna-activity-meta')).toBeNull()
    })

    it('names project and actor for another project or another actor', async () => {
        await renderCard({ context: { ...here, projectId: 'p2' } })
        expect(container.querySelector('.anna-activity-meta').textContent).toBe('Familie · Anna Alldone')
        act(() => root.unmount())
        root = createRoot(container)
        localStorage.clear() // forget the enrichment saved by the first render
        loadAnnaActivityContent.mockResolvedValue({ ...details, actorName: 'Daniela' })
        await renderCard({ context: here })
        expect(container.querySelector('.anna-activity-meta').textContent).toBe('Familie · Daniela')
    })

    it('marks an unread card and leaves a read one grey', async () => {
        await renderCard({ context: here, unread: true })
        const card = () => container.querySelector('.anna-activity-card')
        expect(card().classList.contains('anna-activity-card-unread')).toBe(true)
        expect(container.querySelector('.anna-activity-notice').hasAttribute('data-anna-activity-unread')).toBe(true)
        await renderCard({ context: here, unread: false })
        expect(card().classList.contains('anna-activity-card-unread')).toBe(false)
        expect(container.querySelector('.anna-activity-notice').hasAttribute('data-anna-activity-unread')).toBe(false)
    })

    it('counts several messages of one object in one label', async () => {
        const second = { ...notice, id: 'chat/p1/chat1/message2', created: 1001 }
        await act(async () => root.render(<AnnaActivityGroup notices={[notice, second]} context={here} />))
        expect(container.querySelector('.anna-activity-action').textContent).toBe('2 Antworten')
    })

    it('keeps long titles whole in the title attribute so CSS can ellipsise them', async () => {
        const objectName = 'Im Dark Mode sollte auch die Rückfrage von Claude lesbar sein '.repeat(2).trim()
        loadAnnaActivityContent.mockResolvedValue({ ...details, objectName })
        await renderCard({ context: here })
        const title = container.querySelector('.anna-activity-title')
        expect(title.textContent).toBe(objectName)
        expect(title.getAttribute('title')).toBe(objectName)
    })
})

describe('mark as read on a card (AT-3075)', () => {
    const here = { projectId: 'p1', assistantName: 'Anna Alldone' }
    const renderCard = props => act(async () => root.render(<AnnaActivityGroup notices={[notice]} {...props} />))
    const button = () => container.querySelector('button[data-anna-mark-read]')

    it('is offered only on an unread card that can be marked', async () => {
        await renderCard({ context: here, unread: true, onMarkRead: jest.fn() })
        expect(button()).not.toBeNull()
        expect(container.querySelector('.anna-activity-card').classList.contains('anna-activity-card-has-action')).toBe(
            true
        )
        await renderCard({ context: here, unread: false, onMarkRead: jest.fn() })
        expect(button()).toBeNull()
        expect(container.querySelector('.anna-activity-card').classList.contains('anna-activity-card-has-action')).toBe(
            false
        )
        await renderCard({ context: here, unread: true })
        expect(button()).toBeNull()
    })

    it('is a named, typed button beside the link, never inside it', async () => {
        await renderCard({ context: here, unread: true, onMarkRead: jest.fn() })
        expect(button().getAttribute('type')).toBe('button')
        expect(button().getAttribute('aria-label')).toBe('„Sprintplanung“ als gelesen markieren')
        expect(button().getAttribute('title')).toBe(button().getAttribute('aria-label'))
        expect(button().closest('a')).toBeNull()
        expect(button().parentElement).toBe(container.querySelector('.anna-activity-notice'))
        // Still exactly one link: the card itself.
        expect(container.querySelectorAll('a')).toHaveLength(1)
    })

    it('marks read without navigating: no link click, no bubbling, default prevented', async () => {
        const onMarkRead = jest.fn(async () => {})
        // AnnaShell's link interception is a React onClick on an ancestor; a native listener
        // above the root stands for anything outside React.
        const ancestorClick = jest.fn()
        const ancestorPointer = jest.fn()
        const outsideClick = jest.fn()
        document.body.appendChild(container)
        document.body.addEventListener('click', outsideClick)
        await act(async () =>
            root.render(
                <div onClick={ancestorClick} onPointerDown={ancestorPointer}>
                    <AnnaActivityGroup notices={[notice]} context={here} unread onMarkRead={onMarkRead} />
                </div>
            )
        )
        const linkClick = jest.fn()
        container.querySelector('a').addEventListener('click', linkClick)

        await act(async () => button().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
        const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
        await act(async () => button().dispatchEvent(click))

        expect(onMarkRead).toHaveBeenCalledTimes(1)
        expect(click.defaultPrevented).toBe(true)
        expect(linkClick).not.toHaveBeenCalled()
        expect(ancestorClick).not.toHaveBeenCalled()
        expect(ancestorPointer).not.toHaveBeenCalled()
        expect(outsideClick).not.toHaveBeenCalled()
        // AnnaShell intercepts clicks on `a[href]`: nothing for it to find from the button.
        expect(button().closest('a[href]')).toBeNull()

        // Control: a click on the card itself still reaches the ancestor (the card stays a link).
        await act(async () =>
            container.querySelector('a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        )
        expect(ancestorClick).toHaveBeenCalledTimes(1)
        document.body.removeEventListener('click', outsideClick)
        document.body.removeChild(container)
    })

    it('ignores a second press while the first is running', async () => {
        let finish
        const onMarkRead = jest.fn(() => new Promise(resolve => (finish = resolve)))
        await renderCard({ context: here, unread: true, onMarkRead })
        await act(async () => button().click())
        expect(button().disabled).toBe(true)
        expect(button().getAttribute('aria-busy')).toBe('true')
        await act(async () => button().click())
        expect(onMarkRead).toHaveBeenCalledTimes(1)
        await act(async () => finish())
        expect(button().disabled).toBe(false)
    })

    it('says so when marking fails, and a retry tries again', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {})
        const onMarkRead = jest.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce()
        await renderCard({ context: here, unread: true, onMarkRead })
        await act(async () => button().click())
        expect(button().classList.contains('anna-mark-read-error')).toBe(true)
        expect(button().getAttribute('aria-label')).toBe('Konnte nicht als gelesen markiert werden. Erneut versuchen')
        await act(async () => button().click())
        expect(onMarkRead).toHaveBeenCalledTimes(2)
        expect(button().classList.contains('anna-mark-read-error')).toBe(false)
        console.error.mockRestore()
    })

    it('is not offered offline, where the chat half of the clear cannot run', async () => {
        mockState.connectionState = 'offline'
        await renderCard({ context: here, unread: true, onMarkRead: jest.fn() })
        expect(button()).toBeNull()
        // The unread edge itself stays.
        expect(container.querySelector('.anna-activity-card-unread')).not.toBeNull()
    })
})

describe('unread styling (AT-3075)', () => {
    const fs = require('fs')
    const path = require('path')
    const css = fs.readFileSync(path.join(__dirname, 'anna.css'), 'utf8')
    const theme = fs.readFileSync(path.join(__dirname, 'annaThemeVariables.js'), 'utf8')
    const badge = fs.readFileSync(
        path.join(__dirname, '../MyDayView/AssistantLine/LastComment/UnreadCommentsBadge.js'),
        'utf8'
    )
    // The rule whose selector list is exactly `selector` (not a grouped one that includes it).
    const rule = selector => {
        let start = css.indexOf(`\n${selector} {`)
        while (start > -1 && css[start - 1] === ',') start = css.indexOf(`\n${selector} {`, start + 1)
        expect(start).toBeGreaterThan(-1)
        return css.slice(start, css.indexOf('}', start))
    }

    it("draws the unread edge in the followed badges' red, not the link blue", () => {
        expect(rule('.anna-activity-notice a.anna-activity-card-unread::before')).toMatch(
            /background:\s*var\(--anna-unread\);/
        )
        expect(rule('.anna-activity-notice a.anna-activity-card-unread::before')).not.toMatch(/--anna-accent/)
        // The same token as the red (followed) unread counter, in light and dark mode alike.
        expect(theme).toContain("'--anna-unread': colors.UtilityRed200")
        expect(badge).toMatch(/followed \? colors\.UtilityRed200/)
    })

    it('keeps the read edge grey and the blue for links and hover only', () => {
        expect(rule('.anna-activity-notice a::before')).toMatch(/background:\s*var\(--anna-border\);/)
        expect(rule('.anna-activity-link')).toMatch(/color:\s*var\(--anna-accent\);/)
        expect(css).toMatch(
            /\.anna-activity-notice a:hover,\s*\.anna-activity-notice a:focus-visible \{\s*border-color: var\(--anna-accent\);/
        )
    })

    it('gives the card button a touch-sized hit area and keeps it neutral', () => {
        expect(rule('.anna-activity-notice')).toMatch(/position:\s*relative;/)
        expect(rule('.anna-mark-read.anna-mark-read-compact')).toMatch(/width:\s*32px;/)
        expect(rule('.anna-mark-read.anna-mark-read-compact::after')).toMatch(/inset:\s*-6px;/)
        expect(rule('.anna-mark-read')).toMatch(/color:\s*var\(--anna-muted\);/)
        expect(rule('.anna-mark-read')).not.toMatch(/--anna-accent/)
        expect(rule('.anna-activity-notice a.anna-activity-card-has-action')).toMatch(/padding-right:\s*44px;/)
    })
})

describe('a type icon on every card (AT-3087)', () => {
    const here = { projectId: 'p1', assistantName: 'Anna Alldone' }
    const renderGroup = (notices, props = {}) =>
        act(async () => root.render(<AnnaActivityGroup notices={notices} context={here} {...props} />))
    const badges = () => container.querySelectorAll('.anna-activity-type')
    const badge = () => container.querySelector('.anna-activity-type')
    const feedOn = (objectType, objectId = `${objectType}1`) =>
        annaActivityHistory.append('u1', {
            id: `feed/p1/${objectType}/${objectId}/f1`,
            kind: 'feed',
            sourceProjectId: 'p1',
            projectId: 'home',
            chatId: 'anna',
            created: 1000,
            path: '/projects/p1/user/u1/updates/followed',
            projectName: 'Familie',
            entryText: 'updated task',
        })

    it.each([
        ['tasks', 'Aufgabe', '<check-square>'],
        ['notes', 'Notiz', '<file-text>'],
        ['goals', 'Ziel', '<target>'],
        ['contacts', 'Kontakt', '<user>'],
        ['artifacts', 'Artefakt', '<layers>'],
        ['skills', 'Skill', '<star>'],
        ['assistants', 'Assistent', '<cpu>'],
        ['customs', 'Benachrichtigung', '<bell>'],
    ])('names a %s update', async (objectType, label, glyph) => {
        await renderGroup([feedOn(objectType)])
        expect(badges()).toHaveLength(1)
        expect(badge().getAttribute('aria-label')).toBe(label)
        expect(badge().getAttribute('title')).toBe(label)
        expect(badge().getAttribute('data-icon')).toBe(glyph)
    })

    it('names a chat by its thread type, and a chat before that type is known', async () => {
        loadAnnaActivityContent.mockResolvedValue(null)
        await renderGroup([notice])
        expect(badge().getAttribute('data-anna-activity-type')).toBe('chat')
        expect(badge().getAttribute('aria-label')).toBe('Chat')
        act(() => root.unmount())
        root = createRoot(container)
        loadAnnaActivityContent.mockResolvedValue({ ...details, objectType: 'topics' })
        await renderGroup([notice])
        expect(badge().getAttribute('data-anna-activity-type')).toBe('topics')
        expect(badge().getAttribute('data-icon')).toBe('<comments-thread>')
    })

    it('calls a task card with an update and a reply a task, and keeps the action labels as they were', async () => {
        loadAnnaActivityContent.mockResolvedValue({ ...details, objectType: 'tasks' })
        const reply = { ...notice, id: 'chat/p1/tasks1/message1', created: 1002 }
        await renderGroup([feedOn('tasks'), reply])
        expect(badges()).toHaveLength(1)
        expect(badge().getAttribute('aria-label')).toBe('Aufgabe')
        const actionIcons = [...container.querySelectorAll('.anna-activity-action')].map(node =>
            node.getAttribute('data-icon')
        )
        expect(actionIcons).toEqual(['<check>', '<message-circle>'])
        // Distinct from what happened and from the read state: another glyph, never inside the labels.
        expect(actionIcons).not.toContain(badge().getAttribute('data-icon'))
        expect(badge().closest('.anna-activity-actions')).toBeNull()
    })

    it('is the first thing in the card link, before the content, on every variant', async () => {
        const variants = [
            {},
            { unread: true },
            { unread: true, onMarkRead: jest.fn() },
            { context: { ...here, projectId: 'p2' } }, // with the "Project · Actor" line
            { context: null },
        ]
        for (const props of variants) {
            await renderGroup([notice], props)
            const link = container.querySelector('a.anna-activity-card')
            expect(badges()).toHaveLength(1)
            expect(link.firstElementChild).toBe(badge())
            expect(badge().nextElementSibling.className).toBe('anna-activity-content')
            // Not a button and not the ✓✓ read button: the type is no action.
            expect(badge().tagName).toBe('SPAN')
            expect(badge().getAttribute('role')).toBe('img')
        }
        // Also before the row is enriched, with the action as its title.
        loadAnnaActivityContent.mockResolvedValue(null)
        localStorage.clear()
        act(() => root.unmount())
        root = createRoot(container)
        await renderGroup([{ ...notice, id: 'chat/p1/chat9/message1' }])
        expect(container.querySelector('a').firstElementChild).toBe(badge())
    })

    it('keeps the badge beside the whole content, "Project · Actor" line included (AT-3375)', async () => {
        await renderGroup([notice], { context: { ...here, projectId: 'p2' } })
        const content = badge().nextElementSibling
        expect(content.className).toBe('anna-activity-content')
        expect(content.firstElementChild.classList.contains('anna-activity-meta')).toBe(true)
        await renderGroup([notice])
        expect(container.querySelector('.anna-activity-meta')).toBeNull()
        expect(badge().nextElementSibling.firstElementChild.className).toBe('anna-activity-head')
    })

    it('reads the type in the language of the user', async () => {
        setLanguage('es')
        await renderGroup([feedOn('notes')])
        expect(badge().getAttribute('aria-label')).toBe('Nota')
        setLanguage('en')
        await renderGroup([feedOn('goals')])
        expect(badge().getAttribute('aria-label')).toBe('Goal')
    })

    describe('styling', () => {
        const fs = require('fs')
        const path = require('path')
        const css = fs.readFileSync(path.join(__dirname, 'anna.css'), 'utf8')
        const rule = selector => {
            const start = css.indexOf(`\n${selector} {`)
            expect(start).toBeGreaterThan(-1)
            return css.slice(start, css.indexOf('}', start))
        }

        it('is a grey badge in Anna tokens, never the blue of actions or the red of unread', () => {
            const badgeRule = rule('.anna-activity-card > .anna-activity-type')
            expect(badgeRule).toMatch(/background:\s*var\(--anna-border\);/)
            expect(badgeRule).toMatch(/color:\s*var\(--anna-muted\);/)
            expect(badgeRule).toMatch(/flex:\s*none;/)
            expect(badgeRule).toMatch(/border-radius:\s*50%;/)
            expect(badgeRule).not.toMatch(/--anna-accent|--anna-unread|#[0-9a-f]{3,6}\b/i)
            expect(rule('.anna-activity-card > .anna-activity-type[data-icon]::before')).toMatch(
                /content:\s*attr\(data-icon\) \/ '';/
            )
        })

        it('starts at the top of the card on every card, with or without names (AT-3375)', () => {
            expect(rule('.anna-activity-notice a')).toMatch(/align-items:\s*flex-start;/)
            const badgeRules = css.match(/[^{}]*\.anna-activity-type\s*\{[^}]*\}/g)
            expect(badgeRules).toHaveLength(1)
            expect(badgeRules[0]).not.toMatch(/align-self|grid-row/)
        })

        it('sits beside the content, which shrinks, so narrow cards still ellipsise', () => {
            expect(rule('.anna-activity-notice a')).toMatch(/display:\s*flex;/)
            expect(rule('.anna-activity-notice a')).toMatch(/align-items:\s*flex-start;/)
            expect(rule('.anna-activity-content')).toMatch(/min-width:\s*0;/)
            expect(rule('.anna-activity-content')).toMatch(/flex:\s*1 1 auto;/)
            // Two classes: `.anna-context-notice span { flex: 1 }` (one class + element) cannot
            // stretch the badge.
            expect(rule('.anna-context-notice span')).toMatch(/flex:\s*1;/)
        })

        it('indents only the first line by the badge, the lines below start under it (AT-3379)', () => {
            const px = (selector, property) =>
                Number(rule(selector).match(new RegExp(`\\n\\s*${property}:\\s*(-?\\d+)px;`))[1])
            const badgeColumn =
                px('.anna-activity-card > .anna-activity-type', 'width') + px('.anna-activity-notice a', 'gap')
            expect(px('.anna-activity-content', 'margin-left')).toBe(-badgeColumn)
            expect(px('.anna-activity-content > :first-child', 'margin-left')).toBe(badgeColumn)
            // Above the content box that reaches under it, so its tooltip still works.
            expect(rule('.anna-activity-card > .anna-activity-type')).toMatch(/position:\s*relative;/)
        })
    })
})

// AT-3372: the card names its Both target beside its ordinary one; AnnaShell picks (AnnaShell.test.js).
it('gives only a workflow card a chat to open in Both (AT-3372)', async () => {
    const card = () => container.querySelector('a.anna-activity-card')
    notice = feedNotice('moved', 1000, '')
    loadAnnaActivityContent.mockResolvedValue({
        version: 1,
        objectName: 'Sprintplanung',
        actorName: 'Alldone CTO',
        preview: '',
        actionKey: 'Anna activity workflow changed',
        actionParams: { from: 'AI: please build', to: 'Check what AI did' },
    })
    await render()
    expect(container.querySelector('.anna-activity-actions').textContent).toBe(
        'Workflow geändert: AI: please build → Check what AI did'
    )
    expect(card().getAttribute('href')).toBe('/projects/p1/tasks/task1/properties')
    expect(card().getAttribute('data-anna-activity-both-path')).toBe('/projects/p1/tasks/task1/chat')

    notice = feedNotice('done', 2000, 'checked task as Done', 'task2')
    loadAnnaActivityContent.mockResolvedValue({ ...details, entryText: 'checked task as Done' })
    await render()
    expect(card().getAttribute('href')).toBe('/projects/p1/tasks/task2/properties')
    expect(card().hasAttribute('data-anna-activity-both-path')).toBe(false)
})

describe('the project colour and the assistant avatar (AT-3367)', () => {
    const { PROJECT_COLOR_DEFAULT, PROJECT_COLOR_SYSTEM, PROJECT_COLOR_VIOLET } = jest.requireActual(
        '../../Themes/Modern/ProjectColors'
    )
    const here = { projectId: 'home', assistantName: 'Anna Alldone' }
    const byAssistant = { ...details, actorName: 'Alldone CTO', actorAssistantId: 'cto' }
    const renderGroup = (notices = [notice], props = {}) =>
        act(async () => root.render(<AnnaActivityGroup notices={notices} context={here} {...props} />))
    const chip = () => container.querySelector('.anna-activity-project')
    const avatars = () => [...container.querySelectorAll('[data-avatar]')]
    const project = extra => ({ p1: { id: 'p1', index: 0, name: 'Alldone Product', ...extra } })

    beforeEach(() => {
        mockProfile.mockReset().mockReturnValue({ photoURL: 'https://cdn.test/cto.png', isAssistant: true })
        loadAnnaActivityContent.mockResolvedValue(byAssistant)
        mockState.loggedUserProjectsMap = project({ color: PROJECT_COLOR_VIOLET })
    })

    it("shows the project in its own colour and the assistant's avatar, both with their names", async () => {
        await renderGroup()
        const system = PROJECT_COLOR_SYSTEM[PROJECT_COLOR_VIOLET]
        expect(chip().textContent).toBe('Alldone Product')
        expect(chip().style.getPropertyValue('--anna-project')).toBe(system.MARKER)
        expect(chip().style.getPropertyValue('--anna-project-tint')).toBe(system.PROJECT_ITEM_SECTION_ACTIVE)
        expect(avatars()).toHaveLength(1)
        expect(avatars()[0].dataset).toMatchObject({ avatar: 'cto', photo: 'https://cdn.test/cto.png' })
        expect(container.querySelector('.anna-activity-actor').textContent).toBe('Alldone CTO')
        expect(mockProfile).toHaveBeenCalledWith('cto', { fromAssistant: true })
        // The avatar only decorates the name; the line still reads (and is titled) as before.
        expect(avatars()[0].closest('[aria-hidden="true"]')).not.toBeNull()
        const meta = container.querySelector('.anna-activity-meta')
        expect(meta.textContent).toBe('Alldone Product · Alldone CTO')
        expect(meta.getAttribute('title')).toBe('Alldone Product · Alldone CTO')
    })

    it.each([[undefined], [''], ['#123456']])(
        'gives a project with the colour %p the default colour, as everywhere else',
        async color => {
            mockState.loggedUserProjectsMap = project({ color })
            await renderGroup()
            expect(chip().dataset.annaActivityProjectColor).toBe(PROJECT_COLOR_DEFAULT)
        }
    )

    // AT-3395
    it('tints the card of another project, and only that one', async () => {
        const card = () => container.querySelector('.anna-activity-notice')
        await renderGroup()
        expect(card().dataset.annaProjectTint).toBe('p1')
        expect(card().style.getPropertyValue('--anna-project-surface')).toMatch(/^var\(--ad-mc-/)
        // The thread's own project keeps the neutral card, also when somebody else acted.
        await renderGroup(undefined, { context: { ...here, projectId: 'p1' } })
        expect(chip()).not.toBeNull()
        expect(card().dataset.annaProjectTint).toBeUndefined()
        mockState.loggedUserProjectsMap = {}
        await renderGroup()
        expect(card().dataset.annaProjectTint).toBeUndefined()
    })

    it('keeps the chip neutral, with its saved name, for a project this session does not know', async () => {
        mockState.loggedUserProjectsMap = {}
        await renderGroup()
        expect(chip().textContent).toBe('Familie')
        expect(chip().hasAttribute('data-anna-activity-project-color')).toBe(false)
        expect(chip().getAttribute('style')).toBeNull()
    })

    it('falls back to the generic avatar while, or if, the profile cannot be found', async () => {
        mockProfile.mockReturnValue({ photoURL: '/icons/Generic-User32px.png', isUnknownUser: true })
        await renderGroup()
        expect(avatars()).toHaveLength(1)
        expect(avatars()[0].dataset.photo).toBe('')
        expect(container.querySelector('.anna-activity-actor').textContent).toBe('Alldone CTO')
    })

    it('names a person without an avatar', async () => {
        loadAnnaActivityContent.mockResolvedValue({ ...details, actorName: 'Daniela', actorAssistantId: '' })
        await renderGroup()
        expect(avatars()).toHaveLength(0)
        expect(container.querySelector('.anna-activity-actor').textContent).toBe('Daniela')
        expect(mockProfile).not.toHaveBeenCalled()
    })

    it("gives each assistant of a grouped card its own avatar, once, next to a person's name", async () => {
        loadAnnaActivityContent.mockImplementation(async ({ id }) =>
            id.endsWith('/b') ? { ...byAssistant, actorName: 'Karsten', actorAssistantId: '' } : byAssistant
        )
        await renderGroup([feedNotice('a', 1000, 'x'), feedNotice('b', 1001, 'y'), feedNotice('c', 1002, 'z')])
        const actors = [...container.querySelectorAll('.anna-activity-actor')]
        expect(actors.map(actor => actor.textContent)).toEqual(['Alldone CTO', 'Karsten'])
        expect(actors.map(actor => !!actor.querySelector('[data-avatar]'))).toEqual([true, false])
    })

    it("stays compact, without chip or avatar, for the thread's own project and assistant", async () => {
        await renderGroup([notice], { context: { projectId: 'p1', assistantName: 'Alldone CTO' } })
        expect(chip()).toBeNull()
        expect(avatars()).toHaveLength(0)
    })

    it('looks up whose avatar it is once for a card saved before, and keeps its text', async () => {
        const { actorAssistantId, ...legacy } = byAssistant
        annaActivityHistory.enrich('u1', notice, legacy)
        loadAnnaActivityContent.mockResolvedValue({ ...byAssistant, objectName: 'Umbenannt', preview: 'Neu' })
        await renderGroup()
        expect(loadAnnaActivityContent).toHaveBeenCalledTimes(1)
        expect(avatars()).toHaveLength(1)
        expect(container.querySelector('.anna-activity-title').textContent).toBe(details.objectName)
        expect(container.querySelector('.anna-activity-preview').textContent).toBe(details.preview)
        act(() => root.unmount())
        root = createRoot(container)
        await renderGroup()
        expect(loadAnnaActivityContent).toHaveBeenCalledTimes(1)
        expect(avatars()).toHaveLength(1)
    })

    it('does not read a saved card again when it shows no names', async () => {
        const { actorAssistantId, ...legacy } = byAssistant
        annaActivityHistory.enrich('u1', notice, legacy)
        await renderGroup([notice], { context: { projectId: 'p1', assistantName: 'Alldone CTO' } })
        expect(loadAnnaActivityContent).not.toHaveBeenCalled()
    })

    it('shows the saved name alone when a card saved before cannot be read again', async () => {
        const { actorAssistantId, ...legacy } = byAssistant
        annaActivityHistory.enrich('u1', notice, legacy)
        loadAnnaActivityContent.mockResolvedValue(null)
        await renderGroup()
        expect(avatars()).toHaveLength(0)
        expect(container.querySelector('.anna-activity-meta').textContent).toBe('Alldone Product · Alldone CTO')
    })

    it('is valid markup: React reports no nesting problem', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})
        await renderGroup([notice], { unread: true, onMarkRead: jest.fn() })
        expect(error).not.toHaveBeenCalled()
        error.mockRestore()
        expect(container.querySelectorAll('a')).toHaveLength(1)
        expect(chip().closest('a').hasAttribute('data-anna-activity-link')).toBe(true)
        expect(container.querySelector('button[data-anna-mark-read]').closest('a')).toBeNull()
    })
})

describe('a VM that waits for the user, and who is who (AT-3382)', () => {
    const here = { projectId: 'home', assistantName: 'Anna Alldone' }
    const COMMENT = 'chatComments/p1/tasks/task1/comments/status1'
    const chatNotice = (commentId = 'status1', created = 1002) =>
        annaActivityHistory.append('u1', {
            id: `chat/p1/task1/${commentId}`,
            kind: 'chat',
            sourceProjectId: 'p1',
            projectId: 'home',
            chatId: 'anna',
            created,
            path: '/projects/p1/user/u1/chats/followed',
            projectName: 'Alldone Product',
        })
    const TITLE = 'Nach dem Aufräumen ungelesener Nachrichten'
    const moved = {
        version: 1,
        objectName: TITLE,
        actorName: 'Anna Alldone',
        actorAssistantId: 'anna',
        preview: '',
        actionKey: 'Anna activity workflow changed',
        actionParams: { from: 'Open', to: 'AI: please build' },
    }
    const asked = {
        version: 1,
        objectName: TITLE,
        objectType: 'tasks',
        actorName: 'Alldone CTO',
        actorAssistantId: 'cto',
        preview: '💬 Claude needs your input before continuing.',
        vmRun: 'live',
    }
    const comment = (status, interaction, extra = {}) => ({
        commentText: '💬 Claude needs your input before continuing.',
        assistantRun: { kind: 'vm_job', runId: 'run1', requestUserId: 'u1', status, interaction, ...extra },
    })
    const question = {
        requestId: 'r1',
        kind: 'clarification',
        provider: 'claude',
        expiresAt: Date.now() + 3600000,
        questions: [{ question: 'Pro Gerät oder pro Konto?' }, { question: 'Auch auf dem Handy?' }],
    }
    const group = () => [feedNotice('moved', 1000, ''), chatNotice()]
    const renderGroup = (notices = group(), props = {}) =>
        act(async () => root.render(<AnnaActivityGroup notices={notices} context={here} {...props} />))
    const snapshot = data => act(async () => mockListeners[COMMENT].next(data))
    const text = selector => container.querySelector(selector)?.textContent
    const lines = () => [...container.querySelector('.anna-activity-content').children].map(node => node.className)
    const labels = () => [...container.querySelectorAll('.anna-activity-action')].map(node => node.textContent)

    beforeEach(() => {
        Object.keys(mockListeners).forEach(key => delete mockListeners[key])
        mockUnsubscribe.mockClear()
        mockProfile.mockReset().mockReturnValue({ photoURL: '', isAssistant: true })
        loadAnnaActivityContent.mockImplementation(async item => (item.kind === 'chat' ? asked : moved))
    })

    it('names the assistant of the message in the header and the other one at what she did', async () => {
        await renderGroup()
        expect(text('.anna-activity-meta')).toBe('Alldone Product · Alldone CTO')
        expect(container.querySelector('.anna-activity-meta').getAttribute('title')).toBe(
            'Alldone Product · Alldone CTO'
        )
        expect(container.querySelectorAll('[data-avatar]')).toHaveLength(1)
        expect(labels()).toEqual(['Workflow geändert: Open → AI: please build · Anna Alldone', 'Antwort'])
        expect(container.querySelector('.anna-activity-action').getAttribute('title')).toBe(
            'Workflow geändert: Open → AI: please build · Anna Alldone'
        )
    })

    it('shows the question directly under the title, above everything else, and only once', async () => {
        await renderGroup()
        await snapshot(comment('awaiting_user', question))
        expect(lines()).toEqual([
            'anna-activity-meta',
            'anna-activity-head',
            'anna-activity-wait',
            'anna-activity-actions',
        ])
        expect(text('.anna-activity-wait-status')).toBe('Claude wartet auf deine Antwort')
        expect(text('.anna-activity-wait-detail')).toBe('Pro Gerät oder pro Konto?')
        expect(text('.anna-activity-wait-more')).toBe('Weitere Fragen: 1')
        expect(text('.anna-activity-wait-action')).toBe('Jetzt antworten')
        // No second "needs your input" and no second reply label.
        expect(container.textContent).not.toContain('needs your input')
        expect(labels()).toEqual(['Workflow geändert: Open → AI: please build · Anna Alldone'])
    })

    it('lets the chat correct its scroll position when the box comes and goes', async () => {
        const onChange = jest.fn()
        await renderGroup(group(), { onChange })
        for (const data of [comment('awaiting_user', question), comment('running', null)]) {
            onChange.mockClear()
            await snapshot(data)
            expect(onChange).toHaveBeenCalledWith({ immediate: true })
        }
        // A working VM rewrites its message every few seconds: nothing to redraw or realign.
        onChange.mockClear()
        await snapshot({ ...comment('running', null), commentText: '🖥️ Working… more output' })
        expect(onChange).not.toHaveBeenCalled()
    })

    it('keeps the card one link to the task chat, where the question is answered', async () => {
        await renderGroup(group(), { unread: true, onMarkRead: jest.fn() })
        await snapshot(comment('awaiting_user', question))
        const link = container.querySelector('a')
        expect(container.querySelectorAll('a')).toHaveLength(1)
        expect(link.getAttribute('href')).toBe('/projects/p1/tasks/task1/chat')
        expect(link.hasAttribute('data-anna-activity-link')).toBe(true)
        expect(link.contains(container.querySelector('.anna-activity-wait-action'))).toBe(true)
        expect(link.querySelector('button')).toBeNull()
        expect(container.querySelector('button[data-anna-mark-read]')).not.toBeNull()
    })

    it('keeps waiting apart from unread: a read card still waits, an unread one need not', async () => {
        await renderGroup(group(), { unread: false })
        await snapshot(comment('awaiting_user', question))
        const card = () => container.querySelector('.anna-activity-card')
        expect(card().classList.contains('anna-activity-card-unread')).toBe(false)
        expect(container.querySelector('.anna-activity-wait')).not.toBeNull()
        await renderGroup(group(), { unread: true })
        await snapshot(comment('running', null))
        expect(card().classList.contains('anna-activity-card-unread')).toBe(true)
        expect(container.querySelector('.anna-activity-wait')).toBeNull()
    })

    it.each([
        [
            'plan_review',
            { plan: '## Plan\n1. Karte umbauen' },
            'Codex wartet auf deine Plan-Prüfung',
            'Plan prüfen',
            'Karte umbauen',
        ],
        [
            'tool_approval',
            { toolName: 'Bash', reason: 'Paket veröffentlichen', command: 'npm publish --token geheim' },
            'Codex braucht deine Freigabe',
            'Freigabe prüfen',
            'Bash: Paket veröffentlichen',
        ],
    ])('names a %s and its agent, and never shows a command', async (kind, payload, status, action, detail) => {
        await renderGroup()
        await snapshot(
            comment('awaiting_user', { ...question, questions: undefined, kind, provider: 'codex', ...payload })
        )
        expect(container.querySelector('.anna-activity-wait').dataset.annaActivityWait).toBe(kind)
        expect(text('.anna-activity-wait-status')).toBe(status)
        expect(text('.anna-activity-wait-action')).toBe(action)
        expect(text('.anna-activity-wait-detail')).toContain(detail)
        expect(container.textContent).not.toContain('npm publish')
    })

    it.each([
        ['en', 'Claude is waiting for your answer', 'Answer now'],
        ['es', 'Claude espera tu respuesta', 'Responder ahora'],
    ])('speaks %s', async (language, status, action) => {
        setLanguage(language)
        await renderGroup()
        await snapshot(comment('awaiting_user', question))
        expect(text('.anna-activity-wait-status')).toBe(status)
        expect(text('.anna-activity-wait-action')).toBe(action)
    })

    it('stops asking once the question is answered, asks again for the next one, and ends with the result', async () => {
        await renderGroup()
        await snapshot(comment('awaiting_user', question))
        // A merged write can leave the answered interaction behind: the status decides.
        await snapshot(comment('running', question))
        expect(container.querySelector('.anna-activity-wait')).toBeNull()
        expect(text('.anna-activity-preview')).toBe('Arbeitet weiter an der Aufgabe.')
        await snapshot(
            comment('awaiting_user', { ...question, requestId: 'r2', questions: [{ question: 'Und jetzt?' }] })
        )
        expect(text('.anna-activity-wait-detail')).toBe('Und jetzt?')
        await snapshot({ ...comment('completed', null), commentText: 'Fertig: der MR ist offen.' })
        expect(container.querySelector('.anna-activity-wait')).toBeNull()
        expect(text('.anna-activity-preview')).toBe('Fertig: der MR ist offen.')
        expect(labels()).toContain('Antwort')
        // The assistant's own context hears the outcome, too.
        expect(publishAnnaActivityContext).toHaveBeenLastCalledWith(
            'u1',
            expect.objectContaining({ content: expect.objectContaining({ preview: 'Fertig: der MR ist offen.' }) })
        )
        // Settled for good: saved, and nothing listens any more.
        expect(mockUnsubscribe).toHaveBeenCalledWith(COMMENT)
        expect(mockListeners).toEqual({})
        act(() => root.unmount())
        root = createRoot(container)
        await renderGroup()
        expect(text('.anna-activity-preview')).toBe('Fertig: der MR ist offen.')
        expect(mockListeners).toEqual({})
    })

    it('does not ask after the question expired, even when the server has not said so yet', async () => {
        jest.useFakeTimers()
        try {
            await renderGroup()
            await snapshot(comment('awaiting_user', { ...question, expiresAt: Date.now() + 1000 }))
            expect(container.querySelector('.anna-activity-wait')).not.toBeNull()
            await act(async () => jest.advanceTimersByTime(1100))
            expect(container.querySelector('.anna-activity-wait')).toBeNull()
            expect(container.textContent).not.toContain('needs your input')
        } finally {
            jest.useRealTimers()
        }
    })

    it('does not ask someone who cannot answer', async () => {
        await renderGroup()
        await snapshot(comment('awaiting_user', question, { requestUserId: 'someone-else' }))
        expect(container.querySelector('.anna-activity-wait')).toBeNull()
        expect(text('.anna-activity-preview')).toBe('Claude wartet auf eine Antwort')
    })

    it('claims nothing when the message is gone or cannot be read', async () => {
        await renderGroup()
        await snapshot(comment('awaiting_user', question))
        await act(async () => mockListeners[COMMENT].error(new Error('permission-denied')))
        expect(container.querySelector('.anna-activity-wait')).toBeNull()
        await snapshot(undefined)
        expect(container.querySelector('.anna-activity-wait')).toBeNull()
        expect(container.querySelector('.anna-activity-preview')).toBeNull()
    })

    it('follows no message that is not a running VM', async () => {
        loadAnnaActivityContent.mockResolvedValue({ ...asked, vmRun: '' })
        await renderGroup([chatNotice()])
        expect(mockListeners).toEqual({})
    })

    it('finds out once, for a card saved before, that its message is a VM that has moved on', async () => {
        const { vmRun, ...legacy } = asked
        const saved = annaActivityHistory.enrich('u1', chatNotice(), legacy)
        loadAnnaActivityContent.mockResolvedValue({ ...asked, vmRun: 'settled', preview: 'Alles erledigt.' })
        await renderGroup([saved])
        expect(text('.anna-activity-preview')).toBe('Alles erledigt.')
        expect(mockListeners).toEqual({})
    })
})

describe('getAnnaActivityHeaderActors (AT-3382)', () => {
    const anna = { assistantName: 'Anna Alldone' }
    const by = (kind, actorName) => ({ kind, content: { actorName } })
    it.each([
        ['one name stays', [by('feed', 'Anna Alldone')], anna, ['Anna Alldone']],
        ['authors before changers', [by('feed', 'Daniela'), by('chat', 'CTO')], anna, ['CTO']],
        [
            'a change of the CTO on a message of Anna',
            [by('feed', 'CTO'), by('chat', 'Anna Alldone')],
            anna,
            ['Anna Alldone'],
        ],
        ['changes only, without the host', [by('feed', 'Anna Alldone'), by('feed', 'CTO')], anna, ['CTO']],
        [
            'changes only, in no known thread',
            [by('feed', 'Anna Alldone'), by('feed', 'CTO')],
            null,
            ['Anna Alldone', 'CTO'],
        ],
        ['two authors', [by('chat', 'Daniela'), by('chat', 'CTO')], anna, ['Daniela', 'CTO']],
        ['nothing known yet', [by('chat', undefined)], anna, []],
    ])('%s', (_, entries, context, expected) => {
        expect(getAnnaActivityHeaderActors(entries, context)).toEqual(expected)
    })
    it('keeps the host when her message is the one shown', () => {
        const entries = [by('chat', 'CTO'), by('chat', 'Anna Alldone')]
        expect(getAnnaActivityHeaderActors(entries, anna, entries[1])).toEqual(['CTO', 'Anna Alldone'])
        expect(getAnnaActivityHeaderActors(entries, anna, entries[0])).toEqual(['CTO'])
    })
})
