import React from 'react'
import renderer, { act } from 'react-test-renderer'

import AllProjectsAssistantLine from './AllProjectsAssistantLine'
import { useAllProjectsAssistantLine } from './useAllProjectsAssistantLine'

let mockState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock('./AssistantLine', () => 'AssistantLine')
jest.mock('./useAllProjectsAssistantLine', () => ({ useAllProjectsAssistantLine: jest.fn(() => 'switch') }))

const render = homeMode => {
    mockState = { loggedUser: { homeMode } }
    let tree
    act(() => {
        tree = renderer.create(<AllProjectsAssistantLine />)
    })
    return tree
}

it('shows the line with its switch where Home opens the tasks', () => {
    expect(render('app').root.findByType('AssistantLine').props).toEqual({
        useAssistantProjectContext: false,
        assistantSwitch: 'switch',
    })
    expect(useAllProjectsAssistantLine).toHaveBeenLastCalledWith({ enabled: true })
})

it('leaves only the gap where Home opens the assistant, and loads no assistants for the switch', () => {
    const tree = render('assistant')
    expect(tree.root.findAllByType('AssistantLine')).toHaveLength(0)
    expect(tree.toJSON().props.style).toEqual({ height: '8px' })
    expect(useAllProjectsAssistantLine).toHaveBeenLastCalledWith({ enabled: false })
})
