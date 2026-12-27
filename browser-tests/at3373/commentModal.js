import React from 'react'

export default function CommentModalStandIn({ objectType, objectId }) {
    return <div data-testid="comments-stand-in">{`${objectType}/${objectId}`}</div>
}
