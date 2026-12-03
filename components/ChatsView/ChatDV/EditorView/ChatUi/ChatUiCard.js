import React, { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import { colors } from '../../../../styles/global'
import { translate } from '../../../../../i18n/TranslationService'
import ChatUiObjectCard from './ChatUiObjectCard'
import { useChatUiReply } from './chatUiReply'
import { childIdsOf, MAX_RENDER_DEPTH, readChatUiSurface, resolveText } from './chatUiModel'

/**
 * A chat card (AT-3209): the A2UI surface the assistant's `show_ui` call stored on its answer,
 * drawn from our own small catalog with the app's own components.
 *
 * Every answer a card offers is a `reply`: it posts the chosen text as the clicking person's own
 * message, so the thread shows what was answered and the assistant reads it like a typed message.
 * The card records only that it was answered on this screen; after a reload the thread itself shows
 * the answer, and answering again is an ordinary second message.
 */
export default function ChatUiCard({ ui, projectId, objectType, objectId, assistantId }) {
    const surface = useMemo(() => readChatUiSurface(ui), [ui])
    const reply = useChatUiReply({ projectId, objectType, objectId, assistantId })
    const [answer, setAnswer] = useState({ status: 'idle', key: null, error: '' })
    const mounted = useRef(true)
    useEffect(
        () => () => {
            mounted.current = false
        },
        []
    )

    if (!surface) return null

    const locked = answer.status === 'sending' || answer.status === 'sent'
    const send = async (key, text) => {
        if (locked) return
        setAnswer({ status: 'sending', key, error: '' })
        try {
            await reply(text)
            if (mounted.current) setAnswer({ status: 'sent', key, error: '' })
        } catch (error) {
            if (mounted.current) {
                setAnswer({ status: 'error', key: null, error: error?.message || translate('chat_ui_send_failed') })
            }
        }
    }

    const renderNode = (id, depth, path) => {
        const component = surface.byId.get(id)
        // A card the validator let through has no cycles and no deep nesting; an older or edited one
        // might, and then that branch is simply not drawn.
        if (!component || depth > MAX_RENDER_DEPTH || path.has(id)) return null
        const nextPath = new Set(path).add(id)
        const children = () =>
            childIdsOf(component).map(childId => (
                <View key={childId} style={styles.stackItem}>
                    {renderNode(childId, depth + 1, nextPath)}
                </View>
            ))

        switch (component.component) {
            case 'Card':
                return (
                    <View style={styles.card} testID="chat-ui-card">
                        {renderNode(component.child, depth + 1, nextPath)}
                    </View>
                )
            case 'Column':
                return <View style={styles.column}>{children()}</View>
            case 'Text': {
                const text = resolveText(component.text, surface.dataModel)
                if (!text) return null
                const variant = component.variant || 'body'
                return (
                    <Text
                        style={[styles.text, styles[`text_${variant}`]]}
                        accessibilityRole={variant === 'title' ? 'header' : undefined}
                    >
                        {text}
                    </Text>
                )
            }
            case 'ObjectCard':
                return (
                    <ChatUiObjectCard
                        objectType={component.objectType}
                        projectId={component.projectId}
                        objectId={component.objectId}
                        versionId={component.versionId}
                        cardCreatedAt={ui?.createdAt}
                    />
                )
            case 'ChoicePicker': {
                const options = Array.isArray(component.options) ? component.options : []
                return (
                    <View style={styles.chips} accessibilityRole="radiogroup">
                        {options.map((option, index) => {
                            const label = resolveText(option?.label, surface.dataModel)
                            if (!label) return null
                            const key = `${id}:${index}`
                            const chosen = answer.key === key
                            return (
                                <TouchableOpacity
                                    key={key}
                                    style={[
                                        styles.chip,
                                        chosen && styles.chipChosen,
                                        locked && !chosen && styles.disabled,
                                    ]}
                                    onPress={() => send(key, label)}
                                    disabled={locked}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: chosen, disabled: locked }}
                                    testID="chat-ui-choice"
                                >
                                    <Text style={[styles.chipText, chosen && styles.chipTextChosen]}>{label}</Text>
                                </TouchableOpacity>
                            )
                        })}
                    </View>
                )
            }
            case 'Button': {
                const labelComponent = surface.byId.get(component.child)
                const label =
                    labelComponent?.component === 'Text' ? resolveText(labelComponent.text, surface.dataModel) : ''
                // A button posts its own label, never a hidden `userMessage` (cards stored before
                // 2026-12-03 may still carry one): what the person tapped is what goes out in their name.
                if (!label) return null
                const key = id
                const chosen = answer.key === key
                const variant = component.variant || 'default'
                return (
                    <TouchableOpacity
                        style={[styles.button, styles[`button_${variant}`], locked && !chosen && styles.disabled]}
                        onPress={() => send(key, label)}
                        disabled={locked}
                        accessibilityRole="button"
                        testID="chat-ui-button"
                    >
                        <Text style={[styles.buttonText, styles[`buttonText_${variant}`]]}>{label}</Text>
                    </TouchableOpacity>
                )
            }
            default:
                // A component this app does not know (a newer catalog): skip it, keep the rest.
                return null
        }
    }

    return (
        <View style={styles.surface} testID="chat-ui-surface">
            {renderNode('root', 0, new Set())}
            {answer.status === 'sending' ? <Text style={styles.status}>{translate('chat_ui_sending')}</Text> : null}
            {answer.status === 'sent' ? <Text style={styles.status}>{translate('chat_ui_sent')}</Text> : null}
            {answer.status === 'error' ? <Text style={styles.error}>{answer.error}</Text> : null}
        </View>
    )
}

const styles = StyleSheet.create({
    surface: {
        marginTop: 8,
        maxWidth: 520,
    },
    card: {
        padding: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.SurfaceRaised,
    },
    column: {
        flexDirection: 'column',
    },
    stackItem: {
        marginBottom: 8,
    },
    text: {
        color: colors.Text01,
    },
    text_title: {
        fontSize: 16,
        fontWeight: '600',
    },
    text_body: {
        fontSize: 14,
        lineHeight: 20,
    },
    text_caption: {
        fontSize: 12,
        color: colors.Text03,
    },
    chips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginBottom: -8,
    },
    chip: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        marginRight: 8,
        marginBottom: 8,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.Primary100,
        backgroundColor: 'transparent',
    },
    chipChosen: {
        backgroundColor: colors.Primary100,
    },
    chipText: {
        color: colors.Primary100,
        fontSize: 14,
    },
    chipTextChosen: {
        color: '#ffffff',
    },
    button: {
        alignSelf: 'flex-start',
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 4,
    },
    button_primary: {
        backgroundColor: colors.Primary100,
    },
    button_default: {
        borderWidth: 1,
        borderColor: colors.Primary100,
        backgroundColor: 'transparent',
    },
    button_borderless: {
        paddingHorizontal: 0,
        backgroundColor: 'transparent',
    },
    buttonText: {
        fontSize: 14,
    },
    buttonText_primary: {
        color: '#ffffff',
    },
    buttonText_default: {
        color: colors.Primary100,
    },
    buttonText_borderless: {
        color: colors.Primary100,
    },
    disabled: {
        opacity: 0.5,
    },
    status: {
        marginTop: 6,
        fontSize: 12,
        color: colors.Text03,
    },
    error: {
        marginTop: 6,
        fontSize: 12,
        color: colors.UtilityRed200,
    },
})
