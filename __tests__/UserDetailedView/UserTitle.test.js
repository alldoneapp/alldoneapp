import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { seedProjects } from '../../testUtils/seedStore'
import store from '../../redux/store'

// seedProjects gives the first project this id.
const seededProject = { id: 'seeded-project-0', name: 'My Project' }

import UserTitle from '../../components/UserDetailedView/Header/UserTitle'
import SocialText from '../../components/UIControls/SocialText/SocialText'

import renderer from 'react-test-renderer'

const LONG_CONTACT = {
    uid: 'synthetic-contact',
    displayName: 'Maximilian Habermann-Schönfeld',
    role: 'Strategic Partnerships Lead | Executive Director',
    company: 'Example Industries DACH',
}

const byDataSet = (tree, key) => tree.root.findAll(node => node.type === View && node.props.dataSet?.[key])[0]

describe('UserTitle component', () => {
    beforeAll(() => {
        const projects = [{ name: 'Build a Stairway To Heaven', id: '0', usersData: [{ role: 'role1' }] }]
        store.dispatch([...seedProjects(projects)])
    })

    describe('UserTitle snapshot test', () => {
        it('should render correctly', () => {
            const tree = renderer
                .create(<UserTitle project={seededProject} contact={{ displayName: 'a b', id: 0 }} />)
                .toJSON()
            expect(tree).toMatchSnapshot()
        })
    })

    // AT-3337: on the iPhone Duo the name was cut mid-surname (half the row, one unwrapped line)
    // while the job title beside it took the rest. Layout itself is checked in a browser
    // (browser-tests/at3337/run.js); these pin the rules that produce it.
    describe('name before job title (AT-3337)', () => {
        it('lets a contact name take the whole row and wrap, breaking an unbroken word', () => {
            const tree = renderer.create(<UserTitle project={seededProject} contact={LONG_CONTACT} isContact />)
            const nameBox = StyleSheet.flatten(byDataSet(tree, 'userTitleName').props.style)
            expect(nameBox.maxWidth).toBe('100%')

            const social = tree.root.findByType(SocialText)
            expect(social.props.wrapText).toBe(true)
            expect(social.props.numberOfLines).toBeUndefined()
            const word = StyleSheet.flatten(social.props.normalStyle)
            expect(word).toMatchObject({ maxWidth: '100%', overflowWrap: 'anywhere', whiteSpace: 'normal' })
        })

        it('lets a user name wrap as well (the user header shares the title)', () => {
            const tree = renderer.create(<UserTitle project={seededProject} contact={LONG_CONTACT} />)
            const name = byDataSet(tree, 'userTitleName').findByType(Text)
            expect(name.props.numberOfLines).toBeUndefined()
            expect(StyleSheet.flatten(name.props.style)).toMatchObject({ overflowWrap: 'anywhere' })
            expect(StyleSheet.flatten(name.props.style).whiteSpace).not.toBe('pre')
        })

        it('puts the job title in the same wrapping row, cut to one line', () => {
            const tree = renderer.create(<UserTitle project={seededProject} contact={LONG_CONTACT} isContact />)
            const texts = StyleSheet.flatten(byDataSet(tree, 'userTitleTexts').props.style)
            // Grows from zero: the app template forces `flex-basis: auto` on every element.
            expect(texts).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', width: 0, flexGrow: 1 })

            const roleBox = byDataSet(tree, 'userTitleRole')
            expect(StyleSheet.flatten(roleBox.props.style)).toMatchObject({ maxWidth: '100%', flexShrink: 1 })
            const role = roleBox.findByType(Text)
            expect(role.props.numberOfLines).toBe(1)
            expect(role.props.children).toBe(
                'Strategic Partnerships Lead | Executive Director • Example Industries DACH'
            )
        })
    })
})
