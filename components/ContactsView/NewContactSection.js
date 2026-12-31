import React from 'react'
import { useSelector } from 'react-redux'

import DismissibleItem from '../UIComponents/DismissibleItem'
import EditContact from './EditContact'
import { useFlatEditorStyle } from '../TaskListView/flatList'

/** Holds the form for a new contact; the "+" in the project's strip opens it through `newItemRef`. */
export default function NewContactSection({ projectIndex, newItemRef }) {
    const editorStyle = useFlatEditorStyle()
    const loggedUserProjects = useSelector(state => state.loggedUserProjects)

    const onCloseInput = () => {
        newItemRef.current?.toggleModal()
    }

    return (
        <DismissibleItem
            ref={ref => {
                if (ref) newItemRef.current = ref
            }}
            defaultComponent={<></>}
            modalComponent={
                <EditContact
                    projectId={loggedUserProjects[projectIndex].id}
                    onCancelAction={onCloseInput}
                    isNew={true}
                    style={editorStyle}
                />
            }
        />
    )
}
