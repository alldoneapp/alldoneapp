import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { multiSearchTypesense, searchTypesenseCollection } from '../../../utils/typesenseSearch'
import { formatTypesenseValue } from '../../GlobalSearchAlgolia/typesenseSearchFilters'

import { colors } from '../../styles/global'
import {
    MENTION_MODAL_CONTACTS_TAB,
    MENTION_MODAL_GOALS_TAB,
    MENTION_MODAL_NOTES_TAB,
    MENTION_MODAL_TASKS_TAB,
    MENTION_MODAL_TOPICS_TAB,
} from './textInputHelper'
import {
    COMMENT_MODAL_ID,
    BOT_OPTION_MODAL_ID,
    exitsOpenModals,
    FOLLOW_UP_MODAL_ID,
    MANAGE_TASK_MODAL_ID,
    MENTION_MODAL_ID,
    removeModal,
    storeModal,
    TAGS_INTERACTION_MODAL_ID,
    TASK_DESCRIPTION_MODAL_ID,
    TASK_PARENT_GOAL_MODAL_ID,
    WORKFLOW_MODAL_ID,
} from '../../ModalsManager/modalsManager'
import CustomScrollView from '../../UIControls/CustomScrollView'
import { applyPopoverWidth } from '../../../utils/HelperFunctions'
import { computeSafeAreaModalMaxHeightBelow, getSafeAreaModalMaxHeightBelow } from '../../../utils/modalSafeArea'
import { getSafeAreaInsets } from '../../../utils/safeAreaInsets'
import { getWorkspaceInsets } from '../../../utils/workspaceViewport'
import Backend from '../../../utils/BackendBridge'
import MentionsContactsGrouped from './MentionsModal/MentionsContactsGrouped'
import { buildMentionProjectsScope, MENTION_CONTACTS_QUERY_BY, mergeMentionPages } from './MentionsModal/mentionSearch'
import MentionsItemsGrouped from './MentionsModal/MentionsItemsGrouped'
import MentionsItems from './MentionsModal/MentionsItems'
import MentionProjectHeader from './MentionsModal/MentionProjectHeader'
import Header from './MentionsModal/Header'
import EmptyMatch from './MentionsModal/EmptyMatch'
import useWindowSize from '../../../utils/useWindowSize'
import NewObjectsInMentions from '../../NewObjectsInMentions/NewObjectsInMentions'
import { useDispatch, useSelector } from 'react-redux'
import {
    blockBackgroundTabShortcut,
    removeFromMentionModalStack,
    storeInMentionModalStack,
    unblockBackgroundTabShortcut,
} from '../../../redux/actions'
import {
    TASKS_INDEX_NAME_PREFIX,
    GOALS_INDEX_NAME_PREFIX,
    CHATS_INDEX_NAME_PREFIX,
    NOTES_INDEX_NAME_PREFIX,
    CONTACTS_INDEX_NAME_PREFIX,
} from '../../GlobalSearchAlgolia/searchHelper'
import { FEED_PUBLIC_FOR_ALL } from '../Utils/FeedsConstants'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import { GLOBAL_PROJECT_ID } from '../../AdminPanel/Assistants/assistantsHelper'
import useTextChange from './useTextChange'
import store from '../../../redux/store'
import { getPreConfigTasksForProject } from '../../../utils/backends/Assistants/assistantsFirestore'
import { themed } from '../../../Themes/colorMode'

// Tabs that suggest something the moment the picker opens, before anything is typed
// (AT-2497). Every tab's `sort_by` already falls back to a recency field, so the wildcard
// query yields "the ones you touched last" rather than an arbitrary page.
const MATCH_ALL_ON_OPEN_INDEXES = [
    NOTES_INDEX_NAME_PREFIX,
    TASKS_INDEX_NAME_PREFIX,
    GOALS_INDEX_NAME_PREFIX,
    CONTACTS_INDEX_NAME_PREFIX,
    CHATS_INDEX_NAME_PREFIX,
]

// Not a collection — a marker for "the notes search, narrowed to the project being written
// in", so the one filter builder keeps answering for both notes pages (AT-2497).
const CURRENT_PROJECT_NOTES_SCOPE = 'current_project_notes'

// One search per tab: contacts, tasks, notes, chats, goals.
const SEARCHES_PER_PASS = 5

export default function MentionsModal({
    mentionText,
    selectItemToMention,
    projectId,
    setMentionModalHeight,
    keepFocus,
    inMentionsEditionTag,
    insertNormalMention,
    contentLocation,
    viewport,
}) {
    const [width, height] = useWindowSize()
    const dispatch = useDispatch()
    const modalId = useRef(null)
    const mentionModalStack = useSelector(state => state.mentionModalStack)
    const itemsRef = useRef([])
    const [activeTab, setActiveTab] = useState(MENTION_MODAL_CONTACTS_TAB)
    const activeTabRef = useRef(activeTab)
    activeTabRef.current = activeTab
    const [itemsByTab, setItemsByTab] = useState({
        [MENTION_MODAL_TASKS_TAB]: [],
        [MENTION_MODAL_GOALS_TAB]: [],
        [MENTION_MODAL_NOTES_TAB]: [],
        [MENTION_MODAL_CONTACTS_TAB]: [],
        [MENTION_MODAL_TOPICS_TAB]: [],
    })
    const itemsComponentsRefs = useRef({})
    const scrollHeight = useRef(0)
    const scrollRef = useRef()
    const offsets = useRef({ top: 0, bottom: 0 })
    const newForm = useRef()
    const [showSpinner, setShowSpinner] = useState(true)
    // How many of the per-tab searches the current `search()` pass still has outstanding.
    // The spinner is a property of "a search is running", not of "a tab was clicked".
    const searchesInFlight = useRef(0)
    const searchPassIdRef = useRef(0)
    const showNewForm = mentionModalStack[mentionModalStack.length - 1] === modalId.current
    const getInitValue = items => (items.length === 0 ? -1 : 0)
    const activeItemIndexRef = useRef(getInitValue(itemsRef.current))
    const [activeItemIndex, setActiveItemIndex] = useState(getInitValue(itemsRef.current))
    const tmpHeight = viewport
        ? computeSafeAreaModalMaxHeightBelow({
              windowHeight: viewport.height,
              topOffset: contentLocation ? contentLocation.top - viewport.top : 16,
              insets: getWorkspaceInsets(getSafeAreaInsets(), viewport),
          })
        : getSafeAreaModalMaxHeightBelow(height, contentLocation?.top || 0)
    const maxHeight = tmpHeight < 548 ? tmpHeight : 548
    const loggedUser = useSelector(state => state.loggedUser)
    const currentProject = useSelector(state => state.loggedUserProjectsMap?.[projectId])

    const onKeyDown = event => {
        const { key } = event
        if (
            mentionModalStack[0] === modalId.current &&
            !exitsOpenModals([
                MENTION_MODAL_ID,
                COMMENT_MODAL_ID,
                BOT_OPTION_MODAL_ID,
                MANAGE_TASK_MODAL_ID,
                FOLLOW_UP_MODAL_ID,
                WORKFLOW_MODAL_ID,
                TASK_DESCRIPTION_MODAL_ID,
                TAGS_INTERACTION_MODAL_ID,
                TASK_PARENT_GOAL_MODAL_ID,
            ])
        ) {
            if (key === 'Enter') {
                const formIsOpen = showNewForm && newForm?.current?.isOpen()
                if (showNewForm && (activeItemIndexRef.current === -1 || formIsOpen)) {
                    event?.preventDefault?.()
                    event?.stopPropagation?.()
                    newForm?.current?.open()
                } else {
                    event?.preventDefault()
                    if (itemsRef.current[activeItemIndexRef.current]) {
                        selectItemToMention(itemsRef.current[activeItemIndexRef.current], activeTab, projectId)
                    } else if (insertNormalMention) {
                        insertNormalMention()
                    }
                }
            } else if (key === 'ArrowDown') {
                selectDown()
            } else if (key === 'ArrowUp') {
                selectUp()
            } else if (key === 'Escape') {
                if (!showNewForm || !newForm?.current?.isOpen()) {
                    event?.preventDefault?.()
                    event?.stopPropagation?.()
                    closeNewForm()
                    insertNormalMention()
                }
            } else if (key === 'Tab') {
                changeTabByKey()
            }
        }
    }

    const changeTabByKey = () => {
        if (activeTab === MENTION_MODAL_TOPICS_TAB) {
            changeTab(MENTION_MODAL_TASKS_TAB)
        } else {
            changeTab(activeTab + 1)
        }
    }

    const selectDown = () => {
        if (itemsRef.current.length >= 1) {
            const index = activeItemIndexRef.current
            closeNewForm()
            scrollToFocusItem(index === -1 ? index + 1 : index)
            if (index + 1 === itemsRef.current.length) {
                const newValue = showNewForm ? -1 : 0
                setActiveItemIndex(newValue)
                activeItemIndexRef.current = newValue
            } else {
                setActiveItemIndex(index + 1)
                activeItemIndexRef.current = index + 1
            }
        }
    }

    const selectUp = () => {
        if (itemsRef.current.length >= 1) {
            const index = activeItemIndexRef.current
            closeNewForm()
            scrollToFocusItem(index === -1 ? index + 1 : index, true)
            if (index - 1 === (showNewForm ? -2 : -1)) {
                setActiveItemIndex(itemsRef.current.length - 1)
                activeItemIndexRef.current = itemsRef.current.length - 1
            } else {
                setActiveItemIndex(index - 1)
                activeItemIndexRef.current = index - 1
            }
        }
    }

    const selectNewForm = () => {
        setActiveItemIndex(-1)
        activeItemIndexRef.current = -1
    }

    const closeNewForm = () => {
        if (showNewForm && activeItemIndexRef.current === -1) {
            newForm?.current?.close()
        }
    }

    const onLayoutContainer = data => {
        if (setMentionModalHeight) {
            setMentionModalHeight(data.nativeEvent.layout.height)
        }
    }

    const onLayout = data => {
        scrollRef.current.scrollTo({ y: 0, animated: false })
        offsets.current = { top: 0, bottom: data.nativeEvent.layout.height }
        scrollHeight.current = data.nativeEvent.layout.height
    }

    const scrollToFocusItem = (key, up = false) => {
        const item = itemsRef.current[key]
        if (!item) return

        const id = activeTab === MENTION_MODAL_CONTACTS_TAB ? item.uid : item.id

        if (up && key - 1 === (showNewForm ? -2 : -1)) {
            scrollRef?.current?.scrollTo({ y: itemsRef.current.length * 48, animated: false })
        } else if (!up && key + 1 === itemsRef.current.length) {
            scrollRef?.current?.scrollTo({ y: 0, animated: false })
        } else {
            const space = up ? 96 : 144
            const ref = itemsComponentsRefs.current[id]
            if (!ref?.measure) return

            ref.measure((fx, fy, width, height, px, py) => {
                if (up && fy - space < offsets.current.top) {
                    scrollRef?.current?.scrollTo({ y: fy - space, animated: false })
                } else if (up && fy > offsets.current.bottom) {
                    scrollRef?.current?.scrollTo({ y: fy + 48 - scrollHeight.current, animated: false })
                } else if (!up && fy + space > offsets.current.bottom) {
                    scrollRef?.current?.scrollTo({ y: fy + space - scrollHeight.current, animated: false })
                } else if (!up && fy + 48 < offsets.current.top) {
                    scrollRef?.current?.scrollTo({ y: fy + 48, animated: false })
                }
            })
        }
    }

    const changeTab = tab => {
        if (activeTab !== tab) {
            itemsComponentsRefs.current = {}
            activeItemIndexRef.current = -1
            setActiveTab(tab)
            itemsRef.current = itemsByTab[tab]
            setActiveItemIndex(-1)
            keepFocus()
            // Only re-arm the spinner if a search is genuinely still running. It used to be
            // set unconditionally and was cleared only by a completing search, so switching
            // to a tab that had already finished and come back empty replaced the "no
            // results" copy with a spinner that never stopped (AT-2497).
            setShowSpinner(searchesInFlight.current > 0)
        }
    }

    // Typesense port of the inline Algolia filters below (same scopes, Typesense syntax).
    // isPublicFor is a string[] in Typesense, so the numeric public sentinel is quoted.
    const getTypesenseMentionFilter = (indexPrefix, isGuide) => {
        const publicScope = `isPublicFor:=[${formatTypesenseValue(FEED_PUBLIC_FOR_ALL)},${formatTypesenseValue(
            loggedUser?.uid
        )}]`
        const projectScope = `projectId:=${formatTypesenseValue(projectId)}`

        if (indexPrefix === TASKS_INDEX_NAME_PREFIX) {
            return isGuide
                ? `${projectScope} && userId:=${formatTypesenseValue(loggedUser?.uid)} && ${publicScope}`
                : `${projectScope} && ${publicScope}`
        }
        if (indexPrefix === NOTES_INDEX_NAME_PREFIX) {
            // Search notes across all projects the user has access to. "Has access to" is
            // the active-projects map the hits are filtered against below — asking the
            // engine for the same set stops archived/guide/template records consuming the
            // page and being discarded on arrival (AT-2393).
            const visibleProjectsScope = buildMentionProjectsScope(
                Object.keys(store.getState().loggedUserProjectsMap || {})
            )
            return visibleProjectsScope ? `${visibleProjectsScope} && ${publicScope}` : publicScope
        }
        if (indexPrefix === CURRENT_PROJECT_NOTES_SCOPE) {
            // The same notes search narrowed to the project being written in (AT-2497), so
            // the shared page can never leave it unrepresented. Same privacy scope — this
            // narrows reach, it never widens it.
            return `${projectScope} && ${publicScope}`
        }
        if (indexPrefix === GOALS_INDEX_NAME_PREFIX) {
            return isGuide
                ? `${projectScope} && ownerId:=${formatTypesenseValue(loggedUser?.uid)} && ${publicScope}`
                : `${projectScope} && ${publicScope}`
        }
        if (indexPrefix === CONTACTS_INDEX_NAME_PREFIX) {
            // Search contacts across all projects the user has access to, scoped to the
            // same active-projects map the hits are filtered against below. GLOBAL_PROJECT_ID
            // is allowed through because global assistants live there and stay mentionable.
            const visibleProjectsScope = buildMentionProjectsScope(
                Object.keys(store.getState().loggedUserProjectsMap || {}),
                [GLOBAL_PROJECT_ID]
            )
            return visibleProjectsScope ? `${visibleProjectsScope} && ${publicScope}` : publicScope
        }
        if (indexPrefix === CHATS_INDEX_NAME_PREFIX) {
            return `${projectScope} && ${publicScope}`
        }
        return ''
    }

    // Offline (or any search outage) the contacts tab degrades to the project
    // members already in redux — the common @-mention target — filtered by the
    // typed text; the other tabs degrade to empty (OFFLINE_SUPPORT_PLAN.md
    // Stage 7). Also the reason getMentions must never throw: updateResults has
    // no catch, so a rejection used to leave the spinner hanging forever.
    const getLocalContactsFallback = () => {
        const { projectUsers = {} } = store.getState()
        const users = projectUsers[projectId] || []
        const lowerSearch = (mentionText || '').toLowerCase()
        return users
            .filter(user => !lowerSearch || (user.displayName || '').toLowerCase().includes(lowerSearch))
            .map(user => ({ ...user, projectId }))
    }

    // Notes are fetched as TWO pages in one round trip: the project being written in, then
    // everything the user can see. See mergeMentionPages (AT-2497) for why — a single shared
    // page routinely contains nothing from the current project at all.
    const getNoteMentions = async isGuide => {
        const common = {
            collection: NOTES_INDEX_NAME_PREFIX,
            query: mentionText,
            // Read from the same list as every other tab, so "which tabs suggest on open"
            // stays declared in exactly one place.
            matchAllWhenEmpty: MATCH_ALL_ON_OPEN_INDEXES.includes(NOTES_INDEX_NAME_PREFIX),
        }
        const [currentProjectPage, visibleProjectsPage] = await multiSearchTypesense([
            { ...common, filterBy: getTypesenseMentionFilter(CURRENT_PROJECT_NOTES_SCOPE, isGuide) },
            { ...common, filterBy: getTypesenseMentionFilter(NOTES_INDEX_NAME_PREFIX, isGuide) },
        ])
        return mergeMentionPages(currentProjectPage.hits, visibleProjectsPage.hits)
    }

    const getMentions = async indexPrefix => {
        const { parentTemplateId } = (projectId && ProjectHelper.getProjectById(projectId)) || {}

        const isGuide = !!parentTemplateId

        let results
        try {
            results =
                indexPrefix === NOTES_INDEX_NAME_PREFIX
                    ? { hits: await getNoteMentions(isGuide) }
                    : await searchTypesenseCollection(
                          indexPrefix,
                          mentionText,
                          getTypesenseMentionFilter(indexPrefix, isGuide),
                          {
                              // An @-mention is a name picker, not global search: it must not
                              // match the contact's free-text description (AT-2393 — see
                              // mentionSearch.js).
                              ...(indexPrefix === CONTACTS_INDEX_NAME_PREFIX
                                  ? { queryBy: MENTION_CONTACTS_QUERY_BY }
                                  : {}),
                              // A picker that has just opened has nothing typed yet, so ask
                              // for the documented match-all wildcard and let the collection's
                              // `sort_by` order it by recency (AT-2497 — see
                              // TYPESENSE_MATCH_ALL_QUERY for why the wildcard rather than a
                              // blank query, which is NOT the same guarantee).
                              matchAllWhenEmpty: MATCH_ALL_ON_OPEN_INDEXES.includes(indexPrefix),
                          }
                      )
        } catch (error) {
            console.log('Mentions search unavailable:', error.message)
            return indexPrefix === CONTACTS_INDEX_NAME_PREFIX ? getLocalContactsFallback() : []
        }

        let items = results.hits

        if (indexPrefix === CONTACTS_INDEX_NAME_PREFIX) {
            // Filter out contacts from projects the user doesn't have access to
            const { loggedUserProjectsMap } = store.getState()
            items = items.filter(item => {
                // Keep assistants from GLOBAL_PROJECT_ID or from projects user has access to
                if (item.isAssistant) {
                    if (item.projectId === GLOBAL_PROJECT_ID) return true
                    if (loggedUserProjectsMap[item.projectId]) return true
                    return false
                }
                // Keep contacts from projects the user has access to
                return loggedUserProjectsMap[item.projectId]
            })

            // Sort: current project contacts first, then others
            items.sort((a, b) => {
                const aInCurrentProject = a.projectId === projectId
                const bInCurrentProject = b.projectId === projectId
                if (aInCurrentProject && !bInCurrentProject) return -1
                if (!aInCurrentProject && bInCurrentProject) return 1
                return 0
            })
        }

        if (indexPrefix === NOTES_INDEX_NAME_PREFIX) {
            // Filter out notes from projects the user doesn't have access to
            const { loggedUserProjectsMap } = store.getState()
            items = items.filter(item => loggedUserProjectsMap[item.projectId])

            // Sort: current project notes first, then others
            items.sort((a, b) => {
                const aInCurrentProject = a.projectId === projectId
                const bInCurrentProject = b.projectId === projectId
                if (aInCurrentProject && !bInCurrentProject) return -1
                if (!aInCurrentProject && bInCurrentProject) return 1
                return 0
            })
        }

        return items
    }

    const finishSearch = passId => {
        if (passId !== searchPassIdRef.current) return
        searchesInFlight.current = Math.max(0, searchesInFlight.current - 1)
        setShowSpinner(false)
    }

    const updateResults = async (algoliaIndexNamePrefix, searchTab, passId) => {
        const items = await getMentions(algoliaIndexNamePrefix)
        if (passId !== searchPassIdRef.current) return

        setItemsByTab(state => {
            return { ...state, [searchTab]: items }
        })
        if (activeTabRef.current === searchTab) {
            itemsRef.current = items
            setActiveItemIndex(getInitValue(items))
            activeItemIndexRef.current = getInitValue(items)
        }

        finishSearch(passId)
    }

    const updateTasksWithPreConfigTasks = async passId => {
        const [regularTasks, fetchedPreConfigTasks] = await Promise.all([
            getMentions(TASKS_INDEX_NAME_PREFIX),
            projectId
                ? getPreConfigTasksForProject(projectId).catch(error => {
                      console.error('Error fetching pre-configured tasks:', error)
                      return []
                  })
                : Promise.resolve([]),
        ])
        if (passId !== searchPassIdRef.current) return

        let preConfigTasks = Array.isArray(fetchedPreConfigTasks) ? fetchedPreConfigTasks : []
        // Filter pre-configured tasks based on search text
        if (mentionText) {
            const lowerSearch = mentionText.toLowerCase()
            preConfigTasks = preConfigTasks.filter(task => task.name?.toLowerCase().includes(lowerSearch))
        }

        // Merge: pre-configured tasks first, then regular tasks
        const mergedItems = [...preConfigTasks, ...regularTasks]

        setItemsByTab(state => {
            return { ...state, [MENTION_MODAL_TASKS_TAB]: mergedItems }
        })
        if (activeTabRef.current === MENTION_MODAL_TASKS_TAB) {
            itemsRef.current = mergedItems
            setActiveItemIndex(getInitValue(mergedItems))
            activeItemIndexRef.current = getInitValue(mergedItems)
        }

        finishSearch(passId)
    }

    const search = () => {
        const passId = searchPassIdRef.current + 1
        searchPassIdRef.current = passId
        searchesInFlight.current = SEARCHES_PER_PASS
        setShowSpinner(true)
        updateResults(CONTACTS_INDEX_NAME_PREFIX, MENTION_MODAL_CONTACTS_TAB, passId)
        updateTasksWithPreConfigTasks(passId)
        updateResults(NOTES_INDEX_NAME_PREFIX, MENTION_MODAL_NOTES_TAB, passId)
        updateResults(CHATS_INDEX_NAME_PREFIX, MENTION_MODAL_TOPICS_TAB, passId)
        updateResults(GOALS_INDEX_NAME_PREFIX, MENTION_MODAL_GOALS_TAB, passId)
    }

    useTextChange(mentionText, search, 150)

    useEffect(() => {
        return () => {
            searchPassIdRef.current += 1
        }
    }, [])

    useEffect(() => {
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('keydown', onKeyDown)
        }
    }, [mentionModalStack, showNewForm, activeTab])

    useEffect(() => {
        const mentionModalId = Backend.getId()
        modalId.current = mentionModalId
        dispatch([storeInMentionModalStack(mentionModalId), blockBackgroundTabShortcut()])
        return () => dispatch([removeFromMentionModalStack(mentionModalId), unblockBackgroundTabShortcut()])
    }, [])

    useEffect(() => {
        storeModal(MENTION_MODAL_ID)
        return () => {
            setTimeout(() => {
                removeModal(MENTION_MODAL_ID)
            })
        }
    }, [])

    return (
        <View
            onLayout={onLayoutContainer}
            style={[
                localStyles.container,
                viewport ? { width: Math.min(432, Math.max(0, viewport.width - 32)) } : applyPopoverWidth(),
                { maxHeight: maxHeight },
            ]}
        >
            {!inMentionsEditionTag && (
                <Header
                    activeTab={activeTab}
                    changeTab={changeTab}
                    showHints={mentionModalStack[0] === modalId.current}
                    tasksAmount={itemsByTab[MENTION_MODAL_TASKS_TAB].length}
                    goalsAmount={itemsByTab[MENTION_MODAL_GOALS_TAB].length}
                    notesAmount={itemsByTab[MENTION_MODAL_NOTES_TAB].length}
                    contactsAmount={itemsByTab[MENTION_MODAL_CONTACTS_TAB].length}
                    chatsAmount={itemsByTab[MENTION_MODAL_TOPICS_TAB].length}
                />
            )}

            <CustomScrollView
                ref={scrollRef}
                showsVerticalScrollIndicator={false}
                scrollOnLayout={onLayout}
                onScroll={({ nativeEvent }) => {
                    const y = nativeEvent.contentOffset.y
                    offsets.current = { top: y, bottom: y + scrollHeight.current }
                }}
                indicatorStyle={{ right: -6 }}
            >
                {currentProject && (
                    <MentionProjectHeader
                        project={currentProject}
                        amount={itemsByTab[activeTab].filter(item => item.projectId === projectId).length}
                    />
                )}
                {showNewForm && (
                    <NewObjectsInMentions
                        key={`${activeTab}_${modalId.current}`}
                        ref={newForm}
                        projectId={projectId}
                        selectItemToMention={selectItemToMention}
                        activeTab={activeTab}
                        hover={activeItemIndex === -1}
                        selectNewForm={selectNewForm}
                        modalId={modalId.current}
                        mentionText={mentionText}
                    />
                )}

                {itemsByTab[activeTab].length > 0 ? (
                    <View>
                        {activeTab === MENTION_MODAL_CONTACTS_TAB ? (
                            <MentionsContactsGrouped
                                key={activeTab}
                                currentProjectId={projectId}
                                selectUserToMention={selectItemToMention}
                                contacts={itemsByTab[activeTab]}
                                activeUserIndex={activeItemIndex}
                                usersComponentsRefs={itemsComponentsRefs}
                                showCurrentProjectHeader={false}
                            />
                        ) : activeTab === MENTION_MODAL_NOTES_TAB ? (
                            <MentionsItemsGrouped
                                key={activeTab}
                                currentProjectId={projectId}
                                selectItemToMention={selectItemToMention}
                                items={itemsByTab[activeTab]}
                                activeItemIndex={activeItemIndex}
                                itemsComponentsRefs={itemsComponentsRefs}
                                activeTab={activeTab}
                                showCurrentProjectHeader={false}
                            />
                        ) : (
                            <MentionsItems
                                key={activeTab}
                                selectItemToMention={selectItemToMention}
                                items={itemsByTab[activeTab]}
                                activeItemIndex={activeItemIndex}
                                itemsComponentsRefs={itemsComponentsRefs}
                                projectId={projectId}
                                activeTab={activeTab}
                            />
                        )}
                    </View>
                ) : (
                    <EmptyMatch
                        showSpinner={showSpinner}
                        text="There are not results to show in this tab. Check other tabs to find more."
                    />
                )}
            </CustomScrollView>
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        backgroundColor: colors.Secondary400,
        borderRadius: 4,
        boxShadow: themed.PopupShadow,
        elevation: 3,
        paddingHorizontal: 8,
        paddingTop: 8,
        paddingBottom: 16,
        maxHeight: 424,
    },
})
