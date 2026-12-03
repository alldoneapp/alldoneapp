// Translation service with the REAL German strings (i18n/translations/de.json), the assistant
// avatar and the author lookup (Firestore) of the AT-3212 screenshot.
import React from 'react'
import de from '../../i18n/translations/de.json'

export const translate = text => de[text] || text
export const getDeviceLanguage = () => 'de'
export const getUserLanguageIndexForSendinBlue = () => 0
export const useTranslator = () => translate
export const setLanguage = () => {}

export function AssistantAvatarLeaf() {
    return <span style={{ display: 'block', width: 24, height: 24, borderRadius: 12, background: '#cfd8e3' }} />
}
export default function LeafDefault(arg) {
    // Used as `useGetUserPresentationData(userId)` and as `<AssistantAvatar />`.
    if (typeof arg === 'string' || arg === undefined || arg === null) {
        return arg === 'anna'
            ? { displayName: 'Anna Alldone', photoURL: '', isAssistant: true }
            : { displayName: 'Karsten Wysk', photoURL: '' }
    }
    return <AssistantAvatarLeaf />
}
