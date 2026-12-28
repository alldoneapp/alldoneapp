import { NOTICES } from './data'

const unread = new Set(NOTICES.filter(notice => notice.unread).map(notice => notice.id))
export default () => NOTICES
export const useAnnaUnreadActivityIds = () => unread
