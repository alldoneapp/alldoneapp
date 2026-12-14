// Every Jest run uses UTC, however it is started. `npm test` and CI already set TZ=UTC, but a
// direct `npx jest …` (how single suites are usually run) inherited the machine's zone: on a Berlin
// laptop 10 date-dependent tests then failed (calendar times, note dates, happiness "today",
// recurrence previews, the wiki cost line), each shifted by the local offset. The tests are
// written for UTC; the app code was right.
//
// Runs once in Jest's parent process before it starts its workers, which inherit this
// environment; with --runInBand the tests run in this process, and Node applies a changed TZ at
// once. `ci/jest.functions.config.js` sets it the same way for the functions suites.
module.exports = async () => {
    process.env.TZ = 'UTC'
}
