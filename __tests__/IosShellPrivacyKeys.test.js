/**
 * @jest-environment jsdom
 */
// AT-3351: iOS terminates an app that opens the camera without NSCameraUsageDescription. The web
// app reaches the camera without any native code of ours: WebKit adds "Take Photo or Video" to the
// menu of every <input type="file"> that accepts images. Nothing in the web build or on a simulator
// (no camera, so no menu entry) shows a missing key, so the plist itself is pinned here.
import fs from 'fs'
import path from 'path'

const INFO_PLIST = path.join(__dirname, '..', 'ios-app', 'ios', 'App', 'App', 'Info.plist')

const readPlistStrings = () => {
    const xml = new DOMParser().parseFromString(fs.readFileSync(INFO_PLIST, 'utf8'), 'application/xml')
    expect(xml.getElementsByTagName('parsererror')).toHaveLength(0)
    const entries = {}
    Array.from(xml.querySelectorAll('plist > dict > key')).forEach(key => {
        const value = key.nextElementSibling
        if (value && value.tagName === 'string') entries[key.textContent] = value.textContent.trim()
    })
    return entries
}

describe('iOS shell privacy keys', () => {
    it.each([
        ['NSCameraUsageDescription', 'Take Photo or Video in a file input, and recording a video'],
        ['NSMicrophoneUsageDescription', 'dictation, voice calls, and the sound of a recorded video'],
    ])('declares %s (%s)', key => {
        expect(readPlistStrings()[key]).toMatch(/\S+/)
    })
})
