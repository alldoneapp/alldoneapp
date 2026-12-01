/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockState
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector => selector(mockState),
}))
jest.mock('../../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { getProjectByIndex: () => ({ id: 'p1', globalAssistantIds: ['a-global'] }) },
}))
jest.mock('../../../../hooks/useProjectData', () => () => {})
jest.mock('../../../ModalsManager/modalsManager', () => ({
    ASSIGNEE_PICKER_MODAL_ID: 'ASSIGNEE_PICKER_MODAL_ID',
    storeModal: jest.fn(),
    removeModal: jest.fn(),
}))
jest.mock(
    'react-hot-keys',
    () =>
        ({ children }) =>
            children
)
jest.mock(
    '../../../UIControls/CustomScrollView',
    () =>
        ({ children }) =>
            children
)
jest.mock('./ModalUserItem', () => 'ModalUserItem')
jest.mock('../AssigneeAndObserversModal/Header/HeaderTab', () => 'HeaderTab')
jest.mock('../EmptyResults', () => 'EmptyResults')
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../../../utils/HelperFunctions', () => ({ applyPopoverWidth: () => ({}) }))
jest.mock('../../../../utils/useWindowSize', () => () => [1200, 800])

import Hotkeys from 'react-hot-keys'
import { sortBy } from 'lodash'
import { allGoals } from '../../../AllSections/allSectionHelper'
import AssigneePickerModal from './AssigneePickerModal'

const karsten = { uid: 'u-karsten', displayName: 'Karsten Wysk' }
const adrian = { uid: 'u-adrian', displayName: 'Adrián Martínez' }
const workstream = { uid: 'ws@backend', displayName: 'Backend' }
const globalAssistant = { uid: 'a-global', displayName: 'Anna at Alldone', temperature: 'NORMAL' }
const projectAssistant = { uid: 'a-cto', displayName: 'Alldone CTO', temperature: 'NORMAL' }
const anja = { uid: 'c-anja', displayName: 'Anja Karadi' }
const namesake = { uid: 'c-adrian-perez', displayName: 'Adrián Martínez' }
const contactWithMemberId = { uid: 'u-adrian', displayName: 'Adrián (contact copy)' }

const setState = ({ tab = 'ROOT_TASKS', contacts = [anja, namesake, contactWithMemberId] } = {}) => {
    mockState = {
        selectedSidebarTab: tab,
        projectUsers: { p1: [karsten, adrian] },
        globalAssistants: [globalAssistant, { uid: 'a-elsewhere', displayName: 'Not in project' }],
        projectAssistants: { p1: [projectAssistant] },
        projectWorkstreams: { p1: [workstream] },
        projectContacts: { p1: contacts },
        loggedUserProjects: [{ id: 'p1' }],
    }
}

const render = props => {
    let tree
    act(() => {
        tree = renderer.create(
            <AssigneePickerModal
                projectIndex={0}
                task={{ userId: 'u-karsten' }}
                onSelectUser={jest.fn()}
                onSelectSameUser={jest.fn()}
                closePopover={jest.fn()}
                delayClosePopover={jest.fn()}
                showAssistants
                {...props}
            />
        )
    })
    return tree
}

const rows = tree => tree.root.findAllByType('ModalUserItem')
const rowIds = tree => rows(tree).map(row => row.props.user.uid)
const tabs = tree => tree.root.findAllByType('HeaderTab')
const press = (tree, uid) =>
    act(() =>
        rows(tree)
            .find(row => row.props.user.uid === uid)
            .props.onPress(null)
    )
const pressTab = (tree, label) =>
    act(() =>
        tabs(tree)
            .find(tab => tab.props.text === label)
            .props.onPress()
    )
const pressKey = (tree, key) =>
    act(() => {
        const hotkeys = tree.root.find(node => node.type === Hotkeys)
        hotkeys.props.onKeyDown(key, { preventDefault() {}, stopPropagation() {} }, { key })
    })

describe('AT-3190 AssigneePickerModal tabs in the "Switch user" popup', () => {
    beforeEach(() => setState())

    it('opens on Project members with the existing tab header', () => {
        const tree = render({ showMemberTabs: true })
        expect(tabs(tree).map(tab => [tab.props.text, tab.props.isActive])).toEqual([
            ['Project members', true],
            ['Other contacts', false],
        ])
        // Members, workstream and both project assistants; selected user on top, then by name.
        expect(rowIds(tree)).toEqual(['u-karsten', 'u-adrian', 'a-cto', 'a-global', 'ws@backend'])
    })

    it('puts the remaining contacts in Other contacts, deduped by uid not name', () => {
        const tree = render({ showMemberTabs: true })
        pressTab(tree, 'Other contacts')
        expect(tabs(tree).map(tab => tab.props.isActive)).toEqual([false, true])
        // The namesake (different uid) stays; the contact that carries Adrián's uid does not.
        expect(rowIds(tree)).toEqual(['c-adrian-perez', 'c-anja'])
    })

    it('switches tabs with the Tab key like the other tabbed popups', () => {
        const tree = render({ showMemberTabs: true })
        act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })))
        expect(rowIds(tree)).toEqual(['c-adrian-perez', 'c-anja'])
        act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })))
        expect(rowIds(tree)[0]).toBe('u-karsten')
    })

    it('keeps the eligible set: tabs together list exactly what the single list listed', () => {
        const flat = render({ showMemberTabs: false })
        const flatIds = new Set(rowIds(flat))
        const tabbed = render({ showMemberTabs: true })
        const members = rowIds(tabbed)
        pressTab(tabbed, 'Other contacts')
        const contacts = rowIds(tabbed)
        expect(new Set([...members, ...contacts])).toEqual(flatIds)
        expect(members.length + contacts.length).toBe(new Set([...members, ...contacts]).size)
    })

    it('respects showAssistants and the Goals-only "All goals" entry as before', () => {
        setState({ tab: 'ROOT_GOALS' })
        const tree = render({ showMemberTabs: true, showAssistants: false })
        const ids = rowIds(tree)
        expect(ids).not.toContain('a-cto')
        expect(ids).not.toContain('a-global')
        expect(ids).toContain(allGoals.uid)
    })

    it('keeps the current selection highlighted and passes switching through unchanged', () => {
        const onSelectUser = jest.fn()
        const onSelectSameUser = jest.fn()
        const closePopover = jest.fn()
        const tree = render({ showMemberTabs: true, onSelectUser, onSelectSameUser, closePopover })

        expect(rows(tree)[0].props.selectedUserId).toBe('u-karsten')

        press(tree, 'u-karsten')
        expect(onSelectSameUser).toHaveBeenCalledWith(karsten)
        expect(closePopover).toHaveBeenCalled()
        expect(onSelectUser).not.toHaveBeenCalled()

        pressTab(tree, 'Other contacts')
        press(tree, 'c-anja')
        expect(onSelectUser).toHaveBeenCalledWith(anja)
        expect(rows(tree).every(row => row.props.selectedUserId === 'c-anja')).toBe(true)
    })

    it('opens on Project members even when the viewed user is a contact', () => {
        const tree = render({ showMemberTabs: true, task: { userId: 'c-anja' } })
        expect(tabs(tree)[0].props.isActive).toBe(true)
        expect(rowIds(tree)).not.toContain('c-anja')
        pressTab(tree, 'Other contacts')
        expect(rowIds(tree)[0]).toBe('c-anja')
        expect(rows(tree)[0].props.hoverUserId).toBe('c-anja')
    })

    it('arrow keys and Enter stay inside the visible tab', () => {
        const onSelectUser = jest.fn()
        const tree = render({ showMemberTabs: true, onSelectUser })
        pressTab(tree, 'Other contacts')
        // The selected member is not in this tab, so the cursor starts on its first row.
        expect(rows(tree)[0].props.hoverUserId).toBe('c-adrian-perez')
        pressKey(tree, 'down')
        expect(rows(tree)[0].props.hoverUserId).toBe('c-anja')
        pressKey(tree, 'down')
        expect(rows(tree)[0].props.hoverUserId).toBe('c-adrian-perez')
        pressKey(tree, 'up')
        pressKey(tree, 'enter')
        expect(onSelectUser).toHaveBeenCalledWith(anja)
    })

    it('shows an empty state on a tab with nobody in it', () => {
        setState({ contacts: [] })
        const tree = render({ showMemberTabs: true })
        pressTab(tree, 'Other contacts')
        expect(rows(tree)).toHaveLength(0)
        expect(tree.root.findByType('EmptyResults').props.text).toBe('No other contacts in this project')
        pressKey(tree, 'down')
        pressKey(tree, 'enter')
    })

    it('leaves the other pickers (task assignment) as one list without tabs', () => {
        const tree = render({})
        expect(tabs(tree)).toHaveLength(0)
        // The pre-AT-3190 algorithm, verbatim: users, workstreams, contacts, then assistants;
        // sorted by name with the selected user lifted to the top.
        const list = [karsten, adrian, workstream, anja, namesake, contactWithMemberId]
        list.push(globalAssistant, projectAssistant)
        let expected = sortBy(list, [item => item.displayName.toLowerCase()])
        const selected = expected.find(user => user.uid === 'u-karsten')
        expected = [selected, ...expected.filter(user => user.uid !== 'u-karsten')]
        expect(rows(tree).map(row => row.props.user)).toEqual(expected)
    })
})
