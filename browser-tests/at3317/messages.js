// The popup's thread (useGetMessages): the harness task's chat with the generated cards.
import { MESSAGES, PROJECT_ID } from './cards'

export default (_withLoading, _a, projectId, objectId) =>
    Object.assign(projectId === PROJECT_ID && objectId === 'task-1' ? [...MESSAGES] : [], { loaded: true })
