// Smoke test da API: node test/smoke.mjs
import { spawn } from 'node:child_process';
import assert from 'node:assert';

const PORT = 3199;
const base = `http://localhost:${PORT}`;
const server = spawn('node', ['server.js'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'pipe',
});

async function req(path, options = {}) {
  const res = await fetch(base + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const post = (path, body) => req(path, { method: 'POST', body: JSON.stringify(body) });

try {
  // espera subir
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${base}/healthz`);
      if (r.ok) break;
    } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  const catalog = await req('/api/catalog');
  assert.equal(catalog.status, 200);
  assert.ok(catalog.data.songs.length >= 18, 'catálogo-semente presente');
  const [s1, s2, s3] = catalog.data.songs;
  console.log(`ok catálogo com ${catalog.data.songs.length} músicas`);

  const room = await post('/api/rooms', {});
  assert.equal(room.status, 201);
  const code = room.data.code;
  assert.match(code, /^\d{4}$/);
  console.log(`ok sala criada: ${code}`);

  // primeira música toca direto; as outras entram na fila
  let st = await post(`/api/rooms/${code}/queue`, { videoId: s1.videoId, name: 'Elder' });
  assert.equal(st.data.current.videoId, s1.videoId);
  assert.equal(st.data.playing, true);
  st = await post(`/api/rooms/${code}/queue`, { videoId: s2.videoId, name: 'Gui' });
  st = await post(`/api/rooms/${code}/queue`, { videoId: s3.videoId, name: '' });
  assert.equal(st.data.queue.length, 2);
  console.log('ok fila: 1 tocando + 2 aguardando');

  // duplicata é recusada
  const dup = await post(`/api/rooms/${code}/queue`, { videoId: s2.videoId, name: 'Outro' });
  assert.equal(dup.status, 409);
  console.log('ok duplicata recusada (409)');

  // pause / play / restart
  st = await post(`/api/rooms/${code}/control`, { action: 'pause' });
  assert.equal(st.data.playing, false);
  st = await post(`/api/rooms/${code}/control`, { action: 'restart' });
  assert.equal(st.data.playing, true);
  assert.equal(st.data.restartToken, 1);
  console.log('ok pause/play/restart');

  // ended com itemId errado não pula; com o certo avança
  const currentItem = st.data.current.itemId;
  st = await post(`/api/rooms/${code}/control`, { action: 'ended', itemId: 'errado' });
  assert.equal(st.data.current.itemId, currentItem);
  st = await post(`/api/rooms/${code}/control`, { action: 'ended', itemId: currentItem });
  assert.equal(st.data.current.videoId, s2.videoId);
  console.log('ok fim da música avança uma vez só');

  // remover da fila e próxima até esvaziar
  const queuedId = st.data.queue[0].itemId;
  st = await req(`/api/rooms/${code}/queue/${queuedId}`, { method: 'DELETE' });
  assert.equal(st.data.queue.length, 0);
  st = await post(`/api/rooms/${code}/control`, { action: 'next' });
  assert.equal(st.data.current, null);
  assert.equal(st.data.playing, false);
  console.log('ok remover da fila e esvaziar');

  const missing = await req('/api/rooms/0000/state');
  assert.equal(missing.status, 404);
  console.log('ok sala inexistente = 404');

  console.log('\nSmoke test passou.');
} finally {
  server.kill();
}
