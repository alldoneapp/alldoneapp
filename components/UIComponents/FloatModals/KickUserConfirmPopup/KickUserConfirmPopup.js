import React, { useState, useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'
import v4 from 'uuid/v4'

import { colors } from '../../../styles/global'
import store from '../../../../redux/store'
import ProjectHelper from '../../../SettingsView/ProjectsSettings/ProjectHelper'
import Backend from '../../../../utils/BackendBridge'
import { applyPopoverWidth } from '../../../../utils/HelperFunctions'
import Header from './Header'
import ButtonsArea from './ButtonsArea'
import DeleteContentItem from './DeleteContentItem'
import RemovalStatus, { REMOVAL_PHASES } from './RemovalStatus'
import { reloadApp, unwatch, watchProject } from '../../../../utils/backends/firestore'
import {
    MEMBER_REMOVAL_SLOW_AFTER_MS,
    MEMBER_REMOVAL_STATES,
    canDeleteMemberContent,
    createMemberRemovalOperationId,
    runProjectMemberRemoval,
} from '../../../../utils/backends/Projects/projectMemberRemoval'

// AT-3189: "Remove from project" / "Leave project" keeps the member's contributions by default.
// Deleting them is a separate opt-in (only for the member themselves or the project creator) that
// needs a second, explicit confirmation before anything is sent.
//
// Follow-up: the removal is one server operation (removeProjectMemberSecondGen). The dialog stays
// in a progress state until the server reports it completed, says "still finishing" when it takes
// long or the connection drops (the server carries on), and reports a failure with a retry that
// resumes the same operation. One operation id per dialog: a repeated press or a retry can never
// start a second removal.
export default function KickUserConfirmPopup({ projectId, userId, hidePopup }) {
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const [inProgress, setInProgress] = useState(false)
    const [deleteContent, setDeleteContent] = useState(false)
    const [confirmingDeletion, setConfirmingDeletion] = useState(false)
    const [parentTemplateCreatorId, setParentTemplateCreatorId] = useState(null)
    const [removal, setRemoval] = useState(null)

    const operationIdRef = useRef(null)
    const abortRef = useRef(null)
    const submittingRef = useRef(false)
    const slowTimerRef = useRef(null)

    const project = ProjectHelper.getProjectById(projectId)

    const checkIfUserIsLastUser = () => {
        if (!project) return false
        if (parentTemplateCreatorId) {
            const { administratorUser } = store.getState()
            return (
                project.userIds.filter(
                    uid => uid !== userId && uid !== parentTemplateCreatorId && uid !== administratorUser.uid
                ).length === 0
            )
        } else {
            return project.userIds.filter(uid => uid !== userId).length === 0
        }
    }

    const isLastUser = checkIfUserIsLastUser()
    const isSelf = loggedUserId === userId
    const canDelete = !isLastUser && canDeleteMemberContent(project, loggedUserId, userId)

    const updateParentTemplateCreatorId = template => {
        setParentTemplateCreatorId(template ? template.templateCreatorId : '')
    }

    useEffect(() => {
        if (project && project.parentTemplateId) {
            const watcherKey = v4()
            watchProject(project.parentTemplateId, updateParentTemplateCreatorId, watcherKey)
            return () => {
                unwatch(watcherKey)
            }
        } else {
            setParentTemplateCreatorId('')
        }
    }, [])

    // Closing the dialog stops following the operation; the server finishes it regardless.
    useEffect(
        () => () => {
            if (abortRef.current) abortRef.current.abort()
            clearTimeout(slowTimerRef.current)
        },
        []
    )

    const runRemoval = async wantsDeletion => {
        if (submittingRef.current) return
        submittingRef.current = true
        if (!operationIdRef.current) operationIdRef.current = createMemberRemovalOperationId()
        const controller = new AbortController()
        abortRef.current = controller

        setRemoval({ phase: REMOVAL_PHASES.WORKING, deleteContent: wantsDeletion })
        clearTimeout(slowTimerRef.current)
        slowTimerRef.current = setTimeout(() => {
            setRemoval(current =>
                current && current.phase === REMOVAL_PHASES.WORKING
                    ? { ...current, phase: REMOVAL_PHASES.SLOW }
                    : current
            )
        }, MEMBER_REMOVAL_SLOW_AFTER_MS)

        const outcome = await runProjectMemberRemoval(
            { projectId, userId, deleteContent: wantsDeletion, operationId: operationIdRef.current },
            {
                signal: controller.signal,
                onUpdate: update => {
                    if (update.ambiguous) {
                        setRemoval(current => ({ ...current, phase: REMOVAL_PHASES.SLOW, ambiguous: true }))
                    }
                },
            }
        )
        clearTimeout(slowTimerRef.current)
        submittingRef.current = false
        if (controller.signal.aborted) return

        if (outcome.state === MEMBER_REMOVAL_STATES.COMPLETED) {
            setRemoval({ phase: REMOVAL_PHASES.COMPLETED, deleteContent: wantsDeletion })
        } else {
            if (!outcome.retryable) operationIdRef.current = null
            setRemoval({
                phase: REMOVAL_PHASES.FAILED,
                deleteContent: wantsDeletion,
                failure: {
                    reason: outcome.reason,
                    retryable: !!outcome.retryable,
                    membershipRemoved: !!outcome.membershipRemoved,
                },
            })
        }
    }

    const confirmKickUser = async () => {
        if (inProgress || submittingRef.current) return
        const wantsDeletion = canDelete && deleteContent
        if (wantsDeletion && !confirmingDeletion) {
            setConfirmingDeletion(true)
            return
        }

        if (isLastUser) {
            setInProgress(true)
            try {
                await Backend.removeProject(projectId)
                hidePopup()
            } catch (error) {
                console.error('Removing the project failed', error)
                setInProgress(false)
            }
            return
        }
        await runRemoval(wantsDeletion && confirmingDeletion)
    }

    const closeDialog = () => {
        if (abortRef.current) abortRef.current.abort()
        hidePopup()
    }

    const finishDialog = () => {
        hidePopup()
        // Leaving takes the project away from this app; start again without it.
        if (isSelf) reloadApp()
    }

    const sidebarOpenStyle = smallScreenNavigation ? null : { marginLeft: 300 }

    if (removal) {
        return (
            <View style={[localStyles.container, applyPopoverWidth(), sidebarOpenStyle]}>
                <RemovalStatus
                    phase={removal.phase}
                    isSelf={isSelf}
                    deleteContent={removal.deleteContent}
                    ambiguous={removal.ambiguous}
                    failure={removal.failure}
                    onClose={closeDialog}
                    onRetry={() => runRemoval(removal.deleteContent)}
                    onDone={finishDialog}
                />
            </View>
        )
    }

    const proceedTitle = isLastUser
        ? 'Proceed'
        : confirmingDeletion
          ? 'memberRemoval delete button'
          : deleteContent && canDelete
            ? 'memberRemoval continue button'
            : isSelf
              ? 'memberRemoval leave button'
              : 'memberRemoval remove button'

    return (
        <View style={[localStyles.container, applyPopoverWidth(), sidebarOpenStyle]}>
            <Header isLastUser={isLastUser} isSelf={isSelf} confirmingDeletion={confirmingDeletion} />
            {canDelete && !confirmingDeletion && (
                <DeleteContentItem
                    isSelf={isSelf}
                    checked={deleteContent}
                    onToggle={() => setDeleteContent(value => !value)}
                    inProgress={inProgress}
                />
            )}
            <ButtonsArea
                executeTrigger={confirmKickUser}
                inProgress={inProgress}
                hidePopup={hidePopup}
                onBack={confirmingDeletion ? () => setConfirmingDeletion(false) : null}
                proceedTitle={proceedTitle}
                // The irreversible step needs a click; Enter must not delete content.
                submitOnEnter={!confirmingDeletion}
                disabled={parentTemplateCreatorId === null}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        backgroundColor: colors.Secondary400,
        boxShadow: '0px 16px 24px rgba(0,0,0,0.04)',
        borderRadius: 4,
        alignItems: 'center',
    },
})
