import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import { translate } from '../../i18n/TranslationService'
import { toArtifactTimestamp } from '../../functions/Artifacts/artifactDates'
import FlatObjectRow from '../TaskListView/FlatObjectRow'
import { FLAT_AVATAR_SIZE, flatListStyles } from '../TaskListView/flatList'
import { getFlatMomentText } from '../TaskListView/Header/flatDateText'
import { getArtifactThumbnail, getArtifactServeUrl } from './artifactPresentation'
import { useArtifactContext } from './artifactContext'
import ArtifactThumbnail from './ArtifactThumbnail'

/**
 * AT-3448: an artifact in the flat list. The grey line says when it was edited and where it was
 * made; that second part leads to the note, task or chat (`onOpenSource`), the rest of the row opens
 * the artifact. Size, version and live data are on the artifact itself.
 */
export default function FlatArtifactRow({ artifact, projectId, onPress, onOpenSource }) {
    const context = useArtifactContext(projectId, artifact)
    // 0 for a date that cannot be trusted (AT-2887): it is left out, never made up.
    const editedAt = toArtifactTimestamp(artifact.lastEditionDate)
    const dateText = editedAt ? getFlatMomentText(editedAt, true) : ''
    const commentsAmount = Number(artifact.commentsData?.amount) || 0

    return (
        <FlatObjectRow
            testID={`artifact-row-${artifact.id}`}
            wide
            leading={
                <ArtifactThumbnail
                    artifact={artifact}
                    thumbnail={getArtifactThumbnail(artifact, getArtifactServeUrl(projectId))}
                    size={FLAT_AVATAR_SIZE}
                    rounded
                />
            }
            title={artifact.title}
            locked={!!artifact.isPrivate}
            info={
                (!!dateText || !!context) && (
                    <View style={localStyles.info}>
                        {!!dateText && (
                            <Text style={[flatListStyles.secondLine, localStyles.date]} numberOfLines={1}>
                                {context ? `${dateText} · ` : dateText}
                            </Text>
                        )}
                        {!!context && (
                            <TouchableOpacity
                                testID={`artifact-open-source-${artifact.id}`}
                                style={localStyles.context}
                                onPress={() => onOpenSource(artifact, context.source)}
                                accessibilityRole="link"
                                accessibilityLabel={`${translate('Open in context')}: ${context.label}`}
                            >
                                <Text style={flatListStyles.secondLine} numberOfLines={1}>
                                    {context.label}
                                </Text>
                            </TouchableOpacity>
                        )}
                    </View>
                )
            }
            right={
                commentsAmount > 0
                    ? `${commentsAmount} ${translate(commentsAmount === 1 ? 'Comment' : 'Comments')}`
                    : null
            }
            onPress={() => onPress(artifact)}
        />
    )
}

const localStyles = StyleSheet.create({
    info: {
        flexDirection: 'row',
        minWidth: 0,
    },
    date: {
        flexShrink: 0,
        whiteSpace: 'pre',
    },
    // Only the words are the link, so a press beside them still opens the artifact.
    context: {
        flexShrink: 1,
        minWidth: 0,
    },
})
