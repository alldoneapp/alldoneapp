/**
 * @jest-environment jsdom
 */
import React from 'react'
import renderer, { act } from 'react-test-renderer'

import ArtifactPopup from './ArtifactPopup'
import { pushEscapeHandler } from '../../utils/escapeStack'

// AT-3373: an artifact in a popup over the chat. The real ArtifactCommentsPopup is inside it; the
// popover shell, the preview and the comment modal are reduced to the props they are given.

let mockArtifact
let mockReduxState
const mockPopupLock = { acquire: jest.fn(), release: jest.fn() }

jest.mock('react-redux', () => ({ useSelector: selector => selector(mockReduxState) }))
jest.mock('./useArtifacts', () => ({ useArtifact: jest.fn(() => mockArtifact) }))
jest.mock('./ArtifactPreview', () => 'ArtifactPreview')
jest.mock('../UIComponents/ModalShell/AppPopover', () => {
    const React = require('react')
    return ({ children, content, isOpen, onClickOutside }) => (
        <React.Fragment>
            {children}
            {isOpen ? content : null}
            <outside onClickOutside={onClickOutside} />
        </React.Fragment>
    )
})
jest.mock('../UIComponents/FloatModals/RichCommentModal/RichCommentModal', () => 'RichCommentModal')
jest.mock('../UIComponents/ModalShell/SheetStatusColumn', () => ({ SHEET_COLUMN_CLOSE: 'close' }))
jest.mock('../TopBar/StatusColumn/DetailViewStatusColumn', () => ({
    StatusColumnSlotsContext: require('react').createContext(null),
}))
jest.mock('../../hooks/useFloatPopupLock', () => ({ __esModule: true, default: () => mockPopupLock }))
jest.mock('../../utils/backends/Chats/chatsComments', () => ({ createObjectMessage: jest.fn(async () => {}) }))
jest.mock('../Feeds/CommentsTextInput/textInputHelper', () => ({
    RECORD_SCREEN_MODAL_ID: 'record-screen',
    RECORD_VIDEO_MODAL_ID: 'record-video',
}))
jest.mock('../ModalsManager/modalsManager', () => ({
    BOT_OPTION_MODAL_ID: 'bot-option',
    BOT_WARNING_MODAL_ID: 'bot-warning',
    MENTION_MODAL_ID: 'mention',
    RUN_OUT_OF_GOLD_MODAL_ID: 'run-out-of-gold',
}))
jest.mock('../Icon', () => () => null)
jest.mock('../../utils/HelperFunctions', () => ({ popoverToTop: jest.fn(), popoverToTopContainerStyle: {} }))
jest.mock('../../utils/escapeStack', () => ({ pushEscapeHandler: jest.fn(() => () => {}) }))
jest.mock('../UIComponents/FloatModals/DateFormatPickerModal', () => ({
    getDateFormat: () => 'DD.MM.YYYY',
    getTimeFormat: () => 'HH:mm',
}))
jest.mock('../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../utils/backends/Artifacts/artifactsFirestore', () => ({
    getArtifactPublicUrl: artifact =>
        artifact?.publicLink?.token ? `https://artifacts.example/${artifact.publicLink.token}/` : null,
    getArtifactUrl: () => 'https://serve.example/a',
}))

const { useArtifact } = require('./useArtifacts')
const { StatusColumnSlotsContext } = require('../TopBar/StatusColumn/DetailViewStatusColumn')

const renderPopup = (props = {}, wrap = node => node) => {
    let tree
    act(() => {
        tree = renderer.create(wrap(<ArtifactPopup projectId="p1" artifactId="a1" onClose={jest.fn()} {...props} />))
    })
    return tree
}
const host = (tree, testID) => tree.root.findAll(node => node.props.testID === testID)[0]
const press = (tree, testID) => act(() => host(tree, testID).props.onPress({}))
const clickOutside = (tree, index) =>
    act(() => {
        tree.root.findAllByType('outside')[index].props.onClickOutside()
        jest.runAllTimers()
    })
const comments = tree => tree.root.findAllByType('RichCommentModal')

describe('ArtifactPopup (AT-3373)', () => {
    beforeEach(() => {
        jest.useFakeTimers()
        jest.clearAllMocks()
        mockReduxState = { isQuillTagEditorOpen: false, openModals: {} }
        mockArtifact = { id: 'a1', title: 'Review: Artifact-Popup', kind: 'web', assistantId: 'cto' }
    })
    afterEach(() => jest.useRealTimers())

    it('shows exactly the artifact it was opened for', () => {
        const tree = renderPopup()
        expect(useArtifact).toHaveBeenCalledWith('p1', 'a1')
        expect(host(tree, 'artifact-popup-title').props.children).toBe('Review: Artifact-Popup')
        expect(tree.root.findByType('ArtifactPreview').props).toMatchObject({
            projectId: 'p1',
            artifact: mockArtifact,
            autoHeight: true,
        })
        expect(mockPopupLock.acquire).toHaveBeenCalledTimes(1)
    })

    it.each([
        [undefined, 'Loading artifact'],
        [null, 'Artifact not found'],
    ])('can always be closed, also without an artifact (%s)', (artifact, message) => {
        mockArtifact = artifact
        const onClose = jest.fn()
        const tree = renderPopup({ onClose })
        expect(host(tree, 'artifact-popup-message').props.children).toBe(message)
        expect(tree.root.findAllByType('ArtifactPreview')).toHaveLength(0)
        expect(host(tree, 'artifact-popup-comments')).toBeUndefined()
        press(tree, 'artifact-popup-close')
        act(() => jest.runAllTimers())
        expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('closes once on a click outside or Escape, and releases the popup lock', () => {
        const onClose = jest.fn()
        const tree = renderPopup({ onClose })
        clickOutside(tree, 0)
        act(() => pushEscapeHandler.mock.calls[0][0]())
        act(() => jest.runAllTimers())
        expect(onClose).toHaveBeenCalledTimes(1)
        act(() => tree.unmount())
        expect(mockPopupLock.release).toHaveBeenCalled()
    })

    it('opens the comments on top and stays open until they are closed', () => {
        const onClose = jest.fn()
        const onOpenChat = jest.fn()
        const tree = renderPopup({ onClose, onOpenChat })
        press(tree, 'artifact-popup-comments')
        expect(comments(tree)[0].props).toMatchObject({
            projectId: 'p1',
            objectType: 'artifacts',
            objectId: 'a1',
            onOpenChat,
        })

        // The outer popup is the last `outside` node; the click belongs to the comments.
        const outer = tree.root.findAllByType('outside').length - 1
        clickOutside(tree, outer)
        expect(onClose).not.toHaveBeenCalled()
        // Escape must reach the comments: this popup's layer on the stack is inert meanwhile.
        const { isEnabled } = pushEscapeHandler.mock.calls[0][1]
        expect(isEnabled()).toBe(false)

        act(() => comments(tree)[0].props.closeModal())
        expect(comments(tree)).toHaveLength(0)
        act(() => jest.runAllTimers())
        expect(isEnabled()).toBe(true)
        clickOutside(tree, 0)
        expect(onClose).toHaveBeenCalledTimes(1)
    })

    it.each([
        [{ publicLink: { token: 'tok' } }, 'https://artifacts.example/tok/'],
        [{}, 'https://serve.example/a'],
    ])('opens full screen in a tab of its own', (extra, url) => {
        mockArtifact = { ...mockArtifact, ...extra }
        const open = jest.spyOn(window, 'open').mockImplementation(() => null)
        press(renderPopup(), 'artifact-popup-full-screen')
        expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')
        open.mockRestore()
    })

    it("leaves the close button to the sheet's status-bar column (iPhone Duo)", () => {
        const tree = renderPopup({}, node => (
            <StatusColumnSlotsContext.Provider value={{ nodes: { close: {} } }}>
                {node}
            </StatusColumnSlotsContext.Provider>
        ))
        expect(host(tree, 'artifact-popup-close')).toBeUndefined()
        expect(host(tree, 'artifact-popup-comments')).toBeTruthy()
    })
})
