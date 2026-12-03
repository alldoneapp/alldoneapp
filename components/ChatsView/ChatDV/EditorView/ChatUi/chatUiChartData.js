import { colors } from '../../../../styles/global'
import { resolveColor, resolveColors } from '../../../../../Themes/colorMode'

// The chart.js configuration of a card's Chart, kept apart from chart.js itself so it is testable and
// the chart library loads only when a card has a chart (loadChatUiChart.js). Colors are app tokens,
// resolved to concrete values for the current mode, as chart libraries need (docs/claude/dark-mode.md).
const SERIES_COLORS = [
    colors.Primary100,
    colors.UtilityGreen200,
    colors.UtilityYellow200,
    colors.UtilityViolet200,
    colors.UtilityRed200,
    colors.UtilityBlue200,
]

const finite = value => (Number.isFinite(Number(value)) ? Number(value) : 0)

export function chatUiChartConfig(component) {
    const chartType = ['bar', 'line', 'pie'].includes(component?.chartType) ? component.chartType : 'bar'
    const labels = (Array.isArray(component?.labels) ? component.labels : []).map(label => String(label ?? ''))
    const series = Array.isArray(component?.series) ? component.series : []
    const palette = resolveColors(SERIES_COLORS)
    const text = resolveColor(colors.Text03)
    const grid = resolveColor(colors.Grey300)
    const surface = resolveColor(colors.Surface)

    const datasets = (chartType === 'pie' ? series.slice(0, 1) : series).map((entry, index) => {
        const data = labels.map((_, position) => finite(entry?.values?.[position]))
        const color = palette[index % palette.length]
        return chartType === 'pie'
            ? {
                  label: String(entry?.name ?? ''),
                  data,
                  backgroundColor: labels.map((_, position) => palette[position % palette.length]),
                  borderColor: surface,
              }
            : {
                  label: String(entry?.name ?? ''),
                  data,
                  backgroundColor: color,
                  borderColor: color,
                  tension: 0.3,
              }
    })

    const axes =
        chartType === 'pie'
            ? {}
            : {
                  scales: {
                      x: { ticks: { color: text }, grid: { color: grid } },
                      y: { beginAtZero: true, ticks: { color: text }, grid: { color: grid } },
                  },
              }
    return {
        chartType,
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            plugins: {
                legend: { display: datasets.length > 1 || chartType === 'pie', labels: { color: text } },
                title: component?.title
                    ? { display: true, text: String(component.title), color: text }
                    : { display: false },
                // The app registers chartjs-plugin-datalabels globally (Statistics); a card does not use it.
                datalabels: { display: false },
            },
            ...axes,
        },
    }
}
