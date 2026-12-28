import React from 'react'
import { Text, View } from 'react-native'

import { translate } from '../../../i18n/TranslationService'
import { getDayLoad, LOAD_FITS, LOAD_OVER, LOAD_TIGHT } from '../../../utils/dailyPlan/dailyThroughput'
import { planStyles as s } from './dailyPlanStyles'
import { getUsualText, translateCount } from './dailyPlanText'

const LEVEL_STYLE = { [LOAD_FITS]: s.loadGreen, [LOAD_TIGHT]: s.loadYellow, [LOAD_OVER]: s.loadRed }

function Count({ sign, value, label, name, strong }) {
    return (
        <View style={[s.loadCount, name === 'moved' && { flexShrink: 0 }]}>
            <Text style={[s.loadNumber, !strong && s.loadNumberQuiet]}>
                {sign ? `${sign} ` : ''}
                <Text testID={`daily-plan-load-${name}`}>{value}</Text>
            </Text>
            <Text style={s.infoText}>{label}</Text>
        </View>
    )
}

/**
 * What postponing does to today: open − postponed = would be left. Below it, when the statistics know what is usual,
 * the whole day (finished + left) on a bar with a green, a yellow and a red zone and a badge (fits, or how many are
 * beyond green). The bar's full width is the day with nothing postponed, so the zones stand still under the slider.
 */
export default function DailyPlanDayLoad({ leftCount, openCount, throughput }) {
    const load = getDayLoad(throughput, leftCount)
    const scale = load ? Math.max(throughput.doneToday + openCount, load.yellow) : 1
    const percent = count => `${(count / scale) * 100}%`
    const zones = load
        ? [
              { level: LOAD_FITS, from: 0, to: load.green },
              { level: LOAD_TIGHT, from: load.green, to: load.yellow },
              { level: LOAD_OVER, from: load.yellow, to: scale },
          ].filter(({ from, to }) => to > from)
        : []
    const badge = {
        [LOAD_FITS]: 'dailyPlan load fits',
        [LOAD_TIGHT]: 'dailyPlan load tight',
        [LOAD_OVER]: 'dailyPlan load over',
    }
    return (
        <View style={s.load} testID="daily-plan-load">
            <View style={s.loadCounts}>
                <Count name="open" value={openCount} label={translate('dailyPlan load open')} />
                <Count name="moved" sign="−" value={openCount - leftCount} label={translate('dailyPlan load moved')} />
                <Count name="left" sign="=" value={leftCount} label={translate('dailyPlan load left')} strong />
            </View>
            {!!load && (
                <>
                    <View style={s.loadLine}>
                        <Text style={s.certaintyLabel} testID="daily-plan-load-total">
                            {translateCount('dailyPlan load total', load.total)}
                            {throughput.doneToday > 0 && (
                                <Text style={s.infoText}>
                                    {`  ${translate('dailyPlan load sum', { done: throughput.doneToday, left: leftCount })}`}
                                </Text>
                            )}
                        </Text>
                        <View style={[s.loadBadge, LEVEL_STYLE[load.level]]}>
                            <Text style={s.loadBadgeText} testID="daily-plan-load-over">
                                {translate(badge[load.level], { count: load.over })}
                            </Text>
                        </View>
                    </View>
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
                                            width: percent(Math.max(0, Math.min(load.total, to) - from)),
                                        },
                                    ]}
                                />
                            </React.Fragment>
                        ))}
                    </View>
                    <Text style={s.infoText} testID="daily-plan-load-explanation">
                        {`${translate('dailyPlan load zones', load)} ${getUsualText(throughput)}`}
                    </Text>
                </>
            )}
        </View>
    )
}
