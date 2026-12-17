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

/**
 * AT-3219: how many of the leading options fit inline before the More control.
 *
 * `itemWidths[i]` is option i's rendered width, `availableWidth` the row's width, `moreWidth` the More
 * control as "More", `moreActiveWidth` the More control showing the selected option's name (used when
 * the selected option is one of the overflowed ones). Options keep their order: the answer is a prefix
 * length. When every option fits there is no More control and the answer is the option count. The
 * result can be 0 on a very narrow row, which then shows only the More control.
 */
export function computeInlineCount({ itemWidths, availableWidth, moreWidth, moreActiveWidth, selectedIndex = -1 }) {
    const count = itemWidths.length
    const total = itemWidths.reduce((sum, width) => sum + width, 0)
    if (total <= availableWidth + FIT_EPSILON) return count

    let used = total
    for (let inline = count - 1; inline >= 0; inline--) {
        used -= itemWidths[inline]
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
    shrinkable,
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
                hovered && !selected && localStyles.faceHovered,
                selected && localStyles.faceSelected,
                selected && selectedBackgroundColor && { backgroundColor: selectedBackgroundColor },
                shrinkable && localStyles.shrinkable,
            ]}
        >
            {!!icon && (
                <Icon
                    name={icon}
                    size={SECTION_OPTION_ICON_SIZE}
                    color={selected ? colors.Text01 : colors.Text03}
                    style={localStyles.icon}
                />
            )}
            <Text
                style={[localStyles.label, selected && localStyles.labelSelected, shrinkable && localStyles.shrinkable]}
                numberOfLines={1}
            >
                {label}
            </Text>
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
                    color={selected ? colors.Text01 : colors.Text03}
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
 */
export default function SectionInlineGroup({
    options,
    selectedValue,
    onSelect,
    disabled,
    compact,
    smallScreen,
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

    const itemWidths = options.map(option => widths[`option:${option.value}`])
    const moreWidth = widths['more:idle']
    const moreActiveWidth = selectedOption ? widths[`more:${selectedOption.value}`] : moreWidth
    const measured =
        rowWidth != null && itemWidths.every(width => width != null) && moreWidth != null && moreActiveWidth != null

    const inlineCount = measured
        ? computeInlineCount({
              itemWidths,
              availableWidth: rowWidth,
              moreWidth,
              moreActiveWidth,
              selectedIndex,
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
                    style={[localStyles.visibleRow, compact && localStyles.visibleRowCompact]}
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
                                style={localStyles.touchable}
                            >
                                <OptionFace
                                    icon={option.icon}
                                    label={translate(option.text)}
                                    count={option.count}
                                    selected={selected}
                                    hovered={hoveredKey === option.value}
                                    compact={compact}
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
                                style={[localStyles.touchable, localStyles.shrinkable]}
                            >
                                <OptionFace
                                    icon={selectedInMenu ? selectedOption.icon : null}
                                    label={selectedInMenu ? translate(selectedOption.text) : moreLabel}
                                    count={selectedInMenu ? selectedOption.count : undefined}
                                    selected={selectedInMenu}
                                    hovered={hoveredKey === 'more' || menuOpen}
                                    withArrow
                                    compact={compact}
                                    shrinkable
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
        minHeight: 38,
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
    visibleRowCompact: {
        justifyContent: 'center',
    },
    touchable: {
        flexShrink: 0,
        paddingRight: 4,
    },
    face: {
        height: 34,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        borderRadius: 8,
    },
    faceCompact: {
        height: 36,
        paddingHorizontal: 10,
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
