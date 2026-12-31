import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import styles, { colors, CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../styles/global'
import Icon from '../Icon'
import { translate, useTranslator } from '../../i18n/TranslationService'
import { setNavigationRoute } from '../../redux/actions'
import { DV_TAB_ROOT_ARTIFACTS } from '../../utils/TabNavigationConstants'
import ProjectHelper, {
    checkIfSelectedAllProjects,
    checkIfSelectedProject,
} from '../SettingsView/ProjectsSettings/ProjectHelper'
import URLsArtifacts, {
    URL_ALL_PROJECTS_ARTIFACTS_ALL,
    URL_ALL_PROJECTS_ARTIFACTS_FOLLOWED,
    URL_PROJECT_ARTIFACTS,
    getArtifactDetailsUrl,
} from '../../URLSystem/Artifacts/URLsArtifacts'
import { ALL_TAB } from '../Feeds/Utils/FeedsConstants'
import AllProjectsLine from '../TaskListView/Header/AllProjectsLine/AllProjectsLine'
import ProjectArtifacts from './ProjectArtifacts'
import ArtifactsFromChatsChip from './ArtifactsFromChatsChip'
import {
    getArtifactSection,
    getSelectedArtifactId,
    useArtifactsActiveTab,
    useArtifactsFromChatsOnly,
} from './artifactsNavigationState'
import { sortProjectsByNewestArtifact } from './artifactPresentation'

// Each project section reports how many artifacts it has and when its newest one was edited. The
// sections are ordered by that date, newest first, like the Notes lists; keys are stable, so a
// reorder moves the sections instead of remounting them (and their listeners).
export function AllProjectsArtifacts({ projects }) {
    const [counts, setCounts] = useState({})
    const [newestDates, setNewestDates] = useState({})
    const [fromChatsCounts, setFromChatsCounts] = useState({})
    const onLoaded = useCallback((projectId, count, newestDate = 0, fromChatsCount = 0) => {
        setCounts(current => (current[projectId] === count ? current : { ...current, [projectId]: count }))
        setNewestDates(current =>
            current[projectId] === newestDate ? current : { ...current, [projectId]: newestDate }
        )
        setFromChatsCounts(current =>
            current[projectId] === fromChatsCount ? current : { ...current, [projectId]: fromChatsCount }
        )
    }, [])
    const [fromChatsOnly, setFromChatsOnly] = useArtifactsFromChatsOnly()

    const allLoaded = projects.every(project => counts[project.id] !== undefined)
    const total = projects.reduce((sum, project) => sum + (counts[project.id] || 0), 0)
    const fromChatsTotal = projects.reduce((sum, project) => sum + (fromChatsCounts[project.id] || 0), 0)
    // "From chats" (AT-3209) over all projects: offered while it is a choice, and always while it is on.
    const offerFromChats = fromChatsOnly || (fromChatsTotal > 0 && fromChatsTotal < total)
    const orderedProjects = useMemo(() => sortProjectsByNewestArtifact(projects, newestDates), [projects, newestDates])

    return (
        <View>
            {offerFromChats && (
                <View style={localStyles.filters}>
                    <ArtifactsFromChatsChip active={fromChatsOnly} onChange={setFromChatsOnly} />
                </View>
            )}
            {orderedProjects.map(project => (
                <ProjectArtifacts key={project.id} project={project} inAllProjects onLoaded={onLoaded} />
            ))}
            {allLoaded && total === 0 && (
                <View testID="artifacts-all-projects-empty" style={localStyles.emptyState}>
                    <Icon name="package" size={32} color={colors.Text03} />
                    <Text style={localStyles.emptyTitle}>
                        {translate(fromChatsOnly ? 'No artifacts from chats yet' : 'No artifacts in your projects yet')}
                    </Text>
                    <Text style={localStyles.emptyText}>
                        {translate(fromChatsOnly ? 'Artifacts from chats explanation' : 'Artifacts explanation')}
                    </Text>
                </View>
            )}
        </View>
    )
}

export default function ArtifactsView() {
    useTranslator()
    const dispatch = useDispatch()
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const loggedUserProjects = useSelector(state => state.loggedUserProjects)
    const loggedUser = useSelector(state => state.loggedUser)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const [activeTab] = useArtifactsActiveTab()

    const project = loggedUserProjects[selectedProjectIndex]
    const inSelectedProject = checkIfSelectedProject(selectedProjectIndex) && !!project
    const inAllProjects = checkIfSelectedAllProjects(selectedProjectIndex)
    // The user's own project order is the base, as in Notes; the newest artifact then reorders it.
    const activeProjects = useMemo(
        () =>
            inAllProjects
                ? ProjectHelper.sortProjects(
                      ProjectHelper.getActiveProjects2(loggedUserProjects, loggedUser),
                      loggedUser.uid
                  )
                : [],
        [inAllProjects, loggedUserProjects, loggedUser.projectIds, loggedUser.archivedProjectIds]
    )

    useEffect(() => {
        dispatch(setNavigationRoute(DV_TAB_ROOT_ARTIFACTS))
    }, [])

    useEffect(() => {
        if (inSelectedProject) {
            const artifactId = getSelectedArtifactId(project.id)
            if (artifactId)
                URLsArtifacts.push(getArtifactDetailsUrl(getArtifactSection(project.id)), null, project.id, artifactId)
            else URLsArtifacts.push(URL_PROJECT_ARTIFACTS, null, project.id)
        } else if (inAllProjects) {
            URLsArtifacts.push(
                activeTab === ALL_TAB ? URL_ALL_PROJECTS_ARTIFACTS_ALL : URL_ALL_PROJECTS_ARTIFACTS_FOLLOWED
            )
        }
    }, [inSelectedProject, inAllProjects, project?.id])

    return (
        <View
            testID="artifacts-view"
            style={[
                localStyles.container,
                mobile ? localStyles.containerMobile : isMiddleScreen && localStyles.containerTablet,
            ]}
        >
            {inSelectedProject ? (
                <ProjectArtifacts key={project.id} project={project} />
            ) : (
                <>
                    {inAllProjects && <AllProjectsLine showActions={false} bottomSpacing={8} />}
                    <AllProjectsArtifacts projects={activeProjects} />
                </>
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        marginHorizontal: CONTENT_MARGIN,
    },
    containerMobile: {
        marginHorizontal: 16,
    },
    containerTablet: {
        marginHorizontal: CONTENT_MARGIN_TABLET,
    },
    filters: {
        flexDirection: 'row',
        marginBottom: 12,
    },
    emptyState: {
        alignItems: 'center',
        paddingVertical: 40,
        paddingHorizontal: 16,
    },
    emptyTitle: {
        ...styles.title7,
        color: colors.Text01,
        marginTop: 12,
        textAlign: 'center',
    },
    emptyText: {
        ...styles.body2,
        color: colors.Text02,
        marginTop: 8,
        maxWidth: 480,
        textAlign: 'center',
    },
})
