import React, { useCallback, useRef, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import PropTypes from 'prop-types'

import styles, { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import Icon from '../../Icon'
import AppPopover from '../../UIComponents/ModalShell/AppPopover'
import ChangeObjectListModal from '../../UIComponents/FloatModals/ChangeObjectListModal'

// Layout widths are fractional; half a pixel of slack keeps a row that fits exactly from flickering.
const FIT_EPSILON = 0.5

export const SECTION_OPTION_ICON_SIZE = 16

// AT-3447: the phone's icon tabs. A tab without its name is a square touch target of this size.
export const ICON_TAB_SIZE = 40
export const ICON_TAB_ICON_SIZE = 22
// Icon tabs spread over the row; past this width they would drift apart, so the row stops growing.
export const ICON_TABS_MAX_WIDTH = 440
// The rest stays in "…" even when its icons would fit: that depends on how long the current section's
// name is, and the icons must not move when another section is picked.
export const ICON_TABS_MAX_INLINE = 5

/**
 * AT-3219: how many of the leading options fit inline before the More control.
 *
 * `itemWidths[i]` is option i's rendered width, `availableWidth` the row's width, `moreWidth` the More
 * control as "More", `moreActiveWidth` the More control showing the selected option's name (used when
 * the selected option is one of the overflowed ones). Options keep their order: the answer is a prefix
 * length. When every option fits there is no More control and the answer is the option count. The
 * result can be 0 on a very narrow row, which then shows only the More control.
 */
export function computeInlineCount({
    itemWidths,
    availableWidth,
    moreWidth,
    moreActiveWidth,
    selectedIndex = -1,
    maxInline = Infinity,
}) {
    const count = itemWidths.length
    const total = itemWidths.reduce((sum, width) => sum + width, 0)
    if (count <= maxInline && total <= availableWidth + FIT_EPSILON) return count

    let used = total
    for (let inline = count - 1; inline >= 0; inline--) {
        used -= itemWidths[inline]
        if (inline > maxInline) continue
        const selectedOverflows = selectedIndex >= inline
        const more = selectedOverflows ? moreActiveWidth : moreWidth
        if (used + more <= availableWidth + FIT_EPSILON) return inline
    }
    return 0
}

/**
 * The visible face of one option, and of the More control. The same component draws the hidden
 * measuring copies, so a measured width is the width that is shown.
 */
function OptionFace({
    icon,
    label,
    count,
    selected,
    hovered,
    withArrow,
    compact,
    iconOnly,
    shrinkable,
    selectedColor = colors.Text01,
    selectedBackgroundColor,
    countBadgeBackgroundColor,
    countBadgeTextColor,
}) {
    const showCount = typeof count === 'number' && count > 0
    return (
        <View
            style={[
                localStyles.face,
                compact && localStyles.faceCompact,
                iconOnly && localStyles.faceIconOnly,
                hovered && !selected && localStyles.faceHovered,
                selected && localStyles.faceSelected,
                selected && selectedBackgroundColor && { backgroundColor: selectedBackgroundColor },
                shrinkable && localStyles.shrinkable,
            ]}
        >
            {!!icon && (
                <Icon
                    name={icon}
                    size={compact ? ICON_TAB_ICON_SIZE : SECTION_OPTION_ICON_SIZE}
                    color={selected ? selectedColor : colors.Text03}
                    style={iconOnly ? undefined : localStyles.icon}
                />
            )}
            {!iconOnly && (
                <Text
                    style={[
                        localStyles.label,
                        compact && localStyles.labelCompact,
                        selected && localStyles.labelSelected,
                        selected && { color: selectedColor },
                        shrinkable && localStyles.shrinkable,
                    ]}
                    numberOfLines={1}
                >
                    {label}
                </Text>
            )}
            {showCount && (
                <View
                    style={[
                        localStyles.countBadge,
                        countBadgeBackgroundColor && { backgroundColor: countBadgeBackgroundColor },
                    ]}
                >
                    <Text
                        style={[localStyles.countText, countBadgeTextColor && { color: countBadgeTextColor }]}
                        numberOfLines={1}
                    >
                        {count}
                    </Text>
                </View>
            )}
            {withArrow && (
                <Icon
                    name="chevron-down"
                    size={16}
                    color={selected ? selectedColor : colors.Text03}
                    style={localStyles.arrow}
                />
            )}
        </View>
    )
}

/**
 * AT-3219: the sections of the "Anna on top" card as one inline row instead of a name that opens a
 * picker. As many leading options as the row's measured width holds are shown in their order; the
 * rest go into a "More" menu (the section picker, limited to those options). When the selected option
 * is in that menu, the More control shows its icon and name, marked like a selected option.
 *
 * Widths come from hidden copies of the options measured with onLayout, which follows the row and
 * every label (language, selection) through ResizeObserver, so this reacts to the real row width and
 * not to viewport breakpoints.
 *
 * AT-3447: on a phone (`compact`) a row too narrow for every name shows icon tabs instead: only the
 * selected option has its name, the others are their icon, and More is "…". That keeps five sections
 * one tap away where names left room for two. A row with room for every name still shows them all.
 */
export default function SectionInlineGroup({
    options,
    selectedValue,
    onSelect,
    disabled,
    compact,
    smallScreen,
    selectedColor = colors.Text01,
    selectedBackgroundColor = colors.Grey200,
    countBadgeBackgroundColor = colors.Primary100,
    countBadgeTextColor = '#ffffff',
}) {
    const [rowWidth, setRowWidth] = useState(null)
    const [widths, setWidths] = useState({})
    const [menuOpen, setMenuOpen] = useState(false)
    const [hoveredKey, setHoveredKey] = useState(null)
    // AppPopover can keep its content mounted between opens; a new key per open remounts the menu so
    // it takes the focus again every time.
    const [menuKey, setMenuKey] = useState(0)
    const moreRef = useRef(null)

    const selectedIndex = options.findIndex(option => option.value === selectedValue)
    const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null

    const setWidth = useCallback((key, width) => {
        setWidths(current => (current[key] === width ? current : { ...current, [key]: width }))
    }, [])

    const namedWidths = options.map(option => widths[`option:${option.value}`])
    const namedMoreWidth = widths['more:idle']
    const moreActiveWidth = selectedOption ? widths[`more:${selectedOption.value}`] : namedMoreWidth
    const measured =
        rowWidth != null &&
        namedWidths.every(width => width != null) &&
        namedMoreWidth != null &&
        moreActiveWidth != null

    const iconTabs =
        !!compact && measured && namedWidths.reduce((sum, width) => sum + width, 0) > rowWidth + FIT_EPSILON
    const itemWidths = iconTabs
        ? namedWidths.map((width, index) => (index === selectedIndex ? width : ICON_TAB_SIZE))
        : namedWidths
    const moreWidth = iconTabs ? ICON_TAB_SIZE : namedMoreWidth

    const inlineCount = measured
        ? computeInlineCount({
              itemWidths,
              availableWidth: rowWidth,
              moreWidth,
              moreActiveWidth,
              selectedIndex,
              maxInline: iconTabs ? ICON_TABS_MAX_INLINE : undefined,
          })
        : 0
    const inlineOptions = options.slice(0, inlineCount)
    const overflowOptions = options.slice(inlineCount)
    const selectedInMenu = !!selectedOption && selectedIndex >= inlineCount

    const closeMenu = useCallback(() => setMenuOpen(false), [])
    // Escape, the ✕ and a picked option close the menu from inside it: focus goes back to More.
    const closeMenuFromInside = useCallback(() => {
        setMenuOpen(false)
        const node = moreRef.current
        if (node && typeof node.focus === 'function') setTimeout(() => node.focus(), 0)
    }, [])

    const moreLabel = translate('More sections')
    const moreAccessibilityLabel = selectedInMenu
        ? `${translate(selectedOption.text)} – ${translate('Show more sections')}`
        : translate('Show more sections')

    return (
        <View
            style={[localStyles.row, compact && localStyles.rowCompact, disabled && localStyles.disabled]}
            onLayout={event => setRowWidth(event.nativeEvent.layout.width)}
            accessibilityRole="navigation"
            accessibilityLabel={translate('Switch section')}
            testID="section-inline-group"
        >
            {/* Hidden measuring copies: out of the layout, invisible, not focusable or announced. */}
            <View style={localStyles.measureClip} aria-hidden={true} pointerEvents="none">
                <View style={localStyles.measureRow}>
                    {options.map(option => (
                        <View
                            key={option.value}
                            style={localStyles.measureItem}
                            onLayout={event => setWidth(`option:${option.value}`, event.nativeEvent.layout.width)}
                            testID={`section-measure-${option.value}`}
                        >
                            <OptionFace
                                icon={option.icon}
                                label={translate(option.text)}
                                count={option.count}
                                selected={option.value === selectedValue}
                                compact={compact}
                            />
                        </View>
                    ))}
                    <View
                        style={localStyles.measureItem}
                        onLayout={event => setWidth('more:idle', event.nativeEvent.layout.width)}
                        testID="section-measure-more"
                    >
                        <OptionFace label={moreLabel} withArrow compact={compact} />
                    </View>
                    {/* More showing each option's name: all of them, so a new selection never waits
                        for a measurement (the row would drop out for a frame and lose the focus). */}
                    {options.map(option => (
                        <View
                            key={`more-${option.value}`}
                            style={localStyles.measureItem}
                            onLayout={event => setWidth(`more:${option.value}`, event.nativeEvent.layout.width)}
                            testID={option.value === selectedValue ? 'section-measure-more-active' : undefined}
                        >
                            <OptionFace
                                icon={option.icon}
                                label={translate(option.text)}
                                count={option.count}
                                selected
                                withArrow
                                compact={compact}
                            />
                        </View>
                    ))}
                </View>
            </View>

            {measured && (
                <View
                    style={[localStyles.visibleRow, iconTabs && localStyles.visibleRowIconTabs]}
                    testID="section-inline-options"
                >
                    {inlineOptions.map(option => {
                        const selected = option.value === selectedValue
                        return (
                            <TouchableOpacity
                                key={option.value}
                                onPress={() => onSelect(option.value)}
                                onMouseEnter={() => setHoveredKey(option.value)}
                                onMouseLeave={() =>
                                    setHoveredKey(current => (current === option.value ? null : current))
                                }
                                disabled={disabled}
                                accessibilityRole="button"
                                accessibilityLabel={translate(option.text)}
                                aria-current={selected ? 'page' : undefined}
                                testID={`section-option-${option.value}`}
                                style={[localStyles.touchable, iconTabs && localStyles.touchableIconTab]}
                            >
                                <OptionFace
                                    icon={option.icon}
                                    label={translate(option.text)}
                                    count={option.count}
                                    selected={selected}
                                    hovered={hoveredKey === option.value}
                                    compact={compact}
                                    iconOnly={iconTabs && !selected}
                                    selectedColor={selectedColor}
                                    selectedBackgroundColor={selectedBackgroundColor}
                                    countBadgeBackgroundColor={countBadgeBackgroundColor}
                                    countBadgeTextColor={countBadgeTextColor}
                                />
                            </TouchableOpacity>
                        )
                    })}

                    {overflowOptions.length > 0 && (
                        <AppPopover
                            content={
                                <ChangeObjectListModal
                                    key={menuKey}
                                    closePopover={closeMenuFromInside}
                                    withArtifacts
                                    withWiki
                                    sectionValues={overflowOptions.map(option => option.value)}
                                    focusOnOpen
                                />
                            }
                            onClickOutside={closeMenu}
                            isOpen={menuOpen}
                            position={['bottom', 'left', 'right', 'top']}
                            padding={4}
                            align={compact ? 'center' : 'start'}
                            contentLocation={smallScreen ? null : undefined}
                        >
                            <TouchableOpacity
                                ref={moreRef}
                                onPress={() => {
                                    if (!menuOpen) setMenuKey(key => key + 1)
                                    setMenuOpen(!menuOpen)
                                }}
                                onMouseEnter={() => setHoveredKey('more')}
                                onMouseLeave={() => setHoveredKey(current => (current === 'more' ? null : current))}
                                disabled={disabled}
                                accessibilityRole="button"
                                accessibilityLabel={moreAccessibilityLabel}
                                aria-haspopup="menu"
                                aria-expanded={menuOpen}
                                aria-current={selectedInMenu ? 'page' : undefined}
                                testID="section-more"
                                style={[
                                    localStyles.touchable,
                                    localStyles.shrinkable,
                                    iconTabs && localStyles.touchableIconTab,
                                ]}
                            >
                                <OptionFace
                                    icon={selectedInMenu ? selectedOption.icon : iconTabs ? 'more-horizontal' : null}
                                    label={selectedInMenu ? translate(selectedOption.text) : moreLabel}
                                    count={selectedInMenu ? selectedOption.count : undefined}
                                    selected={selectedInMenu}
                                    hovered={hoveredKey === 'more' || menuOpen}
                                    withArrow={!iconTabs}
                                    compact={compact}
                                    iconOnly={iconTabs && !selectedInMenu}
                                    shrinkable
                                    selectedColor={selectedColor}
                                    selectedBackgroundColor={selectedBackgroundColor}
                                    countBadgeBackgroundColor={countBadgeBackgroundColor}
                                    countBadgeTextColor={countBadgeTextColor}
                                />
                            </TouchableOpacity>
                        </AppPopover>
                    )}
                </View>
            )}
        </View>
    )
}

SectionInlineGroup.propTypes = {
    options: PropTypes.arrayOf(
        PropTypes.shape({
            text: PropTypes.string.isRequired,
            value: PropTypes.string.isRequired,
            icon: PropTypes.string,
            count: PropTypes.number,
        })
    ).isRequired,
    selectedValue: PropTypes.string,
    onSelect: PropTypes.func.isRequired,
    disabled: PropTypes.bool,
    compact: PropTypes.bool,
    smallScreen: PropTypes.bool,
    selectedColor: PropTypes.string,
    selectedBackgroundColor: PropTypes.string,
    countBadgeBackgroundColor: PropTypes.string,
    countBadgeTextColor: PropTypes.string,
}

const localStyles = StyleSheet.create({
    // The row takes its width from its parent (width 0 + flexGrow on desktop, full width on a phone),
    // never from its content, so the measured width is the space there is.
    row: {
        position: 'relative',
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 36,
        minWidth: 0,
    },
    rowCompact: {
        minHeight: 40,
    },
    disabled: {
        opacity: 0.6,
    },
    measureClip: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: 0,
        height: 0,
        overflow: 'hidden',
        opacity: 0,
    },
    measureRow: {
        width: 4000,
        flexDirection: 'row',
        alignItems: 'flex-start',
    },
    measureItem: {
        flexShrink: 0,
        alignSelf: 'flex-start',
        paddingRight: 4,
    },
    visibleRow: {
        flexGrow: 1,
        width: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-start',
    },
    visibleRowIconTabs: {
        justifyContent: 'space-between',
        maxWidth: ICON_TABS_MAX_WIDTH,
    },
    touchable: {
        flexShrink: 0,
        paddingRight: 4,
    },
    touchableIconTab: {
        paddingRight: 0,
    },
    face: {
        height: 34,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        borderRadius: 8,
    },
    faceCompact: {
        height: ICON_TAB_SIZE,
        borderRadius: 10,
    },
    faceIconOnly: {
        width: ICON_TAB_SIZE,
        paddingHorizontal: 0,
        justifyContent: 'center',
    },
    faceHovered: {
        backgroundColor: colors.Grey100,
    },
    faceSelected: {
        backgroundColor: colors.Grey200,
    },
    shrinkable: {
        flexShrink: 1,
        minWidth: 0,
    },
    icon: {
        marginRight: 7,
        flexShrink: 0,
    },
    label: {
        ...styles.body2,
        fontSize: 14,
        lineHeight: 20,
        color: colors.Text02,
    },
    labelCompact: {
        fontSize: 15,
        letterSpacing: 0,
    },
    labelSelected: {
        color: colors.Text01,
        fontFamily: 'Roboto-Medium',
    },
    countBadge: {
        minWidth: 20,
        height: 20,
        paddingHorizontal: 6,
        borderRadius: 999,
        marginLeft: 6,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.Primary100,
        flexShrink: 0,
    },
    countText: {
        fontFamily: 'Roboto-Medium',
        fontSize: 11,
        fontWeight: '600',
        lineHeight: 13,
        color: '#ffffff',
    },
    arrow: {
        marginLeft: 4,
        flexShrink: 0,
    },
})
