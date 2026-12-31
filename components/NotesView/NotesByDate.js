import React, { useEffect, useRef } from 'react'
import { View } from 'react-native'
import FlatHeading from '../TaskListView/FlatHeading'
import { flatListStyles, useFlatEditorStyle } from '../TaskListView/flatList'
import { getFlatDayText } from '../TaskListView/Header/flatDateText'
import NotesItem from './NotesItem'
import DismissibleItem from '../UIComponents/DismissibleItem'
import EditNote from './EditNote'
import store from '../../redux/store'
import moment from 'moment'
import { isInputsFocused } from '../../utils/HelperFunctions'
import { isSomeEditOpen } from './NotesHelper'
import { useSelector } from 'react-redux'

/**
 * The notes of one day under a quiet heading (AT-3448). Today always renders, because it holds the
 * form for a new note, which the "+" in the project's strip opens through `newNoteRef`; without
 * notes it has no heading.
 */
const NotesByDate = ({ notes = [], project, dateString, date, newNoteRef }) => {
    const lastAddNewNoteDate = useSelector(state => state.lastAddNewNoteDate)
    const ownNewItemRef = useRef()
    const newItemRef = newNoteRef || ownNewItemRef
    const dismissibleRefs = useRef({}).current
    const isToday = dateString === 'TODAY'
    const editorStyle = useFlatEditorStyle()

    useEffect(() => {
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    })

    const onKeyDown = e => {
        if (store.getState().blockShortcuts) {
            return
        }

        const { projectId: lastPId, date: lastAddDate } = lastAddNewNoteDate
            ? lastAddNewNoteDate
            : { projectId: null, date: null }

        const shouldOpen =
            (lastAddDate == null && project.id === lastPId && date.isSame(moment(), 'day')) ||
            (lastAddDate != null && project.id === lastPId && date.isSame(moment(lastAddDate), 'day'))

        const dismissItems = document.querySelectorAll('[aria-label="dismissible-edit-item"]')
        if (e.key === '+' && dismissItems.length === 0 && !isInputsFocused() && shouldOpen) {
            e.preventDefault()
            e.stopPropagation()
            newItemRef?.current?.toggleModal()
        }
    }

    return (
        <View style={notes.length > 0 && flatListStyles.group}>
            {notes.length > 0 && <FlatHeading testID="notes-date-heading">{getFlatDayText(date)}</FlatHeading>}

            {isToday && (
                <DismissibleItem
                    ref={newItemRef}
                    defaultComponent={<></>}
                    modalComponent={
                        <EditNote
                            style={editorStyle}
                            formType={'new'}
                            project={project}
                            projectId={project.id}
                            onCancelAction={() => {
                                newItemRef?.current?.toggleModal()
                            }}
                            defaultDate={date.valueOf()}
                        />
                    }
                />
            )}

            {notes.map(noteItem => {
                return (
                    <DismissibleItem
                        key={noteItem.id}
                        ref={ref => {
                            dismissibleRefs[`${noteItem.id}`] = ref
                        }}
                        defaultComponent={
                            <NotesItem
                                note={noteItem}
                                project={project}
                                openEditModal={() => {
                                    !isSomeEditOpen() && dismissibleRefs[`${noteItem.id}`].openModal()
                                }}
                            />
                        }
                        modalComponent={
                            <EditNote
                                style={editorStyle}
                                formType={'edit'}
                                project={project}
                                projectId={project.id}
                                onCancelAction={() => {
                                    dismissibleRefs[`${noteItem.id}`].toggleModal()
                                }}
                                note={noteItem}
                                defaultDate={date.valueOf()}
                            />
                        }
                    />
                )
            })}
        </View>
    )
}

export default NotesByDate
