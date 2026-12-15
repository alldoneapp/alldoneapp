import React, { useEffect } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { applyPopoverWidth } from '../../../../../utils/HelperFunctions'
import CustomScrollView from '../../../../UIControls/CustomScrollView'
import styles, { colors } from '../../../../styles/global'
import Icon from '../../../../Icon'
import useWindowSize from '../../../../../utils/useWindowSize'
import { translate } from '../../../../../i18n/TranslationService'
import { getSafeAreaModalMaxHeight } from '../../../../../utils/modalSafeArea'
import { themed } from '../../../../../Themes/colorMode'
import {
    useModalShellContentMaxHeight,
    useModalShellPresentation,
    useModalShellWide,
} from '../../../ModalShell/ModalShellContext'
import { SHEET_COLUMN_CLOSE } from '../../../ModalShell/SheetStatusColumn'
import { StatusColumnIconButton, StatusColumnSlot } from '../../../../TopBar/StatusColumn/DetailViewStatusColumn'

export default function MoreButtonModal({
    children,
    formType,
    projectId,
    object,
    objectType,
    closePopover,
    delayClosePopover,
}) {
    const [, height] = useWindowSize()
    const inSheet = useModalShellPresentation() === 'sheet'
    const sheetMaxHeight = useModalShellContentMaxHeight()
    const wideSheet = useModalShellWide()

    useEffect(() => {
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    })

    const onKeyDown = e => {
        if (e.key === 'Escape') {
            e?.preventDefault()
            e?.stopPropagation()

            delayClosePopover()
        }
    }

    const containerSizing = inSheet
        ? [localStyles.sheetContainer, sheetMaxHeight != null && { maxHeight: sheetMaxHeight }]
        : [applyPopoverWidth(), { maxHeight: getSafeAreaModalMaxHeight(height) }]

    return (
        <View style={[localStyles.container, containerSizing]}>
            <CustomScrollView
                style={[localStyles.scroll, inSheet && localStyles.sheetScroll]}
                showsVerticalScrollIndicator={false}
            >
                <View style={inSheet ? localStyles.sheetHeader : localStyles.header}>
                    <Text style={[styles.title7, { color: '#ffffff' }]}>{translate('More options')}</Text>
                </View>

                <View style={wideSheet ? localStyles.wideGrid : undefined}>{children}</View>

                <StatusColumnSlot slot={SHEET_COLUMN_CLOSE}>
                    {columnButtonSize =>
                        columnButtonSize ? (
                            <StatusColumnIconButton icon="x" size={columnButtonSize} onPress={delayClosePopover} />
                        ) : (
                            <View style={localStyles.closeContainer}>
                                <TouchableOpacity style={localStyles.closeButton} onPress={delayClosePopover}>
                                    <Icon name="x" size={24} color={colors.Text03} />
                                </TouchableOpacity>
                            </View>
                        )
                    }
                </StatusColumnSlot>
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
    },
    sheetContainer: {
        width: '100%',
        minWidth: 0,
        maxWidth: '100%',
        backgroundColor: 'transparent',
        borderRadius: 0,
        boxShadow: 'none',
        elevation: 0,
    },
    scroll: {
        paddingTop: 16,
        paddingLeft: 16,
        paddingRight: 16,
        paddingBottom: 8,
    },
    sheetScroll: {
        paddingTop: 4,
    },
    header: {
        marginBottom: 20,
    },
    sheetHeader: {
        marginBottom: 12,
    },
    wideGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        columnGap: 20,
        rowGap: 4,
    },
    closeContainer: {
        position: 'absolute',
        top: -4,
        right: -4,
    },
    closeButton: {
        alignItems: 'center',
        justifyContent: 'center',
    },
})
