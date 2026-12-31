// Access control for ordinary note rooms (security audit 2026-11, finding
// notes-collab:y-websocket-room-by-noteId-without-credential).
//
// A note room used to accept anybody who knew a note id: connect, read the whole
// note, and rewrite it for every open editor (which then saves it to storage).
// The alldone.app client now connects to
//
//     /<noteId>?auth=<Firebase ID token>&projectId=<projectId>
//
// and this module asks alldone.app's `notesCollabAccess` function (server to
// server, shared secret) whether that user may read and write the note.
//
// NOTES_AUTH_MODE
//   log      (default) behaves exactly like before: same room keys, nobody is
//            refused. The decision is only logged, so the rollout can be checked
//            against real traffic before anything is enforced.
//   enforce  refuses connections without read access (HTTP 403), drops document
//            updates from read-only connections, re-checks access periodically
//            and closes the socket (4003) when it is gone. Rooms are keyed by
//            `projectId/noteId`: the access endpoint lets a project member use the
//            room of a note whose document does not exist yet, and a key without
//            the project would let a member of one project open any other
//            project's note room by naming its id.
//
// Tokens are never logged.

const MESSAGE_SYNC = 0;
const SYNC_STEP_2 = 1;
const SYNC_UPDATE = 2;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function parseNoteRoom(url) {
  const parsed = new URL(url, 'http://localhost');
  const legacyDocName = url.slice(1).split('?')[0]; // exactly what y-websocket uses by default
  const noteId = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  const projectId = parsed.searchParams.get('projectId') || '';
  const token = parsed.searchParams.get('auth') || '';
  return {
    legacyDocName,
    noteId,
    projectId,
    token,
    valid: ID_PATTERN.test(noteId) && ID_PATTERN.test(projectId) && token.length > 0,
  };
}

// True for a y-protocols message that would change the document: sync step 2 or an
// update. Awareness (cursors), sync step 1 and awareness queries pass through.
function isDocumentWrite(data) {
  const bytes = new Uint8Array(data);
  // Both values are varuints below 128, so each is one byte.
  return bytes.length >= 2 && bytes[0] === MESSAGE_SYNC && (bytes[1] === SYNC_STEP_2 || bytes[1] === SYNC_UPDATE);
}

function createNotesAuth({
  mode = process.env.NOTES_AUTH_MODE || 'log',
  accessUrl = process.env.NOTES_ACCESS_URL,
  secret = process.env.NOTES_ACCESS_SECRET,
  fetchImpl = fetch,
  recheckMs = Number(process.env.NOTES_ACCESS_RECHECK_MS) || 5 * 60 * 1000,
  log = entry => console.log(JSON.stringify(entry)),
} = {}) {
  const enforce = mode === 'enforce';
  if (enforce && (!accessUrl || !secret)) {
    throw new Error('NOTES_AUTH_MODE=enforce needs NOTES_ACCESS_URL and NOTES_ACCESS_SECRET');
  }

  // Resolves to { read, write } or to { read: false, status } when access is refused.
  // Throws when the endpoint could not be asked at all.
  async function check(room) {
    if (!room.valid) return { read: false, write: false, status: 'missing_credentials' };
    const response = await fetchImpl(accessUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Notes-Access-Secret': secret },
      body: JSON.stringify({ idToken: room.token, projectId: room.projectId, noteId: room.noteId }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403 || response.status === 400) {
      return { read: false, write: false, status: response.status };
    }
    if (!response.ok) throw Object.assign(new Error('Note access check failed'), { status: response.status });
    const body = await response.json();
    return { read: body.read === true, write: body.read === true && body.write === true, status: 200 };
  }

  const describe = (room, decision, extra = {}) => ({
    event: 'notes_room_access',
    mode,
    noteId: room.noteId,
    projectId: room.projectId || null,
    hasToken: room.token.length > 0,
    read: !!decision?.read,
    write: !!decision?.write,
    status: decision?.status ?? null,
    ...extra,
  });

  // Called before the upgrade. Resolves to the session the connection runs with, or
  // throws (the caller answers 403 / 503).
  async function authorize(url) {
    const room = parseNoteRoom(url);
    if (!enforce) {
      // Log mode: never delay or refuse a connection. Ask in the background, if the
      // endpoint is configured, and only record what enforce mode would have done.
      if (accessUrl && secret) {
        check(room).then(
          decision => log(describe(room, decision, { wouldRefuse: !decision.read })),
          error => log(describe(room, null, { error: error.status || 'unreachable' }))
        );
      } else {
        log(describe(room, null, { error: 'not_configured' }));
      }
      return { room, docName: room.legacyDocName, write: true, enforce: false };
    }
    let decision;
    try {
      decision = await check(room);
    } catch (error) {
      log(describe(room, null, { error: error.status || 'unreachable' }));
      throw Object.assign(new Error('Note access check unavailable'), { httpStatus: 503 });
    }
    if (!decision.read) {
      log(describe(room, decision, { refused: true }));
      throw Object.assign(new Error('No access to this note'), { httpStatus: 403 });
    }
    return { room, docName: `${room.projectId}/${room.noteId}`, write: decision.write, enforce: true };
  }

  // Must run BEFORE setupWSConnection: y-websocket registers its own 'message'
  // listener there, and this wraps every listener registered afterwards so that a
  // read-only connection's document writes never reach the shared Y.Doc.
  function guard(ws, session) {
    if (!session.enforce) return;
    const on = ws.on.bind(ws);
    ws.on = (event, listener) => {
      if (event !== 'message') return on(event, listener);
      return on(event, (data, ...rest) => {
        if (!session.write && isDocumentWrite(data)) return;
        listener(data, ...rest);
      });
    };
    ws.addListener = ws.on;
    const timer = setInterval(async () => {
      try {
        const decision = await check(session.room);
        if (!decision.read) {
          log(describe(session.room, decision, { closed: true }));
          ws.close(4003, 'Access expired or removed');
          return;
        }
        session.write = decision.write;
      } catch {
        // The endpoint is down: keep the connection rather than drop every editor.
      }
    }, recheckMs);
    timer.unref?.();
    on('close', () => clearInterval(timer));
  }

  return { authorize, guard, enforce };
}

module.exports = { createNotesAuth, parseNoteRoom, isDocumentWrite };
