// Records what the composer hands over, so the run can prove the Gold gate kept a message back.
const state = {
    messages: [],
    sending: false,
    submit: text => window.__calls.push(`submit:${text}`),
    submitTask() {},
    retry() {},
    acknowledge() {},
}
export default () => state
