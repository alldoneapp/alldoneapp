import React from 'react'
import { Text, View } from 'react-native'

import { translate } from '../../../i18n/TranslationService'
import { getDayRoom, LOAD_FITS, LOAD_OVER, LOAD_TIGHT } from '../../../utils/dailyPlan/dailyThroughput'
import { planStyles as s } from './dailyPlanStyles'
import { getUsualText, translateCount } from './dailyPlanText'

const LEVEL_STYLE = { [LOAD_FITS]: s.loadGreen, [LOAD_TIGHT]: s.loadYellow, [LOAD_OVER]: s.loadRed }

/**
 * What stays for today next to what the user usually still finishes: the number, a badge (fits, or how many
 * are beyond the green zone), and a bar with a green, a yellow and a red zone. `openCount` (everything open now) is the bar's full
 * width, so the zones stand still while the slider moves the rest. Without enough statistics only the number.
 */
export default function DailyPlanDayLoad({ leftCount, openCount, throughput }) {
    const fit = getDayRoom(throughput, leftCount)
    // The usual amount is reached already: then everything open is extra, and zones of 0 say nothing.
    const showZones = !!fit && fit.green > 0
    const scale = showZones ? Math.max(openCount, fit.yellow) : 1
    const percent = count => `${(count / scale) * 100}%`
    const zones = showZones
        ? [
              { level: LOAD_FITS, from: 0, to: fit.green },
              { level: LOAD_TIGHT, from: fit.green, to: fit.yellow },
              { level: LOAD_OVER, from: fit.yellow, to: scale },
          ].filter(({ from, to }) => to > from)
        : []
    const badge = {
        [LOAD_FITS]: () => translate('dailyPlan load fits'),
        [LOAD_TIGHT]: () => translate('dailyPlan load tight', { count: fit.over }),
        [LOAD_OVER]: () => translate('dailyPlan load over', { count: fit.over }),
    }
    const explanation = [
        showZones && translate('dailyPlan load zones', { green: fit.green, yellow: fit.yellow }),
        !!fit && !showZones && translate('dailyPlan load reached'),
        getUsualText(throughput),
        throughput?.doneToday > 0 && translate('dailyPlan certainty done', { done: throughput.doneToday }),
    ].filter(Boolean)
    return (
        <View style={s.load} testID="daily-plan-load">
            <View style={s.loadLine}>
                <Text style={s.introText} testID="daily-plan-load-left">
                    {translateCount('dailyPlan load left', leftCount)}
                </Text>
                {showZones && (
                    <View style={[s.loadBadge, LEVEL_STYLE[fit.level]]}>
                        <Text style={s.loadBadgeText} testID="daily-plan-load-over">
                            {badge[fit.level]()}
                        </Text>
                    </View>
                )}
            </View>
            {showZones && (
                <View style={s.loadBar} testID="daily-plan-load-bar" aria-hidden={true}>
                    {zones.map(({ level, from, to }) => (
                        <React.Fragment key={level}>
                            <View
                                style={[
                                    s.loadPart,
                                    LEVEL_STYLE[level],
                                    s.loadZone,
                                    { left: percent(from), width: percent(to - from) },
                                ]}
                                testID={`daily-plan-load-zone-${level}`}
                            />
                            <View
                                style={[
                                    s.loadPart,
                                    LEVEL_STYLE[level],
                                    {
                                        left: percent(from),
                                        width: percent(Math.max(0, Math.min(leftCount, to) - from)),
                                    },
                                ]}
                            />
                        </React.Fragment>
                    ))}
                </View>
            )}
            {explanation.length > 0 && (
                <Text style={s.infoText} testID="daily-plan-load-explanation">
                    {explanation.join(' ')}
                </Text>
            )}
        </View>
    )
}
