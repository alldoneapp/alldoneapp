import React from 'react'
import renderer, { act } from 'react-test-renderer'

import FlatText from './FlatText'

jest.mock('../UIControls/SocialText/SocialText', () => 'SocialText')

const render = text => {
    let tree
    act(() => {
        tree = renderer.create(<FlatText testID="title">{text}</FlatText>)
    })
    return tree.root
}

it('draws text without tags as one plain line', () => {
    const root = render('Quarterly planning, part 2: owners & dates')
    expect(root.findAllByType('SocialText')).toHaveLength(0)
    expect(root.findAllByProps({ testID: 'title', numberOfLines: 1 }).length).toBeGreaterThan(0)
    expect(() => render(undefined)).not.toThrow()
})

it.each(['Read https://docs.example/a first', 'Plan #launch today'])('leaves "%s" to SocialText', text => {
    expect(render(text).findByType('SocialText').props.children).toBe(text)
})
