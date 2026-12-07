// Vercel Function for realtime: a plain http.Server with Socket.IO at /api/socket — this function's own
// route, so no rewrite is needed (clients use addTrailingSlash: false). Needs Fluid compute, which keeps WebSocket
// connections open on one instance until the function's max duration; the client then reconnects and
// catches up through GET /api/chat/sync. Instances share rooms through the Mongo adapter (server/src/realtime).
import http from 'node:http';
import { connectDb } from '../server/src/db.js';
import { initRealtime } from '../server/src/realtime/index.js';

const server = http.createServer((req, res) => {
  // Anything that isn't a Socket.IO handshake (Socket.IO answers those itself).
  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'Not found.' }));
});

let ready = globalThis.__calspotsSocketDb;
const connect = () => {
  if (!ready) {
    ready = globalThis.__calspotsSocketDb = connectDb();
    ready.catch((err) => {
      console.error('[db] Could not connect:', err.message);
      ready = globalThis.__calspotsSocketDb = null;
    });
  }
  return ready;
};

initRealtime(server, { connect });

export default server;
