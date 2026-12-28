import React, { useEffect, useState } from 'react'
import { StyleSheet, View, ImageBackground, Image, Text, ScrollView, Dimensions, TouchableOpacity } from 'react-native'
import { readEmbeddedToolWindow } from '../../utils/embeddedToolWindowUrl'

import Icon from '../Icon'
import styles from '../styles/global'
import LogInButton from '../UIControls/LogInButton'
import URLSystem, { URL_LOGIN } from '../../URLSystem/URLSystem'
import Colors from '../../Themes/Colors'
import { getProjectData, loginWithGoogleWebAnonymously } from '../../utils/backends/firestore'
import { useSelector, useDispatch } from 'react-redux'
import { setInitialUrl, setNavigationRoute } from '../../redux/actions'
import { openAnalyticsConsentSettings } from '../../utils/analytics/analytics'
import { translate } from '../../i18n/TranslationService'
import { resolveLoginBootstrap } from './loginBootstrap'
import { getLoginColumnLayout, getLoginInsetBalance, isSideBySideLogin } from './loginLayout'
import { getSafeAreaInsets } from '../../utils/safeAreaInsets'
import useWindowSize from '../../utils/useWindowSize'

const LOADING_LOGIN = 'LOADING_LOGIN'
const NORMAL_LOGIN = 'NORMAL_LOGIN'
const GUIDE_LOGIN = 'GUIDE_LOGIN'

export default function LoginScreenContent() {
    const dispatch = useDispatch()
    const initialUrl = useSelector(state => state.initialUrl)
    const [templateTitle, setTemplateTitle] = useState('')
    const [templateImage, setTemplateImage] = useState('')
    const [loginType, setLoginType] = useState(
        window.location.pathname.startsWith('/login') || window.location === '/' ? NORMAL_LOGIN : LOADING_LOGIN
    )
    const [{ width: windowWidth, height: windowHeight }, setWindowSize] = useState(() => Dimensions.get('window'))
    // Re-renders when the safe-area insets settle or turn (getLoginInsetBalance below).
    useWindowSize()

    useEffect(() => {
        const updateDimensions = () => {
            setWindowSize(Dimensions.get('window'))
        }
        Dimensions.addEventListener('change', updateDimensions)
        return () => {
            Dimensions.removeEventListener('change', updateDimensions)
        }
    }, [])

    // iPhone Duo P2 (2026-12-11): a wide, short window (the Duo's inner display in landscape, 951×669,
    // a phone or tablet in landscape, a low laptop window) shows the video left of the sign-in instead of
    // above it, so the Google button is in view without scrolling. The video keeps its 9:16 shape.
    const sideBySide = isSideBySideLogin(windowWidth, windowHeight)
    const column = getLoginColumnLayout(windowWidth, windowHeight, getSafeAreaInsets())
    const compact = !sideBySide && column.compact
    const videoHeight = sideBySide ? Math.min(480, Math.max(240, windowHeight - 96)) : column.videoHeight
    const videoWidth = Math.round((videoHeight * 9) / 16)

    const getProjectIdFromUrl = url => {
        return url.split('/')[2]
    }

    const selectPictureToShow = async url => {
        await loginWithGoogleWebAnonymously()

        const projectId = getProjectIdFromUrl(url)

        if (projectId) {
            const project = await getProjectData(projectId)

            const isTemplate = project && project.isTemplate
            if (isTemplate) {
                setTemplateTitle('Sign up/in with your personal email')
                setTemplateImage(require('../../web/images/illustrations/guidesLogin.png'))
            }
            setLoginType(isTemplate ? GUIDE_LOGIN : NORMAL_LOGIN)
        } else {
            setLoginType(NORMAL_LOGIN)
        }
    }

    const writeBrowserURL = () => {
        const { pathname } = window.location
        if (readEmbeddedToolWindow()) return
        if (!pathname.startsWith('/starttrial') && !pathname.startsWith('/paymentsuccess')) {
            URLSystem.push(URL_LOGIN)
        }
    }

    useEffect(() => {
        if (initialUrl === '/') {
            const { pathname, search } = window.location
            const { initialUrl: nextInitialUrl, shouldLoadProjectPreview } = resolveLoginBootstrap(pathname, search)
            dispatch(setInitialUrl(nextInitialUrl))

            if (shouldLoadProjectPreview) {
                selectPictureToShow(nextInitialUrl)
            } else {
                setLoginType(NORMAL_LOGIN)
            }
            return
        }

        setLoginType(NORMAL_LOGIN)
    }, [])

    useEffect(() => {
        writeBrowserURL()
        dispatch(setNavigationRoute('LoginScreen'))
    }, [])

    const logo = (
        <a href="/" style={{ top: 64, textDecoration: 'none' }}>
            <View style={{ flex: 1, flexDirection: 'row' }}>
                <Icon size={24} name={'logo'} color={Colors.Primary100} />
                <Icon style={localStyles.logoText} size={24} name={'logo-name'} color={Colors.Primary100} />
            </View>
        </a>
    )
    const media = (
        <>
            {loginType === NORMAL_LOGIN && (
                <View
                    style={{
                        width: videoWidth,
                        height: videoHeight,
                        borderRadius: 20,
                        overflow: 'hidden',
                        marginBottom: sideBySide ? 0 : compact ? 16 : 20,
                        marginTop: sideBySide ? 0 : compact ? 16 : 20,
                        backgroundColor: '#000',
                        // Fix for Safari border-radius clipping
                        transform: 'translateZ(0)',
                        WebkitMaskImage: '-webkit-radial-gradient(white, black)',
                    }}
                >
                    <div
                        style={{
                            width: '100%',
                            height: '100%',
                        }}
                        dangerouslySetInnerHTML={{
                            __html: `<video 
                        style="width: 100%; height: 100%; object-fit: cover; display: block;"
                        autoplay
                        loop
                        muted
                        playsinline
                        webkit-playsinline
                    >
                        <source src="${require('../../assets/annasmile.mp4')}" type="video/mp4">
                    </video>`,
                        }}
                    />
                </View>
            )}
            {loginType === GUIDE_LOGIN && (
                <Image
                    source={{ uri: templateImage }}
                    style={{ marginTop: 16, width: 600 * 0.51, height: 692 * 0.51 }}
                    width={600}
                    height={692}
                />
            )}
        </>
    )
    const signIn = (
        <>
            {loginType === GUIDE_LOGIN && <Text style={localStyles.title}>{templateTitle}</Text>}
            <LogInButton />
            <Text style={[localStyles.subtitle, compact && localStyles.compactSubtitle]}>
                When you sign in you accept the{' '}
                <a
                    href="https://alldone.app/privacy"
                    target={'_blank'}
                    style={{ color: Colors.Primary100, textDecoration: 'none' }}
                >
                    Privacy Policy
                </a>{' '}
                and the{' '}
                <a
                    href="https://alldone.app/terms"
                    target={'_blank'}
                    style={{ color: Colors.Primary100, textDecoration: 'none' }}
                >
                    Terms of Service
                </a>{' '}
            </Text>
            <TouchableOpacity onPress={openAnalyticsConsentSettings}>
                <Text
                    style={[localStyles.subtitle, compact && localStyles.compactSubtitle, { color: Colors.Primary100 }]}
                >
                    {translate('Cookie settings')}
                </Text>
            </TouchableOpacity>
        </>
    )

    return (
        <ImageBackground source={require('../../web/images/illustrations/LoginBg.svg')} style={localStyles.container}>
            <ScrollView showsVerticalScrollIndicator={false} style={localStyles.scrollContainer}>
                <View
                    style={[
                        localStyles.scrollSubContainer,
                        compact && localStyles.compactContainer,
                        // Centred on the physical screen, not beside a one-sided inset (iPhone Duo column).
                        getLoginInsetBalance(getSafeAreaInsets()),
                        // Centred in the window; the scroll view's content does not stretch to it by itself.
                        sideBySide && [localStyles.sideBySideContainer, { minHeight: windowHeight }],
                    ]}
                >
                    {sideBySide ? (
                        <View style={localStyles.sideBySide}>
                            <View style={localStyles.sideMedia}>{media}</View>
                            <View style={localStyles.sideSignIn}>
                                <View style={localStyles.sideLogo}>{logo}</View>
                                {signIn}
                            </View>
                        </View>
                    ) : (
                        <>
                            {logo}
                            {media}
                            {signIn}
                        </>
                    )}
                </View>
            </ScrollView>
        </ImageBackground>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flex: 1,
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
    },
    scrollContainer: {
        flex: 1,
        width: '100%',
    },
    scrollSubContainer: {
        flex: 1,
        paddingTop: 64,
        paddingBottom: 32,
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
    },
    title: {
        ...styles.title4,
        textAlign: 'center',
        color: Colors.Text02,
        padding: 16,
        maxWidth: 572,
    },
    subtitle: {
        ...styles.body1,
        textAlign: 'center',
        color: Colors.Text01,
        paddingTop: 32,
        paddingBottom: 16,
        maxWidth: 548,
        paddingHorizontal: 16,
    },
    compactContainer: {
        paddingTop: 24,
        paddingBottom: 16,
    },
    compactSubtitle: {
        paddingTop: 12,
        paddingBottom: 8,
    },
    logoText: {
        marginLeft: 9,
    },
    sideBySideContainer: {
        paddingTop: 24,
        paddingBottom: 24,
    },
    sideBySide: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 24,
    },
    sideMedia: {
        marginRight: 48,
    },
    sideLogo: {
        marginBottom: 24,
    },
    sideSignIn: {
        alignItems: 'center',
        maxWidth: 420,
    },
})
