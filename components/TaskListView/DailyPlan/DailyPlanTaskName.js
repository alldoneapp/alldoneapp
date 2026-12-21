import React, { useMemo } from 'react'
import { Text, View } from 'react-native'

import WordsList from '../../UIControls/SocialText/WordsList'
import {
    ATTACHMENT_ELEMENT,
    EMAIL_ELEMENT,
    IMAGE_ELEMENT,
    TEXT_ELEMENT,
    URL_ELEMENT,
    VIDEO_ELEMENT,
    parseFeedComment,
} from '../../Feeds/Utils/feedCommentParser'
import { getAppLinkPathname } from '../../../utils/LinkingHelper'
import { planStyles as s } from './dailyPlanStyles'

// These open beside the app (new tab, mail program, download); everything else opens inside it.
const OPENS_OUTSIDE = [ATTACHMENT_ELEMENT, EMAIL_ELEMENT, IMAGE_ELEMENT, VIDEO_ELEMENT]
const opensInApp = word =>
    word.type === URL_ELEMENT ? getAppLinkPathname(word.link) !== null : !OPENS_OUTSIDE.includes(word.type)

const stopPropagation = event => event.stopPropagation()

/**
 * A task's (or goal's) name as the task lists show it: links, mentions, hashtags and files as tags (WordsList). A tag opens
 * its target without ticking the row; one that opens inside the app closes the dialog, which would cover it.
 */
export default function DailyPlanTaskName({ candidate, onLeave, textStyle = s.taskName }) {
    const { name, task, projectId } = candidate
    const words = useMemo(() => parseFeedComment(name, !!task?.genericData, false), [name])
    const hasLinkBack = !!task?.linkBack

    if (words.every(word => word.type === TEXT_ELEMENT)) {
        return (
            <Text style={[textStyle, s.taskNameInLine]} numberOfLines={3}>
                {name}
            </Text>
        )
    }

    const leaveOnOpen = word => event => {
        const { target } = event
        const onTag = !!target?.closest?.('a') || !!target?.textContent
        // After the tag's own handler, which still needs the mounted row.
        if (onTag && (hasLinkBack || opensInApp(word))) setTimeout(onLeave, 0)
    }
    return (
        <View style={s.taskNameWords}>
            {words.map((word, index) => {
                const list = (
                    <WordsList
                        key={index}
                        wordList={[word]}
                        projectId={projectId}
                        task={task}
                        hasLinkBack={hasLinkBack}
                        numberOfLines={3}
                        wrapText
                        textStyle={textStyle}
                    />
                )
                if (word.type === TEXT_ELEMENT) return list
                return (
                    <span
                        key={index}
                        data-testid="daily-plan-name-tag"
                        style={{ display: 'inline-flex', maxWidth: '100%' }}
                        onClickCapture={leaveOnOpen(word)}
                        onClick={stopPropagation}
                        onKeyDown={stopPropagation}
                        onKeyUp={stopPropagation}
                    >
                        {list}
                    </span>
                )
            })}
        </View>
    )
}
