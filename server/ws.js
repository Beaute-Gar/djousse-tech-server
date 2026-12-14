'use strict';
/*
 * Serveur WebSocket minimal (RFC 6455) sans dépendance externe.
 * Authentification : ?token=… ou en-tête Authorization: Bearer …
 * Diffusion strictement limitée à l'emplacement (slot) authentifié.
 */
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME = 64 * 1024;

function encodeFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''), 'utf8');
  let header;
  if (data.length < 126) {
    header = Buffer.alloc(2);
    header[1] = data.length;
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  header[0] = 0x80 | opcode;
  return Buffer.concat([header, data]);
}

function decodeFrames(state) {
  const frames = [];
  while (state.buffer.length >= 2) {
    const buffer = state.buffer;
    const first = buffer[0];
    const second = buffer[1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) === 0x80;
    let length = second & 0x7f;
    let offset = 2;

    if (length === 126) {
      if (buffer.length < 4) break;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) break;
      const big = buffer.readBigUInt64BE(2);
      if (big > BigInt(MAX_FRAME)) {
        state.error = 'frame-too-large';
        break;
      }
      length = Number(big);
      offset = 10;
    }

    if (length > MAX_FRAME) {
      state.error = 'frame-too-large';
      break;
    }

    let mask = null;
    if (masked) {
      if (buffer.length < offset + 4) break;
      mask = buffer.subarray(offset, offset + 4);
      offset += 4;
    }

    if (buffer.length < offset + length) break;

    const payload = Buffer.from(buffer.subarray(offset, offset + length));
    if (mask) {
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    }
    state.buffer = buffer.subarray(offset + length);
    frames.push({ opcode, payload });
  }
  return frames;
}

class WebSocketHub {
  constructor({ logger, resolveSlot }) {
    this.logger = logger;
    this.resolveSlot = resolveSlot;
    this.clients = new Set();
    this.timer = setInterval(() => this.heartbeat(), 30000);
    this.timer.unref();
  }

  attach(server) {
    server.on('upgrade', (req, socket) => {
      try {
        this.upgrade(req, socket);
      } catch (error) {
        this.logger.warn('ws.upgrade_error', { message: error.message });
        try { socket.destroy(); } catch { /* ignore */ }
      }
    });
  }

  upgrade(req, socket) {
    if (!req.url || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    const headerToken = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const token = url.searchParams.get('token') || headerToken;
    const slot = token ? this.resolveSlot(token) : null;
    if (!slot) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const client = {
      socket,
      slotId: slot.id,
      buffer: Buffer.alloc(0),
      alive: true,
      connectedAt: Date.now()
    };
    this.clients.add(client);

    socket.on('data', (chunk) => this.onData(client, chunk));
    socket.on('close', () => this.clients.delete(client));
    socket.on('error', () => this.clients.delete(client));

    this.send(client, {
      type: 'hello',
      data: { slotId: slot.id, serverTime: new Date().toISOString() }
    });
  }

  onData(client, chunk) {
    client.buffer = Buffer.concat([client.buffer, chunk]);
    const state = { buffer: client.buffer, error: null };
    const frames = decodeFrames(state);
    client.buffer = state.buffer;
    if (state.error) {
      this.close(client, 1009, 'trame trop grande');
      return;
    }
    for (const frame of frames) {
      if (frame.opcode === 0x8) {
        this.close(client, 1000, 'fermeture');
        return;
      }
      if (frame.opcode === 0x9) {
        this.sendRaw(client, encodeFrame(0xa, frame.payload));
        continue;
      }
      if (frame.opcode === 0xa) {
        client.alive = true;
        continue;
      }
      if (frame.opcode !== 0x1) continue;
      try {
        const message = JSON.parse(frame.payload.toString('utf8'));
        if (message && message.type === 'ping') {
          this.send(client, { type: 'pong', data: { t: Date.now() } });
        }
      } catch {
        /* trame ignorée */
      }
    }
  }

  send(client, payload) {
    this.sendRaw(client, encodeFrame(0x1, JSON.stringify(payload)));
  }

  sendRaw(client, frame) {
    if (!client || !client.socket || client.socket.destroyed) return;
    try {
      client.socket.write(frame);
    } catch {
      this.clients.delete(client);
    }
  }

  broadcast(slotId, payload) {
    const frame = encodeFrame(0x1, JSON.stringify(payload));
    for (const client of this.clients) {
      if (client.slotId === slotId) this.sendRaw(client, frame);
    }
  }

  heartbeat() {
    for (const client of this.clients) {
      if (!client.alive) {
        this.close(client, 1001, 'inactif');
        continue;
      }
      client.alive = false;
      this.sendRaw(client, encodeFrame(0x9, Buffer.from('hb')));
    }
  }

  close(client, code, reason) {
    this.clients.delete(client);
    const payload = Buffer.alloc(2 + Buffer.byteLength(reason || ''));
    payload.writeUInt16BE(code || 1000, 0);
    if (reason) payload.write(reason, 2, 'utf8');
    this.sendRaw(client, encodeFrame(0x8, payload));
    try { client.socket.end(); } catch { /* ignore */ }
  }

  count(slotId) {
    let total = 0;
    for (const client of this.clients) {
      if (!slotId || client.slotId === slotId) total++;
    }
    return total;
  }

  shutdown() {
    clearInterval(this.timer);
    for (const client of [...this.clients]) this.close(client, 1001, 'serveur arrêté');
  }
}

module.exports = { WebSocketHub };
