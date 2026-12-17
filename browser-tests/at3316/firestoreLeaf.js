// The real firestore backend module, except the hosting URL: the committed placeholder env has none,
// and production's is my.alldone.app, which is what Anna's notices link to and what LinkTag must
// recognise as this app (LinkingHelper.isValidHost / getAppLinkOrigin).
export * from '../../utils/backends/firestore.js'

export const getHostingUrl = () => 'https://my.alldone.app/'
export const getAppUrlHost = () => 'my.alldone.app'
