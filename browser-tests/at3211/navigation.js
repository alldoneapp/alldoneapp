export default {
    navigate: route => window.__calls.push(`navigate:${route}`),
    createNavigationProp: () => ({}),
}
