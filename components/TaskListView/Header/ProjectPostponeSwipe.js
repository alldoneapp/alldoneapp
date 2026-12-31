import React, { useEffect, useRef } from 'react'
import { View, StyleSheet } from 'react-native'
import Swipeable from 'react-native-gesture-handler/Swipeable'

import store from '../../../redux/store'
import { showSwipeDueDatePopup, setSwipeDueDatePopupData } from '../../../redux/actions'
import GoalsSwipeBackground from '../../GoalsView/GoalsSwipeBackground'
import { createSwipeCloseGuard } from '../../../hooks/useSwipeCloseGuard'

// AT-3188: no saving spinner here any more. Like a goal-row postpone, the result shows at once and
// the cloud write runs silently in the background; only a failure is reported (DueDateModal).
export default function ProjectPostponeSwipe({ projectId, radius, children }) {
    const swipe = useRef(null)
    const blocked = useRef(false)
    const guard = useRef(null)
    if (!guard.current)
        guard.current = createSwipeCloseGuard(value => {
            blocked.current = value
        })
    const mounted = useRef(true)
    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])

    const postpone = () => {
        swipe.current.close()
        setTimeout(() => {
            if (!mounted.current) return
            store.dispatch([showSwipeDueDatePopup(), setSwipeDueDatePopupData({ projectId, isProjectPostpone: true })])
        })
    }

    return (
        // RNW View does not forward onClickCapture. Use a DOM capture boundary
        // so the release's trailing click cannot reach a child's onPress and
        // unmount this row before its deferred date picker opens.
        <div
            style={{ position: 'relative' }}
            onClickCapture={event => {
                if (blocked.current) {
                    event.preventDefault()
                    event.stopPropagation()
                }
            }}
        >
            <GoalsSwipeBackground needToShowReminderButton={true} radius={radius} />
            <Swipeable
                ref={swipe}
                useNativeAnimations={false}
                rightThreshold={80}
                renderRightActions={() => <View style={styles.action} />}
                onSwipeableRightWillOpen={postpone}
                {...guard.current}
                overshootRight={false}
                friction={2}
                failOffsetY={[-5, 5]}
                containerStyle={{ overflow: 'visible' }}
            >
                {children}
            </Swipeable>
        </div>
    )
}

const styles = StyleSheet.create({
    action: { width: 150 },
})
