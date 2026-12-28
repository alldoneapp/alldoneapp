/**
 * What `import … from 'react-native'` resolves to in the web build (web-bundler alias): all of
 * react-native-web, with `Image` wrapped so that a stored link into the Storage bucket the EU
 * migration retired loads from the bucket its file moved to (AT-3231).
 *
 * Avatars, contact and project photos, attachment previews and note images all reach the screen
 * through this one component (about a hundred call sites, many reading a photo URL straight off a
 * document), so resolving here covers them without rewriting stored data. Only `source`,
 * `defaultSource` and the `getSize`/`prefetch`/`queryCache` statics change, and only for a link of
 * the retired bucket: every other source is passed through as the same object.
 *
 * `TextInput` is wrapped as well (AT-3314): every editable text field with text shows the shared
 * one-tap clear ×. See clearableTextInput.js; opt out with `clearButtonMode="never"`.
 *
 * Code that imports from 'react-native-web' directly bypasses this; use 'react-native'.
 */
import React from 'react'
import { Image as WebImage } from 'react-native-web'

import { resolveLegacyStorageUrl } from '../../functions/shared/legacyStorageUrl'
import TextInput from './clearableTextInput'

export * from 'react-native-web'

function resolveOneSource(source) {
    if (typeof source === 'string') return resolveLegacyStorageUrl(source)
    if (source && typeof source === 'object' && typeof source.uri === 'string') {
        const uri = resolveLegacyStorageUrl(source.uri)
        return uri === source.uri ? source : { ...source, uri }
    }
    return source
}

export function resolveImageSource(source) {
    if (!Array.isArray(source)) return resolveOneSource(source)
    const resolved = source.map(resolveOneSource)
    return resolved.every((item, index) => item === source[index]) ? source : resolved
}

const Image = React.forwardRef(function Image(props, ref) {
    const source = resolveImageSource(props.source)
    const defaultSource = resolveImageSource(props.defaultSource)
    if (source === props.source && defaultSource === props.defaultSource) {
        return <WebImage ref={ref} {...props} />
    }
    return <WebImage ref={ref} {...props} source={source} defaultSource={defaultSource} />
})

Image.displayName = 'Image'
Image.getSize = (uri, success, failure) => WebImage.getSize(resolveLegacyStorageUrl(uri), success, failure)
Image.prefetch = uri => WebImage.prefetch(resolveLegacyStorageUrl(uri))
Image.queryCache = uris => WebImage.queryCache(Array.isArray(uris) ? uris.map(resolveLegacyStorageUrl) : uris)

export { Image, TextInput }
