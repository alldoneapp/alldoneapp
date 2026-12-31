const Y = require('yjs');
const sync = require('y-protocols/dist/sync.cjs');
const awareness = require('y-protocols/dist/awareness.cjs');
const encoding = require('lib0/dist/encoding.cjs');
const decoding = require('lib0/dist/decoding.cjs');

function parseStoryRoom(url) {
  const parsed = new URL(url, 'http://localhost');
  const pathname = decodeURIComponent(parsed.pathname).replace(/^\//, '');
  const rawPath = decodeURIComponent(url.split('?')[0]).replace(/^\//, '');
  if (!pathname.startsWith('stories/') && !rawPath.startsWith('stories/')) return null;
  if (rawPath !== pathname) throw new Error('Invalid story room');
  const match = /^stories\/([a-f0-9]{64})$/.exec(pathname);
  const ticket = parsed.searchParams.get('ticket');
  if (!match || !/^[a-f0-9]{64}$/.test(ticket || '')) throw new Error('Invalid story room');
  return { id: match[1], ticket };
}

function createStoryRooms({ apiUrl, fetchImpl = fetch, batchMs = 60, heartbeatMs = 15_000 }) {
  const rooms = new Map();
  const request = async (room, action, extra = {}) => {
    const response = await fetchImpl(apiUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, storyId: room.id, ticket: room.ticket, ...extra }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw Object.assign(new Error('Story access or persistence failed'), { status: response.status });
    return response.json();
  };
  const send = (ws, bytes) => { if (ws.readyState === 1) ws.send(bytes); };
  const authorize = room => request(room, 'room');
  function connect(ws, auth, session) {
    let room = rooms.get(auth.id);
    if (!room) {
      const doc = new Y.Doc();
      room = { memberEmails: null, doc, awareness: new awareness.Awareness(doc), clients: new Map(), claims: new Map(), queue: Promise.resolve() };
      room.awareness.setLocalState(null);
      rooms.set(auth.id, room);
      doc.on('update', update => {
        const message = encoding.createEncoder(); encoding.writeVarUint(message, 0); sync.writeUpdate(message, update);
        room.clients.forEach((_, client) => send(client, encoding.toUint8Array(message)));
      });
      room.awareness.on('update', ({ added, updated, removed }) => {
        const message = encoding.createEncoder(); encoding.writeVarUint(message, 1);
        encoding.writeVarUint8Array(message, awareness.encodeAwarenessUpdate(room.awareness, [...added, ...updated, ...removed]));
        room.clients.forEach((_, client) => send(client, encoding.toUint8Array(message)));
      });
    }
    room.memberEmails = session.members ? new Set(session.members.map(member => member.email)) : null;
    room.clients.forEach((client, socket) => { if (room.memberEmails && !room.memberEmails.has(client.email)) socket.close(4003, 'Access removed'); });
    Y.applyUpdate(room.doc, Buffer.from(session.update, 'base64'), 'storage');
    const entry = { auth, email: session.actorEmail, ids: new Set(), pending: [], queuedBytes: 0, timer: null };
    room.clients.set(ws, entry);
    send(ws, Uint8Array.of(4, 1)); // Authenticated story protocol; legacy clients never receive this.
    const failure = error => ws.close([401, 403].includes(error?.status) ? 4003 : error?.status === 400 ? 4004 : 1013, 'Could not save or authorize story changes');
    const flush = () => {
      clearTimeout(entry.timer); entry.timer = null;
      if (!entry.pending.length) return;
      const updates = entry.pending.splice(0), size = updates.reduce((sum, update) => sum + update.length, 0);
      room.queue = room.queue.then(async () => {
        const saved = await request(auth, 'commit', { update: Buffer.from(Y.mergeUpdates(updates)).toString('base64') });
        room.memberEmails = saved.members ? new Set(saved.members.map(member => member.email)) : room.memberEmails;
        room.clients.forEach((client, socket) => { if (room.memberEmails && !room.memberEmails.has(client.email)) socket.close(4003, 'Access removed'); });
        Y.applyUpdate(room.doc, Buffer.from(saved.update, 'base64'), ws);
      }).catch(failure).finally(() => { entry.queuedBytes -= size; });
    };
    const initial = encoding.createEncoder(); encoding.writeVarUint(initial, 0); sync.writeSyncStep1(initial, room.doc); send(ws, encoding.toUint8Array(initial));
    const states = [...room.awareness.getStates().keys()];
    if (states.length) {
      const message = encoding.createEncoder(); encoding.writeVarUint(message, 1);
      encoding.writeVarUint8Array(message, awareness.encodeAwarenessUpdate(room.awareness, states)); send(ws, encoding.toUint8Array(message));
    }
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const accessTimer = setInterval(async () => {
      if (!alive) { ws.terminate(); return; }
      alive = false; ws.ping();
      try { await request(auth, 'access'); } catch { ws.close(4003, 'Access expired or removed'); }
    }, heartbeatMs);
    ws.on('message', data => {
      try {
        const decoder = decoding.createDecoder(new Uint8Array(data));
        const kind = decoding.readVarUint(decoder);
        if (kind === 0) {
          const type = decoding.readVarUint(decoder);
          if (type === 1 || type === 2) {
            const update = decoding.readVarUint8Array(decoder);
            entry.queuedBytes += update.length;
            if (entry.queuedBytes > 16 * 1024 * 1024) throw new Error('Too many pending updates');
            entry.pending.push(update);
            if (!entry.timer) entry.timer = setTimeout(flush, batchMs);
            return;
          }
        }
      } catch { ws.close(1008, 'Invalid story update'); return; }
      room.queue = room.queue.then(async () => {
        if (!room.clients.has(ws)) return;
        const decoder = decoding.createDecoder(new Uint8Array(data));
        const kind = decoding.readVarUint(decoder);
        if (kind === 0) {
          const type = decoding.readVarUint(decoder);
          if (type === 0) {
            const response = encoding.createEncoder(); encoding.writeVarUint(response, 0);
            sync.writeSyncStep2(response, room.doc, decoding.readVarUint8Array(decoder)); send(ws, encoding.toUint8Array(response));
          } else throw new Error('Invalid sync message');
        } else if (kind === 3) {
          const response = encoding.createEncoder(); encoding.writeVarUint(response, 1);
          encoding.writeVarUint8Array(response, awareness.encodeAwarenessUpdate(room.awareness, [...room.awareness.getStates().keys()]));
          send(ws, encoding.toUint8Array(response));
        } else if (kind === 1) {
          const update = decoding.createDecoder(decoding.readVarUint8Array(decoder));
          const count = decoding.readVarUint(update);
          if (count > 1024) throw new Error('Invalid presence');
          const entries = [];
          for (let i = 0; i < count; i++) {
            const clientId = decoding.readVarUint(update), clock = decoding.readVarUint(update);
            const raw = decoding.readVarString(update);
            if (raw.length > 16_000) throw new Error('Invalid presence');
            const incoming = JSON.parse(raw);
            // Legacy y-websocket echoes every received awareness update. Ignore
            // peers' identities rather than disconnecting or accepting a spoof.
            if (room.claims.has(clientId) && room.claims.get(clientId) !== ws) continue;
            if (!entry.ids.has(clientId) && (incoming === null || clock <= (room.awareness.meta.get(clientId)?.clock ?? -1))) continue;
            if (!entry.ids.has(clientId) && entry.ids.size >= 8) throw new Error('Too many presence identities');
            room.claims.set(clientId, ws); entry.ids.add(clientId);
            const state = incoming ? {
              user: { name: session.actorName || session.actorEmail, email: session.actorEmail,
                color: /^#[a-f0-9]{6}$/i.test(incoming.user?.color || '') ? incoming.user.color : '#7c3aed' },
              field: typeof incoming.field === 'string' ? incoming.field.slice(0, 200) : null,
            } : null;
            entries.push([clientId, clock, state]);
          }
          if (entries.length) {
            const clean = encoding.createEncoder(); encoding.writeVarUint(clean, entries.length);
            for (const [clientId, clock, state] of entries) {
              encoding.writeVarUint(clean, clientId); encoding.writeVarUint(clean, clock); encoding.writeVarString(clean, JSON.stringify(state));
            }
            awareness.applyAwarenessUpdate(room.awareness, encoding.toUint8Array(clean), ws);
          }
        }
      }).catch(failure);
    });
    ws.on('close', () => {
      clearInterval(accessTimer);
      flush(); // Finish accepted edits even when the tab closes within the batch window.
      const ids = [...(room.clients.get(ws)?.ids || [])];
      room.clients.delete(ws); ids.forEach(id => room.claims.delete(id));
      awareness.removeAwarenessStates(room.awareness, ids, null);
      if (!room.clients.size) {
        // Wait for already accepted writes before releasing the document.
        room.queue.finally(() => {
          if (!room.clients.size && rooms.get(auth.id) === room) {
            rooms.delete(auth.id); room.awareness.destroy(); room.doc.destroy();
          }
        });
      }
    });
  }
  return { authorize, connect, rooms };
}
module.exports = { parseStoryRoom, createStoryRooms };
