import React from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import renderer, { act } from 'react-test-renderer'

import NoComment from './NoComment'
import { ProjectSectionLastCommentTintContext } from '../../../TaskListView/TaskHierarchy'
import { colors } from '../../../styles/global'
import { createBotQuickTopic } from '../../../../utils/assistantHelper'

jest.mock('../../../../utils/assistantHelper', () => ({ createBotQuickTopic: jest.fn() }))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../../Icon', () => 'Icon')

const backgroundColorOf = tree => StyleSheet.flatten(tree.root.findByType(TouchableOpacity).props.style).backgroundColor

describe('NoComment project context background (AT-2537)', () => {
    it('uses the darker project tint below a project line', () => {
        const projectLastCommentTint = '#F7DEE3'
        const tree = renderer.create(
            <ProjectSectionLastCommentTintContext.Provider value={projectLastCommentTint}>
                <NoComment projectId="project-1" assistant={{ uid: 'assistant-1' }} />
            </ProjectSectionLastCommentTintContext.Provider>
        )

        expect(backgroundColorOf(tree)).toBe(projectLastCommentTint)
        act(() => tree.unmount())
    })

    it('keeps the neutral background in All Projects', () => {
        const tree = renderer.create(<NoComment projectId="project-1" assistant={{ uid: 'assistant-1' }} />)

        expect(backgroundColorOf(tree)).toBe(colors.Grey300)
        act(() => tree.unmount())
    })
})

describe('NoComment new topic (AT-3249)', () => {
    it('opens an empty topic that takes its subject from the first typed prompt', () => {
        const assistant = { uid: 'assistant-1' }
        const tree = renderer.create(<NoComment projectId="project-1" assistant={assistant} />)

        act(() => tree.root.findByType(TouchableOpacity).props.onPress())

        expect(createBotQuickTopic).toHaveBeenCalledWith(assistant, '', { autoTitle: true })
        act(() => tree.unmount())
    })
})

describe('NoComment layout (iPhone Duo, 2026-12-11)', () => {
    it('keeps its text inside the card: the column grows from zero next to the icon', () => {
        const tree = renderer.create(<NoComment assistant={{ uid: 'assistant-1' }} />)
        const card = tree.root.findByType(TouchableOpacity)
        const textColumn = card.findAllByType(View).find(view => StyleSheet.flatten(view.props.style)?.flexGrow === 1)

        // width: '100%' beside the icon pushed whatever followed it past the card and the
        // screen edge (web-bundler/index.html sizes nothing by flex-basis).
        expect(StyleSheet.flatten(textColumn.props.style)).toEqual(expect.objectContaining({ width: 0, flexGrow: 1 }))
        act(() => tree.unmount())
    })

    it('names no project of its own; the Last comment header above it does', () => {
        const tree = renderer.create(<NoComment assistant={{ uid: 'assistant-1' }} />)

        expect(tree.root.findAll(node => node.props.testID === 'last-comment-project-tag')).toHaveLength(0)
        act(() => tree.unmount())
    })
})
