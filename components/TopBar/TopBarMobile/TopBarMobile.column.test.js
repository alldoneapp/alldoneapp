import React from 'react'
import renderer, { act } from 'react-test-renderer'

jest.mock('react-redux', () => ({
    connect: () => component => component,
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            loggedUser: { themeName: 'default', isAnonymous: false, premium: { status: '' } },
            expandedNavPicker: false,
            reallySmallScreenNavigation: false,
            sidebarDocked: false,
        }),
}))
// iPhone Duo, outer display: the status bar takes a column on the right.
jest.mock('../../../utils/safeAreaInsets', () => ({
    getSafeAreaInsets: () => ({ top: 0, right: 84, bottom: 34, left: 0 }),
}))
jest.mock('../StatusColumn/StatusColumnBar', () => ({
    __esModule: true,
    default: ({ children }) => <status-column-bar>{children}</status-column-bar>,
    StatusColumnGroup: ({ children }) => children,
}))
jest.mock('./TopBarMobileStatisticArea', () => ({
    __esModule: true,
    default: 'TopBarMobileStatisticArea',
    MobileMenuButton: 'MobileMenuButton',
}))
jest.mock('./MobileNotificationArea', () => 'MobileNotificationArea')
jest.mock('../HomeButton', () => ({ __esModule: true, default: 'HomeButton', HOME_BUTTON_WIDTH: 40 }))
jest.mock('../GoldArea', () => 'GoldArea')
jest.mock('../QuotaBar/QuotaBar', () => ({ __esModule: true, default: 'QuotaBar', QUOTA_BAR_MOBILE: 'mobile' }))
jest.mock('../PremiumBar/PremiumBar', () => 'PremiumBar')
jest.mock('../TasksStatisticsArea', () => 'TasksStatisticsArea')
jest.mock('../../Premium/PremiumHelper', () => ({ PLAN_STATUS_PREMIUM: 'premium' }))
jest.mock('../../../redux/actions', () => ({ toggleNavPicker: value => ({ type: 'toggle nav picker', value }) }))
jest.mock('../../../Themes/Themes', () => ({
    getTheme: () => ({ container: {}, itemsContainerMobile: {}, homeIcon: 'black' }),
}))
jest.mock('../Themes', () => ({ Themes: {} }))

import TopBarMobile from './TopBarMobile'
import { resetStatusColumnClaims } from '../StatusColumn/useStatusColumn'
import { AnnaPhoneBarContext } from '../../Anna/AnnaTopStripContext'

// Where the column's buttons come from: the bar marked by the wrapping view's testID.
const columnOwners = component =>
    component.root.findAllByType('status-column-bar').map(bar => {
        let node = bar.parent
        while (node && !node.props?.testID?.startsWith?.('bar-')) node = node.parent
        return node?.props.testID
    })

const render = element => {
    let component
    act(() => {
        component = renderer.create(element)
    })
    return component
}

describe('TopBarMobile in the iPhone Duo status-bar column, with the chat in front', () => {
    beforeEach(() => resetStatusColumnClaims())

    // 2026-12-14, Karsten: in assistant mode the column's menu and chats did nothing. AnnaShell draws
    // its copy of the bar above the chat ahead of Alldone's own, so in one render the hidden one
    // claimed last and owned the column.
    it("leaves the column to AnnaShell's bar above the chat, also when both claim in one render", () => {
        const component = render(
            <AnnaPhoneBarContext.Provider value="behind">
                <View testID="bar-shell">
                    <AnnaPhoneBarContext.Provider value="shell">
                        <TopBarMobile />
                    </AnnaPhoneBarContext.Provider>
                </View>
                <View testID="bar-app">
                    <TopBarMobile />
                </View>
            </AnnaPhoneBarContext.Provider>
        )
        expect(columnOwners(component)).toEqual(['bar-shell'])
    })

    it('takes the column back once Alldone is in front', () => {
        const component = render(
            <View testID="bar-app">
                <TopBarMobile />
            </View>
        )
        expect(columnOwners(component)).toEqual(['bar-app'])
    })
})

function View({ children }) {
    return <>{children}</>
}
