/**
 * AT-3449 harness: the real CustomScrollView and the real ShellInsetPainter with the rules of the shipped
 * web-bundler/index.html, inside boxes that clip like AnnaShell's (three `overflow: hidden` boxes).
 * window.demo changes the page the way the app does.
 */
import 'setimmediate'
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Provider } from 'react-redux'
import { Text, View } from 'react-native'

import store from '../../redux/store'
import CustomScrollView from '../../components/UIControls/CustomScrollView'
import ShellInsetPainter from '../../components/CapacitorShell/ShellInsetPainter'

const query = new URLSearchParams(window.location.search)
const PROJECTS = [
    { strip: 'rgb(214, 235, 255)', rows: [null, 'rgb(250, 229, 204)', null, 'rgb(214, 245, 227)', null, null] },
    { strip: 'rgb(224, 221, 243)', rows: ['rgb(250, 229, 204)', null, null, 'rgb(250, 229, 204)', null, null] },
    { strip: 'rgb(222, 240, 245)', rows: [null, null, 'rgb(214, 245, 227)', null, 'rgb(250, 229, 204)', null] },
    { strip: 'rgb(255, 224, 230)', rows: [null, 'rgb(214, 245, 227)', null, null, null, null] },
]

const Row = ({ color, height = 72 }) => (
    <View style={{ height, marginHorizontal: -16, paddingHorizontal: 16, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: color }} />
        <Text style={{ width: 200 }}>A task</Text>
        {/* Sticks out past the edge, like a long chip. It may not show up in the inset. */}
        <View style={{ position: 'absolute', left: 150, width: 900, top: 50, height: 8, backgroundColor: '#e8e8e8' }} />
    </View>
)

const Page = () => {
    const [state, setState] = useState({ plain: query.has('plain'), extra: 0, sheet: false })
    window.demo = change => flushSync(() => setState(current => ({ ...current, ...change })))
    return (
        <View style={{ flex: 1, minWidth: 0 }}>
            <CustomScrollView nativeID="list" style={{ flex: 1 }}>
                <View style={{ paddingHorizontal: 16 }}>
                    <View style={{ height: 160 }} />
                    {state.extra > 0 && <Row color="rgb(255, 210, 210)" height={state.extra} />}
                    {PROJECTS.map(({ strip, rows }) => (
                        <View key={strip} style={{ marginBottom: 40 }}>
                            <View
                                testID="strip"
                                style={{
                                    position: 'sticky',
                                    top: 0,
                                    zIndex: 2,
                                    height: 44,
                                    marginHorizontal: -16,
                                    backgroundColor: state.plain ? undefined : strip,
                                }}
                            />
                            <View style={{ height: 40 }} />
                            {rows.map((color, index) => (
                                <Row key={index} color={state.plain ? undefined : color} />
                            ))}
                        </View>
                    ))}
                </View>
            </CustomScrollView>
            {state.sheet && (
                <View
                    style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: 200,
                        zIndex: 5,
                        backgroundColor: 'rgb(9, 21, 64)',
                    }}
                />
            )}
        </View>
    )
}

createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <div className="clip">
            <section className="clip">
                <div className="clip">
                    <Page />
                </div>
            </section>
        </div>
        <ShellInsetPainter routeName="Root" />
    </Provider>
)
