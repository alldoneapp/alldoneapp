/**
 * @jest-environment node
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { collectFiles, isShippedInOtaBundle } = require('./buildOtaBundle')

describe('OTA bundle contents', () => {
    let dir

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-bundle-'))
        const write = (rel, text) => {
            fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
            fs.writeFileSync(path.join(dir, rel), text)
        }
        write('index.html', '<html></html>')
        write('ota-version.json', '{}')
        write('static/js/main.abc.js', 'console.log(1)\n//# sourceMappingURL=main.abc.js.map')
        write('static/js/main.abc.js.map', '{"version":3}')
        write('static/css/main.abc.css.map', '{"version":3}')
        write('static/media/annasmile.mp4', 'video')
        write('ota/latest.json', '{}')
        write('ota/bundle-old.zip', 'zip')
    })

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true })
    })

    // The updater cancels a download after responseTimeout + 5 s; the maps were
    // 42% of the zip and the shell never reads them.
    it('leaves source maps and the ota channel itself out of the zip', () => {
        const names = collectFiles(dir)
            .map(file => file.name)
            .sort()

        expect(names).toEqual(['index.html', 'ota-version.json', 'static/js/main.abc.js', 'static/media/annasmile.mp4'])
    })

    it('decides by the path inside web-build', () => {
        expect(isShippedInOtaBundle('ota')).toBe(false)
        expect(isShippedInOtaBundle('static/js/975.bb98.js.map')).toBe(false)
        expect(isShippedInOtaBundle('static/js/975.bb98.js')).toBe(true)
        // only the top-level ota/ folder is the channel
        expect(isShippedInOtaBundle('images/ota')).toBe(true)
    })
})
