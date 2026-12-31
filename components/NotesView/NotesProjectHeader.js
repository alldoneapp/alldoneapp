import React from 'react'

import { translate } from '../../i18n/TranslationService'
import ProjectHeader from '../TaskListView/Header/ProjectHeader'
import FlatStripButton from '../TaskListView/Header/FlatStripButton'
import NoteMoreButton from '../UIComponents/FloatModals/MorePopupsOfMainViews/Notes/NoteMoreButton'
import useNotesAmount from './useNotesAmount'

/** The strip above a project's notes: name, number of notes, "+" and ⋮ (AT-3448). */
export default function NotesProjectHeader({ project, user, activeTab, inSelectedProject, onAddNote }) {
    const amount = useNotesAmount({ projectId: project.id, activeTab, inAllProjects: !inSelectedProject })

    return (
        <ProjectHeader
            projectIndex={project.index}
            projectId={project.id}
            amount={amount}
            customRight={
                <>
                    <FlatStripButton
                        label={translate('flatList new note')}
                        onPress={onAddNote}
                        testID={`add-note-${project.id}`}
                    />
                    <NoteMoreButton projectId={project.id} user={user} iconSize={20} />
                </>
            }
            showRootSectionNavigation={inSelectedProject}
        />
    )
}
