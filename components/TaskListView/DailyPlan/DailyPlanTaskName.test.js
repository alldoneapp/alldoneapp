/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

import DailyPlanTaskName from './DailyPlanTaskName'

const mockWords = jest.fn(() => null)
jest.mock('../../UIControls/SocialText/WordsList', () => ({ __esModule: true, default: props => mockWords(props) }))

const render = (name, task = {}, onLeave = jest.fn()) => {
    let tree
    act(() => {
        tree = renderer.create(<DailyPlanTaskName candidate={{ name, task, projectId: 'p' }} onLeave={onLeave} />)
    })
    return tree
}
const tags = tree => tree.root.findAll(node => node.props['data-testid'] === 'daily-plan-name-tag')
const click = (tag, target) => tag.props.onClickCapture({ target })

beforeEach(() => {
    jest.useFakeTimers()
    mockWords.mockClear()
})
afterEach(() => jest.useRealTimers())

test('a plain name stays plain text', () => {
    const tree = render('Write the report')
    expect(mockWords).not.toHaveBeenCalled()
    expect(JSON.stringify(tree.toJSON())).toContain('Write the report')
})

test('links, mentions and hashtags go through the renderer of the task lists', () => {
    const tree = render('Ask @Karla about https://example.com/a #q1')
    expect(tags(tree)).toHaveLength(3)
    expect(mockWords.mock.calls.map(([props]) => props.wordList[0].type)).toEqual(
        expect.arrayContaining(['mention', 'url', 'hash'])
    )
    expect(mockWords.mock.calls[0][0]).toMatchObject({ projectId: 'p', wrapText: true })
})

test('a tag never ticks the row', () => {
    const stopPropagation = jest.fn()
    tags(render('See https://example.com/a'))[0].props.onClick({ stopPropagation })
    expect(stopPropagation).toHaveBeenCalled()
})

test('only what opens inside the app closes the dialog', () => {
    const anchor = document.createElement('a')
    const leaves = (name, target = anchor) => {
        const onLeave = jest.fn()
        click(tags(render(name, {}, onLeave))[0], target)
        jest.runAllTimers()
        return onLeave.mock.calls.length === 1
    }
    expect(leaves('See https://example.com/a')).toBe(false)
    expect(leaves('See http://localhost:19006/projects/p/tasks/t/properties')).toBe(true)
    expect(leaves('Mail someone@example.com')).toBe(false)
    const label = document.createElement('div')
    label.textContent = 'Karla'
    expect(leaves('Ask @Karla', label)).toBe(true)
    expect(leaves('Ask @Karla', document.createElement('div'))).toBe(false)
})
