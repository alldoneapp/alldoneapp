'use strict'

// Pure module: the browser imports it too (utils/backends/firestore.js, projectUpdates.js, userUpdates.js).

const FEED_PUBLIC_FOR_ALL = 0

// Feed objects that are never private: every member of the project may read them.
const MEMBER_WIDE_FEED_OBJECT_TYPES = ['projects', 'users', 'assistants', 'wiki']

/**
 * Gives a member-wide feed object the `isPublicFor` its access projection is derived from.
 *
 * `readerIds` of a `projectsFeeds` document is projected from `isPublicFor`; without that field it is
 * `[]` and firestore.rules refuse every member. Projects and users written by older browser
 * versions have a stored last state without it, and every later entry copies that last state: the
 * unread badge counted an entry whose card could never be loaded. An existing audience is kept, and
 * object types that can be private are left alone.
 */
function ensureMemberWideFeedObjectAudience(objectTypes, feedObject) {
    if (!feedObject || !MEMBER_WIDE_FEED_OBJECT_TYPES.includes(objectTypes)) return feedObject
    if (!Array.isArray(feedObject.isPublicFor) || feedObject.isPublicFor.length === 0) {
        feedObject.isPublicFor = [FEED_PUBLIC_FOR_ALL]
    }
    return feedObject
}

module.exports = { MEMBER_WIDE_FEED_OBJECT_TYPES, ensureMemberWideFeedObjectAudience }
