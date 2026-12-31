import React from 'react'
import { FLAT_LEADING_WIDTH, flatListStyles, useFlatList } from '../../../flatList'
import { Animated, StyleSheet, TouchableOpacity } from 'react-native'

import CheckBox from '../../../../CheckBox'
import { colors } from '../../../../styles/global'
import Icon from '../../../../Icon'
import ActionPopupIndicator from './ActionPopupIndicator'
import AiStepCheckBox from './AiStepCheckBox'
import FlatStepBox, { STEP_AI, STEP_AI_RUNNING, STEP_WAITING } from './FlatStepBox'
import TaskCompletionCelebration from './TaskCompletionCelebration'
import { translate } from '../../../../../i18n/TranslationService'

export default function CheckBoxContainer({
    isSubtask,
    isObservedTask,
    isToReviewTask,
    isSuggested,
    isActiveOrganizeMode,
    checkOnDrag,
    highlightColor,
    accessGranted,
    pending,
    showWorkflowIndicator,
    showEmailCompletionIndicator,
    showMeetingReviewIndicator,
    isNextStepAi,
    aiStepRunning,
    // AT-3448, flat list: the assistant or its VM works on this task, whoever's turn it is.
    aiWorking,
    onCheckboxPress,
    checkBoxIdRef,
    checked,
    loggedUserCanUpdateObject,
    completionCelebration,
}) {
    const flat = useFlatList()
    const needToShowAnInteractionModal =
        !isSubtask &&
        (pending ||
            isToReviewTask ||
            isSuggested ||
            isObservedTask ||
            showWorkflowIndicator ||
            showEmailCompletionIndicator ||
            // AT-3204 — a calendar task whose checkbox opens the meeting rating popup.
            !!showMeetingReviewIndicator)

    const showsPlainCheckBox = !pending && !(isNextStepAi && (!checked || aiStepRunning))
    // AT-2404 — the celebration draws a green check over the checkbox, so it may only run when the
    // checkbox is what is actually rendered. The clock (a task waiting on someone else) and the AI
    // step control are different affordances with their own state; covering either with a "done"
    // tile would say something untrue about what just happened.
    const celebration = completionCelebration && showsPlainCheckBox ? completionCelebration : null

    const getFlatStep = () => {
        if (!flat) return null
        if (aiStepRunning || (aiWorking && !checked)) return STEP_AI_RUNNING
        if (showsPlainCheckBox) return null
        return pending ? STEP_WAITING : STEP_AI
    }
    const flatStep = getFlatStep()
    // The drag mode's round box keeps its own shape.
    const flatBox = flat && !isActiveOrganizeMode ? flatListStyles.checkBox : undefined

    return (
        <TouchableOpacity
            style={[localStyles.checkBox, isSubtask && subTaskStyles.checkBox, flat && localStyles.flatCheckBox]}
            hitSlop={flat ? FLAT_HIT_SLOP : undefined}
            accessible={!!isNextStepAi}
            accessibilityLabel={isNextStepAi ? translate('Run AI step') : undefined}
            title={isNextStepAi ? translate('Run AI step') : undefined}
            activeOpacity={0.35}
            onPress={() => onCheckboxPress(needToShowAnInteractionModal)}
            onLongPress={() => onCheckboxPress(true)}
            disabled={!accessGranted || !loggedUserCanUpdateObject}
        >
            {flatStep ? (
                <FlatStepBox step={flatStep} />
            ) : pending ? (
                <Icon name={'clock'} size={24} color={colors.Text03} />
            ) : isNextStepAi && (!checked || aiStepRunning) ? (
                <AiStepCheckBox running={aiStepRunning} />
            ) : celebration ? (
                // The punch is applied to the real checkbox rather than to the overlay, so what
                // squashes and springs back is the element the finger landed on.
                <Animated.View
                    testID="task-completion-checkbox-punch"
                    style={{ transform: [{ scale: celebration.punch }] }}
                >
                    <CheckBox
                        checked={checked}
                        checkOnDrag={checkOnDrag}
                        isSubtask={isSubtask && !flat}
                        externalContainerStyle={flatBox}
                        dragMode={isActiveOrganizeMode}
                        checkBoxId={checkBoxIdRef.current}
                    />
                </Animated.View>
            ) : (
                <CheckBox
                    checked={checked}
                    checkOnDrag={checkOnDrag}
                    isSubtask={isSubtask && !flat}
                    externalContainerStyle={flatBox}
                    dragMode={isActiveOrganizeMode}
                    checkBoxId={checkBoxIdRef.current}
                />
            )}
            {celebration && (
                <TaskCompletionCelebration
                    punch={celebration.punch}
                    burst={celebration.burst}
                    opacity={celebration.opacity}
                    animated={celebration.animated}
                    isSubtask={isSubtask}
                    flatSize={flat ? FLAT_LEADING_WIDTH : undefined}
                />
            )}
            {!flat && <ActionPopupIndicator visible={needToShowAnInteractionModal} borderColor={highlightColor} />}
        </TouchableOpacity>
    )
}

const FLAT_HIT_SLOP = { top: 10, bottom: 10, left: 14, right: 6 }

const localStyles = StyleSheet.create({
    // As high as a title line, so it is centred on the first one.
    flatCheckBox: {
        marginTop: 0,
    },
    checkBox: {
        marginTop: 8,
    },
})

const subTaskStyles = StyleSheet.create({
    checkBox: {
        marginTop: 10,
    },
})
