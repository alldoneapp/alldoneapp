/**
 * "Nothing there", always the same array. `|| []` makes a new one each time: in a `useSelector` that renders
 * the component on every action, as a prop it defeats the `memo` of a task row (AT-3457).
 */
export const NO_SUBTASKS = []
export const NO_OKRS = []
