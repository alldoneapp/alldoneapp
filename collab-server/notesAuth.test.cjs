const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const legacyNotes = require(path.join(path.dirname(require.resolve('y-websocket/package.json')), 'bin/utils.js'));
const { WebSocket } = require('ws');
const Y = require('yjs');
const encoding = require('lib0/dist/encoding.cjs');
const sync = require('y-protocols/dist/sync.cjs');
const { createCollaborationServer } = require('./server.cjs');
const { createNotesAuth, parseNoteRoom, isDocumentWrite } = require('./notesAuth.cjs');

const ACCESS_URL = 'https://access.example.test/notesCollabAccess';
const SECRET = 'test-secret';

// Stands in for alldone.app's notesCollabAccess function.
function fakeAccess(decisions) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, secret: options.headers['X-Notes-Access-Secret'], body });
    if (decisions.down) return { ok: false, status: 500 };
    const decision = decisions[body.idToken];
    if (!decision) return { ok: false, status: 403 };
    return { ok: true, status: 200, json: async () => ({ ...decision, uid: 'u', expiresAt: 0 }) };
  };
  return { fetchImpl, calls };
}

function updateMessage(text) {
  const doc = new Y.Doc();
  doc.getText('quill').insert(0, text);
  const message = encoding.createEncoder();
  encoding.writeVarUint(message, 0);
  sync.writeUpdate(message, Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return encoding.toUint8Array(message);
}

async function startServer(t, notesAuth) {
  const { server, wss, storyWss } = createCollaborationServer({ notesAuth });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}`;
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.filter(c => c.readyState !== 3).map(c => new Promise(resolve => { c.once('close', resolve); c.close(); })));
    await Promise.all([wss, storyWss].map(rooms => new Promise(resolve => rooms.close(resolve))));
    await new Promise(resolve => server.close(resolve));
    legacyNotes.docs.forEach(doc => doc.destroy()); legacyNotes.docs.clear();
  });
  const open = async pathAndQuery => {
    const socket = new WebSocket(`${url}/${pathAndQuery}`); clients.push(socket);
    socket.received = [];
    socket.on('message', bytes => socket.received.push(bytes));
    await once(socket, 'open');
    return socket;
  };
  const refused = pathAndQuery => new Promise(resolve => {
    const socket = new WebSocket(`${url}/${pathAndQuery}`); clients.push(socket);
    socket.on('error', () => {});
    socket.once('unexpected-response', (_req, response) => { response.resume(); socket.terminate(); resolve(response.statusCode); });
    socket.once('open', () => resolve('opened'));
  });
  return { open, refused };
}

const waitFor = async (predicate, ms = 1000) => {
  for (let i = 0; i < ms / 5 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5));
};
const text = docName => legacyNotes.docs.get(docName)?.getText('quill').toString() ?? null;

test('parses the room and recognises document writes', () => {
  assert.deepEqual(parseNoteRoom('/note1?auth=tok&projectId=p1'), {
    legacyDocName: 'note1', noteId: 'note1', projectId: 'p1', token: 'tok', valid: true,
  });
  assert.equal(parseNoteRoom('/note1').valid, false);
  assert.equal(parseNoteRoom('/a/b?auth=t&projectId=p').valid, false);
  assert.equal(isDocumentWrite(updateMessage('x')), true);
  assert.equal(isDocumentWrite(Uint8Array.of(0, 0, 0)), false); // sync step 1
  assert.equal(isDocumentWrite(Uint8Array.of(1, 0)), false); // awareness
  assert.throws(() => createNotesAuth({ mode: 'enforce' }), /NOTES_ACCESS_URL/);
});

test('enforce: refuses, scopes rooms by project, and keeps read-only connections from writing', async t => {
  const access = fakeAccess({ rw: { read: true, write: true }, ro: { read: true, write: false } });
  const notesAuth = createNotesAuth({ mode: 'enforce', accessUrl: ACCESS_URL, secret: SECRET, fetchImpl: access.fetchImpl, log: () => {} });
  const { open, refused } = await startServer(t, notesAuth);

  assert.equal(await refused('note1'), 403);
  assert.equal(await refused('note1?auth=stolen&projectId=p1'), 403);
  assert.deepEqual(access.calls.at(-1), { url: ACCESS_URL, secret: SECRET, body: { idToken: 'stolen', projectId: 'p1', noteId: 'note1' } });

  const writer = await open('note1?auth=rw&projectId=p1');
  writer.send(updateMessage('hello'));
  await waitFor(() => text('p1/note1') === 'hello');
  assert.equal(text('p1/note1'), 'hello');
  assert.equal(legacyNotes.docs.has('note1'), false); // never the bare, guessable room

  const reader = await open('note1?auth=ro&projectId=p1');
  const received = reader.received;
  reader.send(updateMessage('overwritten'));
  await waitFor(() => received.length > 0);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(text('p1/note1'), 'hello');
  assert.ok(received.length > 0, 'a read-only connection still receives the document');
  assert.equal(reader.readyState, WebSocket.OPEN);

  // A member of another project naming the same id lands in that project's room.
  const other = await open('note1?auth=rw&projectId=p2');
  other.send(updateMessage('elsewhere'));
  await waitFor(() => text('p2/note1') === 'elsewhere');
  assert.equal(text('p1/note1'), 'hello');
});

test('enforce: closes a connection whose access is gone, and fails closed when the endpoint is down', async t => {
  const decisions = { rw: { read: true, write: true } };
  const access = fakeAccess(decisions);
  const notesAuth = createNotesAuth({ mode: 'enforce', accessUrl: ACCESS_URL, secret: SECRET, fetchImpl: access.fetchImpl, recheckMs: 20, log: () => {} });
  const { open, refused } = await startServer(t, notesAuth);

  const socket = await open('note2?auth=rw&projectId=p1');
  const closed = once(socket, 'close');
  delete decisions.rw;
  const code = await Promise.race([closed.then(([value]) => value), new Promise(resolve => setTimeout(() => resolve('still open'), 2000))]);
  assert.equal(code, 4003);

  decisions.down = true;
  assert.equal(await refused('note2?auth=rw&projectId=p1'), 503);
});

test('log mode changes nothing for the client and logs the decision without the token', async t => {
  const entries = [];
  const access = fakeAccess({});
  const notesAuth = createNotesAuth({ mode: 'log', accessUrl: ACCESS_URL, secret: SECRET, fetchImpl: access.fetchImpl, log: entry => entries.push(entry) });
  const { open } = await startServer(t, notesAuth);

  const socket = await open('note3?auth=secret-token&projectId=p1');
  socket.send(updateMessage('legacy'));
  await waitFor(() => text('note3') === 'legacy' && entries.length > 0);
  assert.equal(text('note3'), 'legacy'); // the bare room, exactly as before
  assert.equal(entries[0].wouldRefuse, true);
  assert.equal(JSON.stringify(entries).includes('secret-token'), false);

  const legacyClient = await open('note4');
  assert.equal(legacyClient.readyState, WebSocket.OPEN);
});
