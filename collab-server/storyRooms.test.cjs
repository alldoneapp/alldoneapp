const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Y = require('yjs');
const encoding = require('lib0/dist/encoding.cjs');
const decoding = require('lib0/dist/decoding.cjs');
const sync = require('y-protocols/dist/sync.cjs');
const { parseStoryRoom, createStoryRooms } = require('./storyRooms.cjs');

const id = 'a'.repeat(64), ticket = 'b'.repeat(64), auth = { id, ticket };
class Socket extends EventEmitter {
  readyState = 1; messages = []; code = null;
  send(bytes) { this.messages.push(bytes); }
  close(code) { if (this.readyState !== 1) return; this.code = code; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(1006); }
  ping() { this.emit('pong'); }
}
function message(update) { const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); sync.writeUpdate(e, update); return encoding.toUint8Array(e); }
function presence(entries) {
  const state = encoding.createEncoder(); encoding.writeVarUint(state, entries.length);
  entries.forEach(([id, clock, value]) => { encoding.writeVarUint(state, id); encoding.writeVarUint(state, clock); encoding.writeVarString(state, JSON.stringify(value)); });
  const e = encoding.createEncoder(); encoding.writeVarUint(e, 1); encoding.writeVarUint8Array(e, encoding.toUint8Array(state)); return encoding.toUint8Array(e);
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function backend() {
  const stored = new Y.Doc(); stored.getText('title').insert(0, 'Hello');
  let allowed = true, fail = false, commits = 0;
  return {
    stored, revoke() { allowed = false; }, fail() { fail = true; }, get commits() { return commits; },
    async fetch(_url, options) {
      const body = JSON.parse(options.body);
      if (!allowed || body.ticket !== ticket || body.storyId !== id) return { ok: false, status: 403 };
      if (body.action === 'commit') {
        if (fail) return { ok: false, status: 503 };
        commits++; Y.applyUpdate(stored, Buffer.from(body.update, 'base64'));
      }
      return { ok: true, json: async () => ({ update: Buffer.from(Y.encodeStateAsUpdate(stored)).toString('base64'), actorEmail: 'real@example.com', actorName: 'Real user' }) };
    },
  };
}
test('isolates the reserved namespace while preserving legacy note IDs', () => {
  assert.equal(parseStoryRoom('/note-123'), null);
  assert.deepEqual(parseStoryRoom(`/stories/${id}?ticket=${ticket}`), auth);
  assert.throws(() => parseStoryRoom(`/stories/${id}`));
  assert.throws(() => parseStoryRoom(`/stories%2f${id}`));
  assert.throws(() => parseStoryRoom('/stories/../../secret'));
});
test('requires a valid ticket before joining', async () => {
  const api = backend(), server = createStoryRooms({ apiUrl: 'test', fetchImpl: api.fetch });
  await assert.rejects(server.authorize({ id, ticket: 'x' }));
  assert.equal(server.rooms.size, 0);
});
test('ignores legacy presence echoes without permitting identity spoofing or claiming removed peers', async t => {
  const api = backend(), server = createStoryRooms({ apiUrl: 'test', fetchImpl: api.fetch });
  const a = new Socket(), b = new Socket(), loaded = await server.authorize(auth);
  t.after(() => { a.close(1000); b.close(1000); });
  server.connect(a, auth, loaded); server.connect(b, auth, loaded);
  const room = server.rooms.get(id);
  a.emit('message', presence([[101, 1, { user: { name: 'Forged identity' }, field: 'Title' }]])); await room.queue;
  assert.equal(room.awareness.getStates().get(101).user.name, 'Real user');
  b.emit('message', b.messages.at(-1)); await room.queue;
  assert.equal(b.readyState, 1, 'stock y-websocket rebroadcasts received awareness');
  b.emit('message', presence([[101, 99, { user: { name: 'Hijacked' }, field: 'Forged field' }]])); await room.queue;
  assert.equal(room.awareness.getStates().get(101).field, 'Title');
  a.close(1000);
  b.emit('message', b.messages.at(-1)); await room.queue;
  b.emit('message', presence([[101, 1, { user: {}, field: 'Delayed echo' }]])); await room.queue;
  assert.equal(b.readyState, 1); assert.equal(room.clients.get(b).ids.size, 0);
  assert.equal(room.claims.has(101), false);
});
test('accepts echoed room presence with more IDs than the per-connection identity limit', async t => {
  const api = backend(), server = createStoryRooms({ apiUrl: 'test', fetchImpl: api.fetch });
  const loaded = await server.authorize(auth), sockets = Array.from({ length: 11 }, () => new Socket());
  t.after(() => sockets.forEach(socket => socket.close(1000)));
  sockets.forEach(socket => server.connect(socket, auth, loaded));
  const room = server.rooms.get(id), entries = [];
  for (let i = 0; i < 10; i++) { const entry = [100 + i, 1, { user: {} }]; entries.push(entry); sockets[i].emit('message', presence([entry])); }
  await room.queue;
  sockets[10].emit('message', presence(entries)); await room.queue;
  assert.equal(sockets[10].readyState, 1); assert.equal(room.clients.get(sockets[10]).ids.size, 0);
});
test('persists before broadcasting and recovers after a room/server restart', async () => {
  const api = backend(), server = createStoryRooms({ apiUrl: 'test', fetchImpl: api.fetch, batchMs: 5 });
  const socket = new Socket(), peer = new Socket(), loaded = await server.authorize(auth);
  server.connect(socket, auth, loaded); server.connect(peer, auth, loaded);
  const client = new Y.Doc(); Y.applyUpdate(client, Buffer.from(loaded.update, 'base64'));
  const vector = Y.encodeStateVector(client); client.getText('title').insert(5, ' together');
  socket.emit('message', message(Y.encodeStateAsUpdate(client, vector)));
  assert.equal(api.stored.getText('title').toString(), 'Hello');
  await pause(25); await server.rooms.get(id).queue;
  assert.equal(api.stored.getText('title').toString(), 'Hello together');
  const last = decoding.createDecoder(peer.messages.at(-1)); assert.equal(decoding.readVarUint(last), 0);
  assert.equal(decoding.readVarUint(last), 2);
  socket.close(1000); peer.close(1000); await pause(5);
  assert.equal(server.rooms.size, 0);
  const restarted = createStoryRooms({ apiUrl: 'test', fetchImpl: api.fetch });
  const next = new Socket(); restarted.connect(next, auth, await restarted.authorize(auth));
  assert.equal(restarted.rooms.get(id).doc.getText('title').toString(), 'Hello together'); next.close(1000);
});
test('rejects writes after removal and never broadcasts unpersisted updates', async () => {
  for (const mode of ['revoke', 'fail']) {
    const api = backend(), server = createStoryRooms({ apiUrl: 'test', fetchImpl: api.fetch, batchMs: 1 });
    const socket = new Socket(), loaded = await server.authorize(auth); server.connect(socket, auth, loaded);
    const client = new Y.Doc(); Y.applyUpdate(client, Buffer.from(loaded.update, 'base64')); client.getText('title').insert(0, 'Forbidden ');
    api[mode](); socket.emit('message', message(Y.encodeStateAsUpdate(client)));
    await pause(20);
    assert.equal(api.stored.getText('title').toString(), 'Hello');
    assert.equal(socket.code, mode === 'revoke' ? 4003 : 1013);
  }
});
test('batches typing and flushes accepted edits when the final client closes', async () => {
  const api = backend(), server = createStoryRooms({ apiUrl: 'test', fetchImpl: api.fetch, batchMs: 100 });
  const socket = new Socket(), loaded = await server.authorize(auth); server.connect(socket, auth, loaded);
  const client = new Y.Doc(); Y.applyUpdate(client, Buffer.from(loaded.update, 'base64'));
  for (let i = 0; i < 10; i++) {
    const vector = Y.encodeStateVector(client); client.getText('title').insert(0, 'x');
    socket.emit('message', message(Y.encodeStateAsUpdate(client, vector)));
  }
  const room = server.rooms.get(id); socket.close(1000); await room.queue; await pause(5);
  assert.equal(api.commits, 1); assert.equal(api.stored.getText('title').toString(), 'xxxxxxxxxxHello');
  assert.equal(server.rooms.size, 0);
});
