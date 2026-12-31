import React, { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import styles, { colors } from '../styles/global'
import Icon from '../Icon'
import ShowMoreButton from '../UIControls/ShowMoreButton'
import ProjectSection, { ProjectSectionBody, ProjectSectionInset } from '../TaskListView/ProjectSection'
import ProjectHeader from '../TaskListView/Header/ProjectHeader'
import FlatStripButton from '../TaskListView/Header/FlatStripButton'
import { FlatGhostRow } from '../TaskListView/FlatGhosts'
import { flatListStyles } from '../TaskListView/flatList'
import { translate } from '../../i18n/TranslationService'
import URLsArtifacts, { URL_ARTIFACT_DETAILS, URL_PROJECT_ARTIFACTS } from '../../URLSystem/Artifacts/URLsArtifacts'
import { ALL_TAB } from '../Feeds/Utils/FeedsConstants'
import FlatArtifactRow from './FlatArtifactRow'
import ArtifactDetail from './ArtifactDetail'
import ArtifactFileViewer from './ArtifactFileViewer'
import { ArtifactDropZone, ArtifactFileInput, ArtifactUploadStatus, useArtifactUploader } from './ArtifactUpload'
import { useArtifactsActiveTab, useArtifactsFromChatsOnly, useSelectedArtifactId } from './artifactsNavigationState'
import ArtifactsFromChatsChip from './ArtifactsFromChatsChip'
import { openUploadSource } from './uploadSourceLinks'
import { getArtifactContextSources } from './artifactContext'
import { openProjectArtifacts } from './artifactLinks'
import { useProjectArtifacts } from './useArtifacts'
import {
    ALL_PROJECTS_ARTIFACTS_PREVIEW,
    PROJECT_ARTIFACTS_PREVIEW,
    countArtifactsFromChats,
    filterArtifactsByKindGroup,
    filterArtifactsFromChats,
    getNewestArtifactDate,
    getPresentArtifactKindGroups,
    limitArtifacts,
} from './artifactPresentation'

const GHOST_ROWS = [0, 1, 2]

// Filter chips over the list, offered only when there is more than one kind to choose between.
function KindFilter({ groups, active, onChange }) {
    if (groups.length === 0) return null
    const options = [{ key: null, labelKey: 'All' }, ...groups]
    return (
        <View testID="artifacts-kind-filter" style={localStyles.chips} accessibilityRole="tablist">
            {options.map(option => {
                const selected = option.key === active
                return (
                    <TouchableOpacity
                        key={option.key || 'all'}
                        testID={`artifacts-kind-${option.key || 'all'}`}
                        accessibilityRole="tab"
                        accessibilityState={{ selected }}
                        onPress={() => onChange(option.key)}
                        style={[localStyles.chip, selected && localStyles.chipSelected]}
                        accessible={false}
                    >
                        <Text style={[localStyles.chipText, selected && localStyles.chipTextSelected]}>
                            {translate(option.labelKey)}
                        </Text>
                    </TouchableOpacity>
                )
            })}
        </View>
    )
}

function EmptyArtifacts({ followedOnly, fromChats = false }) {
    const titleKey = fromChats
        ? 'No artifacts from chats yet'
        : followedOnly
          ? 'No followed artifacts yet'
          : 'No artifacts yet'
    return (
        <View testID={fromChats ? 'artifacts-from-chats-empty' : 'artifacts-empty'} style={localStyles.emptyState}>
            <Icon name="package" size={32} color={colors.Text03} />
            <Text style={localStyles.emptyTitle}>{translate(titleKey)}</Text>
            <Text style={localStyles.emptyText}>
                {translate(fromChats ? 'Artifacts from chats explanation' : 'Artifacts explanation')}
            </Text>
        </View>
    )
}

// One project's artifacts. In a single project it is the whole view and opens an artifact in place;
// in All projects it is one section among many, hides itself while empty, and opening an artifact
// switches to that project. Both show the newest few and the rest behind "show more", like Notes.
// A linked upload opens in the file viewer where it is listed; every row's context line leads to
// where the artifact was made.
export default function ProjectArtifacts({ project, inAllProjects = false, onLoaded }) {
    const [activeTab] = useArtifactsActiveTab()
    const followedOnly = activeTab !== ALL_TAB
    const { artifacts, loaded, uploadsError } = useProjectArtifacts(project.id, followedOnly)
    const [selectedArtifactId, setSelectedArtifactId] = useSelectedArtifactId(project.id)
    const openArtifactId = inAllProjects ? null : selectedArtifactId
    const fileInput = useRef(null)
    // "From chats" (AT-3209) narrows the list first; the kind chips then offer what is left.
    const [fromChatsOnly, setFromChatsOnly] = useArtifactsFromChatsOnly()
    const fromChatsCount = countArtifactsFromChats(artifacts)
    const listedArtifacts = filterArtifactsFromChats(artifacts, fromChatsOnly)
    // Offered while it is a choice (some, not all, come from chats), and always while it is on.
    const offerFromChats =
        !inAllProjects && (fromChatsOnly || (fromChatsCount > 0 && fromChatsCount < artifacts.length))
    const [kindGroup, setKindGroup] = useState(null)
    const kindGroups = inAllProjects ? [] : getPresentArtifactKindGroups(listedArtifacts)
    // A filter whose kind is gone (the last such artifact was deleted) is no filter.
    const activeKindGroup = kindGroups.some(group => group.key === kindGroup) ? kindGroup : null
    const shownArtifacts = filterArtifactsByKindGroup(listedArtifacts, activeKindGroup)
    const [expanded, setExpanded] = useState(false)
    const { visible: visibleArtifacts, hasMore } = limitArtifacts(
        shownArtifacts,
        inAllProjects ? ALL_PROJECTS_ARTIFACTS_PREVIEW : PROJECT_ARTIFACTS_PREVIEW,
        expanded
    )
    const [viewerFileId, setViewerFileId] = useState(null)

    const onUploaded = useCallback(
        result => {
            if (!inAllProjects && result?.created) {
                // Opened like any other artifact, so a reload or a copied address lands on it too.
                setSelectedArtifactId(result.artifactId)
                URLsArtifacts.push(URL_ARTIFACT_DETAILS, null, project.id, result.artifactId)
            }
        },
        [inAllProjects]
    )
    const { uploading, error, uploadFiles } = useArtifactUploader({ projectId: project.id, onUploaded })

    // The count decides All projects' empty state, the newest date its project order (like Notes),
    // both over what is listed ("From chats" may narrow it); the last says whether All projects offers
    // "From chats" at all. All primitives, so the parent only re-renders when one actually changes.
    const newestArtifactDate = getNewestArtifactDate(listedArtifacts)
    useEffect(() => {
        if (loaded && onLoaded) onLoaded(project.id, listedArtifacts.length, newestArtifactDate, fromChatsCount)
    }, [loaded, listedArtifacts.length, newestArtifactDate, fromChatsCount])

    // Where the artifact was made: the source a file was uploaded into, or the thread an assistant
    // created the artifact in.
    const openSource = (artifact, source = getArtifactContextSources(artifact)[0]) => {
        setViewerFileId(null)
        if (source) openUploadSource(project.id, source)
    }

    const openArtifact = artifact => {
        if (artifact.linkedUpload) {
            if (artifact.url) setViewerFileId(artifact.id)
            else openSource(artifact)
            return
        }
        if (inAllProjects) openProjectArtifacts(project.id, artifact.id)
        else {
            setSelectedArtifactId(artifact.id)
            URLsArtifacts.push(URL_ARTIFACT_DETAILS, null, project.id, artifact.id, artifact.title)
        }
    }

    const closeArtifact = () => {
        setSelectedArtifactId(null)
        URLsArtifacts.push(URL_PROJECT_ARTIFACTS, null, project.id)
    }

    if (inAllProjects && (!loaded || listedArtifacts.length === 0)) return null

    // An open artifact is a detail view like a note's: it starts at its own back-arrow row, with no
    // project line and no section navigation above it (AT-2882). Back returns to the list, which
    // has both.
    if (openArtifactId) {
        return (
            <View testID={`artifact-detail-view-${project.id}`} style={localStyles.detail}>
                <ArtifactDetail projectId={project.id} artifactId={openArtifactId} onBack={closeArtifact} />
            </View>
        )
    }

    return (
        <ProjectSection projectId={project.id} projectColor={project.color} selected={!inAllProjects} flat>
            <ProjectHeader
                projectIndex={project.index}
                projectId={project.id}
                showRootSectionNavigation={!inAllProjects}
                amount={loaded ? listedArtifacts.length : undefined}
                customRight={
                    <FlatStripButton
                        label={translate('Add artifact')}
                        onPress={() => fileInput.current?.open()}
                        disabled={uploading}
                        testID={`artifacts-add-${project.id}`}
                    />
                }
            />
            <ProjectSectionBody>
                <ArtifactDropZone onFiles={uploadFiles} disabled={uploading} testID={`artifacts-drop-${project.id}`}>
                    <ArtifactFileInput ref={fileInput} onFiles={uploadFiles} />
                    <View style={flatListStyles.inset}>
                        <ArtifactUploadStatus uploading={uploading} error={error} />
                        {uploadsError && (
                            <Text style={localStyles.status}>{translate('Some uploads could not be loaded')}</Text>
                        )}
                    </View>
                    {!loaded ? (
                        <View
                            style={flatListStyles.group}
                            accessibilityLabel={translate('Loading artifacts')}
                            testID="artifacts-loading"
                        >
                            {GHOST_ROWS.map(index => (
                                <FlatGhostRow key={index} index={index} picture="thumbnail" />
                            ))}
                        </View>
                    ) : artifacts.length === 0 ? (
                        <EmptyArtifacts followedOnly={followedOnly} />
                    ) : (
                        <View testID={`artifacts-list-${project.id}`}>
                            {(kindGroups.length > 0 || offerFromChats) && (
                                <ProjectSectionInset style={localStyles.filters}>
                                    <KindFilter groups={kindGroups} active={activeKindGroup} onChange={setKindGroup} />
                                    {offerFromChats && (
                                        <ArtifactsFromChatsChip active={fromChatsOnly} onChange={setFromChatsOnly} />
                                    )}
                                </ProjectSectionInset>
                            )}
                            {listedArtifacts.length === 0 && <EmptyArtifacts fromChats />}
                            <View style={flatListStyles.group}>
                                {visibleArtifacts.map(artifact => (
                                    <FlatArtifactRow
                                        key={artifact.id}
                                        artifact={artifact}
                                        projectId={project.id}
                                        onPress={openArtifact}
                                        onOpenSource={openSource}
                                    />
                                ))}
                            </View>
                            {hasMore && (
                                <ShowMoreButton
                                    expanded={expanded}
                                    expand={() => setExpanded(true)}
                                    contract={() => setExpanded(false)}
                                    wideRows
                                />
                            )}
                        </View>
                    )}
                </ArtifactDropZone>
                {/* Outside the drop zone: React bubbles a portal's events through its owner, so a
                    file dropped on the viewer would otherwise be uploaded to the project. */}
                {!!viewerFileId && (
                    <ArtifactFileViewer
                        files={shownArtifacts.filter(artifact => artifact.linkedUpload)}
                        fileId={viewerFileId}
                        onSelect={setViewerFileId}
                        onClose={() => setViewerFileId(null)}
                        onOpenSource={openSource}
                    />
                )}
            </ProjectSectionBody>
        </ProjectSection>
    )
}

const localStyles = StyleSheet.create({
    detail: {
        paddingTop: 16,
        marginBottom: 32,
    },
    filters: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
    },
    chips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginBottom: 4,
    },
    chip: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.Grey300,
        marginRight: 6,
        marginBottom: 6,
    },
    chipSelected: {
        backgroundColor: colors.Primary100,
        borderColor: colors.Primary100,
    },
    chipText: {
        ...styles.caption1,
        color: colors.Text02,
    },
    chipTextSelected: {
        color: '#FFFFFF',
    },
    status: {
        ...styles.caption2,
        color: colors.Text03,
        marginTop: 8,
    },
    emptyState: {
        alignItems: 'center',
        paddingVertical: 32,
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
