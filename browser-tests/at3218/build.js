// Shared build + static server for the AT-3218 harnesses.
const { execFileSync } = require('child_process')
const http = require('http')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '../..')

function build(entry, name) {
    const output = path.join(__dirname, '.build', name)
    execFileSync(
        path.join(root, 'web-bundler/node_modules/.bin/webpack'),
        [
            '--config',
            path.join(root, 'browser-tests/webpack.harness.js'),
            '--mode',
            'development',
            '--env',
            `harnessEntry=${path.join(__dirname, entry)}`,
            '--env',
            `harnessOut=${output}`,
            '--env',
            `harnessSetup=${path.join(__dirname, 'setup.js')}`,
        ],
        { cwd: root, stdio: 'inherit' }
    )
    return output
}

const FONTS = {
    '/icons.ttf': 'assets/fonts/alldone.ttf',
    '/roboto-regular.ttf': 'assets/fonts/Roboto-Regular.ttf',
    '/roboto-medium.ttf': 'assets/fonts/Roboto-Medium.ttf',
}

async function serve(output) {
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0]
        if (FONTS[url]) {
            res.setHeader('Content-Type', 'font/ttf')
            res.end(fs.readFileSync(path.join(root, FONTS[url])))
            return
        }
        const file = path.join(output, path.basename(url))
        if (url !== '/' && fs.existsSync(file)) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
            res.end(fs.readFileSync(file))
            return
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(
            '<!doctype html><html><head><meta charset="utf-8"><style>' +
                '@font-face{font-family:alldone;src:url(/icons.ttf)}' +
                '@font-face{font-family:Roboto-Regular;src:url(/roboto-regular.ttf)}' +
                '@font-face{font-family:Roboto-Medium;src:url(/roboto-medium.ttf)}' +
                // The app shell's global reset from web-bundler/index.html: every element's flex
                // basis is auto, and html/body/#root bind the shell to the viewport. Without these
                // the editor never competes with the toolbar for height (the AT-3218 clipping).
                '*{flex-basis:auto !important}' +
                'html,body,#root{width:100%;margin:0;padding:0;min-height:100%;height:100%;box-sizing:border-box}' +
                '#root{flex-shrink:0;flex-grow:1;display:flex;flex:1}' +
                '</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>'
        )
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return { server, url: `http://127.0.0.1:${server.address().port}/` }
}

module.exports = { build, serve, root }
