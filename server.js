'use strict';
/*
 * Palco Livre — protótipo de karaokê colaborativo (TV + celulares).
 * Sem dependências: só o Node. Estado das salas em memória (protótipo).
 *
 * Rotas:
 *   GET  /healthz
 *   GET  /api/catalog
 *   POST /api/rooms                              -> cria sala { code }
 *   GET  /api/rooms/:code/state                  -> estado (tocando, fila, play/pause)
 *   POST /api/rooms/:code/queue {videoId, name}  -> pede música
 *   DELETE /api/rooms/:code/queue/:itemId        -> remove da fila
 *   POST /api/rooms/:code/control {action}       -> play | pause | restart | next | ended
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const https = require('https');

// Alguns canais (KaraFun, Sing King) desativam a reprodução em outros
// sites. Antes de aceitar o pedido, confirma pelo oEmbed do YouTube:
// 401/403 = incorporação bloqueada. Falha de rede não bloqueia (fail-open).
const embedCache = new Map();
function embeddable(videoId) {
  if (embedCache.has(videoId)) return Promise.resolve(embedCache.get(videoId));
  return new Promise((resolve) => {
    const url = 'https://www.youtube.com/oembed?format=json&url=' +
      encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
    const req = https.get(url, { timeout: 4000 }, (r) => {
      r.resume();
      const ok = r.statusCode !== 401 && r.statusCode !== 403;
      embedCache.set(videoId, ok);
      resolve(ok);
    });
    req.on('timeout', () => { req.destroy(); resolve(true); });
    req.on('error', () => resolve(true));
  });
}

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
// Catálogo dividido em partes (data/catalog-N.json) para caber no GitHub.
const catalog = { songs: [] };
for (const file of fs.readdirSync(path.join(__dirname, 'data')).sort()) {
  if (/^catalog-\d+\.json$/.test(file)) {
    catalog.songs.push(
      ...JSON.parse(fs.readFileSync(path.join(__dirname, 'data', file), 'utf8')).songs
    );
  }
}
if (!catalog.songs.length) {
  catalog.songs = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'data', 'catalog.json'), 'utf8')
  ).songs;
}
const songsById = new Map(catalog.songs.map((s) => [s.videoId, s]));
// Catálogo é grande (dezenas de milhares de músicas): serve comprimido.
const catalogJson = Buffer.from(JSON.stringify(catalog));
const catalogGzip = zlib.gzipSync(catalogJson);

const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const rooms = new Map();

function newCode() {
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (rooms.has(code));
  return code;
}

function createRoom() {
  const code = newCode();
  const room = {
    code,
    current: null, // { itemId, videoId, name }
    queue: [], // [{ itemId, videoId, name }]
    members: new Map(), // id -> { name, lastSeen } presença dos celulares
    playing: false,
    restartToken: 0,
    version: 0,
    updatedAt: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

function touch(room) {
  room.version += 1;
  room.updatedAt = Date.now();
}

function publicState(room) {
  const enrich = (item) =>
    item ? { ...item, song: songsById.get(item.videoId) || null } : null;
  return {
    code: room.code,
    current: enrich(room.current),
    queue: room.queue.map(enrich),
    playing: room.playing,
    members: [...room.members.values()]
      .filter((m) => Date.now() - m.lastSeen < 20000)
      .map((m) => ({ name: m.name })),
    restartToken: room.restartToken,
    version: room.version,
  };
}

function advance(room) {
  room.current = room.queue.shift() || null;
  room.playing = Boolean(room.current);
  touch(room);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 64 * 1024) reject(new Error('body too large'));
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      // SPA fallback: qualquer rota desconhecida abre o app.
      return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
        if (e2) {
          res.writeHead(404);
          return res.end('Not found');
        }
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(html);
      });
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  if (req.method === 'GET' && url.pathname === '/api/catalog') {
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
    });
    return res.end(gzip ? catalogGzip : catalogJson);
  }

  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    const room = createRoom();
    return sendJson(res, 201, publicState(room));
  }

  if (parts[1] === 'rooms' && parts[2]) {
    const room = rooms.get(parts[2]);
    if (!room) return sendJson(res, 404, { error: 'Sala não encontrada. Confira o código.' });

    if (req.method === 'GET' && parts[3] === 'state') {
      return sendJson(res, 200, publicState(room));
    }

    if (req.method === 'POST' && parts[3] === 'presence') {
      const body = await readBody(req);
      const id = String(body.id || '').slice(0, 64);
      if (!id) return sendJson(res, 400, { error: 'Presença sem identificação.' });
      room.members.set(id, {
        name: String(body.name || '').trim().slice(0, 30) || 'Convidado',
        lastSeen: Date.now(),
      });
      room.updatedAt = Date.now();
      return sendJson(res, 200, publicState(room));
    }

    if (req.method === 'POST' && parts[3] === 'queue' && !parts[4]) {
      const body = await readBody(req);
      const song = songsById.get(body.videoId);
      if (!song) return sendJson(res, 400, { error: 'Música fora do catálogo.' });
      const name = String(body.name || '').trim().slice(0, 30);
      const already =
        (room.current && room.current.videoId === song.videoId) ||
        room.queue.some((i) => i.videoId === song.videoId);
      if (already) {
        return sendJson(res, 409, { error: 'Essa música já está tocando ou na fila.' });
      }
      if (!(await embeddable(song.videoId))) {
        return sendJson(res, 422, { error: 'O dono deste vídeo desativou a reprodução em outros sites. Escolhe outra versão da música.' });
      }
      const item = { itemId: crypto.randomUUID(), videoId: song.videoId, name };
      if (!room.current) {
        room.current = item;
        room.playing = true;
      } else {
        room.queue.push(item);
      }
      touch(room);
      return sendJson(res, 201, publicState(room));
    }

    if (req.method === 'DELETE' && parts[3] === 'queue' && parts[4]) {
      const before = room.queue.length;
      room.queue = room.queue.filter((i) => i.itemId !== parts[4]);
      if (room.queue.length === before) {
        return sendJson(res, 404, { error: 'Item não está mais na fila.' });
      }
      touch(room);
      return sendJson(res, 200, publicState(room));
    }

    if (req.method === 'POST' && parts[3] === 'control') {
      const body = await readBody(req);
      switch (body.action) {
        case 'play':
          if (room.current) room.playing = true;
          break;
        case 'pause':
          room.playing = false;
          break;
        case 'restart':
          if (room.current) {
            room.restartToken += 1;
            room.playing = true;
          }
          break;
        case 'next':
          advance(room);
          return sendJson(res, 200, publicState(room));
        case 'ended':
          // Só avança se o fim é da música que a TV diz que terminou
          // (evita pular duas vezes se dois aparelhos avisarem).
          if (room.current && body.itemId === room.current.itemId) advance(room);
          return sendJson(res, 200, publicState(room));
        default:
          return sendJson(res, 400, { error: 'Ação desconhecida.' });
      }
      touch(room);
      return sendJson(res, 200, publicState(room));
    }
  }

  return sendJson(res, 404, { error: 'Rota não encontrada.' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ok');
    }
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    return sendJson(res, 400, { error: err.message || 'Erro inesperado.' });
  }
});

// Limpeza de salas velhas (protótipo: estado só em memória).
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.updatedAt > ROOM_TTL_MS) rooms.delete(code);
  }
}, 30 * 60 * 1000).unref();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Palco Livre no ar em http://localhost:${PORT}`);
  });
}

module.exports = { server };
