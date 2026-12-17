/**
 * @jest-environment jsdom
 */

import { isClickOnLineItself, lineSelectsProject, switchToProjectFromLine } from './projectLineSelection'

jest.mock('../../../redux/actions', () => ({
    storeCurrentUser: user => ({ type: 'current', user }),
    storeLoggedUser: user => ({ type: 'logged', user }),
    switchProject: index => ({ type: 'switch', index }),
}))
jest.mock('../../AllSections/allSectionHelper', () => ({ allGoals: { uid: 'ALL_GOALS' } }))
jest.mock('../../../utils/TabNavigationConstants', () => ({ DV_TAB_ROOT_GOALS: 'goals' }))

// <line><title><name/></title><button tabindex=0><icon/></button></line>
function buildLine() {
    document.body.innerHTML = ''
    const line = document.createElement('div')
    const title = document.createElement('div')
    const name = document.createElement('div')
    name.textContent = 'Privat'
    title.appendChild(name)
    const more = document.createElement('div')
    more.setAttribute('tabindex', '0')
    const icon = document.createElement('div')
    more.appendChild(icon)
    line.append(title, more)
    const outside = document.createElement('div')
    document.body.append(line, outside)
    return { line, title, name, icon, outside }
}

const click = (line, target, extra = {}) => ({
    currentTarget: line,
    target,
    button: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
    ...extra,
})

const noSelection = { getSelection: () => ({ isCollapsed: true, toString: () => '' }) }

describe('isClickOnLineItself', () => {
    it('accepts a click on the empty part or the text of the line', () => {
        const { line, title, name } = buildLine()
        expect(isClickOnLineItself(click(line, line), noSelection)).toBe(true)
        expect(isClickOnLineItself(click(line, title), noSelection)).toBe(true)
        expect(isClickOnLineItself(click(line, name), noSelection)).toBe(true)
    })

    it('leaves a click inside a control of the line to that control', () => {
        const { line, icon } = buildLine()
        expect(isClickOnLineItself(click(line, icon), noSelection)).toBe(false)
    })

    it('ignores a click from a portal (popup) that bubbled through the React tree only', () => {
        const { line, outside } = buildLine()
        expect(isClickOnLineItself(click(line, outside), noSelection)).toBe(false)
    })

    it('ignores modified, non-primary and already handled clicks', () => {
        const { line } = buildLine()
        for (const extra of [
            { shiftKey: true },
            { metaKey: true },
            { ctrlKey: true },
            { altKey: true },
            { button: 1 },
            { defaultPrevented: true },
        ]) {
            expect(isClickOnLineItself(click(line, line, extra), noSelection)).toBe(false)
        }
    })

    it('ignores the click that ends a text selection on the line', () => {
        const { line, name } = buildLine()
        const win = {
            getSelection: () => ({ isCollapsed: false, anchorNode: name.firstChild, toString: () => 'Priv' }),
        }
        expect(isClickOnLineItself(click(line, line), win)).toBe(false)
    })

    it('still accepts the click when the only selection is somewhere else', () => {
        const { line, outside } = buildLine()
        outside.textContent = 'elsewhere'
        const win = {
            getSelection: () => ({ isCollapsed: false, anchorNode: outside.firstChild, toString: () => 'else' }),
        }
        expect(isClickOnLineItself(click(line, line), win)).toBe(true)
    })

    it('rejects an event without DOM targets (native renderers)', () => {
        expect(isClickOnLineItself({}, noSelection)).toBe(false)
        expect(isClickOnLineItself(undefined, noSelection)).toBe(false)
    })
})

describe('lineSelectsProject', () => {
    it('selects from the line of a project that is not the selected one', () => {
        expect(lineSelectsProject({ projectIndex: 2, selectedProjectIndex: -1, isAnonymous: false })).toBe(true)
        expect(lineSelectsProject({ projectIndex: 2, selectedProjectIndex: 0, isAnonymous: false })).toBe(true)
    })

    it("keeps the selected project's own line and the anonymous viewer's line inert", () => {
        expect(lineSelectsProject({ projectIndex: 2, selectedProjectIndex: 2, isAnonymous: false })).toBe(false)
        expect(lineSelectsProject({ projectIndex: 2, selectedProjectIndex: -1, isAnonymous: true })).toBe(false)
        expect(lineSelectsProject({ projectIndex: undefined, selectedProjectIndex: -1, isAnonymous: false })).toBe(
            false
        )
    })
})

describe('switchToProjectFromLine', () => {
    const loggedUser = { uid: 'me', showAllProjectsByTime: true }
    const user = { uid: 'karsten' }

    it('switches to the project with the line user, leaving the by-time view', () => {
        const dispatch = jest.fn()
        switchToProjectFromLine({ dispatch, project: { index: 2 }, user, loggedUser, selectedSidebarTab: 'tasks' })
        expect(dispatch).toHaveBeenNthCalledWith(1, {
            type: 'logged',
            user: { uid: 'me', showAllProjectsByTime: false },
        })
        expect(dispatch).toHaveBeenNthCalledWith(2, [
            { type: 'switch', index: 2 },
            { type: 'current', user },
        ])
    })

    it('keeps all goals on the Goals tab and the logged user for a community project', () => {
        const dispatch = jest.fn()
        switchToProjectFromLine({ dispatch, project: { index: 2 }, user, loggedUser, selectedSidebarTab: 'goals' })
        expect(dispatch.mock.calls[1][0][1]).toEqual({ type: 'current', user: { uid: 'ALL_GOALS' } })

        const guideDispatch = jest.fn()
        switchToProjectFromLine({
            dispatch: guideDispatch,
            project: { index: 3, parentTemplateId: 'template-1' },
            user,
            loggedUser,
            selectedSidebarTab: 'goals',
        })
        expect(guideDispatch.mock.calls[1][0][1]).toEqual({ type: 'current', user: loggedUser })
    })
})
