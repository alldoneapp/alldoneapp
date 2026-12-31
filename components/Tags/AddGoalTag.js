import { taskHierarchyStyles } from '../TaskListView/TaskHierarchy'
import React, { useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'
import AppPopover from '../UIComponents/ModalShell/AppPopover'

import styles, { colors, windowTagStyle } from '../styles/global'
import Icon from '../Icon'
import { hideFloatPopup, showFloatPopup } from '../../redux/actions'
import RichCreateGoalModal from '../UIComponents/FloatModals/RichCreateGoalModal/RichCreateGoalModal'
import { MENTION_MODAL_ID } from '../ModalsManager/modalsManager'
import { translate } from '../../i18n/TranslationService'

export default function AddGoalTag({ projectId, style, plain = false }) {
    const dispatch = useDispatch()
    const isQuillTagEditorOpen = useSelector(state => state.isQuillTagEditorOpen)
    const openModals = useSelector(state => state.openModals)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)

    const [showModal, setShowModal] = useState(false)

    const openModal = () => {
        setShowModal(true)
        dispatch(showFloatPopup())
    }
    const closeModal = () => {
        if (!isQuillTagEditorOpen && !openModals[MENTION_MODAL_ID]) {
            setShowModal(false)
            dispatch(hideFloatPopup())
        }
    }

    return (
        <AppPopover
            content={<RichCreateGoalModal projectId={projectId} closeModal={closeModal} />}
            onClickOutside={closeModal}
            isOpen={showModal}
            position={['bottom', 'left', 'right', 'top']}
            padding={4}
            align={'end'}
            contentLocation={smallScreenNavigation ? null : undefined}
        >
            <TouchableOpacity
                style={[
                    localStyles.tag,
                    taskHierarchyStyles.headerAddButton,
                    smallScreenNavigation && taskHierarchyStyles.headerAddButtonMobile,
                    plain && taskHierarchyStyles.plainHeaderButton,
                    style,
                ]}
                onPress={openModal}
                accessibilityRole="button"
                accessibilityLabel={translate('Add goal')}
            >
                <View style={localStyles.icon}>
                    <Icon name={'plus'} size={plain ? 20 : 16} color={plain ? colors.Text02 : '#FFFFFF'} />
                </View>
                {!smallScreenNavigation && !plain && (
                    <Text
                        style={[
                            styles.subtitle2,
                            localStyles.text,
                            windowTagStyle(),
                            taskHierarchyStyles.headerAddText,
                        ]}
                    >
                        {translate('Add goal')}
                    </Text>
                )}
            </TouchableOpacity>
        </AppPopover>
    )
}

const localStyles = StyleSheet.create({
    tag: {
        flexDirection: 'row',
        borderRadius: 50,
        justifyContent: 'center',
        alignItems: 'center',
        height: 24,
        alignSelf: 'flex-start',
        borderWidth: 1,
        borderColor: colors.Text03,
        paddingHorizontal: 4,
    },
    text: {
        color: colors.Text03,
        marginLeft: 6,
        marginRight: 4,
    },
    icon: {
        flexDirection: 'row',
        alignSelf: 'center',
    },
})
