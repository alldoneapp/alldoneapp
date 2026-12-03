import React from 'react'
import { View } from 'react-native'
import { Bar, Line, Pie } from 'react-chartjs-2'
import 'chart.js/auto'

import { useColorMode } from '../../../../../Themes/colorMode'
import { chatUiChartConfig } from './chatUiChartData'

const CHARTS = { bar: Bar, line: Line, pie: Pie }

// A card's Chart, drawn with chart.js like the app's statistics. Loaded on demand
// (loadChatUiChart.js), so the library is not part of the chat's own bundle.
const ChatUiChart = ({ component }) => {
    // Re-render when light/dark switches: chart.js needs concrete colors, not tokens.
    const { mode } = useColorMode()
    const config = chatUiChartConfig(component)
    const ChartType = CHARTS[config.chartType]
    return (
        <View style={{ height: config.chartType === 'pie' ? 220 : 200 }} testID="chat-ui-chart">
            <ChartType key={mode} data={config.data} options={config.options} />
        </View>
    )
}

export default ChatUiChart
