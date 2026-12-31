import { flatListStyles, useFlatEditorStyle } from '../TaskListView/flatList'
import FlatStripButton from '../TaskListView/Header/FlatStripButton'
import { translate } from '../../i18n/TranslationService'
import ProjectSection, { ProjectSectionBody, ProjectSectionInset } from '../TaskListView/ProjectSection'
import React, { memo, useEffect, useMemo, useRef } from 'react'
import { View } from 'react-native'

import store from '../../redux/store'
import ContactItem from './ContactItem'
import DismissibleItem from '../UIComponents/DismissibleItem'
import EditContact from './EditContact'
import { checkIfSelectedProject } from '../SettingsView/ProjectsSettings/ProjectHelper'
import { setLastAddNewContact } from '../../redux/actions'
import { dismissAllPopups, isInputsFocused } from '../../utils/HelperFunctions'
import ShowMoreButton from '../UIControls/ShowMoreButton'
import ProjectHeader from '../TaskListView/Header/ProjectHeader'
import ProjectAssistantLine from '../MyDayView/AssistantLine/ProjectAssistantLine'
import ContactsHelper, { isSomeContactEditOpen } from './Utils/ContactsHelper'
import { useDispatch, useSelector } from 'react-redux'
import useSelectorHashtagFilters from '../HashtagFilters/UseSelectorHashtagFilters'
import { filterContacts } from '../HashtagFilters/FilterHelpers/FilterContacts'
import useSelectorContactStatusFilter from '../ContactStatusFilters/useSelectorContactStatusFilter'
import { CONTACT_STATUS_FILTER_UNASSIGNED } from '../ContactStatusFilters/contactStatusFilterConstants'
import NewContactSection from './NewContactSection'
import ContactMoreButton from '../UIComponents/FloatModals/MorePopupsOfMainViews/Contacts/ContactMoreButton'
import ContactStatusFiltersView from '../ContactStatusFilters/ContactStatusFiltersView'
import ContactsListSkeleton from './ContactsListSkeleton'
import { resolveGhostRowCount } from '../UIComponents/Ghosts/ghostRowCount'
import usePagedReveal from '../../hooks/usePagedReveal'
import useProjectData from '../../hooks/useProjectData'
import { PROJECT_DATA_CONTACTS } from '../../utils/InitialLoad/projectDataLoader'
import PendingContactItem from './PendingContactItem'
import { isPendingContact } from '../../utils/backends/Contacts/pendingContact'

const EMPTY_PROJECT_CONTACTS = {}

// The form in place of a row takes the width of the list.
function EditContactInList(props) {
    return <EditContact {...props} style={useFlatEditorStyle()} />
}

function ContactListByProject({
    members,
    contacts,
    onlyMembers,
    projectIndex,
    firstProject,
    maxContactsToRender,
    requestProjectData = true,
}) {
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const inSelectedProject = checkIfSelectedProject(selectedProjectIndex)
    const handlesAddContactShortcut = inSelectedProject || firstProject
    const loggedUser = useSelector(state => state.loggedUser)
    const projectContacts = useSelector(state => (inSelectedProject ? state.projectContacts : EMPTY_PROJECT_CONTACTS))
    const lastAddNewContact = useSelector(state => (handlesAddContactShortcut ? state.lastAddNewContact : null))
    const [, filtersArray] = useSelectorHashtagFilters()
    const [contactStatusFilter] = useSelectorContactStatusFilter()
    const dispatch = useDispatch()

    const project = useSelector(state => state.loggedUserProjects[projectIndex])

    // Standalone consumers still request their own data. ContactsView passes false because its
    // admission queue owns the request and must attach loading/connection tracking before it starts.
    useProjectData(requestProjectData ? project?.id : null, PROJECT_DATA_CONTACTS)

    const newItemRef = useRef(null)
    const dismissibleRefs = useRef({}).current

    useEffect(() => {
        if (handlesAddContactShortcut) dispatch(setLastAddNewContact({ projectId: project.id }))
    }, [handlesAddContactShortcut, project.id])

    useEffect(() => {
        if (!handlesAddContactShortcut) return
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [handlesAddContactShortcut, lastAddNewContact, project.id])

    const contactsList = useMemo(() => {
        let newMembers = members
        let newContacts = contacts

        // Apply hashtag filters
        if (filtersArray.length > 0) {
            newMembers = filterContacts(members, project.index)
            newContacts = filterContacts(contacts, project.index)
        }

        // Apply contact status filter (only to contacts, not members)
        // When filtering by contact status, hide members since they don't have statuses
        if (contactStatusFilter) {
            newMembers = []
            newContacts =
                contactStatusFilter === CONTACT_STATUS_FILTER_UNASSIGNED
                    ? newContacts.filter(contact => !contact.contactStatusId)
                    : newContacts.filter(contact => contact.contactStatusId === contactStatusFilter)
        }

        const list = onlyMembers ? [...newMembers] : [...newMembers, ...newContacts]
        return list.sort((a, b) => ContactsHelper.sortContactsFn(a, b, project.id))
    }, [filtersArray, contactStatusFilter, members, contacts, onlyMembers, project.id])

    // AT-2385 - the whole project contact set is already in redux, so "show more" never
    // waited on the network; it flipped a boolean that mounted EVERY remaining contact in
    // one press. Each of those rows opens its own backlinks watcher and subscribes to the
    // store, so that press was the expensive operation. Reveal one page at a time instead,
    // and ghost the page while it mounts - the same affordance the other lists got in
    // AT-2382, driven by a signal that fits an in-memory list. See hooks/usePagedReveal.js.
    const { visibleAmount, incomingCount, loadingMore, expanded, canExpand, expand, collapse } = usePagedReveal(
        contactsList.length,
        maxContactsToRender,
        { initialAmount: maxContactsToRender }
    )

    const onKeyDown = e => {
        if (!store.getState().blockShortcuts) {
            const { projectId: lastPId } = lastAddNewContact ? lastAddNewContact : { projectId: null }
            const shouldOpen = project.id === lastPId

            const dismissItems = document.querySelectorAll('[aria-label="dismissible-edit-item"]')
            if (e.key === '+' && dismissItems.length === 0 && !isInputsFocused() && shouldOpen) {
                e.preventDefault()
                e.stopPropagation()
                newItemRef?.current?.toggleModal()
            }
        }
    }

    // The "+" of the project's strip (AT-3448).
    const addContact = () => {
        if (isSomeContactEditOpen()) {
            dismissAllPopups()
            return
        }
        newItemRef.current?.toggleModal()
        for (let key in dismissibleRefs) {
            dismissibleRefs[key].closeModal()
        }
    }

    return contactsList.length > 0 || inSelectedProject ? (
        <ProjectSection projectId={project.id} projectColor={project.color} selected={inSelectedProject} flat>
            <ProjectHeader
                projectIndex={project.index}
                projectId={project.id}
                amount={contactsList.length}
                customRight={
                    <>
                        <FlatStripButton
                            label={translate('flatList new contact')}
                            onPress={addContact}
                            testID={`add-contact-${project.id}`}
                        />
                        <ContactMoreButton projectId={project.id} user={loggedUser} iconSize={20} />
                    </>
                }
                showRootSectionNavigation={inSelectedProject}
            />
            <ProjectSectionBody>
                {inSelectedProject && (
                    <ProjectSectionInset>
                        <ProjectAssistantLine project={project} />
                        <ContactStatusFiltersView projectContacts={projectContacts} />
                    </ProjectSectionInset>
                )}

                <NewContactSection projectIndex={projectIndex} newItemRef={newItemRef} />

                <View style={flatListStyles.group}>
                    {contactsList.length > 0 &&
                        contactsList.map((contact, index) => {
                            return (
                                contact &&
                                index < visibleAmount &&
                                // AT-2508 - a contact that is still being written has no document to
                                // open, swipe or edit, so it gets an inert row that says it is on its
                                // way instead of the interactive one. It is replaced by the real row in
                                // the same snapshot delivery that retires it, so nothing moves.
                                (isPendingContact(contact) ? (
                                    <PendingContactItem key={contact.uid} contact={contact} />
                                ) : (
                                    <DismissibleItem
                                        key={contact.uid}
                                        ref={ref => {
                                            if (ref) {
                                                dismissibleRefs[`${contact.uid}`] = ref
                                            }
                                        }}
                                        defaultComponent={
                                            <ContactItem
                                                projectIndex={projectIndex}
                                                key={contact.uid}
                                                flat
                                                contact={contact}
                                                isMember={!contact.hasOwnProperty('recorderUserId')} // Distinctive property of contacts
                                                onPress={() => {
                                                    if (!isSomeContactEditOpen()) {
                                                        for (let key in dismissibleRefs) {
                                                            dismissibleRefs[key].closeModal()
                                                        }
                                                        newItemRef.current?.closeModal()
                                                        dismissibleRefs[`${contact.uid}`].openModal()
                                                    } else {
                                                        dismissAllPopups()
                                                    }
                                                }}
                                            />
                                        }
                                        modalComponent={
                                            <EditContactInList
                                                isMember={!contact.hasOwnProperty('recorderUserId')} // Distinctive property of contacts
                                                projectId={project.id}
                                                projectIndex={projectIndex}
                                                onCancelAction={() => dismissibleRefs[`${contact.uid}`].toggleModal()}
                                                contact={contact}
                                                dismissibleRef={dismissibleRefs[`${contact.uid}`]}
                                            />
                                        }
                                    />
                                ))
                            )
                        })}

                    {loadingMore && (
                        <ContactsListSkeleton
                            rowCount={resolveGhostRowCount(incomingCount)}
                            contactKeys={contactsList
                                .slice(visibleAmount, visibleAmount + incomingCount)
                                .map(c => c.uid)}
                        />
                    )}
                </View>

                {(canExpand || expanded) && (
                    <ShowMoreButton
                        expanded={expanded}
                        contract={collapse}
                        expand={expand}
                        loading={loadingMore}
                        wideRows
                    />
                )}
            </ProjectSectionBody>
        </ProjectSection>
    ) : null
}

export default memo(ContactListByProject)
