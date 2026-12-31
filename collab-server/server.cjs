const http = require('node:http');
const path = require('node:path');
const { WebSocketServer } = require('ws');
const { setupWSConnection } = require(path.join(path.dirname(require.resolve('y-websocket/package.json')), 'bin/utils.js'));
const { createStoryRooms, parseStoryRoom } = require('./storyRooms.cjs');
const { createNotesAuth } = require('./notesAuth.cjs');

function createCollaborationServer(options = {}) {
const stories = createStoryRooms({ apiUrl: process.env.STORY_API_URL || 'https://europe-west3-alldone-team.cloudfunctions.net/storyCollaboration', ...options });
const notes = options.notesAuth || createNotesAuth(options.notesAuthOptions);
const wss = new WebSocketServer({ noServer: true }); // Preserve the legacy 100 MiB note limit.
const storyWss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
const handleSocketErrors = ws => {
  // ws closes invalid/oversized frames itself. Consume the socket error so a
  // rejected client cannot terminate the process shared with ordinary notes.
  ws.on('error', () => ws.close());
};
const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('okay'); });
server.on('upgrade', async (req, socket, head) => {
  try {
    const room = parseStoryRoom(req.url);
    if (!room) {
      // Note rooms keep the stock y-websocket protocol. notesAuth decides who may join
      // (NOTES_AUTH_MODE=enforce) and, in log mode, only records what it would decide.
      let session;
      try {
        session = await notes.authorize(req.url);
      } catch (error) {
        if (!socket.destroyed) socket.end(error.httpStatus === 503 ? 'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n' : 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      if (socket.destroyed) return;
      wss.handleUpgrade(req, socket, head, ws => {
        handleSocketErrors(ws);
        notes.guard(ws, session); // before setupWSConnection, which registers the message listener
        setupWSConnection(ws, req, { docName: session.docName });
      });
      return;
    }
    const session = await stories.authorize(room);
    if (socket.destroyed) return;
    storyWss.handleUpgrade(req, socket, head, ws => { handleSocketErrors(ws); stories.connect(ws, room, session); });
  } catch {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  }
});
return { server, wss, storyWss, stories, notes };
}
if (require.main === module) {
  const { server, wss, storyWss } = createCollaborationServer();
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0');
  process.on('SIGTERM', () => { for (const rooms of [wss, storyWss]) rooms.clients.forEach(ws => ws.close(1012, 'Reconnecting')); server.close(); });
}
module.exports = { createCollaborationServer };
