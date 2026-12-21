// The task name tags only watch and unwatch through the bridge; nothing answers in this fixture.
const noop = () => {}
export default new Proxy({}, { get: () => noop })
