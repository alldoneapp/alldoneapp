# Push notifications

**What turns red causes one push (PT-5882).** The red counters are the only source of device pushes about
messages and updates, so a new writer of `chatNotifications` or `feedsCount` needs no push code of its own.
Before this, every writer decided for itself, and e-mail comments, news briefings, VM questions and all
server-written updates turned red without a push.

1. The two triggers that mirror the counters (`mirrorChatNotificationToUnreadSummarySecondGen`,
   `mirrorFeedsCountToUnreadSummarySecondGen`) call `PushNotifications/redPushQueue.js`. It compares before and
   after and writes one `pendingPushes` document per new red item (server only). It leaves out entries older
   than ten minutes: counters are also rewritten with old ones.
2. `sendChatPushNotificationsSecondGen` runs `redPushDelivery.js` every minute. It reads the red item again
   (`redPushItems.js`): read, deleted, archived project, no longer a member or not visible to the recipient
   means no push. Names and texts come from the stored documents at that moment.
3. `devicePush.js` sends to browsers and Android (FCM) and to iPhones and iPads (`apnsPush.js`).

Rules of the bundling:

- An item waits at least 10 seconds, so an open chat can mark its message as read first.
- Messages of people and assistants go out with the next run, one notification per chat, and one summary for
  more than three chats. Updates and e-mail comments (`gmailData`) come together at most every five minutes per
  person (`pushDeliveryState/{userId}`). An update about an object whose chat message is announced in the same
  run is not announced again.
- A queue entry is deleted with an `exists` precondition before sending, so two overlapping runs send once. A
  failed send is not repeated.
- The project is the title, the task or chat the subtitle (decided by Karsten, 2026-12-29). The service worker
  shows the FCM field `type` as the title.
- Names and texts are plain text, made by `functions/shared/plainText.js` (also used by the widget and the watch):
  mentions, hashtags and files become their words, Markdown signs go, and a link shows the title of its task or
  note, or only the domain when the recipient may not see it. A new kind of tag in the app needs a case there.
- A task reminder has its own push, so its update (`alert time reached`) is left out of the queue.

**`pushNotifications` documents now only feed WhatsApp and reminders.** A delivered WhatsApp message deletes
the red entry of its comment, so the scheduler sends the red pushes first and keeps a WhatsApp document for
30 seconds. Reminders (`ALERT_NOTIFICATION_TYPE`) are not held back.

**iOS.** WKWebView has no web push. `IosPushPlugin.swift` asks for the permission and returns Apple's token,
`utils/iosPush.js` registers it with the callable `registerIosPushToken`, and `iosPushTokens/{sha256(token)}`
(server only) names its one owner. The app's own setting stays `users/{uid}.pushNotificationsStatus`; whoever has
it on is asked by iOS at the next start. The permission is answered at once and the token follows in the
background: offline iOS returns none until it reaches Apple, and the onboarding waits for the answer. Pushes go straight to Apple with the widget's key (`APNS_*`), topic
`app.alldone.ios`: Firebase has no APNs key. Debug builds register for Apple's sandbox. Logout ends the
registration on the phone first, which also works offline.

A tapped notification stays in `PushTapInbox` until `utils/iosPushTaps.js` consumes it after the login, and opens
like an activity card in the assistant mode (`openPushedPath` in `annaHomeBridge.js`), else through the router.
No banner while the app is open: it shows the red number itself.

Tests: `functions/PushNotifications/*.test.js`, `utils/iosPush.test.js`, `utils/iosPushTaps.test.js`.
`xcrun simctl push <device> app.alldone.ios <file>` shows a notification in the simulator and tests the tap.
