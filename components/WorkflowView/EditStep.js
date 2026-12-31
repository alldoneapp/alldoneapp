import React, { Component } from 'react'
import { Keyboard, StyleSheet, Text, View } from 'react-native'
import Hotkeys from 'react-hot-keys'

import Button from '../UIControls/Button'
import Icon from '../Icon'
import store from '../../redux/store'
import { setWorkflowStep, showConfirmPopup, showFloatPopup } from '../../redux/actions'
import styles, { colors } from '../styles/global'
import SendTo from './SendTo'
import { CONFIRM_POPUP_TRIGGER_DELETE_WORKFLOW_STEP, CONFIRM_POPUP_TRIGGER_INFO } from '../UIComponents/ConfirmPopup'
import { execShortcutFn } from '../../utils/HelperFunctions'
import CustomTextInput3 from '../Feeds/CommentsTextInput/CustomTextInput3'
import { FEED_USER_WORKFLOW_CHANGED } from '../Feeds/Utils/FeedsConstants'
import { translate } from '../../i18n/TranslationService'
import { createWorkflowStepFeed, createWorkflowStepFeedChangeTitle } from '../../utils/backends/Users/userUpdates'
import { addUserWorkflowStep, modifyUserWorkflowStep } from '../../utils/backends/Users/usersFirestore'
import { createSingleFlightSubmit } from '../../hooks/useSingleFlightSubmit'
import {
    addAssistantWorkflowStep,
    modifyAssistantWorkflowStep,
} from '../../utils/backends/Assistants/assistantsFirestore'
import AiStepAction from './AiStepAction/AiStepAction'
import { aiStepFieldsChanged, isAiWorkflowStep } from './workflowStepHelper'

import { themed } from '../../Themes/colorMode'

/*user,
step,
steps,
stepNumber,
projectIndex,
startUpdatingStepIndicator,
onDoneUpdatingStep,
onCancelAction,
formType,
style,*/

class EditStep extends Component {
    constructor(props) {
        super(props)
        const storeState = store.getState()

        this.state = {
            mounted: false,
            description: this.props.step ? this.props.step.description : '',
            loggedUser: storeState.loggedUser,
            smallScreen: storeState.smallScreen,
            isMiddleScreen: storeState.isMiddleScreen,
            showFloatPopup: storeState.showFloatPopup,
            loggedUserProjects: storeState.loggedUserProjects,
            workflowStep: storeState.workflowStep,
            unsubscribe: store.subscribe(this.updateState),
        }

        this.delBtnRef = React.createRef()
        this.textInput = React.createRef()
    }

    componentDidMount() {
        const { step } = this.props
        const { loggedUser } = this.state
        let defaultStep = {}

        if (step) {
            defaultStep = step
        } else {
            defaultStep = {
                reviewerUid: loggedUser.uid,
            }
        }
        store.dispatch(setWorkflowStep(defaultStep))
        document.addEventListener('keydown', this.onInputKeyPress)
        this.setState({ mounted: true })
    }

    componentWillUnmount() {
        document.removeEventListener('keydown', this.onInputKeyPress)
        this.state.unsubscribe()
    }

    updateState = () => {
        const storeState = store.getState()

        this.setState({
            loggedUser: storeState.loggedUser,
            smallScreen: storeState.smallScreen,
            isMiddleScreen: storeState.isMiddleScreen,
            showFloatPopup: storeState.showFloatPopup,
            loggedUserProjects: storeState.loggedUserProjects,
            workflowStep: storeState.workflowStep,
        })

        if (storeState.showGlobalSearchPopup) {
            const { onCancelAction } = this.props
            onCancelAction()
        }
    }

    // An AI step with no prompt would run nothing and hand the task straight on, so saving one is
    // blocked. Clearing the description means "delete", which stays allowed either way.
    isAiStepIncomplete = () => {
        const { formType } = this.props
        const { workflowStep, description } = this.state
        const isDeleting = formType === 'edit' && description.length === 0

        return !isDeleting && isAiWorkflowStep(workflowStep) && !(workflowStep.aiPrompt || '').trim()
    }

    enterKeyAction = () => {
        const { onCancelAction, formType, step } = this.props
        const { workflowStep, description, showFloatPopup } = this.state
        const validNew = formType === 'new' && description.length > 0
        const validEdit =
            formType === 'edit' &&
            (workflowStep.reviewerUid !== step.reviewerUid ||
                description !== step.description ||
                aiStepFieldsChanged(workflowStep, step))

        if (showFloatPopup <= 0 && !this.isAiStepIncomplete() && (validNew || validEdit)) {
            this.modifyWorkflowStep()
            // onCancelAction()
            Keyboard.dismiss()
        }
    }

    onInputKeyPress = ({ key }) => {
        if (key === 'Enter') {
            this.enterKeyAction()
        }
    }

    onChangeInputText = text => {
        this.setState({ description: text })
    }

    submitOnce = createSingleFlightSubmit(submission => submission())

    modifyWorkflowStep = () => {
        const {
            user,
            step,
            projectIndex,
            startUpdatingStepIndicator,
            onDoneUpdatingStep,
            onCancelAction,
            formType,
            ownerType,
            lockedStep,
        } = this.props
        const { description, loggedUser, loggedUserProjects, workflowStep } = this.state
        const project = loggedUserProjects[projectIndex]
        const isAssistantWorkflow = ownerType === 'assistant'

        if (formType === 'new' && description.length > 0) {
            // Enter reaches this editor through both the document listener and
            // Quill's newline callback, so adding a step is guarded against
            // duplicated in flight submissions.
            this.submitOnce(() => {
                const stepCopy = {
                    ...workflowStep,
                    description,
                    addedById: loggedUser.uid,
                    date: Date.now(),
                }
                const creation = isAssistantWorkflow
                    ? addAssistantWorkflowStep(project.id, user.uid, stepCopy)
                    : addUserWorkflowStep(project.id, user.uid, stepCopy)
                onCancelAction()
                return creation
            })
        } else if (formType === 'edit') {
            if (description.length === 0) {
                if (!lockedStep) this.deleteStep()
            } else {
                if (startUpdatingStepIndicator) startUpdatingStepIndicator()
                const stepCopy =
                    workflowStep.reviewerUid !== undefined
                        ? {
                              ...workflowStep,
                              description,
                              addedById: loggedUser.uid,
                              date: Date.now(),
                          }
                        : {
                              // Reviewer picker was never opened: keep the step's existing reviewer
                              // and AI action rather than dropping them.
                              ...step,
                              description: description,
                              addedById: loggedUser.uid,
                              date: Date.now(),
                          }
                const updatePromise = isAssistantWorkflow
                    ? modifyAssistantWorkflowStep(project.id, user.uid, step.id, stepCopy, step.reviewerUid)
                    : modifyUserWorkflowStep(project.id, user.uid, step.id, stepCopy, step.reviewerUid)
                updatePromise
                    .then(() => {
                        if (!isAssistantWorkflow) this.createUpdateFeeds(project.id, stepCopy)
                    }, this.showUpdateError)
                    .then(onDoneUpdatingStep)
                onCancelAction()
            }
        }
        Keyboard.dismiss()
    }

    createUpdateFeeds = (projectId, stepCopy) => {
        const { user, step } = this.props
        if (stepCopy.reviewerUid !== step.reviewerUid) {
            createWorkflowStepFeed(
                projectId,
                step.reviewerUid,
                user.uid,
                step.description,
                FEED_USER_WORKFLOW_CHANGED,
                stepCopy.reviewerUid
            )
        }
        if (stepCopy.description !== step.description) {
            createWorkflowStepFeedChangeTitle(
                projectId,
                step.reviewerUid,
                user.uid,
                step.description,
                stepCopy.description
            )
        }
    }

    // The editor is closed by the time the save settles, so the failure needs a popup of its own.
    showUpdateError = error => {
        console.error('Could not save workflow step', error)
        store.dispatch([
            showFloatPopup(),
            showConfirmPopup({
                trigger: CONFIRM_POPUP_TRIGGER_INFO,
                object: {
                    headerText: 'The workflow step could not be saved',
                    headerQuestion: 'Your change was not applied. Please try again.',
                },
            }),
        ])
    }

    deleteStep = () => {
        const { user, step, steps, projectIndex, ownerType, lockedStep } = this.props
        if (lockedStep) return
        store.dispatch([
            showFloatPopup(),
            showConfirmPopup({
                trigger: CONFIRM_POPUP_TRIGGER_DELETE_WORKFLOW_STEP,
                object: {
                    projectIndex: projectIndex,
                    userUid: user.uid,
                    stepId: step.id,
                    steps: steps,
                    reviewerUid: step.reviewerUid,
                    ownerType,
                },
            }),
        ])
    }

    focusInput = () => {
        this.textInput?.current?.focus()
    }

    render() {
        const { user, step, stepNumber, projectIndex, onCancelAction, formType, style, lockedReviewer, lockedStep } =
            this.props
        const { mounted, description, smallScreen, isMiddleScreen, workflowStep } = this.state
        const buttonItemStyle = { marginRight: smallScreen ? 8 : 4 }
        const disabled1 = formType === 'new' && description.length === 0
        const disabled2 =
            formType === 'edit' &&
            workflowStep.reviewerUid === step.reviewerUid &&
            description === step.description &&
            !aiStepFieldsChanged(workflowStep, step)
        const disabled3 = this.isAiStepIncomplete()
        const disabled4 = lockedStep && description.length === 0

        return (
            <View
                style={[
                    localStyles.container,
                    isMiddleScreen ? localStyles.containerUnderBreakpoint : undefined,
                    style,
                ]}
            >
                <View style={[localStyles.inputContainer]}>
                    <View style={[localStyles.icon, formType === 'new' ? localStyles.iconNew : undefined]}>
                        {formType === 'new' ? <Icon name={'plus-square'} size={24} color={colors.Primary100} /> : null}
                    </View>
                    {formType === 'edit' && (
                        <View style={[localStyles.numberContainer, { marginLeft: isMiddleScreen ? 14 : 24 }]}>
                            <Text style={[styles.subtitle1, { color: 'white' }]}>{stepNumber}</Text>
                        </View>
                    )}
                    <CustomTextInput3
                        ref={this.textInput}
                        initialTextExtended={step !== undefined ? step.description : ''}
                        returnKeyType={'done'}
                        placeholder={translate('Type to add new step')}
                        containerStyle={[
                            localStyles.input,
                            formType === 'edit' ? localStyles.inputEdit : null,
                            isMiddleScreen ? localStyles.inputUnderBreakpoint : undefined,
                            isMiddleScreen && formType === 'edit' ? localStyles.inputEditUnderBreakpoint : null,
                        ]}
                        autoFocus={true}
                        multiline={true}
                        numberOfLines={2}
                        // onKeyPress={this.onInputKeyPress}
                        onChangeText={this.onChangeInputText}
                        placeholderTextColor={colors.Text03}
                        disabledTags={true}
                        selection={mounted ? undefined : { start: description.length, end: description.length }}
                        forceTriggerEnterActionForBreakLines={this.enterKeyAction}
                    />
                </View>
                <View style={localStyles.buttonContainer}>
                    <View style={[localStyles.buttonSection]}>
                        <View style={[localStyles.buttonSection, isMiddleScreen ? undefined : { marginRight: 32 }]}>
                            <SendTo
                                defaultReviewer={workflowStep?.hasOwnProperty('reviewerUid') ? workflowStep : undefined}
                                currentUser={user}
                                projectIndex={projectIndex}
                                onChangeValue={this.focusInput}
                                disabled={lockedReviewer}
                            />

                            {isAiWorkflowStep(workflowStep) && (
                                <AiStepAction
                                    projectId={this.state.loggedUserProjects[projectIndex].id}
                                    onChangeValue={this.focusInput}
                                />
                            )}

                            {formType === 'edit' && !lockedStep && (
                                <Hotkeys
                                    keyName={'alt+Del'}
                                    onKeyDown={(sht, event) =>
                                        execShortcutFn(this.delBtnRef.current, this.deleteStep, event)
                                    }
                                    filter={e => true}
                                >
                                    <Button
                                        ref={this.delBtnRef}
                                        type={'ghost'}
                                        icon={'trash-2'}
                                        buttonStyle={buttonItemStyle}
                                        noBorder={smallScreen}
                                        onPress={this.deleteStep}
                                        accessible={false}
                                        shortcutText={'Del'}
                                    />
                                </Hotkeys>
                            )}
                        </View>
                    </View>

                    <View style={[localStyles.buttonSection, localStyles.buttonSectionRight]}>
                        {smallScreen ? undefined : (
                            <Button
                                title={translate('Cancel')}
                                type={'secondary'}
                                buttonStyle={buttonItemStyle}
                                onPress={onCancelAction}
                                shortcutText={'Esc'}
                            />
                        )}

                        <Button
                            title={
                                smallScreen
                                    ? null
                                    : translate(
                                          formType === 'new'
                                              ? `Add Step`
                                              : description.length === 0
                                                ? 'Delete step'
                                                : 'Save step'
                                      )
                            }
                            type={formType === 'edit' && description === '' ? 'danger' : 'primary'}
                            icon={
                                smallScreen
                                    ? formType === 'edit' && description === ''
                                        ? 'trash-2'
                                        : formType === 'new'
                                          ? 'plus'
                                          : 'save'
                                    : null
                            }
                            onPress={this.modifyWorkflowStep}
                            disabled={disabled1 || disabled2 || disabled3 || disabled4}
                            accessible={false}
                            shortcutText={'Enter'}
                        />
                    </View>
                </View>
            </View>
        )
    }
}
export default EditStep

const localStyles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: themed.Surface,
        borderWidth: 1,
        borderStyle: 'solid',
        borderColor: colors.Grey200,
        borderRadius: 4,
        boxShadow: '0px 4px 8px rgba(0,0,0,0.08)',
        elevation: 3,
        marginLeft: -16,
        marginRight: -16,
        marginBottom: 16,
    },
    containerUnderBreakpoint: {
        marginLeft: -8,
        marginRight: -8,
    },
    buttonContainer: {
        flex: 1,
        flexDirection: 'row',
        backgroundColor: colors.Grey100,
        borderTopWidth: 1,
        borderStyle: 'solid',
        borderTopColor: colors.Gray300,
        paddingVertical: 8,
        paddingHorizontal: 9,
    },
    buttonSection: {
        flexDirection: 'row',
        flexGrow: 1,
    },
    buttonSectionRight: {
        justifyContent: 'flex-end',
    },
    inputContainer: {
        minHeight: 72,
        flexDirection: 'row',
    },
    icon: {
        position: 'absolute',
        padding: 0,
        margin: 0,
        left: 15,
        top: 11,
    },
    iconNew: {
        top: 11,
    },
    input: {
        ...styles.body1,
        paddingTop: 6,
        paddingBottom: 16,
        borderTopLeftRadius: 4,
        borderTopRightRadius: 4,
        paddingLeft: 63,
        paddingRight: 16,
    },
    inputEdit: {
        paddingLeft: 15,
    },
    inputUnderBreakpoint: {
        paddingLeft: 43,
        paddingRight: 8,
    },
    inputEditUnderBreakpoint: {
        paddingLeft: 5,
    },
    numberContainer: {
        width: 24,
        height: 24,
        backgroundColor: colors.UtilityBlue200,
        borderRadius: 2,
        marginTop: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
})
