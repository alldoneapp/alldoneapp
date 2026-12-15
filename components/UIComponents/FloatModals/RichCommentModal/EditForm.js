import React, { Component } from 'react'
import { StyleSheet, View } from 'react-native'
import Button from '../../../UIControls/Button'
import styles, { colors } from '../../../styles/global'
import CustomTextInput3 from '../../../Feeds/CommentsTextInput/CustomTextInput3'
import {
    COMMENT_MODAL_THEME,
    updateKarmaInInput,
    checkIfInputHaveKarma,
} from '../../../Feeds/CommentsTextInput/textInputHelper'
import { MENTION_MODAL_ID } from '../../../ModalsManager/modalsManager'
import Hotkeys from 'react-hot-keys'
import store from '../../../../redux/store'
import { translate } from '../../../../i18n/TranslationService'
import BotButtonWrapper from '../../../ChatsView/ChatDV/EditorView/BotOption/BotButtonWrapper'
import SubmitButton from './SubmitButton'
import { isComposerTextEmpty } from '../../../UIControls/composerMicSlot'
import { themed } from '../../../../Themes/colorMode'
import { focusComposerAtEnd } from '../../../MyDayView/AssistantLine/assistantComposerFocus'

export default class EditForm extends Component {
    constructor(props) {
        super(props)

        const { currentComment, currentMentions, currentKarma, currentPrivacy } = this.props

        this.state = {
            comment: currentComment || '',
            mentions: currentMentions || [],
            hasKarma: currentKarma || false,
            isPrivate: currentPrivacy || false,
            mentionsModalActive: false,
            isShiftPressed: false,
            // AT-3025: the submit button's slot, which holds a blue mic while the comment is empty.
            sendDictationSlot: null,
            micInSendSlot: false,
            toolsExpanded: false,
        }

        this.inputTask = React.createRef()
    }

    componentDidMount() {
        document.addEventListener('keydown', this.onKeyDown)
        document.addEventListener('keyup', this.onKeyUp)
    }

    blur = () => {
        this.inputTask?.current?.blur()
    }

    focus = () => {
        this.inputTask?.current?.focus()
    }

    // The press that grows the compact composer puts the caret at the end of the draft.
    focusAtEnd = () => {
        focusComposerAtEnd(this.inputTask?.current)
    }

    componentWillUnmount() {
        document.removeEventListener('keydown', this.onKeyDown)
        document.removeEventListener('keyup', this.onKeyUp)
    }

    onKeyDown = event => {
        const { isShiftPressed } = this.state
        const { key } = event
        if (key === 'Enter' && !isShiftPressed && this.canSubmit()) {
            this.done()
            event.preventDefault()
        }
        if (key === 'Shift') {
            this.setState({ isShiftPressed: true })
        }
    }

    onKeyUp = ({ key }) => {
        if (key === 'Shift') {
            this.setState({ isShiftPressed: false })
        }
    }

    /**
     * Every guard that stands between "there is a comment" and "post it", shared by the Enter
     * listener above and the push-to-talk submit below so the two can never drift. Shift is
     * deliberately NOT part of it: it means "insert a newline instead of submitting", which is a
     * keyboard concept with no analogue in a gesture — and a Shift left latched by an earlier
     * keystroke would otherwise silently swallow a dictation the user just spoke.
     */
    canSubmit = () => {
        const { disableDoneButton, userIsAnonymous } = this.props
        const { mentionsModalActive, comment } = this.state
        const { isQuillTagEditorOpen, openModals } = store.getState()
        return (
            !userIsAnonymous &&
            !disableDoneButton &&
            !mentionsModalActive &&
            !isQuillTagEditorOpen &&
            !openModals[MENTION_MODAL_ID] &&
            !!comment.trim()
        )
    }

    /**
     * Push-to-talk (AT-2410): holding the dictation mic inserts the transcript AND posts the
     * comment, with no separate send step.
     *
     * This composer owns its Enter handling with the `document` keydown listener above rather than
     * through `forceTriggerEnterActionForBreakLines`, so it has to hand the send action to
     * CustomTextInput3 explicitly — the same opt-in ChatInput and the MyDay assistant line make.
     * Without it `resolveDictationSubmit` returns null and a held dictation is inserted and then
     * left sitting in the field, which is what this bug was: the comment popup is reached from
     * ~17 places (the feed interaction bar, the task/goal comment buttons, Suggested, Follow-up,
     * the workflow modals...), so it was every "comment" surface except the Chat DV composer.
     *
     * The dictated text is deliberately NOT read from the argument: `done()` posts `state.comment`
     * together with the mentions and karma collected alongside it, and by the time this runs that
     * state is already current — `useDictationSubmit` fires from a POST-COMMIT effect precisely so
     * the host has re-rendered with draft + transcript. Reading the argument instead would post the
     * text while dropping everything else the form knows about it.
     */
    submitDictatedComment = () => {
        if (!this.canSubmit()) return
        this.done()
    }

    setSendDictationSlot = node => {
        if (node !== this.state.sendDictationSlot) this.setState({ sendDictationSlot: node })
    }

    setMicInSendSlot = value => {
        if (value !== this.state.micInSendSlot) this.setState({ micInSendSlot: value })
    }

    setMentionsModalActive = value => {
        this.setState({ mentionsModalActive: value })
    }

    onSelectBotOption = optionText => {
        const { editor } = this.props
        if (editor) {
            setTimeout(() => {
                if (optionText) {
                    editor.setText(optionText)
                    editor.setSelection(optionText.length)
                } else {
                    editor.getSelection(true)
                }
            })
        }
    }

    // WebKit can leave the first line showing after pasting a long draft. Quill's
    // scroll boundary keeps this correction inside the editor (AT-2220).
    revealCaret = () => {
        const { editor } = this.props
        if (editor?.hasFocus?.() && editor.scrollBoundaryElement) editor.scrollSelectionIntoView()
    }

    setComment = value => {
        const { editor, setInitialComment } = this.props

        if (editor) {
            const hasKarma = checkIfInputHaveKarma(editor)
            this.setState({ comment: value, hasKarma })
        } else {
            this.setState({ comment: value })
        }
        setInitialComment(value)
    }

    setPrivacy = value => {
        this.setState({ isPrivate: value })
    }

    setKarma = () => {
        const { editor, initialCursorIndex, userGettingKarmaId } = this.props
        updateKarmaInInput(userGettingKarmaId, editor, initialCursorIndex)
    }

    done = () => {
        if (!this.canSubmit()) return
        const { comment, mentions, isPrivate, hasKarma } = this.state
        const { onSuccess } = this.props

        const data = {
            comment: comment.trim(),
            mentions: mentions,
            privacy: isPrivate,
            hasKarma: hasKarma,
        }
        if (this.state.toolsExpanded) this.setState({ toolsExpanded: false })
        if (onSuccess != null) onSuccess(data)
    }

    render() {
        const { isPrivate, hasKarma, comment } = this.state
        const {
            projectId,
            currentComment,
            containerStyle,
            toggleShowFileSelector,
            setEditor,
            setInputCursorIndex,
            initialCursorIndex,
            initialDeltaOps,
            userGettingKarmaId,
            objectType,
            hideDoneButton,
            userIsAnonymous,
            showBotButton,
            setShowRunOutGoalModal,
            showRunOutGoalModal,
            objectId,
            characterLimit,
            disableDoneButton,
            assistantId,
            chatAssistantData,
            setAssistantId,
            isAssistantEnabled,
            updateObjectState,
            autoFocus = true,
            // Short viewports at rest: the field and the send/mic button on one row; the other
            // buttons come back while the composer is in use (RichCommentModal).
            compact = false,
            inlineTools = false,
            narrowTools = false,
        } = this.props

        // Keep Quill and all tool anchors mounted. Wide sheets fit the tools next to the
        // text. Narrow sheets reveal the second row only when explicitly requested.
        const toggleTools = narrowTools && !compact
        const hideTools = compact || (toggleTools && !this.state.toolsExpanded)
        const oneRow = compact || (inlineTools && (!toggleTools || hideTools))
        return (
            <View style={[localStyles.container, oneRow && localStyles.containerCompact, containerStyle]}>
                <View
                    testID="comment-composer-field"
                    style={[localStyles.inputContainer, oneRow && localStyles.inputContainerCompact]}
                >
                    <View style={oneRow ? localStyles.fieldCompact : localStyles.field}>
                        <CustomTextInput3
                            ref={this.inputTask}
                            placeholder={translate('Type to add a comment')}
                            placeholderTextColor={colors.Text03}
                            onChangeText={this.setComment}
                            multiline={true}
                            // Keep long drafts inside Quill's own caret-following scroll boundary.
                            maxHeight={inlineTools ? 72 : undefined}
                            onContentSizeChange={inlineTools ? this.revealCaret : undefined}
                            externalTextStyle={localStyles.textInputText}
                            caretColor="white"
                            autoFocus={autoFocus}
                            externalAlignment={{ paddingLeft: 0, paddingRight: 0 }}
                            setMentionsModalActive={this.setMentionsModalActive}
                            initialTextExtended={currentComment}
                            projectId={projectId}
                            styleTheme={COMMENT_MODAL_THEME}
                            setEditor={setEditor}
                            setInputCursorIndex={setInputCursorIndex}
                            initialCursorIndex={initialCursorIndex}
                            initialDeltaOps={initialDeltaOps}
                            otherFormats={['image', 'attachment', 'customImageFormat', 'videoFormat', 'karma']}
                            disabledEdition={userIsAnonymous || this.props.isSubmitting}
                            characterLimit={characterLimit}
                            setShowRunOutGoalModal={setShowRunOutGoalModal}
                            chatAssistantData={chatAssistantData}
                            setAssistantId={setAssistantId}
                            externalEditorId={`${projectId}AddComment`}
                            // Push-to-talk (AT-2410) — see `submitDictatedComment`.
                            onDictationSubmit={this.submitDictatedComment}
                            // AT-3025: while the comment is empty a blue mic takes the submit
                            // button's place (and the hover mic in the field steps aside).
                            sendSlotDictation={
                                hideDoneButton
                                    ? null
                                    : {
                                          target: this.state.sendDictationSlot,
                                          empty: isComposerTextEmpty(comment),
                                          style: localStyles.sendSlotMic,
                                      }
                            }
                            onSendSlotDictationChange={this.setMicInSendSlot}
                        />
                    </View>
                </View>
                <View style={[localStyles.buttonsContainer, oneRow && localStyles.buttonsContainerCompact]}>
                    <View
                        style={
                            hideTools
                                ? localStyles.hidden
                                : oneRow
                                  ? localStyles.inlineButtons
                                  : localStyles.buttonsLeft
                        }
                    >
                        {userGettingKarmaId ? (
                            <Hotkeys
                                keyName={'alt+1'}
                                onKeyDown={this.setKarma}
                                disabled={userIsAnonymous}
                                filter={e => true}
                            >
                                <Button
                                    icon={hasKarma ? 'thumbs-up-checked' : 'thumbs-up'}
                                    iconColor={colors.Text04}
                                    buttonStyle={{ backgroundColor: colors.Secondary200, marginRight: 4 }}
                                    onPress={this.setKarma}
                                    shortcutText={'1'}
                                    forceShowShortcut={true}
                                    disabled={userIsAnonymous}
                                />
                            </Hotkeys>
                        ) : null}
                        <Hotkeys
                            keyName={'alt+u'}
                            onKeyDown={toggleShowFileSelector}
                            disabled={userIsAnonymous}
                            filter={e => true}
                        >
                            <Button
                                icon={'folder-plus'}
                                iconColor={colors.Text04}
                                buttonStyle={{ backgroundColor: colors.Secondary200, marginRight: 4 }}
                                onPress={toggleShowFileSelector}
                                shortcutText={'U'}
                                forceShowShortcut={true}
                                disabled={userIsAnonymous}
                            />
                        </Hotkeys>
                        {objectType !== 'goals' && (
                            <Hotkeys
                                keyName={'alt+p'}
                                onKeyDown={() => this.setPrivacy(!isPrivate)}
                                disabled={userIsAnonymous}
                                filter={e => true}
                            >
                                <Button
                                    icon={isPrivate ? 'lock' : 'unlock'}
                                    iconColor={colors.Text04}
                                    buttonStyle={{ backgroundColor: colors.Secondary200, marginRight: 4 }}
                                    onPress={() => this.setPrivacy(!isPrivate)}
                                    shortcutText={'P'}
                                    forceShowShortcut={true}
                                    disabled={userIsAnonymous}
                                />
                            </Hotkeys>
                        )}
                        {showBotButton && !userIsAnonymous && (
                            <BotButtonWrapper
                                onSelectBotOption={this.onSelectBotOption}
                                inModal={true}
                                objectId={objectId}
                                projectId={projectId}
                                assistantId={assistantId}
                                objectType={objectType}
                                setAssistantId={setAssistantId}
                                assistantEnabled={isAssistantEnabled}
                                updateObjectState={updateObjectState}
                            />
                        )}
                    </View>
                    {toggleTools && (
                        <Button
                            testID="comment-composer-tools"
                            icon={this.state.toolsExpanded ? 'chevron-down' : 'more-vertical'}
                            iconColor={colors.Text04}
                            accessibilityRole="button"
                            accessibilityLabel={translate('More options')}
                            accessibilityState={{ expanded: this.state.toolsExpanded }}
                            buttonStyle={{ backgroundColor: 'transparent', marginRight: 4 }}
                            onPress={() => this.setState(state => ({ toolsExpanded: !state.toolsExpanded }))}
                        />
                    )}
                    {!hideDoneButton && (
                        <View style={localStyles.buttonsRight}>
                            <SubmitButton
                                onSubmit={this.done}
                                disabled={userIsAnonymous || disableDoneButton || !comment.trim()}
                                setShowRunOutGoalModal={setShowRunOutGoalModal}
                                showRunOutGoalModal={showRunOutGoalModal}
                                setDictationSlot={this.setSendDictationSlot}
                                micInSendSlot={this.state.micInSendSlot}
                            />
                        </View>
                    )}
                </View>
            </View>
        )
    }
}

const localStyles = StyleSheet.create({
    container: {
        borderWidth: 1,
        borderColor: themed.PopupFieldBorder,
        backgroundColor: themed.PopupFieldFill,
        borderRadius: 4,
    },
    // Compact: one row. Grow from zero: width 0 + flexGrow (web-bundler/index.html forces
    // flex-basis auto).
    containerCompact: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    inputContainerCompact: {
        width: 0,
        flexGrow: 1,
        minWidth: 0,
        paddingBottom: 3,
    },
    inlineButtons: {
        flexDirection: 'row',
        marginRight: 4,
    },
    field: {
        marginBottom: 8,
        minHeight: 38,
    },
    fieldCompact: {
        minHeight: 38,
    },
    buttonsContainerCompact: {
        flexShrink: 0,
        backgroundColor: 'transparent',
        paddingVertical: 4,
        paddingHorizontal: 4,
    },
    hidden: {
        display: 'none',
    },
    inputContainer: {
        paddingTop: 3,
        paddingBottom: 5,
        paddingLeft: 16,
        // 8, not 16: the dictation mic anchors to the input frame's right edge, and 16 left it
        // indented against the button bar below (paddingHorizontal 8). The typed text keeps its
        // clearance through the reserved mic strip inside the editor (.ql-editorWithDictation).
        paddingRight: 8,
    },
    textInputText: {
        ...styles.body1,
        color: '#ffffff',
    },
    buttonsContainer: {
        flexDirection: 'row',
        backgroundColor: themed.PopupField,
        paddingVertical: 8,
        paddingHorizontal: 8,
    },
    buttonsLeft: {
        flexDirection: 'row',
        flex: 1,
    },
    buttonsRight: {},
    // The size and corners of the primary Button the submit button is (AT-3025).
    sendSlotMic: {
        minWidth: 40,
        height: 40,
        borderRadius: 4,
        paddingHorizontal: 12,
    },
})
