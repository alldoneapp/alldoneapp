import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Provider } from 'react-redux'
import { createStore } from 'redux'

import { useLaterTasksAvailable, useLaterTasksAvailableInProjects } from './useAvailabilityFromStart'
import { readRememberedAvailability } from '../utils/rememberedAvailability'

let userNumber = 0
const FIELDS = [
    'thereAreLaterOpenTasks',
    'thereAreLaterEmptyGoals',
    'thereAreSomedayOpenTasks',
    'thereAreSomedayEmptyGoals',
]
const answersFor = answers =>
    Object.fromEntries(
        FIELDS.map((field, index) => [field, answers[index] === undefined ? {} : { p1: answers[index] }])
    )

const setup = (uid, answers, Probe) => {
    const store = createStore(
        (state, action) => (action.answers ? { ...state, ...answersFor(action.answers) } : state),
        {
            loggedUser: { uid },
            currentUser: { uid },
            ...answersFor(answers),
        }
    )
    const seen = []
    const Reader = () => {
        seen.push(Probe())
        return null
    }
    let tree
    act(() => {
        tree = renderer.create(
            <Provider store={store}>
                <Reader />
            </Provider>
        )
    })
    return {
        seen,
        answer: next => act(() => void store.dispatch({ type: 'answer', answers: next })),
        close: () => act(() => tree.unmount()),
    }
}
const inProject = () => useLaterTasksAvailable('p1')
const NONE = [undefined, undefined, undefined, undefined]
const NO = [false, false, false, false]

describe('the "later tasks" link', () => {
    let uid
    beforeEach(() => {
        localStorage.clear()
        uid = `user-${userNumber++}`
    })

    it('is there before the server has answered', () => {
        const { seen } = setup(uid, NONE, inProject)
        expect(seen).toEqual([true])
    })

    it('stays when one check says yes, and goes only when all say no', () => {
        const { seen, answer } = setup(uid, NONE, inProject)
        answer([false, undefined, undefined, undefined])
        expect(seen[seen.length - 1]).toBe(true)
        answer([false, false, true, undefined])
        expect(seen[seen.length - 1]).toBe(true)
        answer(NO)
        expect(seen[seen.length - 1]).toBe(false)
    })

    it('uses the last answer the next time, so an empty project does not flash the link', () => {
        const first = setup(uid, NO, inProject)
        first.close()
        expect(readRememberedAvailability(uid, `tasks:p1:${uid}`)).toBe(false)
        const second = setup(uid, NONE, inProject)
        expect(second.seen).toEqual([false])
        second.answer([true, false, false, false])
        expect(second.seen[second.seen.length - 1]).toBe(true)
        expect(readRememberedAvailability(uid, `tasks:p1:${uid}`)).toBe(true)
    })

    it('is remembered per user', () => {
        setup(uid, NO, inProject).close()
        expect(setup(`${uid}-other`, NONE, inProject).seen).toEqual([true])
    })

    it('stands below all projects until every project has said no', () => {
        const { seen, answer } = setup(uid, NONE, () => useLaterTasksAvailableInProjects(['p1']))
        expect(seen).toEqual([true])
        answer(NO)
        expect(seen[seen.length - 1]).toBe(false)
    })
})
