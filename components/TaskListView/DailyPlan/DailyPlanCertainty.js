import React from 'react'
import { Text, View } from 'react-native'

import { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { CERTAINTY_LEVELS } from '../../../utils/dailyPlan/dailyPlanSuggestions'
import DailyPlanDayLoad from './DailyPlanDayLoad'
import { planStyles as s } from './dailyPlanStyles'

const STEP = CERTAINTY_LEVELS[1] - CERTAINTY_LEVELS[0]
const sliderStyle = { width: '100%', height: 32, margin: 0, cursor: 'pointer', accentColor: colors.Primary100 }

function Slider({ name, label, percent, onChange, disabled, testID }) {
    const value = translate('dailyPlan certainty value', { percent })
    return (
        <View style={s.certaintyColumn} testID={`daily-plan-${testID}`}>
            <View style={s.certaintyLine}>
                <Text style={s.certaintyLabel}>{label}</Text>
                <Text style={s.certaintyValue} testID={`daily-plan-${testID}-value`}>
                    {value}
                </Text>
            </View>
            <input
                type="range"
                data-testid={`daily-plan-${testID}-slider`}
                aria-label={label}
                aria-valuetext={value}
                min={CERTAINTY_LEVELS[0]}
                max={CERTAINTY_LEVELS[CERTAINTY_LEVELS.length - 1]}
                step={STEP}
                value={percent}
                disabled={disabled}
                onChange={event => onChange(name, Number(event.target.value))}
                style={sliderStyle}
            />
        </View>
    )
}

/**
 * How sure Anna has to be, on two sliders in one row (owner 2026-12-22): from which certainty a task starts ticked,
 * and from which it is still shown, unticked, as a candidate. Below them what that leaves for today; the numbers
 * follow the sliders and every tick at once.
 */
export default function DailyPlanCertainty({
    tickFrom,
    showFrom,
    onChange,
    leftCount,
    openCount,
    throughput,
    disabled,
}) {
    return (
        <View style={s.infoCard} testID="daily-plan-certainty">
            <Text style={s.certaintyLabel}>{translate('dailyPlan certainty label')}</Text>
            <View style={s.certaintyRow}>
                <Slider
                    name="tickFrom"
                    label={translate('dailyPlan certainty tick')}
                    percent={tickFrom}
                    onChange={onChange}
                    disabled={disabled}
                    testID="certainty"
                />
                <Slider
                    name="showFrom"
                    label={translate('dailyPlan certainty show')}
                    percent={showFrom}
                    onChange={onChange}
                    disabled={disabled}
                    testID="show-from"
                />
            </View>
            <Text style={s.infoText}>{translate('dailyPlan certainty explain')}</Text>
            <DailyPlanDayLoad leftCount={leftCount} openCount={openCount} throughput={throughput} />
        </View>
    )
}
