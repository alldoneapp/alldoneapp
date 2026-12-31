const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const legacyNotes = require(path.join(path.dirname(require.resolve('y-websocket/package.json')), 'bin/utils.js'));
const { WebSocket } = require('ws');
const Y = require('yjs');
const encoding = require('lib0/dist/encoding.cjs');
const decoding = require('lib0/dist/decoding.cjs');
const sync = require('y-protocols/dist/sync.cjs');
const { createCollaborationServer } = require('./server.cjs');

test('real WebSocket transport authenticates stories, persists edits, and preserves ordinary notes', async t => {
  const stored = new Y.Doc(), id = 'a'.repeat(64), ticket = 'b'.repeat(64);
  stored.getText('title').insert(0, 'Story');
  const { server, wss, storyWss } = createCollaborationServer({ batchMs: 1, fetchImpl: async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.ticket !== ticket) return { ok: false, status: 403 };
    if (body.update) Y.applyUpdate(stored, Buffer.from(body.update, 'base64'));
    return { ok: true, json: async () => ({ update: Buffer.from(Y.encodeStateAsUpdate(stored)).toString('base64'), members: [{ email: 'owner@example.com' }], actorEmail: 'owner@example.com', actorName: 'Owner' }) };
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}`;
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.filter(client => client.readyState !== 3).map(client => new Promise(resolve => { client.once('close', resolve); client.close(); })));
    await Promise.all([wss, storyWss].map(rooms => new Promise(resolve => rooms.close(resolve)))); await new Promise(resolve => server.close(resolve)); stored.destroy();
    // The existing notes service intentionally caches documents in memory.
    legacyNotes.docs.forEach(doc => doc.destroy()); legacyNotes.docs.clear();
  });
  const denied = new WebSocket(`${url}/stories/${id}`); clients.push(denied);
  const rejected = new Promise(resolve => { denied.once('unexpected-response', (_req, response) => { response.resume(); denied.terminate(); resolve(response.statusCode); }); denied.on('error', () => {}); });
  assert.equal(await rejected, 403);
  const connect = async path => {
    const socket = new WebSocket(`${url}/${path}`); clients.push(socket);
    const messages = [];
    socket.on('message', bytes => messages.push(bytes));
    await once(socket, 'open');
    await new Promise(resolve => setTimeout(resolve, 15));
    return { socket, messages };
  };
  const story = await connect(`stories/${id}?ticket=${ticket}`);
  assert.deepEqual([...story.messages[0]], [4, 1]);
  const client = new Y.Doc(); Y.applyUpdate(client, Y.encodeStateAsUpdate(stored));
  client.getText('title').insert(5, ' together');
  const update = encoding.createEncoder(); encoding.writeVarUint(update, 0); sync.writeUpdate(update, Y.encodeStateAsUpdate(client));
  story.socket.send(encoding.toUint8Array(update));
  for (let i = 0; i < 100 && stored.getText('title').toString() !== 'Story together'; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(stored.getText('title').toString(), 'Story together');
  const note = await connect('existing-note-id');
  const first = decoding.createDecoder(note.messages[0]);
  assert.equal(decoding.readVarUint(first), 0); assert.equal(decoding.readVarUint(first), 0);
  assert.equal(note.messages.some(bytes => bytes.length === 2 && bytes[0] === 4), false);
  // The original notes service accepts up to 100 MiB. Story limits must not
  // disconnect a large pre-existing note or crash the shared service.
  assert.equal(wss.options.maxPayload, 100 * 1024 * 1024);
  const large = new Y.Doc(); large.getText('quill').insert(0, 'x'.repeat(9 * 1024 * 1024));
  const largeMessage = encoding.createEncoder(); encoding.writeVarUint(largeMessage, 0); sync.writeUpdate(largeMessage, Y.encodeStateAsUpdate(large));
  note.socket.send(encoding.toUint8Array(largeMessage));
  for (let i = 0; i < 200 && legacyNotes.docs.get('existing-note-id').getText('quill').length !== 9 * 1024 * 1024; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(legacyNotes.docs.get('existing-note-id').getText('quill').length, 9 * 1024 * 1024);
  assert.equal(note.socket.readyState, WebSocket.OPEN);
  const tooLarge = once(story.socket, 'close');
  story.socket.send(encoding.toUint8Array(largeMessage));
  assert.equal((await tooLarge)[0], 1009);
  assert.equal(note.socket.readyState, WebSocket.OPEN);
  const stillHealthy = await connect('another-ordinary-note');
  assert.equal(stillHealthy.socket.readyState, WebSocket.OPEN);
  large.destroy();
  client.destroy();
});
