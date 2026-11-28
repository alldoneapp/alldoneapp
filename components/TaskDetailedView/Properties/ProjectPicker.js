import React, { useRef, useState } from 'react'
import AppPopover from '../../UIComponents/ModalShell/AppPopover'

import Button from '../../UIControls/Button'
import SelectProjectModal from '../../UIComponents/FloatModals/SelectProjectModal/SelectProjectModal'

import { useSelector } from 'react-redux'
import { translate } from '../../../i18n/TranslationService'
import { shrinkTagText } from '../../../functions/Utils/parseTextUtils'

export default function ProjectPicker({
    project,
    item,
    disabled,
    taskProjectMoveHandoff,
    taskProjectMovePending,
    onTaskProjectMoveStarted,
    onTaskProjectMoveEnqueued,
    onTaskProjectMoveEnqueueFailed,
}) {
    const mobile = useSelector(state => state.smallScreenNavigation)
    const buttonRef = useRef()
    // AT-3188: like the goal row, the project row shows the user's choice at once. While the
    // background move runs (and after its 90s notice) the row names the destination; a failed
    // move ends the handoff, so the row falls back to the current project and the DV reports it.
    const movingTo = taskProjectMoveHandoff?.targetProject
    const shownProject = movingTo?.name ? movingTo : project
    const name = shownProject?.name ? shownProject.name : translate('Project')
    const color = shownProject?.color ? shownProject.color : '#06EEC1'

    const [showPopup, setShowPopup] = useState(false)
    const [noteMoveTarget, setNoteMoveTarget] = useState(null)
    const noteMovePending = !!noteMoveTarget

    const closePopover = () => {
        setShowPopup(false)
    }

    const openPopover = () => {
        setShowPopup(true)
        buttonRef?.current?.blur()
    }

    return (
        <AppPopover
            content={
                showPopup && (
                    <SelectProjectModal
                        item={item}
                        project={project}
                        closePopover={closePopover}
                        onTaskProjectMoveStarted={onTaskProjectMoveStarted}
                        onTaskProjectMoveEnqueued={onTaskProjectMoveEnqueued}
                        onTaskProjectMoveEnqueueFailed={onTaskProjectMoveEnqueueFailed}
                        onNoteProjectMoveStarted={setNoteMoveTarget}
                        onNoteProjectMoveFinished={() => setNoteMoveTarget(null)}
                    />
                )
            }
            onClickOutside={closePopover}
            isOpen={showPopup}
            position={['left', 'bottom', 'right', 'top']}
            align={'end'}
            padding={4}
            contentLocation={mobile ? null : undefined}
        >
            <Button
                ref={buttonRef}
                type={'ghost'}
                title={shrinkTagText(name)}
                color={color}
                onPress={openPopover}
                buttonStyle={{ maxWidth: 240 }}
                disabled={disabled || noteMovePending}
                processing={noteMovePending}
                processingTitle={shrinkTagText(name)}
                accessibilityLabel={
                    noteMovePending
                        ? translate('Moving to projectName', { projectName: noteMoveTarget.name || '' })
                        : taskProjectMovePending
                          ? translate('Moving task to projectName', {
                                projectName: taskProjectMoveHandoff?.targetProject?.name || '',
                            })
                          : undefined
                }
            />
        </AppPopover>
    )
}
