/**
 * @jest-environment jsdom
 */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import AllProjectsShowMoreButtonContainer from './AllProjectsShowMoreButtonContainer'
import {
    AllProjectsLinksSlot,
    createLaterTasksRows,
    LaterTasksRowContext,
    useShownInLaterTasksRows,
} from './laterTasksRow'

const mockState = {
    loggedUser: { uid: 'user-1' },
    currentUser: { uid: 'user-1' },
    thereAreLaterOpenTasks: { a: true },
    thereAreLaterEmptyGoals: {},
    thereAreSomedayOpenTasks: {},
    thereAreSomedayEmptyGoals: {},
    laterTasksExpandState: 0,
    openTasksShowMoreData: {},
}
jest.mock('react-redux', () => ({ useDispatch: () => jest.fn(), useSelector: selector => selector(mockState) }))
jest.mock('../../UIControls/ShowMoreButton', () => ({
    __esModule: true,
    LINK_ROW_PADDING: 12,
    default: ({ expandText, expand }) => (
        <button data-link={expandText} onClick={expand}>
            {expandText}
        </button>
    ),
}))
jest.mock('../TaskListSkeleton', () => () => <i data-skeleton="true" />)
jest.mock('../../../utils/backends/openTasks', () => ({
    contractOpenTasks: jest.fn(),
    updateOpTasks: jest.fn(),
    watchOpenTasks: jest.fn(),
}))
jest.mock('../../../redux/store', () => ({ getState: jest.fn() }))

const IDS = ['a', 'b']
const Project = ({ id, shown }) => {
    useShownInLaterTasksRows(id, shown)
    return shown ? (
        <section id={id}>
            <AllProjectsLinksSlot projectId={id} />
        </section>
    ) : null
}
const Board = ({ rows, shown, loaded = [true, true] }) => (
    <LaterTasksRowContext.Provider value={rows}>
        {IDS.map((id, index) => (
            <Project key={id} id={id} shown={shown[index]} />
        ))}
        <AllProjectsShowMoreButtonContainer
            projectIds={IDS}
            loadedProjects={loaded}
            setProjectsHaveTasksInFirstDay={jest.fn()}
        />
    </LaterTasksRowContext.Provider>
)

describe('the link for all projects', () => {
    let container
    let root
    const rows = createLaterTasksRows()
    const show = props => act(() => root.render(<Board rows={rows} {...props} />))
    const linkHome = () => {
        const links = container.querySelectorAll('[data-link]')
        expect(links).toHaveLength(1)
        return links[0].closest('section')?.id || 'own row'
    }

    beforeEach(() => {
        global.IS_REACT_ACT_ENVIRONMENT = true
        container = document.body.appendChild(document.createElement('div'))
        root = createRoot(container)
    })
    afterEach(() => {
        act(() => root.unmount())
        container.remove()
    })

    it('stands in the row of the last project and follows it', () => {
        show({ shown: [true, true] })
        expect(linkHome()).toBe('b')
        show({ shown: [true, false] })
        expect(linkHome()).toBe('a')
        show({ shown: [true, false], loaded: [true, false] })
        expect(linkHome()).toBe('own row')
        show({ shown: [false, false] })
        expect(linkHome()).toBe('own row')
    })

    it('keeps loading when its row changes', () => {
        show({ shown: [true, true] })
        act(() => container.querySelector('[data-link]').click())
        expect(container.querySelectorAll('[data-skeleton]')).toHaveLength(1)
        show({ shown: [true, false] })
        expect(linkHome()).toBe('a')
        expect(container.querySelectorAll('[data-skeleton]')).toHaveLength(1)
    })
})
