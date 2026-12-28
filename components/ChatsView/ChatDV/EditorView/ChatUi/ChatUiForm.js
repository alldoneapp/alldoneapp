import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'

import { colors } from '../../../../styles/global'
import { translate } from '../../../../../i18n/TranslationService'
import { resolveText } from './chatUiModel'
import { CHAT_UI_DANGER, CHAT_UI_FILL } from './chatUiColors'

// A Form on a chat card: text, date, project, person and select fields. The pressing person fills it
// in and sends it; the server checks every value again (required fields, dates, options, that they
// may use the project and that the person is a member) before it is recorded or creates a task.
// Projects and people come from what this app already loaded for the signed-in user.

const reduxState = () => require('../../../../../redux/store').default.getState()
const MAX_CHOICES = 8

function useProjects() {
    return useMemo(() => {
        try {
            const state = reduxState()
            const ProjectHelper = require('../../../../SettingsView/ProjectsSettings/ProjectHelper').default
            return ProjectHelper.getActiveProjects2(state.loggedUserProjects || [], state.loggedUser || {})
                .filter(project => project?.id && project?.name)
                .map(project => ({ value: project.id, label: project.name }))
        } catch (_) {
            return []
        }
    }, [])
}

const membersOf = projectId => {
    try {
        const users = reduxState().projectUsers?.[projectId] || []
        return users
            .filter(user => user?.uid)
            .map(user => ({ value: user.uid, label: user.displayName || user.name || user.uid }))
    } catch (_) {
        return []
    }
}

function Choices({ options, value, onChange, disabled, filterable }) {
    const [filter, setFilter] = useState('')
    const needle = filter.trim().toLowerCase()
    const shown = (needle ? options.filter(option => option.label.toLowerCase().includes(needle)) : options).slice(
        0,
        MAX_CHOICES
    )
    // Keep the chosen one visible while filtering.
    const chosen = options.find(option => option.value === value)
    if (chosen && !shown.includes(chosen)) shown.unshift(chosen)
    return (
        <View>
            {filterable && options.length > MAX_CHOICES && (
                <TextInput
                    style={styles.input}
                    value={filter}
                    onChangeText={setFilter}
                    placeholder={translate('chat_ui_filter')}
                    placeholderTextColor={colors.Text03}
                    editable={!disabled}
                />
            )}
            <View style={styles.chips} accessibilityRole="radiogroup">
                {shown.map(option => {
                    const selected = option.value === value
                    return (
                        <TouchableOpacity
                            key={option.value}
                            style={[styles.chip, selected && styles.chipSelected, disabled && styles.disabled]}
                            onPress={() => onChange(selected ? '' : option.value)}
                            disabled={disabled}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected, disabled }}
                            testID="chat-ui-form-choice"
                        >
                            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                        </TouchableOpacity>
                    )
                })}
            </View>
        </View>
    )
}

export default function ChatUiForm({ component, dataModel, chatProjectId, submitLabel, disabled, onSubmit }) {
    const fields = Array.isArray(component.fields) ? component.fields : []
    const [values, setValues] = useState(() =>
        Object.fromEntries(fields.map(field => [field.name, typeof field.value === 'string' ? field.value : '']))
    )
    const projects = useProjects()
    const projectField = fields.find(field => field.kind === 'project')
    const set = name => value => setValues(current => ({ ...current, [name]: value }))
    const missing = fields.some(field => field.required && !String(values[field.name] || '').trim())

    const renderField = field => {
        const value = values[field.name] || ''
        switch (field.kind) {
            case 'text':
                return (
                    <TextInput
                        style={[styles.input, field.name === 'description' && styles.multiline]}
                        value={value}
                        onChangeText={set(field.name)}
                        editable={!disabled}
                        multiline={field.name === 'description'}
                        maxLength={field.name === 'description' ? 2000 : 500}
                        accessibilityLabel={field.label}
                        testID="chat-ui-form-text"
                    />
                )
            case 'date':
                // The browser's own date picker; the value is YYYY-MM-DD, as the server expects.
                return React.createElement('input', {
                    type: 'date',
                    value,
                    disabled,
                    'aria-label': field.label,
                    onChange: event => set(field.name)(event.target.value),
                    style: dateInputStyle,
                    'data-testid': 'chat-ui-form-date',
                })
            case 'select':
                return (
                    <Choices
                        options={(field.options || []).map(option => ({
                            value: option.value,
                            label: resolveText(option.label, dataModel),
                        }))}
                        value={value}
                        onChange={set(field.name)}
                        disabled={disabled}
                    />
                )
            case 'project':
                return (
                    <Choices
                        options={projects}
                        value={value}
                        onChange={set(field.name)}
                        disabled={disabled}
                        filterable
                    />
                )
            case 'assignee':
                return (
                    <Choices
                        options={membersOf((projectField && values[projectField.name]) || chatProjectId)}
                        value={value}
                        onChange={set(field.name)}
                        disabled={disabled}
                        filterable
                    />
                )
            default:
                return null
        }
    }

    return (
        <View style={styles.form} testID="chat-ui-form">
            {fields.map(field => (
                <View key={field.name} style={styles.field}>
                    <Text style={styles.label}>
                        {resolveText(field.label, dataModel)}
                        {field.required ? <Text style={styles.required}> *</Text> : null}
                    </Text>
                    {renderField(field)}
                </View>
            ))}
            <TouchableOpacity
                style={[styles.submit, (disabled || missing) && styles.disabled]}
                onPress={() => onSubmit({ fields: values })}
                disabled={disabled || missing}
                accessibilityRole="button"
                accessibilityState={{ disabled: disabled || missing }}
                testID="chat-ui-form-submit"
            >
                <Text style={styles.submitText}>{submitLabel}</Text>
            </TouchableOpacity>
        </View>
    )
}

const dateInputStyle = {
    padding: '6px 8px',
    borderRadius: 4,
    border: `1px solid ${colors.Grey300}`,
    backgroundColor: colors.Surface,
    color: colors.Text01,
    fontSize: 14,
    fontFamily: 'inherit',
}

const styles = StyleSheet.create({
    form: {
        flexDirection: 'column',
    },
    field: {
        marginBottom: 10,
    },
    label: {
        marginBottom: 4,
        fontSize: 13,
        color: colors.Text02,
    },
    required: {
        color: CHAT_UI_DANGER,
    },
    input: {
        paddingVertical: 6,
        paddingHorizontal: 8,
        marginBottom: 6,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
        color: colors.Text01,
        fontSize: 14,
    },
    multiline: {
        minHeight: 60,
    },
    chips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginBottom: -6,
    },
    chip: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        marginRight: 6,
        marginBottom: 6,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.Grey300,
        backgroundColor: colors.Surface,
    },
    chipSelected: {
        borderColor: CHAT_UI_FILL,
        backgroundColor: CHAT_UI_FILL,
    },
    chipText: {
        fontSize: 13,
        color: colors.Text01,
    },
    chipTextSelected: {
        color: '#ffffff',
    },
    submit: {
        alignSelf: 'flex-start',
        paddingHorizontal: 14,
        paddingVertical: 7,
        borderRadius: 4,
        backgroundColor: CHAT_UI_FILL,
    },
    submitText: {
        fontSize: 14,
        color: '#ffffff',
    },
    disabled: {
        opacity: 0.5,
    },
})
