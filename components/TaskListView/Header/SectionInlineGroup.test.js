import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { StyleSheet, Text } from 'react-native'

// The popover measures the DOM; here it shows its trigger and, while open, its content.
jest.mock('../../UIComponents/ModalShell/AppPopover', () => ({
    __esModule: true,
    default: ({ children, content, isOpen }) => (
        <>
            {children}
            {isOpen ? content : null}
        </>
    ),
}))
// The picker itself is ChangeObjectListModal's business; this suite checks what it is asked to list.
jest.mock('../../UIComponents/FloatModals/ChangeObjectListModal', () => ({
    __esModule: true,
    default: () => null,
}))

import SectionInlineGroup, { computeInlineCount } from './SectionInlineGroup'
import ChangeObjectListModal from '../../UIComponents/FloatModals/ChangeObjectListModal'
import { setLanguage } from '../../../i18n/TranslationService'
import { colors } from '../../styles/global'

const OPTIONS = [
    { value: 'ROOT_TASKS', text: 'Tasks', icon: 'check-square' },
    { value: 'ROOT_GOALS', text: 'Goals', icon: 'target' },
    { value: 'ROOT_NOTES', text: 'Notes', icon: 'file-text' },
    { value: 'ROOT_CONTACTS', text: 'Contacts', icon: 'users' },
    { value: 'ROOT_CHATS', text: 'Chats', icon: 'comments-thread' },
    { value: 'ROOT_ARTIFACTS', text: 'Artifacts', icon: 'package' },
    { value: 'ROOT_WIKI', text: 'Wiki', icon: 'book-open' },
]

// 100px per option, 70px for "More", 110px for More showing the selected option's name.
const OPTION_WIDTH = 100
const MORE_WIDTH = 70
const MORE_ACTIVE_WIDTH = 110

const layout = width => ({ nativeEvent: { layout: { width, height: 36, x: 0, y: 0 } } })

const measure = (tree, rowWidth) => {
    act(() => {
        OPTIONS.forEach(option => {
            const node = tree.root.findAllByProps({ testID: `section-measure-${option.value}` })[0]
            if (node) node.props.onLayout(layout(OPTION_WIDTH))
        })
        tree.root.findAllByProps({ testID: 'section-measure-more' })[0].props.onLayout(layout(MORE_WIDTH))
        const active = tree.root.findAllByProps({ testID: 'section-measure-more-active' })[0]
        if (active) active.props.onLayout(layout(MORE_ACTIVE_WIDTH))
        tree.root.findAllByProps({ testID: 'section-inline-group' })[0].props.onLayout(layout(rowWidth))
    })
}

const render = (props = {}) => {
    let tree
    act(() => {
        tree = renderer.create(
            <SectionInlineGroup options={OPTIONS} selectedValue="ROOT_TASKS" onSelect={jest.fn()} {...props} />
        )
    })
    return tree
}

const inlineValues = tree =>
    OPTIONS.map(option => option.value).filter(
        value => tree.root.findAll(node => node.props.testID === `section-option-${value}` && node.props.onPress).length
    )

const more = tree => tree.root.findAll(node => node.props.testID === 'section-more' && node.props.onPress)[0]
// The label is the one-line Text; the icons draw their glyphs in Text too.
const textOf = node => node.findAll(child => child.type === Text && child.props.numberOfLines === 1)[0].props.children

describe('computeInlineCount', () => {
    const itemWidths = OPTIONS.map(() => OPTION_WIDTH)
    const base = { itemWidths, moreWidth: MORE_WIDTH, moreActiveWidth: MORE_ACTIVE_WIDTH }

    it('shows every option and no More when they all fit', () => {
        expect(computeInlineCount({ ...base, availableWidth: 700, selectedIndex: 0 })).toBe(7)
        // Half a pixel of rounding does not push the last option out.
        expect(computeInlineCount({ ...base, availableWidth: 699.6, selectedIndex: 0 })).toBe(7)
    })

    it('reserves room for More as soon as one option overflows', () => {
        // 699px: six options (600) + More (70) fit, seven do not.
        expect(computeInlineCount({ ...base, availableWidth: 699, selectedIndex: 0 })).toBe(6)
        // 669px: six options + More would need 670, so five.
        expect(computeInlineCount({ ...base, availableWidth: 669, selectedIndex: 0 })).toBe(5)
    })

    it('reserves the wider More when the selected option is in the menu', () => {
        // Selected Wiki (index 6) overflows: More shows its name (110). 6*100+110 = 710 > 699.
        expect(computeInlineCount({ ...base, availableWidth: 699, selectedIndex: 6 })).toBe(5)
        // 5*100+110 = 610: five inline, Artifacts and Wiki in the menu.
        expect(computeInlineCount({ ...base, availableWidth: 610, selectedIndex: 6 })).toBe(5)
        expect(computeInlineCount({ ...base, availableWidth: 609, selectedIndex: 6 })).toBe(4)
    })

    it('uses the plain More once the selected option fits inline again', () => {
        // Selected Goals (index 1): with two inline it is inline, so More is the narrow one.
        expect(computeInlineCount({ ...base, availableWidth: 270, selectedIndex: 1 })).toBe(2)
        // With one inline Goals would overflow and More would need 110: 100 + 110 > 200.
        expect(computeInlineCount({ ...base, availableWidth: 200, selectedIndex: 1 })).toBe(0)
    })

    it('falls back to the More control alone on a very narrow row', () => {
        expect(computeInlineCount({ ...base, availableWidth: 90, selectedIndex: 0 })).toBe(0)
        expect(computeInlineCount({ ...base, availableWidth: 10, selectedIndex: 0 })).toBe(0)
    })
})

// AT-3447: the phone's icon tabs.
describe('SectionInlineGroup icon tabs', () => {
    const values = OPTIONS.map(option => option.value)
    const option = (tree, value) =>
        tree.root.findAll(node => node.props.testID === `section-option-${value}` && node.props.onPress)[0]
    const names = node => node.findAll(child => child.type === Text && child.props.numberOfLines === 1)

    it('names only the selected section and keeps five inline', () => {
        const tree = render({ compact: true })
        measure(tree, 344)
        expect(inlineValues(tree)).toEqual(values.slice(0, 5))
        expect(names(option(tree, 'ROOT_TASKS'))).toHaveLength(1)
        values.slice(1, 5).forEach(value => expect(names(option(tree, value))).toHaveLength(0))
        expect(names(more(tree))).toHaveLength(0)
        // An icon alone still tells a screen reader which section it is.
        expect(option(tree, 'ROOT_GOALS').props.accessibilityLabel).toBe('Goals')
        expect(more(tree).props.accessibilityLabel).toBe('Show more sections')
    })

    it('does not move the icons when the row could hold all of them', () => {
        const tree = render({ compact: true, selectedValue: 'ROOT_WIKI' })
        measure(tree, 440)
        expect(inlineValues(tree)).toEqual(values.slice(0, 5))
        expect(textOf(more(tree))).toBe('Wiki')
        expect(more(tree).props['aria-current']).toBe('page')
    })

    it('shows every name on a phone-layout row that has room, and never icons alone on desktop', () => {
        const wide = render({ compact: true })
        measure(wide, 700)
        expect(inlineValues(wide)).toEqual(values)
        values.forEach(value => expect(names(option(wide, value))).toHaveLength(1))

        const desktop = render()
        measure(desktop, 344)
        inlineValues(desktop).forEach(value => expect(names(option(desktop, value))).toHaveLength(1))
        expect(textOf(more(desktop))).toBe('More')
    })
})

describe('SectionInlineGroup', () => {
    afterEach(() => setLanguage('en'))

    it('renders nothing focusable until the row and the labels are measured', () => {
        const tree = render()
        expect(inlineValues(tree)).toEqual([])
        expect(more(tree)).toBeUndefined()
    })

    it('shows every option inline without More on a wide row', () => {
        const tree = render()
        measure(tree, 1000)
        expect(inlineValues(tree)).toEqual(OPTIONS.map(option => option.value))
        expect(more(tree)).toBeUndefined()
    })

    it('keeps the leading options in order and puts the rest in a localized More', () => {
        setLanguage('de')
        const tree = render()
        measure(tree, 380)

        expect(inlineValues(tree)).toEqual(['ROOT_TASKS', 'ROOT_GOALS', 'ROOT_NOTES'])
        expect(textOf(more(tree))).toBe('Mehr')
        expect(more(tree).props.accessibilityLabel).toBe('Weitere Sektionen anzeigen')
        expect(more(tree).props['aria-haspopup']).toBe('menu')
        expect(more(tree).props['aria-expanded']).toBe(false)

        act(() => more(tree).props.onPress())
        const menu = tree.root.findByType(ChangeObjectListModal)
        expect(menu.props.sectionValues).toEqual(['ROOT_CONTACTS', 'ROOT_CHATS', 'ROOT_ARTIFACTS', 'ROOT_WIKI'])
        expect(menu.props).toMatchObject({ withArtifacts: true, withWiki: true, focusOnOpen: true })
        expect(more(tree).props['aria-expanded']).toBe(true)

        act(() => menu.props.closePopover())
        expect(tree.root.findAllByType(ChangeObjectListModal)).toHaveLength(0)
    })

    it('marks the selected inline option as the current one', () => {
        const tree = render({ selectedValue: 'ROOT_GOALS' })
        measure(tree, 380)

        const goals = tree.root.findAll(
            node => node.props.testID === 'section-option-ROOT_GOALS' && node.props.onPress
        )[0]
        const tasks = tree.root.findAll(
            node => node.props.testID === 'section-option-ROOT_TASKS' && node.props.onPress
        )[0]
        expect(goals.props['aria-current']).toBe('page')
        expect(tasks.props['aria-current']).toBeUndefined()
        expect(more(tree).props['aria-current']).toBeUndefined()
        expect(textOf(more(tree))).toBe('More')
    })

    it('shows the selected option on More, marked, when it lives in the menu', () => {
        setLanguage('de')
        const tree = render({ selectedValue: 'ROOT_WIKI', selectedBackgroundColor: '#FADBD8' })
        measure(tree, 380)

        // 100 + 100 + 110 = 310 <= 380 < 100*3 + 110: two inline, More shows "Wiki".
        expect(inlineValues(tree)).toEqual(['ROOT_TASKS', 'ROOT_GOALS'])
        expect(textOf(more(tree))).toBe('Wiki')
        expect(more(tree).props['aria-current']).toBe('page')
        expect(more(tree).props.accessibilityLabel).toBe('Wiki – Weitere Sektionen anzeigen')
        expect(more(tree).props.children.props.selected).toBe(true)
        expect(more(tree).props.children.props.selectedBackgroundColor).toBe('#FADBD8')
        const icons = more(tree).findAll(node => node.props.name === 'book-open' && node.props.size)
        expect(icons[0].props.color).toBe(colors.Text01)
    })

    it('selects an inline option through onSelect', () => {
        const onSelect = jest.fn()
        const tree = render({ onSelect })
        measure(tree, 1000)
        const notes = tree.root.findAll(
            node => node.props.testID === 'section-option-ROOT_NOTES' && node.props.onPress
        )[0]
        act(() => notes.props.onPress())
        expect(onSelect).toHaveBeenCalledWith('ROOT_NOTES')
    })

    it('reacts to a narrower row without a viewport change', () => {
        const tree = render()
        measure(tree, 1000)
        expect(more(tree)).toBeUndefined()

        act(() => tree.root.findByProps({ testID: 'section-inline-group' }).props.onLayout(layout(250)))
        expect(inlineValues(tree)).toEqual(['ROOT_TASKS'])
        expect(more(tree)).toBeDefined()
    })

    it('reacts to wider labels (a language switch) on the same row', () => {
        const tree = render()
        measure(tree, 700)
        expect(more(tree)).toBeUndefined()

        act(() =>
            tree.root.findByProps({ testID: 'section-measure-ROOT_CONTACTS' }).props.onLayout(layout(OPTION_WIDTH + 40))
        )
        // 740 > 700; six (640) + More (70) = 710 > 700, so five inline.
        expect(inlineValues(tree)).toHaveLength(5)
        expect(more(tree)).toBeDefined()
    })

    it('shows only More, shrinkable, when not even one option fits', () => {
        const tree = render()
        measure(tree, 60)
        expect(inlineValues(tree)).toEqual([])
        const style = StyleSheet.flatten(more(tree).props.style)
        expect(style).toMatchObject({ flexShrink: 1, minWidth: 0 })
    })

    it('disables the options and More without access', () => {
        const tree = render({ disabled: true })
        measure(tree, 380)
        inlineValues(tree).forEach(value => {
            const node = tree.root.findAll(n => n.props.testID === `section-option-${value}` && n.props.onPress)[0]
            expect(node.props.disabled).toBe(true)
        })
        expect(more(tree).props.disabled).toBe(true)
    })
})
