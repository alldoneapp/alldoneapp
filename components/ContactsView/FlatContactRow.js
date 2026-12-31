import React from 'react'
import { useSelector } from 'react-redux'
import moment from 'moment'

import { translate } from '../../i18n/TranslationService'
import FlatObjectRow, { FlatAvatarPlaceholder } from '../TaskListView/FlatObjectRow'
import FlatText from '../TaskListView/FlatText'
import { FLAT_AVATAR_SIZE, flatListStyles } from '../TaskListView/flatList'
import { getDateFormat, getTimeFormat } from '../UIComponents/FloatModals/DateFormatPickerModal'
import ContactPhoto from './ContactPhoto'

export const getContactEditedText = date => {
    if (Date.now() - date < 60000) return translate('Just now')
    return translate('Edited: Time on Date', {
        time: moment(date).format(getTimeFormat()),
        date: moment(date).format(getDateFormat()),
    })
}

/**
 * The one thing a contact's row says at the right (AT-3448): its status, else how many comments it
 * has, else that it has a note, else that this is a member of the project and not a contact.
 */
export const getContactRightText = ({ statusName, commentsAmount = 0, hasNote = false, isMember = false }) => {
    if (statusName) return statusName
    if (commentsAmount > 0) return `${commentsAmount} ${translate(commentsAmount === 1 ? 'Comment' : 'Comments')}`
    if (hasNote) return `1 ${translate('Note')}`
    return isMember ? translate('Member') : null
}

/** AT-3448: a contact or project member in the flat list. Nothing lies over the name any more. */
export default function FlatContactRow({
    contact,
    projectId,
    projectIndex,
    isMember,
    photoURL,
    info,
    bgColor,
    onPress,
    disabled,
}) {
    const statusName = useSelector(state =>
        !isMember && contact.contactStatusId
            ? state.loggedUserProjectsMap?.[projectId]?.contactStatuses?.[contact.contactStatusId]?.name
            : null
    )
    const commentsData = isMember ? contact.commentsData?.[projectId] : contact.commentsData

    return (
        <FlatObjectRow
            testID="flat-contact-row"
            wide
            leading={
                contact.photoURL ? (
                    <ContactPhoto uri={photoURL} style={avatarStyle} size={FLAT_AVATAR_SIZE} />
                ) : (
                    <FlatAvatarPlaceholder id={`ci_p_${contact.uid}_${projectIndex}`} />
                )
            }
            title={
                <FlatText style={flatListStyles.title} projectId={projectId} bgColor={bgColor}>
                    {contact.displayName}
                </FlatText>
            }
            locked={contact.isPrivate}
            info={info || getContactEditedText(contact.lastEditionDate)}
            right={getContactRightText({
                statusName,
                commentsAmount: commentsData?.amount,
                hasNote: !!(contact.noteId || contact.noteIdsByProject?.[projectId]),
                isMember,
            })}
            onPress={onPress}
            disabled={disabled}
            activeOpacity={disabled ? 1 : 0.5}
        />
    )
}

const avatarStyle = { width: FLAT_AVATAR_SIZE, height: FLAT_AVATAR_SIZE, borderRadius: FLAT_AVATAR_SIZE / 2 }
