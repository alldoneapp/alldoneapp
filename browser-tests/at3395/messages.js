import { MESSAGES } from './data'

const messages = Object.assign([...MESSAGES], { loaded: true })
export default () => messages
