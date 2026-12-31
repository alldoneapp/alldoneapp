import React, { useEffect, useState } from 'react'
import { Dimensions, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import PropTypes from 'prop-types'
import { useDispatch, useSelector } from 'react-redux'

import styles, { colors, SCREEN_BREAKPOINT_NAV } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import ProjectHelper, {
    checkIfSelectedAllProjects,
    checkIfSelectedProject,
} from '../../SettingsView/ProjectsSettings/ProjectHelper'
import { hideFloatPopup, hideWebSideBar, setSelectedSidebarTab, storeCurrentUser } from '../../../redux/actions'
import store from '../../../redux/store'
import { dismissAllPopups } from '../../../utils/HelperFunctions'
import {
    DV_TAB_ROOT_ARTIFACTS,
    DV_TAB_ROOT_CHATS,
    DV_TAB_ROOT_CONTACTS,
    DV_TAB_ROOT_GOALS,
    DV_TAB_ROOT_NOTES,
    DV_TAB_ROOT_TASKS,
    DV_TAB_ROOT_WIKI,
} from '../../../utils/TabNavigationConstants'
import { allGoals } from '../../AllSections/allSectionHelper'
import { isSectionsTopSidebarNavigation } from '../../../utils/SidebarNavigationModes'
import SectionInlineGroup from './SectionInlineGroup'
import { TOGGLE_VARIANT_TEXT, ToggleVariantContext } from '../../UIControls/MultiToggleSwitch/toggleVariant'
import { SECTION_ICONS } from '../../../utils/sectionIcons'
import { PROJECT_COLOR_DEFAULT, PROJECT_COLOR_SYSTEM } from '../../../Themes/Modern/ProjectColors'

// AT-3121: names of the sections in the "Anna on top" card.
const SECTION_TITLES = {
    [DV_TAB_ROOT_TASKS]: 'Tasks',
    [DV_TAB_ROOT_GOALS]: 'Goals',
    [DV_TAB_ROOT_NOTES]: 'Notes',
    [DV_TAB_ROOT_CONTACTS]: 'Contacts',
    [DV_TAB_ROOT_CHATS]: 'Chats',
    [DV_TAB_ROOT_ARTIFACTS]: 'Artifacts',
    [DV_TAB_ROOT_WIKI]: 'Wiki',
}

/**
 * Below this viewport width the five section labels no longer fit on one line in German or
 * Spanish ("Aufgaben Ziele Notizen Kontakte Chats" needs ~372px at 16px + 10px padding, and a
 * 390px phone leaves the card ~336px). English only just fits, which is why it was never noticed.
 * The mobile layout above this width keeps the centred scroller; below it the tabs become a fixed
 * single row with 15px labels, 1px tab padding and 5px card padding per side.
 */
export const COMPACT_TABS_BREAKPOINT = 420

/**
 * Below this width even the compact row cuts labels off: "Artefakte" / "Artefactos" took the Chats
 * slot, and at 15px the German and Spanish labels alone need ~273-277px while a project on a 320px
 * phone gives the card 272px (16px view margin + 8px navigation padding a side). Measured in
 * Chromium with the app's Roboto, 15px stops fitting at ~357px. Under this width the labels drop to
 * 13px and lose their own padding, and the space-between row keeps a ~7px gap between them.
 * `browser-tests/section-tabs` measures every language at these widths.
 */
export const TIGHT_TABS_BREAKPOINT = 360

// AT-3219: the sections of the "Anna on top" card, in the section picker's order, with the glyphs
// the sidebar and the picker use (AT-3155).
export const SECTION_OPTIONS = [
    DV_TAB_ROOT_TASKS,
    DV_TAB_ROOT_GOALS,
    DV_TAB_ROOT_NOTES,
    DV_TAB_ROOT_CONTACTS,
    DV_TAB_ROOT_CHATS,
    DV_TAB_ROOT_ARTIFACTS,
    DV_TAB_ROOT_WIKI,
].map(value => ({ value, text: SECTION_TITLES[value], icon: SECTION_ICONS[value] }))

// AT-3447: the order on a phone, where Chats is also behind the top bar's button: Artifacts takes the
// place before it, so the "…" menu keeps Chats and Wiki.
const PHONE_SECTION_ORDER = [
    DV_TAB_ROOT_TASKS,
    DV_TAB_ROOT_GOALS,
    DV_TAB_ROOT_NOTES,
    DV_TAB_ROOT_CONTACTS,
    DV_TAB_ROOT_ARTIFACTS,
    DV_TAB_ROOT_CHATS,
    DV_TAB_ROOT_WIKI,
]
export const PHONE_SECTION_OPTIONS = PHONE_SECTION_ORDER.map(value =>
    SECTION_OPTIONS.find(option => option.value === value)
)

export default function MainSectionTabsHeader({
    showSectionToggle = false,
    renderSectionToggle = null,
    renderRightAccessory = null,
    // Drawn right below the All projects or a project's line, which brings its own gap.
    belowLine = false,
}) {
    const dispatch = useDispatch()
    const selectedSidebarTab = useSelector(state => state.selectedSidebarTab)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const project = useSelector(state => state.loggedUserProjects[selectedProjectIndex])
    const realProjectIds = useSelector(state => state.loggedUser.realProjectIds)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const sectionsTop = useSelector(state => isSectionsTopSidebarNavigation(state.loggedUser.sidebarNavigationMode))
    const workspaceWidth = useSelector(state => state.screenDimensions?.width)
    const getViewportWidth = () =>
        typeof window !== 'undefined' && typeof window.innerWidth === 'number'
            ? window.innerWidth
            : Dimensions.get('window').width
    const [viewportWidth, setViewportWidth] = useState(getViewportWidth())
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)

    const availableWidth = workspaceWidth > 0 ? workspaceWidth : viewportWidth
    const useMobileLayout = availableWidth < SCREEN_BREAKPOINT_NAV
    const useCompactMobileTabs = useMobileLayout && availableWidth < COMPACT_TABS_BREAKPOINT
    const useTightMobileTabs = useCompactMobileTabs && availableWidth < TIGHT_TABS_BREAKPOINT
    const useCompactDesktopTabs = !useMobileLayout && availableWidth < 1500
    const tabs = [
        { text: 'Tasks', value: DV_TAB_ROOT_TASKS },
        { text: 'Goals', value: DV_TAB_ROOT_GOALS },
        { text: 'Notes', value: DV_TAB_ROOT_NOTES },
        { text: 'Contacts', value: DV_TAB_ROOT_CONTACTS },
        // Artifacts took the Chats slot; Chats stays in the sidebar and behind the top bar's button.
        { text: 'Artifacts', value: DV_TAB_ROOT_ARTIFACTS },
    ]

    const inAllProjects = checkIfSelectedAllProjects(selectedProjectIndex)
    const accessGranted = !isAnonymous && (inAllProjects || (project && realProjectIds.includes(project.id)))
    // The filter beside or below the tabs already says "Open 23", so the tabs carry no count.
    const sectionOptions = useMobileLayout ? PHONE_SECTION_OPTIONS : SECTION_OPTIONS
    const projectPalette =
        !inAllProjects && project
            ? PROJECT_COLOR_SYSTEM[project.color] || PROJECT_COLOR_SYSTEM[PROJECT_COLOR_DEFAULT]
            : null
    // AT-3447: no card outline any more, so in All projects the selected tab is the accent.
    const selectedTabBackgroundColor = projectPalette ? projectPalette.PROJECT_ITEM_ACTIVE : colors.UtilityBlue100
    const selectedTabColor = projectPalette ? colors.Text01 : colors.Primary100
    const sectionToggle = showSectionToggle && renderSectionToggle ? renderSectionToggle() : null
    const rightAccessory = renderRightAccessory ? renderRightAccessory() : null
    const showRightArea = !!sectionToggle || !!rightAccessory

    useEffect(() => {
        const onResize = () => setViewportWidth(getViewportWidth())

        if (typeof window !== 'undefined') {
            window.addEventListener('resize', onResize)
            return () => window.removeEventListener('resize', onResize)
        }

        const subscription = Dimensions.addEventListener('change', onResize)
        return () => {
            if (subscription && subscription.remove) subscription.remove()
        }
    }, [])

    const onPressSectionTab = sectionValue => {
        if (sectionValue === selectedSidebarTab || !accessGranted) return

        const { loggedUser } = store.getState()
        dismissAllPopups(true, true, true)

        const actionsToDispatch = [hideFloatPopup(), setSelectedSidebarTab(sectionValue)]
        if (useMobileLayout) actionsToDispatch.push(hideWebSideBar())

        const isGuide = ProjectHelper.checkIfProjectIsGuide(selectedProjectIndex)
        let newCurrentUser = loggedUser

        if (!isGuide && sectionValue === DV_TAB_ROOT_GOALS && checkIfSelectedProject(selectedProjectIndex)) {
            newCurrentUser = allGoals
        }

        actionsToDispatch.push(storeCurrentUser(newCurrentUser))
        dispatch(actionsToDispatch)
    }

    const renderMobileTabs = (compact, tight = false) =>
        tabs.map(tab => {
            const selected = selectedSidebarTab === tab.value
            return (
                <TouchableOpacity
                    key={tab.value}
                    style={[
                        localStyles.tabButton,
                        localStyles.tabButtonMobile,
                        compact && localStyles.tabButtonCompact,
                        tight && localStyles.tabButtonTight,
                        selected && localStyles.tabButtonSelected,
                    ]}
                    onPress={() => onPressSectionTab(tab.value)}
                    disabled={!accessGranted}
                    accessible={false}
                >
                    <Text
                        style={[
                            localStyles.tabText,
                            localStyles.tabTextMobile,
                            compact && localStyles.tabTextCompact,
                            tight && localStyles.tabTextTight,
                            selected && localStyles.tabTextSelected,
                        ]}
                        numberOfLines={1}
                    >
                        {translate(tab.text)}
                    </Text>
                </TouchableOpacity>
            )
        })

    // AT-3219: the "Anna on top" card shows the sections inline, as many as its row holds, in the
    // picker's order; the rest sit in a "More" menu. That replaced the section's name, which opened
    // the whole picker (AT-3121/AT-3123/AT-3155: icon, name and arrow). On desktop the group shares
    // the row with the toggle and takes the width the toggle leaves; on a phone it has its own row
    // above the toggle, full width, as icon tabs when the names do not all fit (AT-3447).
    const sectionGroup = (
        <SectionInlineGroup
            options={sectionOptions}
            selectedValue={selectedSidebarTab}
            onSelect={onPressSectionTab}
            disabled={!accessGranted}
            compact={useMobileLayout}
            smallScreen={!!smallScreenNavigation}
            selectedColor={selectedTabColor}
            selectedBackgroundColor={selectedTabBackgroundColor}
        />
    )

    // AT-3447: on a phone no card: the tabs line up with the project's line above, the toggle is a line
    // of text below them.
    if (sectionsTop && useMobileLayout) {
        return (
            <View
                style={[localStyles.phoneContainer, belowLine && localStyles.phoneContainerBelowLine]}
                testID="section-phone-tabs"
            >
                <View style={localStyles.sectionGroupRowMobile} testID="section-group-row">
                    {sectionGroup}
                </View>
                {sectionToggle && (
                    <ToggleVariantContext.Provider value={TOGGLE_VARIANT_TEXT}>
                        <View style={localStyles.phoneFilterRow}>{sectionToggle}</View>
                    </ToggleVariantContext.Provider>
                )}
                {rightAccessory && <View style={localStyles.rightAccessoryRowMobile}>{rightAccessory}</View>}
            </View>
        )
    }

    if (sectionsTop) {
        return (
            <View
                style={[localStyles.plainRow, belowLine && localStyles.phoneContainerBelowLine]}
                testID="section-plain-tabs"
            >
                <View style={localStyles.sectionGroupRow} testID="section-group-row">
                    {sectionGroup}
                </View>
                {showRightArea && (
                    <ToggleVariantContext.Provider value={TOGGLE_VARIANT_TEXT}>
                        <View style={localStyles.rightArea}>
                            {sectionToggle}
                            {rightAccessory && <View style={localStyles.rightAccessoryRow}>{rightAccessory}</View>}
                        </View>
                    </ToggleVariantContext.Provider>
                )}
            </View>
        )
    }

    return (
        <View style={[localStyles.container, belowLine && localStyles.containerBelowLine]}>
            {useMobileLayout ? (
                <View
                    style={[
                        localStyles.controlsRowMobile,
                        useCompactMobileTabs && localStyles.controlsRowCompact,
                        useTightMobileTabs && localStyles.controlsRowTight,
                    ]}
                >
                    {useCompactMobileTabs ? (
                        <View
                            style={[
                                localStyles.tabsContainer,
                                localStyles.tabsContainerCompact,
                                !accessGranted && localStyles.tabsContainerDisabled,
                            ]}
                        >
                            {renderMobileTabs(true, useTightMobileTabs)}
                        </View>
                    ) : (
                        <ScrollView
                            horizontal={true}
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={[
                                localStyles.tabsContainer,
                                localStyles.tabsContainerMobile,
                                !accessGranted && localStyles.tabsContainerDisabled,
                            ]}
                        >
                            {renderMobileTabs(false)}
                        </ScrollView>
                    )}

                    {showRightArea && (
                        <View style={localStyles.mobileControlsContainer}>
                            {sectionToggle && <View style={localStyles.sectionToggleRowMobile}>{sectionToggle}</View>}
                            {rightAccessory && (
                                <View style={localStyles.rightAccessoryRowMobile}>{rightAccessory}</View>
                            )}
                        </View>
                    )}
                </View>
            ) : (
                <View style={[localStyles.controlsRow, showRightArea && localStyles.controlsRowWithRight]}>
                    <View style={localStyles.tabsRow}>
                        <View style={[localStyles.tabsContainer, !accessGranted && localStyles.tabsContainerDisabled]}>
                            {tabs.map(tab => {
                                const selected = selectedSidebarTab === tab.value
                                return (
                                    <TouchableOpacity
                                        key={tab.value}
                                        style={[
                                            localStyles.tabButton,
                                            useCompactDesktopTabs && localStyles.tabButtonCompactDesktop,
                                            selected && localStyles.tabButtonSelected,
                                        ]}
                                        onPress={() => onPressSectionTab(tab.value)}
                                        disabled={!accessGranted}
                                        accessible={false}
                                    >
                                        <Text style={[localStyles.tabText, selected && localStyles.tabTextSelected]}>
                                            {translate(tab.text)}
                                        </Text>
                                    </TouchableOpacity>
                                )
                            })}
                        </View>
                    </View>

                    {showRightArea && (
                        <View style={localStyles.rightArea}>
                            {sectionToggle && (
                                <View
                                    style={[
                                        localStyles.sectionToggleRow,
                                        useCompactDesktopTabs && localStyles.sectionToggleRowCompactDesktop,
                                    ]}
                                >
                                    {sectionToggle}
                                </View>
                            )}
                            {rightAccessory && <View style={localStyles.rightAccessoryRow}>{rightAccessory}</View>}
                        </View>
                    )}
                </View>
            )}
        </View>
    )
}

MainSectionTabsHeader.propTypes = {
    showSectionToggle: PropTypes.bool,
    renderSectionToggle: PropTypes.func,
    renderRightAccessory: PropTypes.func,
    belowLine: PropTypes.bool,
}

const localStyles = StyleSheet.create({
    // Was 24 above and 26 below; tightened on 2026-12-11 so the list views show more of their
    // content above the fold on every screen (iPhone Duo P2).
    container: {
        width: '100%',
        justifyContent: 'center',
        alignItems: 'stretch',
        paddingTop: 14,
        paddingBottom: 16,
    },
    // The card is a little narrower than the line above it.
    containerBelowLine: {
        paddingHorizontal: 8,
    },
    // AT-3447. Without a line above, the top padding is the whole gap to the top bar.
    phoneContainer: {
        width: '100%',
        paddingTop: 14,
        paddingBottom: 2,
    },
    // The line keeps 8px below it: 12px to the tabs in all.
    phoneContainerBelowLine: {
        paddingTop: 4,
    },
    // The text of the first option starts where the first tab's content does (its own padding is 10px).
    phoneFilterRow: {
        marginTop: 4,
        paddingLeft: 2,
        alignItems: 'flex-start',
    },
    // AT-3448: on desktop the same tabs and text filter share one row, without a card.
    plainRow: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        paddingTop: 14,
        paddingBottom: 8,
    },
    controlsRow: {
        width: '100%',
        backgroundColor: colors.Surface,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.Grey300,
        paddingHorizontal: 14,
        paddingVertical: 10,
    },
    controlsRowWithRight: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    controlsRowMobile: {
        width: '100%',
        flexDirection: 'column',
        alignItems: 'stretch',
        justifyContent: 'flex-start',
        backgroundColor: colors.Surface,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.Grey300,
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    controlsRowCompact: {
        paddingHorizontal: 5,
    },
    // AT-3219: width 0 + flexGrow, never a flex basis (index.html forces `flex-basis: auto`), so the
    // group is as wide as the row leaves it and not as wide as its own content.
    sectionGroupRow: {
        width: 0,
        flexGrow: 1,
        minWidth: 0,
    },
    sectionGroupRowMobile: {
        width: '100%',
    },
    controlsRowTight: {
        paddingHorizontal: 3,
    },
    tabsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-start',
        flex: 1,
        minWidth: 0,
    },
    tabsContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-start',
        paddingHorizontal: 0,
        paddingVertical: 0,
    },
    tabsContainerMobile: {
        paddingHorizontal: 0,
        minWidth: '100%',
        flexGrow: 1,
        justifyContent: 'center',
    },
    tabsContainerCompact: {
        width: '100%',
        justifyContent: 'space-between',
    },
    tabsContainerDisabled: {
        opacity: 0.6,
    },
    tabButton: {
        height: 36,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 14,
        marginHorizontal: 2,
        borderBottomWidth: 3,
        borderBottomColor: 'transparent',
    },
    tabButtonCompactDesktop: {
        paddingHorizontal: 8,
        marginHorizontal: 0,
    },
    tabButtonMobile: {
        height: 38,
        paddingHorizontal: 10,
        marginHorizontal: 0,
    },
    tabButtonCompact: {
        paddingHorizontal: 1,
        flexShrink: 1,
        minWidth: 0,
    },
    tabButtonTight: {
        paddingHorizontal: 0,
    },
    tabButtonSelected: {
        borderBottomColor: colors.Primary100,
    },
    tabText: {
        ...styles.subtitle1,
        color: colors.Text02,
    },
    tabTextMobile: {
        ...styles.subtitle1,
    },
    tabTextCompact: {
        fontSize: 15,
        lineHeight: 22,
        letterSpacing: 0,
    },
    tabTextTight: {
        fontSize: 13,
        lineHeight: 20,
    },
    tabTextSelected: {
        color: colors.Text01,
        fontFamily: 'Roboto-Medium',
    },
    rightArea: {
        marginLeft: 20,
        flexDirection: 'row',
        alignItems: 'center',
    },
    sectionToggleRow: {
        marginRight: 10,
    },
    sectionToggleRowCompactDesktop: {
        marginRight: 6,
    },
    rightAccessoryRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    mobileControlsContainer: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    sectionToggleRowMobile: {
        marginTop: 14,
        alignSelf: 'center',
    },
    rightAccessoryRowMobile: {
        marginTop: 12,
        alignSelf: 'center',
        flexDirection: 'row',
        alignItems: 'center',
    },
})
