import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('react-redux', () => ({ useSelector: selector => selector({ smallScreenNavigation: false }) }))

import ProjectSection, { getProjectPalette } from './ProjectSection'
import {
    useProjectSectionAccent,
    useProjectSectionBorder,
    useProjectSectionLastCommentTint,
    useTaskHierarchy,
    useTaskHierarchyBackground,
} from './TaskHierarchy'
import { PROJECT_COLOR_BLUE, PROJECT_COLOR_RED, PROJECT_COLOR_DEFAULT } from '../../Themes/Modern/ProjectColors'

function SurfaceProbe() {
    return <Surface hierarchy={useTaskHierarchy()} color={useTaskHierarchyBackground()} />
}
function Surface() {
    return null
}

function ProjectTintProbe() {
    return <ProjectTint accent={useProjectSectionAccent()} lastComment={useProjectSectionLastCommentTint()} />
}
function ProjectTint() {
    return null
}

it('uses the shared hierarchy outside the All Projects task board', () => {
    const tree = renderer.create(<SurfaceProbe />)
    expect(tree.root.findByType(Surface).props).toEqual({ hierarchy: true, color: '#FFFFFF' })
    act(() => tree.unmount())
})

it('updates descendant row surfaces when the project color changes', () => {
    const tree = renderer.create(
        <ProjectSection projectColor={PROJECT_COLOR_BLUE}>
            <SurfaceProbe />
        </ProjectSection>
    )
    expect(tree.root.findByType(Surface).props.color).toBe(getProjectPalette(PROJECT_COLOR_BLUE).PROJECT_ITEM_SECTION)
    act(() =>
        tree.update(
            <ProjectSection projectColor={PROJECT_COLOR_RED}>
                <SurfaceProbe />
            </ProjectSection>
        )
    )
    expect(tree.root.findByType(Surface).props.color).toBe(getProjectPalette(PROJECT_COLOR_RED).PROJECT_ITEM_SECTION)
    act(() => tree.unmount())
})

it('supplies the adjacent darker palette tint for last comments', () => {
    const tree = renderer.create(
        <ProjectSection projectColor={PROJECT_COLOR_BLUE}>
            <ProjectTintProbe />
        </ProjectSection>
    )

    expect(tree.root.findByType(ProjectTint).props).toEqual({
        accent: getProjectPalette(PROJECT_COLOR_BLUE).PROJECT_ITEM_SECTION_HEADER,
        lastComment: getProjectPalette(PROJECT_COLOR_BLUE).PROJECT_ITEM_ACTIVE,
    })

    act(() =>
        tree.update(
            <ProjectSection projectColor={PROJECT_COLOR_RED}>
                <ProjectTintProbe />
            </ProjectSection>
        )
    )
    expect(tree.root.findByType(ProjectTint).props).toEqual({
        accent: getProjectPalette(PROJECT_COLOR_RED).PROJECT_ITEM_SECTION_HEADER,
        lastComment: getProjectPalette(PROJECT_COLOR_RED).PROJECT_ITEM_ACTIVE,
    })
    act(() => tree.unmount())
})

it('frames goals with the border entry of the palette, not the plain tint', () => {
    function BorderProbe() {
        return <Border color={useProjectSectionBorder()} />
    }
    function Border() {
        return null
    }
    const tree = renderer.create(
        <ProjectSection projectColor={PROJECT_COLOR_RED}>
            <BorderProbe />
        </ProjectSection>
    )
    const palette = getProjectPalette(PROJECT_COLOR_RED)
    expect(tree.root.findByType(Border).props.color).toBe(palette.PROJECT_ITEM_SECTION_BORDER)
    // The plain tint is too close to the dark card to draw a visible line.
    expect(palette.PROJECT_ITEM_SECTION_BORDER).not.toBe(palette.PROJECT_ITEM_SECTION_ACTIVE)
    act(() => tree.unmount())
})

it('lets embedded assistant timelines inherit the outer project surface', () => {
    const tree = renderer.create(
        <ProjectSection projectColor={PROJECT_COLOR_RED}>
            <ProjectSection projectColor={PROJECT_COLOR_BLUE} embedded>
                <SurfaceProbe />
            </ProjectSection>
        </ProjectSection>
    )
    expect(tree.root.findByType(Surface).props.color).toBe(getProjectPalette(PROJECT_COLOR_RED).PROJECT_ITEM_SECTION)
    act(() => tree.unmount())
})

it('falls back to the default palette for a project without a known color', () => {
    expect(getProjectPalette(undefined)).toBe(getProjectPalette(PROJECT_COLOR_DEFAULT))
    expect(getProjectPalette('unknown')).toBe(getProjectPalette(PROJECT_COLOR_DEFAULT))
})

it('marks the complete project surface for task creation scroll context', () => {
    const tree = renderer.create(<ProjectSection projectId="project-1" projectColor={PROJECT_COLOR_BLUE} />)
    expect(tree.root.findByProps({ testID: 'project-section' }).props.dataSet).toEqual({ taskProjectId: 'project-1' })
    act(() => tree.unmount())
})

it('forwards layout measurements from the existing project surface', () => {
    const onLayout = jest.fn()
    const event = { nativeEvent: { layout: { height: 240 } } }
    const tree = renderer.create(
        <ProjectSection projectColor={PROJECT_COLOR_BLUE} onLayout={onLayout}>
            <SurfaceProbe />
        </ProjectSection>
    )

    act(() => tree.root.findByProps({ testID: 'project-section' }).props.onLayout(event))

    expect(onLayout).toHaveBeenCalledWith(event)
    act(() => tree.unmount())
})
