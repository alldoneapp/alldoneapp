const fs = require('fs')
const path = require('path')

// AT-3392: the task pill over the chat (iPhone Duo). jsdom does no layout; browser-tests/at3392 measures it.
const css = fs.readFileSync(path.join(__dirname, 'anna.css'), 'utf8')
const rule = selector => {
    const start = css.indexOf(`\n${selector} {`)
    return start < 0 ? null : css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
}

describe('the task pill over the chat', () => {
    it('lets every touch beside the pill through to the messages', () => {
        expect(rule('.anna-tasks-float')).toMatch(/position:\s*absolute;/)
        expect(rule('.anna-tasks-float')).toMatch(/pointer-events:\s*none;/)
        expect(rule('.anna-tasks-float > *')).toMatch(/pointer-events:\s*auto;/)
        expect(rule('.anna-tasks-float')).not.toMatch(/background/)
    })

    it('gives what comes first in the chat exactly the room of the pill, and none without it', () => {
        const top = Number(rule('.anna-tasks-float').match(/padding:\s*(\d+)px/)[1])
        const pill = Number(rule('.anna-focus-pill').match(/height:\s*(\d+)px/)[1])
        const room = `${top + pill}px`
        const messages =
            '.anna-tasks-float:not(:empty) + .anna-messages::before,\n.anna-tasks-float:not(:empty) + .anna-drop-overlay + .anna-messages::before'
        const notices = '.anna-tasks-float:not(:empty) + .anna-error,\n.anna-tasks-float:not(:empty) + .anna-pending'
        expect(rule(messages)).toContain(`height: ${room};`)
        expect(rule(notices)).toContain(`margin-top: ${room};`)
        expect(rule('.anna-tasks-float:empty')).toMatch(/display:\s*none;/)
    })

    it('stands in line with the round button and ends before it', () => {
        const top = rule('.anna-tasks-float').match(/padding:\s*(\d+)px/)[1]
        expect(rule('.anna-chat-float-close')).toContain(`top: ${top}px;`)
        expect(rule('.anna-chat-float-close ~ .anna-tasks-float')).toMatch(/padding-right:\s*60px;/)
    })
})
