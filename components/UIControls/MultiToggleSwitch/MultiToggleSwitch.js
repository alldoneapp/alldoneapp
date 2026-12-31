import React, { useContext, useRef, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import { colors } from '../../styles/global'
import Shortcut from '../Shortcut'
import Options from './Options'
import ShortcutToggle from './ShortcutToggle'
import AactiveIndicator from './AactiveIndicator'
import TextOptions from './TextOptions'
import { TOGGLE_VARIANT_TEXT, ToggleVariantContext } from './toggleVariant'

export default function MultiToggleSwitch({ currentIndex = 0, options, onChangeOption, containerStyle }) {
    const showShortcuts = useSelector(state => state.showShortcuts)
    const showFloatPopup = useSelector(state => state.showFloatPopup)
    const asText = useContext(ToggleVariantContext) === TOGGLE_VARIANT_TEXT

    const optionsRefs = useRef(options.map(_ => null))

    const onSelectOption = (index, optionText) => {
        if (onChangeOption) onChangeOption(index, optionText)
    }

    useEffect(() => {
        optionsRefs.current = options.map(_ => null)
    }, [JSON.stringify(options)])

    return (
        // The callers' container styles centre the pill; the line of text starts at the left.
        <View style={asText ? localStyles.textContainer : containerStyle}>
            {asText ? (
                <>
                    <ShortcutToggle currentIndex={currentIndex} options={options} onSelectOption={onSelectOption} />
                    <TextOptions currentIndex={currentIndex} options={options} onSelectOption={onSelectOption} />
                </>
            ) : (
                <View style={localStyles.backContainer}>
                    <ShortcutToggle currentIndex={currentIndex} options={options} onSelectOption={onSelectOption} />
                    <AactiveIndicator optionsRefs={optionsRefs.current} currentIndex={currentIndex} options={options} />
                    <Options
                        optionsRefs={optionsRefs.current}
                        onSelectOption={onSelectOption}
                        currentIndex={currentIndex}
                        options={options}
                    />
                </View>
            )}
            {showShortcuts && showFloatPopup === 0 && (
                <Shortcut text={'G'} containerStyle={[{ position: 'absolute', top: -4, right: 0 }]} />
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    textContainer: {
        alignSelf: 'flex-start',
    },
    backContainer: {
        height: 26,
        position: 'relative',
        alignSelf: 'baseline',
        paddingTop: 2,
        paddingBottom: 2,
        paddingLeft: 2,
        paddingRight: 2,
        flexDirection: 'row',
        backgroundColor: colors.Grey300,
        borderRadius: 14,
        overflow: 'hidden',
    },
})
