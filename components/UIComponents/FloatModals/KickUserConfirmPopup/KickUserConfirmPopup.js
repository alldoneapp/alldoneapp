import React, { useState, useEffect } from 'react'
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
import { unwatch, watchProject } from '../../../../utils/backends/firestore'
import { canDeleteMemberContent, kickUserFromProject } from '../../../../utils/backends/Users/usersFirestore'

// AT-3189: "Remove from project" / "Leave project" keeps the member's contributions by default.
// Deleting them is a separate opt-in (only for the member themselves or the project creator) that
// needs a second, explicit confirmation before anything is sent.
export default function KickUserConfirmPopup({ projectId, userId, hidePopup }) {
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const [inProgress, setInProgress] = useState(false)
    const [deleteContent, setDeleteContent] = useState(false)
    const [confirmingDeletion, setConfirmingDeletion] = useState(false)
    const [parentTemplateCreatorId, setParentTemplateCreatorId] = useState(null)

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

    const confirmKickUser = async () => {
        if (inProgress) return
        const wantsDeletion = canDelete && deleteContent
        if (wantsDeletion && !confirmingDeletion) {
            setConfirmingDeletion(true)
            return
        }

        setInProgress(true)
        try {
            if (isLastUser) {
                await Backend.removeProject(projectId)
            } else {
                await kickUserFromProject(projectId, userId, { deleteContent: wantsDeletion && confirmingDeletion })
            }
            hidePopup()
        } catch (error) {
            console.error('Removing the project member failed', error)
            setInProgress(false)
        }
    }

    const sidebarOpenStyle = smallScreenNavigation ? null : { marginLeft: 300 }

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
