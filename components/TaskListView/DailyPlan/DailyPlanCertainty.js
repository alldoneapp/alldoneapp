import React from 'react'
import { Text, View } from 'react-native'

import { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import { CERTAINTY_LEVELS } from '../../../utils/dailyPlan/dailyPlanSuggestions'
import { planStyles as s } from './dailyPlanStyles'
import { getUsualText, translateCount } from './dailyPlanText'

const STEP = CERTAINTY_LEVELS[1] - CERTAINTY_LEVELS[0]
const sliderStyle = { width: '100%', height: 32, margin: 0, cursor: 'pointer', accentColor: colors.Primary100 }

/**
 * How sure Anna has to be, and what that leaves for today next to what the user usually finishes. The numbers
 * follow the slider and every tick at once.
 */
export default function DailyPlanCertainty({ certainty, onChange, movedCount, leftCount, throughput, disabled }) {
    const value = translate('dailyPlan certainty value', { percent: certainty })
    const usual = getUsualText(throughput)
    return (
        <View style={s.infoCard} testID="daily-plan-certainty">
            <View style={s.certaintyLine}>
                <Text style={s.certaintyLabel}>{translate('dailyPlan certainty label')}</Text>
                <Text style={s.certaintyValue} testID="daily-plan-certainty-value">
                    {value}
                </Text>
            </View>
            <input
                type="range"
                data-testid="daily-plan-certainty-slider"
                aria-label={translate('dailyPlan certainty label')}
                aria-valuetext={value}
                min={CERTAINTY_LEVELS[0]}
                max={CERTAINTY_LEVELS[CERTAINTY_LEVELS.length - 1]}
                step={STEP}
                value={certainty}
                disabled={disabled}
                onChange={event => onChange(Number(event.target.value))}
                style={sliderStyle}
            />
            <View style={s.certaintyLine}>
                <Text style={s.infoText}>{translate('dailyPlan certainty more')}</Text>
                <Text style={s.infoText}>{translate('dailyPlan certainty fewer')}</Text>
            </View>
            <Text style={[s.introText, { marginTop: 8 }]} testID="daily-plan-certainty-left">
                {translateCount('dailyPlan certainty left', leftCount, { moved: movedCount })}
                {!!usual && ` ${usual}`}
                {throughput?.doneToday > 0 &&
                    ` ${translate('dailyPlan certainty done', { done: throughput.doneToday })}`}
            </Text>
        </View>
    )
}
