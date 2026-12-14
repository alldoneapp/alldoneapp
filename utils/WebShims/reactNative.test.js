/**
 * The web build resolves `react-native` to this shim (web-bundler alias), so every `<Image>` in the
 * app passes through it. Pinned here: a stored link into the Storage bucket the EU migration retired
 * loads from the bucket its file moved to (AT-3231), and every other source is untouched.
 */
import fs from 'fs'
import path from 'path'
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

jest.mock('react-native-web', () => {
    const mockReact = require('react')
    const Image = mockReact.forwardRef((props, ref) => {
        Image.lastProps = props
        Image.lastRef = ref
        return null
    })
    Image.getSize = jest.fn()
    Image.prefetch = jest.fn()
    Image.queryCache = jest.fn()
    return { Image, View: 'View', Text: 'Text' }
})

const WebImage = require('react-native-web').Image
const shim = require('./reactNative')

const LEGACY =
    'https://firebasestorage.googleapis.com/v0/b/alldonealeph.appspot.com/o/projectsContacts%2Fp%2Fc.jpg?alt=media&token=t'
const CURRENT =
    'https://firebasestorage.googleapis.com/v0/b/alldoneprod-media-eu/o/projectsContacts%2Fp%2Fc.jpg?alt=media&token=t'

global.IS_REACT_ACT_ENVIRONMENT = true

function render(element) {
    const container = document.createElement('div')
    const root = createRoot(container)
    act(() => root.render(element))
    return root
}

describe('react-native web shim (AT-3231)', () => {
    it('re-exports the rest of react-native-web unchanged', () => {
        expect(shim.View).toBe('View')
        expect(shim.Text).toBe('Text')
        expect(shim.Image).not.toBe(WebImage)
    })

    it('loads a legacy-bucket image from the current bucket and keeps the other source fields', () => {
        const ref = React.createRef()
        const root = render(<shim.Image ref={ref} source={{ uri: LEGACY, headers: { a: 'b' } }} style={{ width: 4 }} />)
        expect(WebImage.lastProps.source).toEqual({ uri: CURRENT, headers: { a: 'b' } })
        expect(WebImage.lastProps.style).toEqual({ width: 4 })
        expect(WebImage.lastRef).toBe(ref)
        act(() => root.unmount())
    })

    it('passes every other source through as the same object', () => {
        const source = { uri: 'https://example.com/a.png' }
        const root = render(<shim.Image source={source} />)
        expect(WebImage.lastProps.source).toBe(source)
        act(() => root.unmount())

        const asset = 12
        const root2 = render(<shim.Image source={asset} />)
        expect(WebImage.lastProps.source).toBe(asset)
        act(() => root2.unmount())
    })

    it('resolves string, array and default sources', () => {
        expect(shim.resolveImageSource(LEGACY)).toBe(CURRENT)
        const unchanged = [{ uri: 'https://example.com/a.png' }]
        expect(shim.resolveImageSource(unchanged)).toBe(unchanged)
        expect(shim.resolveImageSource([{ uri: LEGACY }, unchanged[0]])).toEqual([{ uri: CURRENT }, unchanged[0]])

        const root = render(
            <shim.Image source={{ uri: 'https://example.com/a.png' }} defaultSource={{ uri: LEGACY }} />
        )
        expect(WebImage.lastProps.defaultSource).toEqual({ uri: CURRENT })
        act(() => root.unmount())
    })

    it('resolves the uri statics', () => {
        const success = () => {}
        shim.Image.getSize(LEGACY, success)
        expect(WebImage.getSize).toHaveBeenCalledWith(CURRENT, success, undefined)
        shim.Image.prefetch(LEGACY)
        expect(WebImage.prefetch).toHaveBeenCalledWith(CURRENT)
        shim.Image.queryCache([LEGACY, 'https://example.com/a.png'])
        expect(WebImage.queryCache).toHaveBeenCalledWith([CURRENT, 'https://example.com/a.png'])
    })

    it('is what the web build resolves react-native to', () => {
        const config = fs.readFileSync(path.join(__dirname, '../../web-bundler/webpack.config.js'), 'utf8')
        expect(config).toMatch(/'react-native\$': path\.join\(rootDir, 'utils\/WebShims\/reactNative\.js'\)/)
    })
})
