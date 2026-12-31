import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { ScrollView, StyleSheet, Text, TouchableOpacity } from 'react-native'

let mockState

jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
    useDispatch: () => jest.fn(),
}))

jest.mock('../../../redux/store', () => ({ getState: () => mockState }))
jest.mock('../../../redux/actions', () => ({
    hideFloatPopup: jest.fn(),
    hideWebSideBar: jest.fn(),
    setSelectedSidebarTab: jest.fn(),
    storeCurrentUser: jest.fn(),
}))
jest.mock('../../../utils/HelperFunctions', () => ({ dismissAllPopups: jest.fn() }))
// ProjectHelper drags the whole settings tree (and @hello-pangea/dnd) in; this suite is about layout.
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { checkIfProjectIsGuide: () => false },
    checkIfSelectedAllProjects: index => index === -1,
    checkIfSelectedProject: index => index >= 0,
}))
jest.mock('../../AllSections/allSectionHelper', () => ({ allGoals: {} }))
// The section picker's popover measures the DOM; here it only has to show what it would open.
jest.mock('../../UIComponents/ModalShell/AppPopover', () => ({ __esModule: true, default: ({ children }) => children }))

import MainSectionTabsHeader, {
    COMPACT_TABS_BREAKPOINT,
    SECTION_NAV_OUTLINE_WIDTH,
    TIGHT_TABS_BREAKPOINT,
} from './MainSectionTabsHeader'
import { colors } from '../../styles/global'
import { setLanguage } from '../../../i18n/TranslationService'
import SectionInlineGroup from './SectionInlineGroup'
import Icon from '../../Icon'
import { ToggleVariantContext } from '../../UIControls/MultiToggleSwitch/toggleVariant'
import { SECTION_ICONS } from '../../../utils/sectionIcons'

const buildState = () => ({
    selectedSidebarTab: 'Tasks',
    selectedProjectIndex: -1,
    loggedUserProjects: [],
    loggedUser: { realProjectIds: [], isAnonymous: false, sidebarNavigationMode: 'sharedLinkSimple' },
})

const setViewportWidth = width => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
}

const renderHeader = () => {
    let tree
    act(() => {
        tree = renderer.create(<MainSectionTabsHeader />)
    })
    return tree
}

const tabLabels = tree => tree.root.findAllByType(Text).map(text => text.props.children)

const flatten = style => StyleSheet.flatten(style)

/**
 * The five section labels do not fit on one line in German or Spanish on a phone: at 16px with
 * 10px padding a side they need ~372px, and a 390px viewport leaves the card ~336px. The mobile
 * layout was a horizontal ScrollView, so "Chats" was simply cut off with nothing indicating that
 * the row could scroll. Below COMPACT_TABS_BREAKPOINT the row is now fixed, tighter and smaller,
 * and below TIGHT_TABS_BREAKPOINT ("Artefakte" took the Chats slot) smaller again.
 */
describe('MainSectionTabsHeader compact mobile tabs', () => {
    const originalInnerWidth = window.innerWidth

    beforeEach(() => {
        mockState = buildState()
    })

    afterEach(() => {
        setViewportWidth(originalInnerWidth)
        setLanguage('en')
    })

    // Whether the labels actually fit is measured in real Chromium by browser-tests/section-tabs;
    // jsdom has no text metrics, so this pins the styles that measurement was taken with.
    it.each([
        [320, 13, 0],
        [340, 13, 0],
        [TIGHT_TABS_BREAKPOINT - 1, 13, 0],
        [TIGHT_TABS_BREAKPOINT, 15, 1],
        [390, 15, 1],
        [419, 15, 1],
    ])('renders a fixed single row at %ipx with %ipx labels and %ipx tab padding', (width, fontSize, padding) => {
        setViewportWidth(width)
        setLanguage('de')
        const tree = renderHeader()

        expect(tree.root.findAllByType(ScrollView)).toHaveLength(0)
        expect(tabLabels(tree)).toEqual(['Aufgaben', 'Ziele', 'Notizen', 'Kontakte', 'Artefakte'])

        const buttons = tree.root.findAllByType(TouchableOpacity)
        expect(buttons).toHaveLength(5)
        buttons.forEach(button => {
            const buttonStyle = flatten(button.props.style)
            expect(buttonStyle.paddingHorizontal).toBe(padding)
            expect(buttonStyle.flexShrink).toBe(1)
            const text = button.findByType(Text)
            expect(text.props.numberOfLines).toBe(1)
            expect(flatten(text.props.style).fontSize).toBe(fontSize)
        })
    })

    it.each([COMPACT_TABS_BREAKPOINT, 817])('keeps the 16px centred scroller at %ipx', width => {
        setViewportWidth(width)
        setLanguage('de')
        const tree = renderHeader()

        expect(tree.root.findAllByType(ScrollView)).toHaveLength(1)
        const button = tree.root.findAllByType(TouchableOpacity)[0]
        expect(flatten(button.props.style).paddingHorizontal).toBe(10)
        expect(flatten(button.findByType(Text).props.style).fontSize).toBe(16)
    })

    it('switches to the compact row when the viewport shrinks past the breakpoint', () => {
        setViewportWidth(600)
        const tree = renderHeader()
        expect(tree.root.findAllByType(ScrollView)).toHaveLength(1)

        act(() => {
            setViewportWidth(390)
            window.dispatchEvent(new Event('resize'))
        })

        expect(tree.root.findAllByType(ScrollView)).toHaveLength(0)
        expect(flatten(tree.root.findAllByType(Text)[0].props.style).fontSize).toBe(15)

        act(() => {
            setViewportWidth(320)
            window.dispatchEvent(new Event('resize'))
        })

        expect(flatten(tree.root.findAllByType(Text)[0].props.style).fontSize).toBe(13)

        act(() => {
            setViewportWidth(COMPACT_TABS_BREAKPOINT)
            window.dispatchEvent(new Event('resize'))
        })

        expect(tree.root.findAllByType(ScrollView)).toHaveLength(1)
        expect(flatten(tree.root.findAllByType(Text)[0].props.style).fontSize).toBe(16)
    })

    it('adapts to the workspace width when it is narrower than the browser window', () => {
        setViewportWidth(1440)
        mockState.screenDimensions = { width: 680 }
        const tree = renderHeader()
        expect(tree.root.findAllByType(ScrollView)).toHaveLength(1)

        mockState.screenDimensions = { width: 390 }
        act(() => tree.update(<MainSectionTabsHeader />))
        expect(tree.root.findAllByType(ScrollView)).toHaveLength(0)
        expect(flatten(tree.root.findAllByType(Text)[0].props.style).fontSize).toBe(15)
        act(() => tree.unmount())
    })
})

/**
 * AT-3121: with the "Anna on top" sidebar (stored as 'sectionsTop') the card above the lists carries
 * the section switch and its toggle (Open / Workflow / Done and so on).
 * AT-3219: the switch is an inline row of the sections (SectionInlineGroup, measured in its own suite
 * and in browser-tests/at3219) instead of the section's name opening the whole picker.
 */
describe('MainSectionTabsHeader with Anna on top of the sidebar', () => {
    const originalInnerWidth = window.innerWidth
    const group = tree => tree.root.findByType(SectionInlineGroup)
    const groupRow = tree => tree.root.findAllByProps({ testID: 'section-group-row' })[0]

    beforeEach(() => {
        mockState = {
            ...buildState(),
            selectedSidebarTab: 'ROOT_NOTES',
            loggedUser: { realProjectIds: [], isAnonymous: false, sidebarNavigationMode: 'sectionsTop' },
        }
    })

    afterEach(() => {
        setViewportWidth(originalInnerWidth)
        setLanguage('en')
    })

    it.each([1440, 600, 390])('shows the inline section group and no tabs or name at %ipx', width => {
        setViewportWidth(width)
        const tree = renderHeader()

        expect(tree.root.findAllByType(ScrollView)).toHaveLength(0)
        expect(tree.root.findAllByProps({ testID: 'section-title' })).toHaveLength(0)
        expect(group(tree).props).toMatchObject({ selectedValue: 'ROOT_NOTES', disabled: false })
    })

    it('offers every section in the picker order, each with its sidebar icon', () => {
        const tree = renderHeader()
        expect(group(tree).props.options).toEqual([
            { value: 'ROOT_TASKS', text: 'Tasks', icon: 'check-square' },
            { value: 'ROOT_GOALS', text: 'Goals', icon: 'target' },
            { value: 'ROOT_NOTES', text: 'Notes', icon: 'file-text' },
            { value: 'ROOT_CONTACTS', text: 'Contacts', icon: 'users' },
            { value: 'ROOT_CHATS', text: 'Chats', icon: 'comments-thread' },
            { value: 'ROOT_ARTIFACTS', text: 'Artifacts', icon: 'package' },
            { value: 'ROOT_WIKI', text: 'Wiki', icon: 'book-open' },
        ])
        group(tree).props.options.forEach(option => expect(SECTION_ICONS[option.value]).toBe(option.icon))
    })

    // index.html forces `flex-basis: auto`, so the group's width must come from width 0 + flexGrow,
    // not from its content: it is measured to decide what fits.
    it('gives the group the row the toggle leaves on desktop', () => {
        setViewportWidth(1440)
        let tree
        act(() => {
            tree = renderer.create(
                <MainSectionTabsHeader showSectionToggle={true} renderSectionToggle={() => <Text>toggle</Text>} />
            )
        })

        expect(flatten(groupRow(tree).props.style)).toMatchObject({ width: 0, flexGrow: 1, minWidth: 0 })
        expect(group(tree).props.compact).toBe(false)
        expect(tabLabels(tree)).toEqual(expect.arrayContaining(['toggle']))
    })

    it.each([600, 390, 320])('gives the group its own full-width row above the toggle at %ipx', width => {
        setViewportWidth(width)
        let tree
        act(() => {
            tree = renderer.create(
                <MainSectionTabsHeader showSectionToggle={true} renderSectionToggle={() => <Text>toggle</Text>} />
            )
        })

        expect(flatten(groupRow(tree).props.style)).toMatchObject({ width: '100%' })
        expect(group(tree).props.compact).toBe(true)
        expect(tabLabels(tree)).toEqual(expect.arrayContaining(['toggle']))
    })

    it('switches the section when an inline option is picked', () => {
        const { setSelectedSidebarTab } = require('../../../redux/actions')
        setSelectedSidebarTab.mockClear()
        const tree = renderHeader()

        act(() => group(tree).props.onSelect('ROOT_GOALS'))
        expect(setSelectedSidebarTab).toHaveBeenCalledWith('ROOT_GOALS')

        setSelectedSidebarTab.mockClear()
        act(() => group(tree).props.onSelect('ROOT_NOTES'))
        expect(setSelectedSidebarTab).not.toHaveBeenCalled()
    })

    it('disables the group for an anonymous viewer', () => {
        mockState = { ...mockState, loggedUser: { ...mockState.loggedUser, isAnonymous: true } }
        const tree = renderHeader()
        expect(group(tree).props.disabled).toBe(true)
    })

    it('matches the selected section pill color to All Projects grey or the active project color', () => {
        const { colors } = require('../../styles/global')
        const { PROJECT_COLOR_RED, PROJECT_COLOR_SYSTEM } = require('../../../Themes/Modern/ProjectColors')

        // All Projects -> Grey200 matching AllProjectsLine.
        const allProjectsTree = renderHeader()
        expect(group(allProjectsTree).props.selectedBackgroundColor).toBe(colors.Grey200)

        // Specific project -> its PROJECT_ITEM_ACTIVE tint matching ProjectHeader.
        mockState = {
            ...mockState,
            selectedProjectIndex: 0,
            loggedUserProjects: [{ id: 'p1', color: PROJECT_COLOR_RED }],
            loggedUser: { ...mockState.loggedUser, realProjectIds: ['p1'] },
        }
        const projectTree = renderHeader()
        expect(group(projectTree).props.selectedBackgroundColor).toBe(
            PROJECT_COLOR_SYSTEM[PROJECT_COLOR_RED].PROJECT_ITEM_ACTIVE
        )
    })

    // AT-3312: the card's outline is drawn in the selected option's fill, the very same value, and follows
    // a project switch. Wider than the old 1px, with the padding giving the extra width back so the card
    // keeps its size (measured in Chromium by browser-tests/at3312).
    it.each([1440, 820])(
        'outlines the card in the selected option fill for All Projects and each project at %ipx',
        width => {
            const {
                PROJECT_COLOR_SYSTEM,
                PROJECT_COLOR_RED,
                PROJECT_COLOR_YELLOW,
            } = require('../../../Themes/Modern/ProjectColors')
            setViewportWidth(width)
            const card = tree => tree.root.findAllByProps({ testID: 'section-nav-card' })[0]
            const projects = [
                { id: 'p1', color: PROJECT_COLOR_YELLOW },
                { id: 'p2', color: PROJECT_COLOR_RED },
            ]
            mockState = {
                ...mockState,
                loggedUserProjects: projects,
                loggedUser: { ...mockState.loggedUser, realProjectIds: ['p1', 'p2'] },
            }

            const tree = renderHeader()
            const seen = []
            ;[-1, 0, 1, -1].forEach(index => {
                mockState = { ...mockState, selectedProjectIndex: index }
                act(() => tree.update(<MainSectionTabsHeader />))
                const style = flatten(card(tree).props.style)
                const fill = group(tree).props.selectedBackgroundColor
                expect(style.borderColor).toBe(fill)
                expect(style.borderWidth).toBe(SECTION_NAV_OUTLINE_WIDTH)
                // Border + padding stays what the 1px card had (1+14 / 1+10).
                expect(style.borderWidth + style.paddingHorizontal).toBe(15)
                expect(style.borderWidth + style.paddingVertical).toBe(11)
                seen.push(fill)
            })
            expect(seen).toEqual([
                colors.Grey200,
                PROJECT_COLOR_SYSTEM[PROJECT_COLOR_YELLOW].PROJECT_ITEM_ACTIVE,
                PROJECT_COLOR_SYSTEM[PROJECT_COLOR_RED].PROJECT_ITEM_ACTIVE,
                colors.Grey200,
            ])
        }
    )

    // AT-3447: the phone has icon tabs without a card; the filter is a line of text below them.
    it('draws no card on a phone and marks the selected tab in blue, or in the project color', () => {
        const { PROJECT_COLOR_SYSTEM, PROJECT_COLOR_RED } = require('../../../Themes/Modern/ProjectColors')
        setViewportWidth(390)
        mockState = {
            ...mockState,
            loggedUserProjects: [{ id: 'p1', color: PROJECT_COLOR_RED }],
            loggedUser: { ...mockState.loggedUser, realProjectIds: ['p1'] },
        }
        const tree = renderHeader()
        expect(tree.root.findAllByProps({ testID: 'section-nav-card' })).toHaveLength(0)
        expect(group(tree).props).toMatchObject({
            selectedColor: colors.Primary100,
            selectedBackgroundColor: colors.UtilityBlue100,
        })

        mockState = { ...mockState, selectedProjectIndex: 0 }
        act(() => tree.update(<MainSectionTabsHeader />))
        expect(group(tree).props).toMatchObject({
            selectedColor: colors.Text01,
            selectedBackgroundColor: PROJECT_COLOR_SYSTEM[PROJECT_COLOR_RED].PROJECT_ITEM_ACTIVE,
        })
    })

    it('puts Artifacts before Chats on a phone and leaves the open count to the filter', () => {
        setViewportWidth(390)
        mockState = {
            ...mockState,
            loggedUserProjects: [{ id: 'p1' }],
            loggedUser: { ...mockState.loggedUser, uid: 'u1', realProjectIds: ['p1'] },
            sidebarNumbers: { p1: { u1: 12 } },
        }
        const options = group(renderHeader()).props.options
        expect(options.map(option => option.value)).toEqual([
            'ROOT_TASKS',
            'ROOT_GOALS',
            'ROOT_NOTES',
            'ROOT_CONTACTS',
            'ROOT_ARTIFACTS',
            'ROOT_CHATS',
            'ROOT_WIKI',
        ])
        expect(options.some(option => option.count)).toBe(false)
    })

    it.each([
        [390, 'text'],
        [1440, 'pill'],
    ])('tells the section toggle how to draw itself at %ipx', (width, variant) => {
        setViewportWidth(width)
        const Toggle = () => <Text>{React.useContext(ToggleVariantContext)}</Text>
        let tree
        act(() => {
            tree = renderer.create(
                <MainSectionTabsHeader showSectionToggle={true} renderSectionToggle={() => <Toggle />} />
            )
        })
        expect(tabLabels(tree)).toContain(variant)
    })

    it('passes the open-task count and badge colors to the Tasks section option for All Projects and active projects', () => {
        const { colors } = require('../../styles/global')
        const {
            PROJECT_COLOR_RED,
            PROJECT_COLOR_YELLOW,
            PROJECT_COLOR_SYSTEM,
        } = require('../../../Themes/Modern/ProjectColors')

        mockState = {
            ...mockState,
            selectedProjectIndex: -1,
            loggedUser: { ...mockState.loggedUser, uid: 'u1', archivedProjectIds: [], templateProjectIds: [] },
            sidebarNumbers: { p1: { u1: 12 }, p2: { u1: 7 } },
        }
        const allTree = renderHeader()
        expect(group(allTree).props.options[0].count).toBe(19)
        expect(group(allTree).props.countBadgeBackgroundColor).toBe(colors.Primary100)
        expect(group(allTree).props.countBadgeTextColor).toBe('#ffffff')

        // Rich project color -> white text on project marker circle.
        mockState = {
            ...mockState,
            selectedProjectIndex: 0,
            loggedUserProjects: [{ id: 'p1', color: PROJECT_COLOR_RED }],
            loggedUser: { ...mockState.loggedUser, realProjectIds: ['p1'] },
        }
        const redTree = renderHeader()
        expect(group(redTree).props.options[0].count).toBe(12)
        expect(group(redTree).props.countBadgeBackgroundColor).toBe(PROJECT_COLOR_SYSTEM[PROJECT_COLOR_RED].MARKER)
        expect(group(redTree).props.countBadgeTextColor).toBe('#ffffff')

        // Bright light project color (yellow) -> dark MARKER_TEXT for contrast.
        mockState = {
            ...mockState,
            loggedUserProjects: [{ id: 'p1', color: PROJECT_COLOR_YELLOW }],
        }
        const yellowTree = renderHeader()
        expect(group(yellowTree).props.countBadgeBackgroundColor).toBe(
            PROJECT_COLOR_SYSTEM[PROJECT_COLOR_YELLOW].MARKER
        )
        expect(group(yellowTree).props.countBadgeTextColor).toBe(PROJECT_COLOR_SYSTEM[PROJECT_COLOR_YELLOW].MARKER_TEXT)
    })

    it('keeps the plain tabs, without icons or the group, in the other sidebar modes', () => {
        mockState = { ...mockState, loggedUser: { ...mockState.loggedUser, sidebarNavigationMode: 'sharedLinkSimple' } }
        setViewportWidth(1440)
        const tree = renderHeader()

        expect(tree.root.findAllByType(Icon)).toHaveLength(0)
        expect(tree.root.findAllByType(SectionInlineGroup)).toHaveLength(0)
    })
})
