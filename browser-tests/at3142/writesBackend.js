// The date popup imports the task and goal writers. In this fixture it must only report the picked date, so every
// write throws; a goal is never found.
const noop = () => {}
const names = { watchGoal: noop, getPreviousMilestone: () => Promise.resolve(null) }
module.exports = new Proxy(names, {
    get: (target, name) => {
        if (name === '__esModule') return true
        if (name in target) return target[name]
        return () => {
            throw new Error(`Unexpected backend call in this harness: ${String(name)}`)
        }
    },
})
