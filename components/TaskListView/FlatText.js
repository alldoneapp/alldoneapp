import React, { useMemo } from 'react'
import { Text } from 'react-native'

import { parseFeedComment, TEXT_ELEMENT } from '../Feeds/Utils/feedCommentParser'
import SocialText from '../UIControls/SocialText/SocialText'

/**
 * AT-3448: a title or second line of a FlatObjectRow that may contain links, mentions or hashtags.
 * Without any it is one plain text, which the browser ends in "…" between two letters. SocialText
 * lays every word out on its own and covers the rest with dots, so it draws only what needs it.
 */
export default function FlatText({ children, style, projectId, bgColor, inFeedComment, testID }) {
    const text = children || ''
    const plain = useMemo(() => parseFeedComment(text, false, false).every(({ type }) => type === TEXT_ELEMENT), [text])

    if (plain) {
        return (
            <Text style={style} numberOfLines={1} testID={testID}>
                {text}
            </Text>
        )
    }
    return (
        <SocialText
            style={style}
            normalStyle={{ whiteSpace: 'normal' }}
            dotsStyle={{ top: 0, bottom: 0 }}
            numberOfLines={1}
            showEllipsis
            inFeedComment={inFeedComment}
            projectId={projectId}
            bgColor={bgColor}
        >
            {text}
        </SocialText>
    )
}
