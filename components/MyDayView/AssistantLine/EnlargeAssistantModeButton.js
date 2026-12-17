import React, { useContext, useState } from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'
import { shallowEqual, useSelector } from 'react-redux'

import Icon from '../../Icon'
import { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { adaptiveColor } from '../../../Themes/colorMode'
import AnnaChatNavigationContext from '../../Anna/AnnaChatNavigationContext'
import { getAnnaAssistantChoices, getAnnaProjectChoices } from '../../Anna/annaProjectSelection'

export const ENLARGE_ASSISTANT_MODE_BUTTON_TEST_ID = 'assistant-line-enlarge-assistant'

const EMPTY_ARRAY = []
const EMPTY_OBJECT = {}

/**
 * Resolves the Assistant Mode target project for the assistant currently shown in the assistant
 * line, using the exact same choices offered by Assistant Mode's assistant picker
 * (`getAnnaProjectChoices` + `getAnnaAssistantChoices`).
 *
 * Returns `{ supported: true, projectId }` (`null` for the automatic/default assistant choice, or
 * the matching project's id for a project's answering assistant), or `{ supported: false,
 * projectId: null }` when the assistant cannot be selected in Assistant Mode.
 */
export function resolveAssistantModeTarget({
    assistantId,
    currentProjectId = null,
    user = {},
    projectsMap = {},
    projectAssistants = {},
    globalAssistants = [],
    defaultAssistant = null,
}) {
    if (!assistantId || user?.isAnonymous) return { supported: false, projectId: null }
    const allChoices = getAnnaProjectChoices({
        user,
        projectsMap,
        projectAssistants,
        globalAssistants,
        defaultAssistant,
    })
    const supportedChoices = getAnnaAssistantChoices(allChoices, null)
    const matching = supportedChoices.filter(choice => choice.assistant?.uid === assistantId)
    if (matching.length === 0) return { supported: false, projectId: null }

    const directMatch = currentProjectId && matching.find(choice => choice.id === currentProjectId)
    if (directMatch) {
        return {
            supported: true,
            projectId: directMatch.isAutomatic || directMatch.isDefault ? null : directMatch.id,
        }
    }
    const automaticOrDefault = matching.find(choice => choice.isAutomatic || choice.isDefault)
    const chosen = automaticOrDefault || matching[0]
    return {
        supported: true,
        projectId: chosen.isAutomatic || chosen.isDefault ? null : chosen.id,
    }
}

/**
 * Enlarge button at the top right of the assistant line header. Opens full Assistant Mode
 * (`layout: 'chat'`) on the currently selected assistant, and renders only when that assistant is
 * among the assistants selectable in Assistant Mode.
 */
export default function EnlargeAssistantModeButton({
    assistant,
    projectId = null,
    style,
    testID = ENLARGE_ASSISTANT_MODE_BUTTON_TEST_ID,
}) {
    const showChat = useContext(AnnaChatNavigationContext)
    const [hovered, setHovered] = useState(false)
    const target = useSelector(
        state =>
            resolveAssistantModeTarget({
                assistantId: assistant?.uid,
                currentProjectId: projectId,
                user: state.loggedUser || EMPTY_OBJECT,
                projectsMap: state.loggedUserProjectsMap || EMPTY_OBJECT,
                projectAssistants: state.projectAssistants || EMPTY_OBJECT,
                globalAssistants: state.globalAssistants || EMPTY_ARRAY,
                defaultAssistant: state.defaultAssistant || null,
            }),
        shallowEqual
    )

    if (!showChat || !target.supported) return null

    const name = assistant?.displayName?.trim() || translate('Assistant')
    const label = `${name}: ${translate('Open assistant chat')}`

    const onPress = event => {
        event?.preventDefault?.()
        event?.stopPropagation?.()
        showChat({ projectId: target.projectId, layout: 'chat' })
    }

    return (
        <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={label}
            testID={testID}
            style={[localStyles.button, hovered && localStyles.hovered, style]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onPress={onPress}
        >
            <Icon name="maximize-2" size={16} color={hovered ? colors.Primary100 : colors.Text03} />
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    button: {
        width: 28,
        height: 28,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
    },
    hovered: {
        backgroundColor: adaptiveColor('#E2EFFF'),
    },
})
