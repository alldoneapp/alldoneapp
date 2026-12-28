import React from 'react'
import { StyleSheet, View } from 'react-native'

import Button from '../UIControls/Button'
import { OPEN_STEP } from '../TaskListView/Utils/TasksHelper'
import { translate } from '../../i18n/TranslationService'
import { WORKFLOW_BACKWARD, WORKFLOW_FORWARD } from './workflowDirections'

export const getWorkflowBarActionLabels = ({ currentStep, backwardStepName, forwardStepName }) => {
    const forwardAction = translate(currentStep === OPEN_STEP ? 'Go to next step' : 'Send forward')
    const backwardAction = translate('Send back')
    const withTarget = (action, step) =>
        step ? translate('Workflow action with target step', { action, step }) : action

    return {
        forwardAction,
        backwardAction,
        forwardLabel: withTarget(forwardAction, forwardStepName),
        backwardLabel: withTarget(backwardAction, backwardStepName),
        // What the buttons show: the destination step itself; the arrow already says which way.
        // Only a destination without a name falls back to the action text.
        forwardTitle: forwardStepName || forwardAction,
        backwardTitle: backwardStepName || backwardAction,
    }
}

/**
 * The one-row Back / Forward pair of the task view's slim workflow bar (AT-3081).
 *
 * Same moves and the same visibility rules as `MainButtons` (no Back on Open, no Forward on Done),
 * but 32px tall and on the same row as the current-step selector instead of a 52px two-line pair
 * under it. Each button shows only the name of the step it moves the task to, behind an arrow
 * ("← AI: please build", "→ Check what AI did"): the words "Send back" / "Send forward" cost the
 * room the step name needs. On narrow screens Back shrinks to its arrow and Forward keeps the step
 * name. The full "action: destination" text is always the accessible name.
 *
 * `fullWidth` (AT-3352): the pair has a row of its own under the selector and fills it.
 */
export default function WorkflowBarButtons({
    currentStep,
    onDonePress,
    disabled,
    narrow = false,
    fullWidth = false,
    backwardStepName,
    forwardStepName,
    hideForwardButton = false,
}) {
    const { backwardLabel, forwardLabel, backwardTitle, forwardTitle } = getWorkflowBarActionLabels({
        currentStep,
        backwardStepName,
        forwardStepName,
    })
    const showBackward = currentStep !== OPEN_STEP

    return (
        <View
            testID="workflow-bar-buttons"
            style={[localStyles.container, fullWidth && localStyles.fullWidthContainer]}
        >
            {showBackward && (
                <Button
                    testID="workflow-bar-backward"
                    type={'secondary'}
                    icon={'arrow-left'}
                    iconSize={16}
                    iconGap={6}
                    title={narrow ? null : backwardTitle}
                    disabled={disabled}
                    onPress={() => onDonePress(WORKFLOW_BACKWARD)}
                    buttonStyle={[
                        localStyles.button,
                        !narrow && localStyles.labelledButton,
                        fullWidth && localStyles.fullWidthButton,
                        fullWidth && localStyles.firstButton,
                    ]}
                    titleStyle={localStyles.title}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={backwardLabel}
                    accessibilityState={{ disabled: !!disabled }}
                />
            )}
            {!hideForwardButton && (
                <Button
                    testID="workflow-bar-forward"
                    type={'primary'}
                    icon={'arrow-right'}
                    iconSize={16}
                    iconGap={6}
                    title={forwardTitle}
                    disabled={disabled}
                    onPress={() => onDonePress(WORKFLOW_FORWARD)}
                    buttonStyle={[
                        localStyles.button,
                        localStyles.labelledButton,
                        fullWidth && localStyles.fullWidthButton,
                        fullWidth && !showBackward && localStyles.firstButton,
                    ]}
                    titleStyle={localStyles.title}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={forwardLabel}
                    accessibilityState={{ disabled: !!disabled }}
                />
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 1,
        minWidth: 0,
        // Leave the selector at least half of a wide row; long step names truncate instead.
        maxWidth: '60%',
    },
    button: {
        alignSelf: 'center',
        height: 32,
        maxHeight: 32,
        minHeight: 32,
        marginLeft: 8,
        paddingVertical: 0,
        flexShrink: 1,
        minWidth: 0,
    },
    fullWidthContainer: {
        maxWidth: '100%',
        width: '100%',
    },
    // Both grow by the same amount on top of their label, so the longer step name keeps more room.
    fullWidthButton: {
        flexGrow: 1,
    },
    firstButton: {
        marginLeft: 0,
    },
    labelledButton: {
        paddingLeft: 8,
        paddingRight: 12,
    },
    title: {
        flexShrink: 1,
        minWidth: 0,
    },
})
