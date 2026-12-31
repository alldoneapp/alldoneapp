import React from 'react'
import { Text, TouchableOpacity } from 'react-native'
import renderer, { act } from 'react-test-renderer'

const mockState = {
    selectedProjectIndex: 0,
    loggedUserProjects: [
        { id: 'p1', index: 0, color: '#123456' },
        { id: 'p2', index: 1, color: '#654321' },
        { id: 'p3', index: 2, color: '#abcdef' },
    ],
    loggedUser: { uid: 'u1', projectIds: ['p1', 'p2', 'p3'], archivedProjectIds: [] },
    smallScreenNavigation: false,
    isMiddleScreen: false,
}
const mockWatchers = { knowledgeBase: null, pages: null, recent: {} }

jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
    useDispatch: () => jest.fn(),
}))
jest.mock('../../utils/backends/KnowledgeBase/knowledgeBaseFirestore', () => ({
    watchKnowledgeBase: jest.fn((projectId, onChange) => {
        mockWatchers.knowledgeBase = onChange
        return () => {}
    }),
    watchKnowledgePages: jest.fn((projectId, onChange) => {
        mockWatchers.pages = onChange
        return () => {}
    }),
    watchKnowledgeRuns: jest.fn(() => () => {}),
    getKnowledgePagesAmount: jest.fn(async () => 0),
    watchRecentKnowledgePages: jest.fn((projectId, limit, onChange) => {
        mockWatchers.recent[projectId] = { limit, onChange }
        return () => {}
    }),
    getKnowledgePageRevisions: jest.fn(),
    getKnowledgePageChange: jest.fn(),
    getKnowledgePageRange: jest.fn(),
    getKnowledgeRevisionNumberBefore: jest.fn(),
    undoKnowledgeCorrection: jest.fn(),
    watchKnowledgeNewsItems: jest.fn((projectId, onChange) => {
        mockWatchers.news = onChange
        return () => {}
    }),
    dismissKnowledgeNewsItem: jest.fn(async () => ({ success: true })),
}))
jest.mock('../TaskListView/ProjectSection', () => {
    const passThrough = ({ children }) => children
    return { __esModule: true, default: passThrough, ProjectSectionBody: passThrough, ProjectSectionInset: passThrough }
})
jest.mock(
    '../TaskListView/Header/ProjectHeader',
    () =>
        ({ customRight }) =>
            customRight
)
jest.mock('../TaskListView/Header/AllProjectsLine/AllProjectsLine', () => 'AllProjectsLine')
jest.mock('../UIControls/Button', () => {
    const { Text: MockText, TouchableOpacity: MockTouchable } = require('react-native')
    return ({ title, onPress, accessibilityLabel }) => (
        <MockTouchable onPress={onPress} accessibilityLabel={accessibilityLabel}>
            <MockText>{title || ''}</MockText>
        </MockTouchable>
    )
})
jest.mock('../Icon', () => ({ __esModule: true, default: () => null, getIconGlyph: () => '' }))
jest.mock('../../URLSystem/Wiki/URLsWiki', () => ({
    __esModule: true,
    default: { push: jest.fn() },
    URL_ALL_PROJECTS_WIKI: 'ALL_PROJECTS_WIKI',
    URL_PROJECT_WIKI: 'PROJECT_WIKI',
    URL_PROJECT_WIKI_PAGE: 'PROJECT_WIKI_PAGE',
    URL_PROJECT_WIKI_PAGE_CHANGE: 'PROJECT_WIKI_PAGE_CHANGE',
    URL_PROJECT_WIKI_PAGE_CHANGES_SINCE: 'PROJECT_WIKI_PAGE_CHANGES_SINCE',
}))
jest.mock('./wikiLinks', () => ({
    openProjectWiki: jest.fn(),
    openProjectWikiSettings: jest.fn(),
    openWikiSource: jest.fn(),
}))
jest.mock('./WikiCorrectionForm', () => {
    const { Text: MockText } = require('react-native')
    return ({ page }) => <MockText testID="wiki-correction-form">{`correcting ${page.slug}`}</MockText>
})
jest.mock('../UIComponents/ModalShell/AppPopover', () => {
    const { View: MockView } = require('react-native')
    return ({ children, content, isOpen, onClickOutside }) => (
        <MockView testID="wiki-feedback-popover" isOpen={isOpen} onClickOutside={onClickOutside}>
            {children}
            {isOpen ? content : null}
        </MockView>
    )
})
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    // The user's active projects in their own order.
    default: { getActiveProjects2: projects => projects, sortProjects: projects => projects },
    checkIfSelectedAllProjects: index => index === -1,
    checkIfSelectedProject: index => index >= 0,
}))
jest.mock('../../redux/actions', () => ({
    setNavigationRoute: route => ({ type: 'setNavigationRoute', route }),
    showFloatPopup: () => ({ type: 'showFloatPopup' }),
    hideFloatPopup: () => ({ type: 'hideFloatPopup' }),
}))
jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({
    getDateFormat: () => 'DD.MM.YYYY',
    getTimeFormat: () => 'HH:mm',
}))
jest.mock('../../i18n/TranslationService', () => {
    const en = require('../../i18n/translations/en.json')
    return {
        translate: (key, values = {}) =>
            (en[key] !== undefined ? en[key] : key).replace(/(?:%\{|\{\{)(\w+)\}\}?/g, (_, name) =>
                values[name] !== undefined ? values[name] : ''
            ),
        useTranslator: () => {},
    }
})

import URLsWiki from '../../URLSystem/Wiki/URLsWiki'
import {
    getKnowledgePagesAmount,
    getKnowledgePageChange,
    getKnowledgePageRange,
    getKnowledgePageRevisions,
    getKnowledgeRevisionNumberBefore,
    undoKnowledgeCorrection,
    dismissKnowledgeNewsItem,
} from '../../utils/backends/KnowledgeBase/knowledgeBaseFirestore'
import WikiView from './WikiView'
import { openProjectWiki, openProjectWikiSettings, openWikiSource } from './wikiLinks'
import {
    getWikiSelectedRevision,
    getWikiSelectedSince,
    setWikiSelectedRange,
    setWikiSelectedSlug,
} from './wikiNavigationState'

const page = (slug, title, extra = {}) => ({
    slug,
    title,
    summary: `${title} summary`,
    body: `About ${title}.`,
    revision: 3,
    sourceKeys: [],
    sourceLabels: {},
    updatedAt: Date.UTC(2026, 9, 20, 8),
    ...extra,
})
const PAGES = [
    page('entscheidungen', 'Entscheidungen'),
    page('kunden', 'Kunden', {
        body: 'Acme [[task:t1]].',
        sourceKeys: ['task:t1', 'correction:k1'],
        sourceLabels: { 'task:t1': 'Acme gewinnen' },
    }),
]

function textOf(node) {
    if (typeof node === 'string') return node
    if (Array.isArray(node)) return node.map(textOf).join('')
    if (!node || !node.children) return ''
    return node.children.map(textOf).join('')
}

// Every tree is unmounted after its test: a mounted wiki keeps listening for page changes and
// would react to the next test's.
const mounted = []
function mount() {
    let component
    act(() => {
        component = renderer.create(<WikiView />)
    })
    mounted.push(component)
    return component
}

afterEach(() => {
    act(() => mounted.splice(0).forEach(component => component.unmount()))
})

function deliver({ knowledgeBase, pages, pendingRebuilds = 0 }) {
    act(() => {
        mockWatchers.knowledgeBase(knowledgeBase)
        mockWatchers.pages(pages, { pendingRebuilds })
    })
}

const press = (component, testID) => act(() => component.root.findByProps({ testID }).props.onPress())
const pressText = (component, text) => {
    const target = component.root
        .findAllByType(TouchableOpacity)
        .find(node => node.findAllByType(Text).some(child => textOf(child.children) === text))
    act(() => target.props.onPress())
}

beforeEach(() => {
    jest.clearAllMocks()
    mockState.selectedProjectIndex = 0
    mockState.smallScreenNavigation = false
    setWikiSelectedSlug('p1', null)
})

describe('WikiView', () => {
    // AT-3121: All projects has a wiki too: each project's newest pages, newest project first.
    describe('in All projects', () => {
        const deliverRecent = (projectId, pages) => act(() => mockWatchers.recent[projectId].onChange(pages))
        const sections = component =>
            component.root
                .findAll(
                    node => typeof node.props.testID === 'string' && /^wiki-all-projects-p\d$/.test(node.props.testID)
                )
                .map(node => node.props.testID.replace('wiki-all-projects-', ''))
        const at = day => Date.UTC(2026, 10, day, 8)

        beforeEach(() => {
            mockState.selectedProjectIndex = -1
            mockWatchers.recent = {}
        })

        it('lists the newest pages of each project that has a wiki, the newest project first', () => {
            const component = mount()
            expect(URLsWiki.push).toHaveBeenCalledWith('ALL_PROJECTS_WIKI')
            expect(mockWatchers.recent.p1.limit).toBe(5)
            expect(component.root.findAllByProps({ testID: 'wiki-loading' })).not.toHaveLength(0)

            deliverRecent('p1', [page('kunden', 'Kunden', { updatedAt: at(10) })])
            deliverRecent('p2', [])
            deliverRecent('p3', [page('roadmap', 'Roadmap', { updatedAt: at(20) }), page('team', 'Team')])

            // p2 has no pages and takes no room; p3 changed last.
            expect(sections(component)).toEqual(['p3', 'p1'])
            expect(component.root.findAllByProps({ testID: 'wiki-loading' })).toHaveLength(0)
        })

        it('opens a page, or the whole wiki, in its project', () => {
            const component = mount()
            deliverRecent('p1', [page('kunden', 'Kunden')])
            deliverRecent('p2', [])
            deliverRecent('p3', [])

            press(component, 'wiki-all-projects-p1-kunden')
            expect(openProjectWiki).toHaveBeenCalledWith('p1', 'kunden')
            press(component, 'wiki-all-projects-open-p1')
            expect(openProjectWiki).toHaveBeenLastCalledWith('p1')
        })

        it('says how many pages there are, and asks the server only when the newest are not all', async () => {
            getKnowledgePagesAmount.mockResolvedValue(23)
            const component = mount()
            const link = projectId =>
                textOf(component.root.findByProps({ testID: `wiki-all-projects-open-${projectId}` }).children)
            act(() => mockWatchers.recent.p1.onChange([page('kunden', 'Kunden'), page('team', 'Team')], 2))
            expect(link('p1')).toBe('All 2 pages')
            expect(getKnowledgePagesAmount).not.toHaveBeenCalled()

            await act(async () => mockWatchers.recent.p3.onChange([page('roadmap', 'Roadmap')], undefined))
            expect(getKnowledgePagesAmount).toHaveBeenCalledWith('p3')
            expect(link('p3')).toBe('All 23 pages')
        })

        it('says so when none of the projects has wiki pages yet', () => {
            const component = mount()
            ;['p1', 'p2', 'p3'].forEach(projectId => deliverRecent(projectId, []))
            expect(component.root.findAllByProps({ testID: 'wiki-all-projects-empty' })).not.toHaveLength(0)
            expect(textOf(component.toJSON())).toContain('No wiki pages in your projects yet')
        })
    })

    it('waits for both the settings and the pages before deciding what to show', () => {
        const component = mount()
        expect(component.root.findAllByProps({ testID: 'wiki-loading' })).not.toHaveLength(0)

        act(() => mockWatchers.knowledgeBase(null))
        expect(component.root.findAllByProps({ testID: 'wiki-loading' })).not.toHaveLength(0)
    })

    it('offers to set the wiki up when the project has none', () => {
        const component = mount()
        deliver({ knowledgeBase: null, pages: [] })

        expect(component.root.findAllByProps({ testID: 'wiki-not-set-up' })).not.toHaveLength(0)
        pressText(component, 'Set up wiki')
        expect(openProjectWikiSettings).toHaveBeenCalledWith('p1')
    })

    it('says the wiki is being built when it is on but has no pages yet', () => {
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: [] })

        expect(component.root.findAllByProps({ testID: 'wiki-building' })).not.toHaveLength(0)
        expect(textOf(component.toJSON())).not.toContain('Set up wiki')
    })

    it.each([
        ['a wide screen', false],
        ['a phone', true],
    ])('shows the index on its own on %s, then a page in its place', (label, phone) => {
        mockState.smallScreenNavigation = phone
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })

        expect(component.root.findAllByProps({ testID: 'wiki-index' })).not.toHaveLength(0)
        expect(component.root.findAllByProps({ testID: 'wiki-page-entscheidungen' })).toHaveLength(0)
        expect(URLsWiki.push).toHaveBeenLastCalledWith('PROJECT_WIKI', null, 'p1')

        press(component, 'wiki-index-kunden')

        expect(component.root.findAllByProps({ testID: 'wiki-index' })).toHaveLength(0)
        expect(component.root.findAllByProps({ testID: 'wiki-page-kunden' })).not.toHaveLength(0)
        expect(URLsWiki.push).toHaveBeenLastCalledWith('PROJECT_WIKI_PAGE', null, 'p1', 'kunden', 'Kunden')

        pressText(component, 'All wiki pages')
        expect(component.root.findAllByProps({ testID: 'wiki-index' })).not.toHaveLength(0)
    })

    it('says for every page when it last changed, in the index and on the page', () => {
        const component = mount()
        deliver({
            knowledgeBase: {
                enabled: true,
                lastRunAt: Date.UTC(2026, 9, 26, 8),
                lastRunStatus: 'failed',
                // The last run that caught up, not the failed attempt after it.
                lastSuccessfulRunAt: Date.UTC(2026, 9, 25, 8),
            },
            pages: [PAGES[0], { ...PAGES[1], updatedAt: Date.UTC(2026, 9, 24, 8) }],
        })

        const updated = slug =>
            textOf(
                component.root
                    .findByProps({ testID: `wiki-index-${slug}` })
                    .findAll(node => node.props.testID === 'flat-row-right')[0].children
            )
        expect(updated('entscheidungen')).toBe('20.10.2026')
        expect(updated('kunden')).toBe('24.10.2026')
        // The line above the index is about the wiki as a whole, and says so.
        expect(textOf(component.root.findByProps({ testID: 'wiki-status' }).children)).toMatch(
            /^Wiki last updated: 25\.10\.2026/
        )

        press(component, 'wiki-index-kunden')
        expect(textOf(component.root.findByProps({ testID: 'wiki-page-updated' }).children)).toMatch(
            /^Last updated: 24\.10\.2026/
        )
    })

    describe('the index, newest first, with a search above it', () => {
        const DATED = [
            page('alt', 'Alte Entscheidungen', { updatedAt: Date.UTC(2026, 9, 1, 8) }),
            page('neu', 'Kunden', { updatedAt: Date.UTC(2026, 9, 25, 8), summary: 'Wer kauft' }),
            page('ohne', 'Archiv', { updatedAt: null }),
            page('mitte', 'Preise', { updatedAt: Date.UTC(2026, 9, 12, 8) }),
        ]
        const listed = component =>
            component.root
                .findByProps({ testID: 'wiki-index' })
                .findAll(node => typeof node.props.testID === 'string' && /^wiki-index-[^u]/.test(node.props.testID))
                .filter(node => node.type === TouchableOpacity)
                .map(node => node.props.testID.replace('wiki-index-', ''))
        const search = (component, text) =>
            act(() => component.root.findByProps({ testID: 'wiki-search-input' }).props.onChangeText(text))

        it('lists the most recently updated page first and a page without a date last', () => {
            const component = mount()
            deliver({ knowledgeBase: { enabled: true }, pages: DATED })

            expect(listed(component)).toEqual(['neu', 'mitte', 'alt', 'ohne'])
        })

        it('puts the search at the very top, above the status line', () => {
            const component = mount()
            deliver({
                knowledgeBase: { enabled: true, leaseOwner: 'run', leaseExpiresAt: Date.now() + 60000 },
                pages: DATED,
            })

            // Document order of the rendered output: the search comes before the status line.
            const rendered = JSON.stringify(component.toJSON())
            expect(rendered.indexOf('"wiki-search"')).toBeGreaterThanOrEqual(0)
            expect(rendered.indexOf('"wiki-search"')).toBeLessThan(rendered.indexOf('"wiki-status"'))
            expect(textOf(component.toJSON())).toContain('The wiki is being updated right now')
        })

        it('filters by title and summary without regard to case, still newest first', () => {
            const component = mount()
            deliver({ knowledgeBase: { enabled: true }, pages: DATED })

            search(component, 'ENTSCHEIDUNGEN')
            expect(listed(component)).toEqual(['alt'])

            search(component, 'wer kauft')
            expect(listed(component)).toEqual(['neu'])

            search(component, 'e')
            expect(listed(component)).toEqual(['neu', 'mitte', 'alt'])
        })

        it('says when nothing matches and clears the search with one press', () => {
            const component = mount()
            deliver({ knowledgeBase: { enabled: true }, pages: DATED })

            search(component, 'gibt es nicht')
            expect(component.root.findAllByProps({ testID: 'wiki-index' })).toHaveLength(0)
            expect(textOf(component.root.findByProps({ testID: 'wiki-search-empty' }).children)).toBe(
                'No wiki page matches your search.'
            )

            press(component, 'wiki-search-clear')
            expect(listed(component)).toEqual(['neu', 'mitte', 'alt', 'ohne'])
            expect(component.root.findAllByProps({ testID: 'wiki-search-clear' })).toHaveLength(0)
        })

        it('hides the search on a page and keeps it when going back to the index', () => {
            const component = mount()
            deliver({ knowledgeBase: { enabled: true }, pages: DATED })

            search(component, 'kunden')
            press(component, 'wiki-index-neu')
            expect(component.root.findAllByProps({ testID: 'wiki-search' })).toHaveLength(0)

            pressText(component, 'All wiki pages')
            expect(component.root.findByProps({ testID: 'wiki-search-input' }).props.value).toBe('kunden')
            expect(listed(component)).toEqual(['neu'])
        })

        it('keeps the order when a page is updated while the index is open', () => {
            const component = mount()
            deliver({ knowledgeBase: { enabled: true }, pages: DATED })

            deliver({
                knowledgeBase: { enabled: true },
                pages: DATED.map(item =>
                    item.slug === 'alt' ? { ...item, updatedAt: Date.UTC(2026, 9, 26, 8) } : item
                ),
            })
            expect(listed(component)).toEqual(['alt', 'neu', 'mitte', 'ohne'])
        })
    })

    it('says above the index that the wiki stands still at its monthly Gold limit', () => {
        const month = new Date(Date.now()).toISOString().slice(0, 7)
        const component = mount()
        deliver({
            knowledgeBase: {
                enabled: true,
                monthlyGold: { month, spent: 506 },
                lastRunStopReason: 'monthly_cap',
                nextRunAt: Date.now() + 24 * 60 * 60 * 1000,
            },
            pages: PAGES,
        })

        expect(textOf(component.root.findByProps({ testID: 'wiki-status' }).children)).toContain(
            'Paused: the monthly Gold limit is reached.'
        )
    })

    it('puts the settings into the strip of the project', () => {
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })

        const [settings] = component.root.findAll(
            node => node.props.accessibilityLabel === 'Wiki settings' && node.props.onPress
        )

        act(() => settings.props.onPress())
        expect(openProjectWikiSettings).toHaveBeenCalledWith('p1')
    })

    it('lists what a page is built from and opens a cited object', () => {
        setWikiSelectedSlug('p1', 'kunden')
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })

        const sources = component.root.findByProps({ testID: 'wiki-page-source-task:t1' })
        expect(textOf(sources.findByType(Text).children)).toBe('Acme gewinnen')

        act(() => sources.props.onPress())
        expect(openWikiSource).toHaveBeenCalledWith('p1', expect.objectContaining({ objectType: 'task', id: 't1' }))
    })

    it('shows the sources the text cites and folds away the ones it no longer cites', () => {
        setWikiSelectedSlug('p1', 'kunden')
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })

        // The page lists a correction its current text does not cite: kept for the privacy
        // withdrawal, but not shown as if it supported the text.
        expect(component.root.findAllByProps({ testID: 'wiki-page-source-task:t1' })).not.toHaveLength(0)
        expect(component.root.findAllByProps({ testID: 'wiki-page-source-correction:k1' })).toHaveLength(0)
        const toggle = component.root.findByProps({ testID: 'wiki-page-other-sources-toggle' })
        expect(textOf(toggle.findByType(Text).children)).toContain('Show 1 more sources')

        press(component, 'wiki-page-other-sources-toggle')
        const folded = component.root.findByProps({ testID: 'wiki-page-other-sources' })
        expect(textOf(folded.children)).toContain('no longer cites them')
        expect(component.root.findByProps({ testID: 'wiki-page-source-correction:k1' }).props.disabled).toBe(true)

        press(component, 'wiki-page-other-sources-toggle')
        expect(component.root.findAllByProps({ testID: 'wiki-page-other-sources' })).toHaveLength(0)
    })

    it('has no fold for a page that cites every source it lists', () => {
        setWikiSelectedSlug('p1', 'kunden')
        const component = mount()
        deliver({
            knowledgeBase: { enabled: true },
            pages: [{ ...PAGES[1], sourceKeys: ['task:t1'] }],
        })

        expect(component.root.findAllByProps({ testID: 'wiki-page-source-task:t1' })).not.toHaveLength(0)
        expect(component.root.findAllByProps({ testID: 'wiki-page-other-sources-toggle' })).toHaveLength(0)
    })

    it('labels the changes of the weekly health check in the history', async () => {
        getKnowledgePageRevisions.mockResolvedValue([
            { id: '000004', revision: 4, mode: 'lint', reason: 'lint: linked the pricing page' },
        ])
        setWikiSelectedSlug('p1', 'entscheidungen')
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })

        await act(async () => {
            pressText(component, 'Show history')
        })

        expect(textOf(component.root.findByProps({ testID: 'wiki-history' }).children)).toContain(
            'Health check: linked the pricing page'
        )
    })

    it('tells people that pages are hidden until they are rebuilt and that a paused wiki stays readable', () => {
        const component = mount()
        deliver({ knowledgeBase: { enabled: false }, pages: PAGES, pendingRebuilds: 2 })

        const status = textOf(component.root.findByProps({ testID: 'wiki-status' }).children)
        expect(status).toContain('2 pages are hidden until they are rebuilt')
        expect(status).toContain('It stays readable but is no longer updated')
    })

    it('loads the history on demand and says when a revision lost its text', async () => {
        getKnowledgePageRevisions.mockResolvedValue([
            { id: '000003', revision: 3, createdAt: Date.UTC(2026, 9, 20, 8), reason: 'Neuer Kunde' },
            { id: '000002', revision: 2, createdAt: Date.UTC(2026, 9, 19, 8), redacted: true },
        ])
        setWikiSelectedSlug('p1', 'entscheidungen')
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })
        expect(getKnowledgePageRevisions).not.toHaveBeenCalled()

        await act(async () => {
            pressText(component, 'Show history')
        })

        expect(getKnowledgePageRevisions).toHaveBeenCalledWith('p1', 'entscheidungen')
        const history = textOf(component.root.findByProps({ testID: 'wiki-history' }).children)
        expect(history).toContain('Neuer Kunde')
        expect(history).toContain('Text removed: a source it used became private or was deleted')
    })
    it('opens the feedback form for the page on display as a popup, not inline (AT-2874)', () => {
        setWikiSelectedSlug('p1', 'entscheidungen')
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })

        const popover = () => component.root.findByProps({ testID: 'wiki-feedback-popover' })
        expect(popover().props.isOpen).toBe(false)
        expect(component.root.findAllByProps({ testID: 'wiki-correction-form' })).toHaveLength(0)

        pressText(component, 'Give feedback')

        expect(popover().props.isOpen).toBe(true)
        expect(textOf(component.root.findByProps({ testID: 'wiki-correction-form' }).children)).toBe(
            'correcting entscheidungen'
        )

        act(() => popover().props.onClickOutside())
        expect(popover().props.isOpen).toBe(false)
        expect(component.root.findAllByProps({ testID: 'wiki-correction-form' })).toHaveLength(0)
    })

    it('offers to undo a correction only while it is the page’s latest revision', async () => {
        getKnowledgePageRevisions.mockResolvedValue([
            {
                id: '000003',
                revision: 3,
                mode: 'correction',
                reason: 'Frau Brandt, nicht Frau Berg.',
                author: { type: 'user', name: 'Karsten', correctionId: 'k1' },
            },
            {
                id: '000002',
                revision: 2,
                mode: 'correction',
                reason: 'Älter.',
                author: { type: 'user', name: 'Ulla', correctionId: 'k0' },
            },
        ])
        undoKnowledgeCorrection.mockResolvedValue({ success: true })
        setWikiSelectedSlug('p1', 'entscheidungen')
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })

        await act(async () => {
            pressText(component, 'Show history')
        })

        expect(textOf(component.root.findByProps({ testID: 'wiki-history' }).children)).toContain(
            'Correction by Karsten: Frau Brandt, nicht Frau Berg.'
        )
        expect(component.root.findAllByProps({ testID: 'wiki-undo-k0' })).toHaveLength(0)
        await act(async () => component.root.findByProps({ testID: 'wiki-undo-k1' }).props.onPress())
        expect(undoKnowledgeCorrection).toHaveBeenCalledWith('p1', 'k1')
    })

    it('says why an undo failed', async () => {
        getKnowledgePageRevisions.mockResolvedValue([
            { id: '000003', revision: 3, mode: 'correction', author: { correctionId: 'k1', name: 'Karsten' } },
        ])
        undoKnowledgeCorrection.mockRejectedValue(new Error('The page changed after this correction.'))
        setWikiSelectedSlug('p1', 'entscheidungen')
        const component = mount()
        deliver({ knowledgeBase: { enabled: true }, pages: PAGES })
        await act(async () => {
            pressText(component, 'Show history')
        })

        await act(async () => component.root.findByProps({ testID: 'wiki-undo-k1' }).props.onPress())

        expect(textOf(component.root.findByProps({ testID: 'wiki-history' }).children)).toContain(
            'The page changed after this correction.'
        )
    })

    describe('what a revision changed', () => {
        const CORRECTION = {
            id: '000003',
            revision: 3,
            title: 'Kunden',
            summary: 'Kunden summary',
            body: 'Acme ist seit März Kunde.\nZweite Zeile.',
            sourceKeys: ['task:t1', 'correction:k1'],
            mode: 'correction',
            reason: 'Acme ist seit März Kunde',
            author: { type: 'user', userId: 'u2', name: 'Maria', correctionId: 'k1' },
            createdAt: Date.UTC(2026, 9, 20, 8),
        }
        const BEFORE = {
            revision: 2,
            title: 'Kunden',
            summary: 'Kunden summary',
            body: 'Acme ist seit Mai Kunde.\nZweite Zeile.',
            sourceKeys: ['task:t1'],
            mode: 'ingest',
        }

        it('opens from the page history, in place of the page, and keeps its own address', async () => {
            getKnowledgePageRevisions.mockResolvedValue([CORRECTION])
            getKnowledgePageChange.mockResolvedValue({ revision: CORRECTION, previous: BEFORE, page: PAGES[1] })
            setWikiSelectedSlug('p1', 'kunden')
            const component = mount()
            deliver({ knowledgeBase: { enabled: true }, pages: PAGES })
            await act(async () => {
                pressText(component, 'Show history')
            })

            await act(async () => press(component, 'wiki-history-changes-3'))

            expect(getWikiSelectedRevision('p1')).toBe(3)
            expect(getKnowledgePageChange).toHaveBeenCalledWith('p1', 'kunden', 3)
            expect(component.root.findAllByProps({ testID: 'wiki-page-kunden' })).toHaveLength(0)
            expect(URLsWiki.push).toHaveBeenLastCalledWith(
                'PROJECT_WIKI_PAGE_CHANGE',
                null,
                'p1',
                'kunden',
                'Kunden',
                3
            )
            expect(textOf(component.root.findByProps({ testID: 'wiki-change-description' }).children)).toBe(
                'Maria corrected the page “Kunden”'
            )
            const body = component.root.findByProps({ testID: 'wiki-diff-body' })
            expect(body.findAllByProps({ testID: 'wiki-diff-removed' })).toHaveLength(1)
            expect(textOf(body.findAllByProps({ testID: 'wiki-diff-added' })[0].children)).toContain('März')
            expect(textOf(component.root.findByProps({ testID: 'wiki-change-sources' }).children)).toContain(
                'Correction'
            )

            press(component, 'wiki-change-back')
            expect(getWikiSelectedRevision('p1')).toBeNull()
            expect(component.root.findAllByProps({ testID: 'wiki-page-kunden' })).not.toHaveLength(0)
        })

        it('shows a change of a page nobody can open any more, even with no page left to show', async () => {
            getKnowledgePageChange.mockResolvedValue({
                revision: { id: '000004', revision: 4, archived: true, mode: 'ingest', createdAt: 1 },
                previous: { ...BEFORE, title: 'Alt' },
                page: { slug: 'alt', title: 'Alt', revision: 4, archived: true, needsRebuild: false },
            })
            setWikiSelectedSlug('p1', 'alt', 4)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: [] }))

            expect(component.root.findAllByProps({ testID: 'wiki-building' })).toHaveLength(0)
            expect(textOf(component.root.findByProps({ testID: 'wiki-change-description' }).children)).toBe(
                'The wiki archived the page “Alt”'
            )
            expect(component.root.findAllByProps({ testID: 'wiki-change-open-page' })).toHaveLength(0)
            expect(textOf(component.root.findByProps({ testID: 'wiki-change-back' }).children)).toBe('All wiki pages')
            const body = component.root.findByProps({ testID: 'wiki-diff-body' })
            expect(body.findAllByProps({ testID: 'wiki-diff-removed' })).toHaveLength(2)
        })

        it('shows no text at all for a revision the wiki removed it from', async () => {
            getKnowledgePageChange.mockResolvedValue({
                revision: { id: '000003', revision: 3, redacted: true, mode: 'ingest', createdAt: 1 },
                previous: BEFORE,
                page: PAGES[1],
            })
            setWikiSelectedSlug('p1', 'kunden', 3)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: PAGES }))

            expect(component.root.findAllByProps({ testID: 'wiki-change-redacted' })).not.toHaveLength(0)
            expect(component.root.findAllByProps({ testID: 'wiki-diff-body' })).toHaveLength(0)
            expect(textOf(component.toJSON())).not.toContain('seit Mai')
        })

        it('steps to the older and the newer change of the same page', async () => {
            getKnowledgePageChange.mockResolvedValue({
                revision: CORRECTION,
                previous: BEFORE,
                page: { ...PAGES[1], revision: 5 },
            })
            setWikiSelectedSlug('p1', 'kunden', 3)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: PAGES }))

            await act(async () => press(component, 'wiki-change-newer'))
            expect(getWikiSelectedRevision('p1')).toBe(4)
            await act(async () => press(component, 'wiki-change-older'))
            expect(getWikiSelectedRevision('p1')).toBe(3)
        })
    })

    describe('what a page changed lately (AT-2878)', () => {
        const DAY = 24 * 60 * 60 * 1000
        const now = Date.now()
        // Revisions 1..5 of "Kunden", revision 5 two days old, each one 2 days older than the next.
        const REVISIONS = [5, 4, 3, 2, 1].map(number => ({
            id: `00000${number}`,
            revision: number,
            title: 'Kunden',
            summary: 'Kunden summary',
            body: `Acme ist Kunde.\nStand ${number}.`,
            sourceKeys: ['task:t1'],
            mode: number === 4 ? 'correction' : 'ingest',
            created: number === 1,
            reason: number === 4 ? 'Stand korrigiert' : '',
            author: number === 4 ? { type: 'user', userId: 'u2', name: 'Maria' } : { type: 'wiki' },
            createdAt: now - (12 - 2 * number) * DAY,
        }))
        const PAGE_NOW = { ...PAGES[1], revision: 5 }
        const rangeResult = (since, extra = {}) => ({
            page: PAGE_NOW,
            latest: REVISIONS[0],
            base: since > 0 ? REVISIONS.find(item => item.revision === since) : null,
            revisions: REVISIONS,
            ...extra,
        })

        beforeEach(() => {
            getKnowledgePageRange.mockImplementation((projectId, slug, since) => Promise.resolve(rangeResult(since)))
        })

        it('opens from the top of the page on its last change, in place of the page, with its own address', async () => {
            setWikiSelectedSlug('p1', 'kunden')
            const component = mount()
            deliver({ knowledgeBase: { enabled: true }, pages: [PAGES[0], PAGE_NOW] })

            // The entry point sits in the line under the title, next to "Give feedback".
            await act(async () => pressText(component, 'Show changes'))

            expect(getWikiSelectedSince('p1')).toBe(4)
            expect(getKnowledgePageRange).toHaveBeenCalledWith('p1', 'kunden', 4)
            expect(component.root.findAllByProps({ testID: 'wiki-page-kunden' })).toHaveLength(0)
            expect(URLsWiki.push).toHaveBeenLastCalledWith(
                'PROJECT_WIKI_PAGE_CHANGES_SINCE',
                null,
                'p1',
                'kunden',
                'Kunden',
                4
            )
            expect(textOf(component.root.findByProps({ testID: 'wiki-range-heading' }).children)).toMatch(
                /^Changes since revision 4 \(/
            )
            const body = component.root.findByProps({ testID: 'wiki-diff-body' })
            expect(textOf(body.findAllByProps({ testID: 'wiki-diff-removed' })[0].children)).toContain('Stand 4')
            expect(textOf(body.findAllByProps({ testID: 'wiki-diff-added' })[0].children)).toContain('Stand 5')
            const listed = component.root.findByProps({ testID: 'wiki-range-revisions' })
            expect(textOf(listed.children)).toContain('Changes in this range (1)')
            expect(listed.findAllByProps({ testID: 'wiki-range-revision-5' })).not.toHaveLength(0)
            expect(component.root.findByProps({ testID: 'wiki-range-lastChange' }).props.accessibilityState).toEqual({
                selected: true,
            })

            press(component, 'wiki-range-back')
            expect(getWikiSelectedSince('p1')).toBeNull()
            expect(component.root.findAllByProps({ testID: 'wiki-page-kunden' })).not.toHaveLength(0)
        })

        it('widens the range with a button and says who made each change in it', async () => {
            setWikiSelectedRange('p1', 'kunden', 4)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: [PAGES[0], PAGE_NOW] }))

            await act(async () => press(component, 'wiki-range-last3Changes'))

            expect(getWikiSelectedSince('p1')).toBe(2)
            expect(getKnowledgePageRange).toHaveBeenLastCalledWith('p1', 'kunden', 2)
            const body = component.root.findByProps({ testID: 'wiki-diff-body' })
            expect(textOf(body.findAllByProps({ testID: 'wiki-diff-removed' })[0].children)).toContain('Stand 2')
            const listed = component.root.findByProps({ testID: 'wiki-range-revisions' })
            expect(textOf(listed.children)).toContain('Changes in this range (3)')
            expect(textOf(listed.findByProps({ testID: 'wiki-range-revision-4' }).children)).toContain(
                'Maria corrected the page “Kunden”'
            )
            expect(textOf(listed.findByProps({ testID: 'wiki-range-revision-4' }).children)).toContain(
                'Stand korrigiert'
            )
        })

        it('starts the range at any change in it, and opens a single change on its own', async () => {
            setWikiSelectedRange('p1', 'kunden', 1)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: [PAGES[0], PAGE_NOW] }))

            // The oldest change of the range already is its start.
            expect(component.root.findAllByProps({ testID: 'wiki-range-from-2' })).toHaveLength(0)
            await act(async () => press(component, 'wiki-range-from-4'))
            expect(getWikiSelectedSince('p1')).toBe(3)

            getKnowledgePageChange.mockResolvedValue({ revision: REVISIONS[0], previous: REVISIONS[1], page: PAGE_NOW })
            await act(async () => press(component, 'wiki-range-open-5'))
            expect(getWikiSelectedRevision('p1')).toBe(5)
            expect(getWikiSelectedSince('p1')).toBeNull()
            expect(component.root.findAllByProps({ testID: 'wiki-change-kunden-5' })).not.toHaveLength(0)
        })

        it('looks up where a period starts when it reaches past the loaded revisions', async () => {
            const recent = REVISIONS.slice(0, 3) // revisions 5, 4, 3: all inside the last 30 days
            getKnowledgePageRange.mockImplementation((projectId, slug, since) =>
                Promise.resolve(rangeResult(since, { revisions: recent }))
            )
            getKnowledgeRevisionNumberBefore.mockResolvedValue(1)
            setWikiSelectedRange('p1', 'kunden', 4)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: [PAGES[0], PAGE_NOW] }))

            await act(async () => press(component, 'wiki-range-last30Days'))

            expect(getKnowledgeRevisionNumberBefore).toHaveBeenCalledWith('p1', 'kunden', expect.any(Number))
            expect(getWikiSelectedSince('p1')).toBe(1)
            expect(textOf(component.root.findByProps({ testID: 'wiki-range-not-listed' }).children)).toContain(
                '1 older changes'
            )
        })

        it('never shows text the wiki removed from the revision the range starts at', async () => {
            getKnowledgePageRange.mockResolvedValue(
                rangeResult(2, { base: { id: '000002', revision: 2, redacted: true, createdAt: 1 } })
            )
            setWikiSelectedRange('p1', 'kunden', 2)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: [PAGES[0], PAGE_NOW] }))

            expect(textOf(component.root.findByProps({ testID: 'wiki-change-base-unavailable' }).children)).toContain(
                'The text of revision 2 is no longer available'
            )
            expect(component.root.findAllByProps({ testID: 'wiki-diff-body' })).toHaveLength(0)
            expect(textOf(component.toJSON())).not.toContain('Stand 2')
        })

        it('shows no range for a page people cannot read right now', async () => {
            getKnowledgePageRange.mockResolvedValue(
                rangeResult(4, { page: { ...PAGE_NOW, title: '', body: '', needsRebuild: true } })
            )
            setWikiSelectedRange('p1', 'kunden', 4)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: [PAGES[0]] }))

            expect(component.root.findAllByProps({ testID: 'wiki-range-unavailable' })).not.toHaveLength(0)
            expect(component.root.findAllByProps({ testID: 'wiki-diff-body' })).toHaveLength(0)
            expect(textOf(component.root.findByProps({ testID: 'wiki-range-back' }).children)).toBe('All wiki pages')
        })

        it('says when the changes could not be loaded', async () => {
            getKnowledgePageRange.mockRejectedValue(new Error('offline'))
            setWikiSelectedRange('p1', 'kunden', 4)
            const component = mount()
            await act(async () => deliver({ knowledgeBase: { enabled: true }, pages: [PAGES[0], PAGE_NOW] }))

            expect(textOf(component.root.findByProps({ testID: 'wiki-range-unavailable' }).children)).toContain(
                'Could not load the changes.'
            )
        })
    })
})

// AT-3126: the news page is external content written by the screening.
describe('the external news page', () => {
    const newsPage = page('external-news', 'Was ist los? – Externes Umfeld', { body: '### [hoch] Preissenkung' })

    it('says it is external, when it was last checked, and lets a member mark an entry not relevant', async () => {
        const component = mount()
        deliver({
            knowledgeBase: { enabled: true, newsScreeningState: { lastRunAt: Date.UTC(2026, 10, 23, 2) } },
            pages: [...PAGES, newsPage],
        })
        act(() => setWikiSelectedSlug('p1', 'external-news'))

        const notice = textOf(component.root.findByProps({ testID: 'wiki-news-notice' }))
        expect(notice).toContain('External content from public sources')
        expect(notice).toContain('Last checked: 23.11.2026')
        // Feedback on the news page is "Not relevant" per entry, not a correction.
        expect(textOf(component.toJSON())).not.toContain('Give feedback')

        act(() =>
            mockWatchers.news([
                { id: 'n1', title: 'Preissenkung', status: 'active', publishedAt: Date.now() - 1000 },
                { id: 'old', title: 'Uralt', status: 'active', publishedAt: Date.now() - 40 * 24 * 60 * 60 * 1000 },
            ])
        )
        const panel = textOf(component.root.findByProps({ testID: 'wiki-news-panel' }))
        expect(panel).toContain('Preissenkung')
        expect(panel).not.toContain('Uralt')
        await act(async () => pressText(component, 'Not relevant'))
        expect(dismissKnowledgeNewsItem).toHaveBeenCalledWith('p1', 'n1')
    })

    it('says the screening is paused', () => {
        const component = mount()
        deliver({
            knowledgeBase: {
                enabled: true,
                newsScreening: { enabled: false, disabledAt: Date.UTC(2026, 10, 20, 9) },
                newsScreeningState: { lastRunAt: Date.UTC(2026, 10, 20, 2) },
            },
            pages: [newsPage],
        })
        act(() => setWikiSelectedSlug('p1', 'external-news'))
        expect(textOf(component.root.findByProps({ testID: 'wiki-news-notice' }))).toContain('Paused since 20.11.2026')
    })
})
