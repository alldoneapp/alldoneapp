/**
 * The chart of a chat card, in a chunk of its own: chart.js loads only when a card has a chart. In a
 * module of its own so tests can replace it (Jest's Babel setup does not transform dynamic `import()`).
 */
export const loadChatUiChart = () => import(/* webpackChunkName: "chat-ui-chart" */ './ChatUiChart')
