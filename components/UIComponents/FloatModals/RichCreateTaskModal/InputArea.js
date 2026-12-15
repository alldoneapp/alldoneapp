import React, { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import styles, { colors } from '../../../styles/global'
import CustomTextInput3 from '../../../Feeds/CommentsTextInput/CustomTextInput3'
import { CREATE_TASK_MODAL_THEME } from '../../../Feeds/CommentsTextInput/textInputHelper'

export default function InputArea({
    compact,
    projectId,
    task,
    mentions,
    setMentions,
    onChangeInputText,
    enterKeyAction,
    setMentionsModalActive,
    pushToTalkHandoff,
    claimDictationBackgroundSubmit,
}) {
    const inputTask = useRef(null)

    // Quill may restore the caret before the capped scroll surface has resized.
    const revealCaret = () => {
        const editor = inputTask.current?.getEditor?.()
        if (editor?.hasFocus?.() && editor.scrollBoundaryElement) editor.scrollSelectionIntoView()
    }

    const getInitialText = () => {
        const { extendedName, name } = task
        if (name && extendedName) {
            const mentionRegExp = /@\S*$/
            const parts = extendedName.split(' ')
            const mentionMatch = parts[parts.length - 1].match(mentionRegExp)
            return `${extendedName}${mentionMatch ? '  ' : ' '}`
        }
        return ''
    }

    // PT-5424: a popup opened by holding the board's floating "+" is a voice capture that closes
    // again on release. Focusing the title there only pops up the phone's keyboard under the finger
    // (and resizes the sheet mid-dictation), so that popup never focuses its input.
    const focusOnOpen = !pushToTalkHandoff

    useEffect(() => {
        if (!focusOnOpen) return undefined
        const timer = setTimeout(() => {
            inputTask?.current?.focus()
        }, 1000)
        return () => clearTimeout(timer)
    }, [])

    return (
        <View style={localStyles.inputContainer}>
            <View style={{ marginBottom: compact ? 0 : 8, minHeight: 38 }}>
                <CustomTextInput3
                    ref={inputTask}
                    maxHeight={compact ? 66 : undefined}
                    onContentSizeChange={compact ? revealCaret : undefined}
                    placeholder={'Type to add task'}
                    placeholderTextColor={colors.Text03}
                    onChangeText={onChangeInputText}
                    multiline={true}
                    externalTextStyle={localStyles.textInputText}
                    caretColor="white"
                    autoFocus={focusOnOpen}
                    externalAlignment={{ paddingLeft: 0, paddingRight: 0 }}
                    containerStyle={{ marginRight: compact ? 0 : 20 }}
                    updateMentions={setMentions}
                    setMentionsModalActive={setMentionsModalActive}
                    initialTextExtended={getInitialText()}
                    initialMentions={mentions}
                    projectId={projectId}
                    styleTheme={CREATE_TASK_MODAL_THEME}
                    forceTriggerEnterActionForBreakLines={enterKeyAction}
                    pushToTalkHandoff={pushToTalkHandoff}
                    claimDictationBackgroundSubmit={claimDictationBackgroundSubmit}
                />
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    inputContainer: {
        paddingTop: 2,
        paddingHorizontal: 16,
    },
    textInputText: {
        ...styles.body1,
        color: '#ffffff',
    },
})
