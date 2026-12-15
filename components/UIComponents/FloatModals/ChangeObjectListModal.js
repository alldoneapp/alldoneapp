import React, { useEffect, useRef } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Hotkeys from 'react-hot-keys'

import styles, { colors } from '../../styles/global'
import Icon from '../../Icon'
import { applyPopoverWidth } from '../../../utils/HelperFunctions'
import useWindowSize from '../../../utils/useWindowSize'
import CustomScrollView from '../../UIControls/CustomScrollView'
import { translate } from '../../../i18n/TranslationService'
import {
    DV_TAB_ROOT_ARTIFACTS,
    DV_TAB_ROOT_CHATS,
    DV_TAB_ROOT_CONTACTS,
    DV_TAB_ROOT_GOALS,
    DV_TAB_ROOT_NOTES,
    DV_TAB_ROOT_TASKS,
    DV_TAB_ROOT_WIKI,
} from '../../../utils/TabNavigationConstants'
import ChangeObjectListModalItem from './ChangeObjectListModalItem'
import { getSafeAreaModalMaxHeight } from '../../../utils/modalSafeArea'
import { themed } from '../../../Themes/colorMode'
import { SECTION_ICONS } from '../../../utils/sectionIcons'
import { useSelector } from 'react-redux'
import {
    useModalShellContentMaxHeight,
    useModalShellPresentation,
    useModalShellWide,
} from '../ModalShell/ModalShellContext'
import { SHEET_COLUMN_CLOSE } from '../ModalShell/SheetStatusColumn'
import { StatusColumnIconButton, StatusColumnSlot } from '../../TopBar/StatusColumn/DetailViewStatusColumn'

// `withArtifacts`, `withWiki`: the two sections the Updates header does not offer, for the section
// picker in the "Anna on top" card (MainSectionTabsHeader, AT-3121); Wiki only inside a project.
// AT-3219: `sectionValues` limits the list to those sections (the card's "More" menu holds only the
// ones that do not fit inline; each keeps its shortcut number). `focusOnOpen` moves the keyboard focus
// to the selected section (else the first) when the menu opens; Up/Down then move between the rows.
export default function ChangeObjectListModal({
    closePopover,
    withArtifacts = false,
    withWiki = false,
    sectionValues = null,
    focusOnOpen = false,
}) {
    const [, height] = useWindowSize()
    const itemRefs = useRef([])
    const selectedSidebarTab = useSelector(state => state.selectedSidebarTab)
    const inSheet = useModalShellPresentation() === 'sheet'
    const sheetMaxHeight = useModalShellContentMaxHeight()
    const wideSheet = useModalShellWide()

    const section = [
        { text: 'Tasks', icon: SECTION_ICONS[DV_TAB_ROOT_TASKS], value: DV_TAB_ROOT_TASKS, shortcut: '1' },
        { text: 'Goals', icon: SECTION_ICONS[DV_TAB_ROOT_GOALS], value: DV_TAB_ROOT_GOALS, shortcut: '2' },
        { text: 'Notes', icon: SECTION_ICONS[DV_TAB_ROOT_NOTES], value: DV_TAB_ROOT_NOTES, shortcut: '3' },
        { text: 'Contacts', icon: SECTION_ICONS[DV_TAB_ROOT_CONTACTS], value: DV_TAB_ROOT_CONTACTS, shortcut: '4' },
        { text: 'Chats', icon: SECTION_ICONS[DV_TAB_ROOT_CHATS], value: DV_TAB_ROOT_CHATS, shortcut: '5' },
        ...(withArtifacts
            ? [
                  {
                      text: 'Artifacts',
                      icon: SECTION_ICONS[DV_TAB_ROOT_ARTIFACTS],
                      value: DV_TAB_ROOT_ARTIFACTS,
                      shortcut: '6',
                  },
              ]
            : []),
        ...(withWiki
            ? [{ text: 'Wiki', icon: SECTION_ICONS[DV_TAB_ROOT_WIKI], value: DV_TAB_ROOT_WIKI, shortcut: '7' }]
            : []),
    ].filter(item => !sectionValues || sectionValues.includes(item.value))

    const focusItem = index => {
        const node = itemRefs.current[index]
        if (node && typeof node.focus === 'function') node.focus()
    }

    useEffect(() => {
        if (!focusOnOpen) return
        // After the popover or sheet has placed the content.
        const timer = setTimeout(() => {
            const selectedIndex = section.findIndex(item => item.value === selectedSidebarTab)
            focusItem(selectedIndex >= 0 ? selectedIndex : 0)
        }, 0)
        return () => clearTimeout(timer)
    }, [])

    const onKeyDown = event => {
        const key = event?.nativeEvent?.key || event?.key
        if (key !== 'ArrowDown' && key !== 'ArrowUp') return
        const active = typeof document !== 'undefined' ? document.activeElement : null
        const current = itemRefs.current.findIndex(node => node && node === active)
        const step = key === 'ArrowDown' ? 1 : -1
        const next = current < 0 ? 0 : (current + step + section.length) % section.length
        focusItem(next)
        if (event.preventDefault) event.preventDefault()
    }

    const containerSizing = inSheet
        ? [localStyles.sheetContainer, sheetMaxHeight != null && { maxHeight: sheetMaxHeight }]
        : [applyPopoverWidth(), { maxHeight: getSafeAreaModalMaxHeight(height) }]

    return (
        <View style={[localStyles.container, containerSizing]} onKeyDown={onKeyDown}>
            <CustomScrollView
                style={[localStyles.scroll, inSheet && localStyles.sheetScroll]}
                showsVerticalScrollIndicator={false}
            >
                <Hotkeys keyName={'esc'} onKeyDown={closePopover} filter={e => true}>
                    <View style={inSheet ? localStyles.sheetHeader : localStyles.header}>
                        <Text style={[styles.title7, { color: '#ffffff' }]}>{translate('Switch section')}</Text>
                        <Text style={[styles.body2, { color: colors.Text03 }]}>
                            {translate('Select the section you want to switch to')}
                        </Text>
                    </View>
                </Hotkeys>

                <View style={wideSheet ? localStyles.wideGrid : undefined}>
                    {section.map((item, index) => (
                        <ChangeObjectListModalItem
                            key={item.text}
                            ref={node => (itemRefs.current[index] = node)}
                            sectionItem={item}
                            closePopover={closePopover}
                        />
                    ))}
                </View>

                <StatusColumnSlot slot={SHEET_COLUMN_CLOSE}>
                    {columnButtonSize =>
                        columnButtonSize ? (
                            <StatusColumnIconButton icon="x" size={columnButtonSize} onPress={closePopover} />
                        ) : (
                            <View style={localStyles.closeContainer}>
                                <TouchableOpacity style={localStyles.closeButton} onPress={closePopover}>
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
        padding: 16,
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
    themeSectionItem: {
        flex: 1,
        height: 40,
        flexDirection: 'row',
        alignItems: 'center',
        overflow: 'visible',
    },
    sectionItemText: {
        flexDirection: 'row',
        flexGrow: 1,
    },
    sectionItemCheck: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
    },
})
