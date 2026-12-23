// Zero-dependency HTTP static server + native WebSocket (RFC 6455) Wi-Fi/LAN multiplayer server.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const MAX_PLAYERS_PER_ROOM = 10;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

function getLanAddresses() {
  const list = [];
  try {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const info of nets[name] || []) {
        if (info.family === 'IPv4' && !info.internal) {
          list.push(info.address);
        }
      }
    }
  } catch (_) {
    // Android 10+ / Termux may restrict reading network interfaces; server still works.
  }
  return list;
}

// ---- Minimal RFC 6455 WebSocket helpers ----
function makeAcceptKey(secKey) {
  return crypto
    .createHash('sha1')
    .update(secKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
}

function encodeWsFrame(payloadBuf, opcode = 0x1) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function parseWsFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let pos = offset + 2;

    if (payloadLen === 126) {
      if (pos + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (payloadLen === 127) {
      if (pos + 8 > buffer.length) break;
      const big = buffer.readBigUInt64BE(pos);
      if (big > 1024n * 1024n) {
        return { frames, rest: Buffer.alloc(0), error: 'Frame too large' };
      }
      payloadLen = Number(big);
      pos += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + payloadLen > buffer.length) break;

    let maskKey = null;
    if (masked) {
      maskKey = buffer.subarray(pos, pos + 4);
      pos += 4;
    }

    const payload = Buffer.from(buffer.subarray(pos, pos + payloadLen));
    if (masked && maskKey) {
      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= maskKey[i & 3];
      }
    }

    offset = pos + payloadLen;
    frames.push({ fin, opcode, payload });
  }
  return { frames, rest: buffer.subarray(offset), error: null };
}

// ---- Room & client state ----
const clients = new Map(); // id -> client
const rooms = new Map();   // code -> room

function genId(len = 8) {
  return crypto.randomBytes(len).toString('hex').slice(0, len);
}

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return String(Math.floor(1000 + Math.random() * 8999));
}

function sendJson(client, obj) {
  if (!client || client.closed || !client.socket || client.socket.destroyed) return;
  try {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    client.socket.write(encodeWsFrame(buf, 0x1));
  } catch (_) {
    // Socket may have closed concurrently
  }
}

function broadcastRoom(room, obj, excludeId = null) {
  if (!room) return;
  for (const pid of room.members) {
    if (pid === excludeId) continue;
    const c = clients.get(pid);
    if (c) sendJson(c, obj);
  }
}

function serializeRoom(room) {
  const players = [];
  for (const pid of room.members) {
    const c = clients.get(pid);
    if (!c) continue;
    players.push({
      id: c.id,
      name: c.name,
      ready: c.ready,
      isHost: c.id === room.hostId,
      appearance: c.appearance,
      slot: c.slot
    });
  }
  return {
    code: room.code,
    hostId: room.hostId,
    trackId: room.trackId,
    laps: room.laps,
    status: room.status,
    maxPlayers: MAX_PLAYERS_PER_ROOM,
    players
  };
}

function broadcastRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.status !== 'lobby') continue;
    list.push({
      code: room.code,
      trackId: room.trackId,
      laps: room.laps,
      playerCount: room.members.length,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      hostName: (clients.get(room.hostId) && clients.get(room.hostId).name) || 'Игрок'
    });
  }
  const msg = { type: 'rooms', rooms: list, lanUrls: getLanAddresses().map((ip) => `http://${ip}:${PORT}`) };
  for (const c of clients.values()) {
    sendJson(c, msg);
  }
}

function removeClientFromRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  client.ready = false;
  if (!room) return;

  room.members = room.members.filter((id) => id !== client.id);
  broadcastRoom(room, { type: 'player_left', id: client.id });

  if (room.members.length === 0) {
    rooms.delete(room.code);
  } else {
    if (room.hostId === client.id) {
      room.hostId = room.members[0];
    }
    broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
  }
  broadcastRoomList();
}

function handleMessage(client, msg) {
  if (!msg || typeof msg.type !== 'string') return;

  switch (msg.type) {
    case 'hello': {
      client.name = String(msg.name || 'Гонщик').trim().slice(0, 18) || 'Гонщик';
      if (msg.appearance && typeof msg.appearance === 'object') {
        client.appearance = msg.appearance;
      }
      sendJson(client, {
        type: 'welcome',
        id: client.id,
        lanUrls: getLanAddresses().map((ip) => `http://${ip}:${PORT}`)
      });
      broadcastRoomList();
      break;
    }

    case 'list_rooms': {
      broadcastRoomList();
      break;
    }

    case 'update_profile': {
      if (msg.name) client.name = String(msg.name).trim().slice(0, 18) || client.name;
      if (msg.appearance && typeof msg.appearance === 'object') client.appearance = msg.appearance;
      if (client.roomCode) {
        const room = rooms.get(client.roomCode);
        if (room) broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
      }
      break;
    }

    case 'create_room': {
      removeClientFromRoom(client);
      if (msg.name) client.name = String(msg.name).trim().slice(0, 18) || client.name;
      if (msg.appearance && typeof msg.appearance === 'object') client.appearance = msg.appearance;
      const code = genRoomCode();
      const room = {
        code,
        hostId: client.id,
        trackId: String(msg.trackId || 'sunny'),
        laps: Math.max(1, Math.min(5, Number(msg.laps) || 3)),
        status: 'lobby',
        members: [client.id]
      };
      rooms.set(code, room);
      client.roomCode = code;
      client.ready = true;
      client.slot = 0;
      sendJson(client, { type: 'room_joined', room: serializeRoom(room) });
      broadcastRoomList();
      break;
    }

    case 'join_room': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(client, { type: 'error', message: `Комната ${code} не найдена` });
        return;
      }
      if (room.status !== 'lobby') {
        sendJson(client, { type: 'error', message: 'Гонка в этой комнате уже началась' });
        return;
      }
      if (room.members.length >= MAX_PLAYERS_PER_ROOM) {
        sendJson(client, { type: 'error', message: 'Комната заполнена (10/10)' });
        return;
      }
      removeClientFromRoom(client);
      if (msg.name) client.name = String(msg.name).trim().slice(0, 18) || client.name;
      if (msg.appearance && typeof msg.appearance === 'object') client.appearance = msg.appearance;
      room.members.push(client.id);
      client.roomCode = code;
      client.ready = true;
      client.slot = room.members.length - 1;
      sendJson(client, { type: 'room_joined', room: serializeRoom(room) });
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
      broadcastRoomList();
      break;
    }

    case 'leave_room': {
      removeClientFromRoom(client);
      sendJson(client, { type: 'left_room' });
      break;
    }

    case 'toggle_ready': {
      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room) return;
      client.ready = typeof msg.ready === 'boolean' ? msg.ready : !client.ready;
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
      break;
    }

    case 'update_room': {
      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id) return;
      if (msg.trackId) room.trackId = String(msg.trackId);
      if (msg.laps) room.laps = Math.max(1, Math.min(5, Number(msg.laps) || 3));
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
      broadcastRoomList();
      break;
    }

    case 'start_race': {
      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id) return;
      room.status = 'racing';
      const assignments = room.members.map((pid, idx) => {
        const c = clients.get(pid);
        if (c) c.slot = idx;
        return {
          id: pid,
          slot: idx,
          name: c ? c.name : 'Игрок',
          appearance: c ? c.appearance : null
        };
      });
      broadcastRoom(room, {
        type: 'race_start',
        room: serializeRoom(room),
        trackId: room.trackId,
        laps: room.laps,
        assignments,
        hostId: room.hostId,
        seed: Date.now() & 0xffff
      });
      broadcastRoomList();
      break;
    }

    case 'back_to_lobby': {
      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id) return;
      room.status = 'lobby';
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });
      broadcastRoomList();
      break;
    }

    case 'car_state': {
      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room) return;
      broadcastRoom(room, {
        type: 'car_state',
        id: client.id,
        state: msg.state
      }, client.id);
      break;
    }

    case 'bot_states': {
      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room || room.hostId !== client.id) return;
      broadcastRoom(room, {
        type: 'bot_states',
        bots: msg.bots
      }, client.id);
      break;
    }

    case 'ping': {
      sendJson(client, { type: 'pong', t: msg.t });
      break;
    }
  }
}

// ---- HTTP server ----
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (urlPath === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      port: PORT,
      lanUrls: getLanAddresses().map((ip) => `http://${ip}:${PORT}`),
      rooms: rooms.size,
      players: clients.size
    }));
    return;
  }

  let safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, safeRel);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(fullPath).pipe(res);
  });
});

// ---- WebSocket Upgrade handler ----
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = makeAcceptKey(key);
  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n'
  ];
  socket.write(headers.join('\r\n'));

  const client = {
    id: genId(8),
    socket,
    name: 'Гонщик',
    appearance: null,
    roomCode: null,
    ready: false,
    slot: 0,
    closed: false
  };
  clients.set(client.id, client);

  let rxBuf = Buffer.alloc(0);

  const cleanup = () => {
    if (client.closed) return;
    client.closed = true;
    clients.delete(client.id);
    removeClientFromRoom(client);
  };

  socket.on('data', (chunk) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    const parsed = parseWsFrames(rxBuf);
    rxBuf = parsed.rest;
    if (parsed.error) {
      socket.destroy();
      cleanup();
      return;
    }
    for (const frame of parsed.frames) {
      if (frame.opcode === 0x8) {
        // Close
        try { socket.end(encodeWsFrame(Buffer.alloc(0), 0x8)); } catch (_) {}
        cleanup();
        return;
      } else if (frame.opcode === 0x9) {
        // Ping -> Pong
        try { socket.write(encodeWsFrame(frame.payload, 0xA)); } catch (_) {}
      } else if (frame.opcode === 0x1) {
        try {
          const msg = JSON.parse(frame.payload.toString('utf8'));
          handleMessage(client, msg);
        } catch (_) {
          // Ignore malformed JSON
        }
      }
    }
  });

  socket.on('close', cleanup);
  socket.on('end', cleanup);
  socket.on('error', cleanup);
});

server.listen(PORT, HOST, () => {
  const lans = getLanAddresses();
  console.log('===============================================');
  console.log('  APEX RACE — Сервер и Wi-Fi мультиплеер готов');
  console.log('===============================================');
  console.log(`  На этом ПК:      http://localhost:${PORT}`);
  if (lans.length) {
    for (const ip of lans) {
      console.log(`  По Wi-Fi (LAN):  http://${ip}:${PORT}`);
    }
  } else {
    console.log('  Wi-Fi IP не обнаружен (подключитесь к сети)');
  }
  console.log('===============================================');
});
