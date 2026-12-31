# alldone collaboration server

This is the existing alldone.app Yjs notes service, extended with authenticated
Story Builder rooms. Ordinary note URLs retain the stock y-websocket 1.3.17
protocol; `stories/{64-character-id}` requires a short-lived ticket issued by
alldone.team's `storyCollaboration` API.

Story updates are persisted by that API before broadcast. Permissions and the
canonical Yjs document live in alldone-team's named `europe` Firestore database.
Ordinary notes retain their original 100 MiB message limit; story rooms use a separate 8 MiB limit. Invalid socket frames close only the affected connection.

The service has no cross-project database credentials. Membership is rechecked
on each write and periodically on active connections.

This folder is the source of the running service. It moved here from a repository of its own on
2026-12-31. The alldone.team repository holds a copy; change the server here first.

## Run and verify

```sh
npm ci
npm test
npm start
```

Use Node 22 or newer. `PORT` defaults to 8080. `STORY_API_URL` defaults to
`https://europe-west3-alldone-team.cloudfunctions.net/storyCollaboration`.
The Dockerfile is the production entry point and starts `server.cjs`.

## Deployment

By hand only. CI runs the tests and never deploys this service: a new revision drops every open
room, and the clients have to reconnect.

Deploy to the existing `alldone-notes-collab-server` Cloud Run service in project
`alldonealeph`, region `europe-west1`. Preserve one instance, session affinity,
3600-second requests, concurrency 1000, 1 CPU, and 512 MiB. Test a tagged revision
before shifting production traffic. Do not enable multiple active instances
without a shared broadcast transport; presence and immediate fan-out are local
to one process. Ordinary notes retain their existing in-memory storage policy.

Deploy the story API and rules before exposing the new browser client. Never
remove story-room authentication to restore compatibility with an older server.

## Note room access (NOTES_AUTH_MODE)

Note rooms used to accept anybody who knew a note id. The alldone.app client now
connects with `?auth=<Firebase ID token>&projectId=<projectId>`, and `notesAuth.cjs`
asks alldone.app's `notesCollabAccess` function whether that user may read and
write the note (it decides like `storage.notes.rules`).

| Variable | Meaning |
| --- | --- |
| `NOTES_AUTH_MODE` | `log` (default): nothing changes for clients, each decision is logged as a `notes_room_access` line. `enforce`: refuse without read access (403), drop edits from read-only connections, re-check access and close with 4003 when it is gone, key rooms by `projectId/noteId`. |
| `NOTES_ACCESS_URL` | URL of the `notesCollabAccess` function, e.g. `https://europe-west1-alldonealeph.cloudfunctions.net/notesCollabAccess`. |
| `NOTES_ACCESS_SECRET` | Same value as `NOTES_COLLAB_ACCESS_SECRET` in alldone.app's Functions environment. Keep it in Secret Manager, never in the repository. |
| `NOTES_ACCESS_RECHECK_MS` | Re-check interval in enforce mode, default 300000 (5 minutes). |

`enforce` refuses to start without `NOTES_ACCESS_URL` and `NOTES_ACCESS_SECRET`. If
the endpoint is unreachable, new connections get 503 (the client retries) and open
connections are kept. Tokens are never logged.

Rollout, in this order:

1. alldone.app: add `NOTES_COLLAB_ACCESS_SECRET` (a new random value) to
   `GOOGLE_FUNCTIONS_ENV_PROD` / `_DEV` and deploy the `notesCollabAccess` function.
2. Deploy this server with `NOTES_AUTH_MODE=log`, `NOTES_ACCESS_URL` and
   `NOTES_ACCESS_SECRET` set.
3. Release the alldone.app web client that sends `auth` and `projectId` (already on
   `main`) and give cached clients a few days to reload.
4. Check the logs: `notes_room_access` lines with `wouldRefuse: true` and
   `hasToken: true` must be explained (a real denial) before enforcing; lines with
   `hasToken: false` are old clients.
5. Switch to `NOTES_AUTH_MODE=enforce` (a new revision; open rooms restart, clients
   reconnect and resync on their own).

Rollback: set `NOTES_AUTH_MODE=log` again.

The protocol comes from [y-websocket](https://github.com/yjs/y-websocket) 1.3.17 (MIT, see
[LICENSE](LICENSE)).
