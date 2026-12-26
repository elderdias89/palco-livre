// Smoke test da API: node test/smoke.mjs
import { spawn } from 'node:child_process';
import assert from 'node:assert';

// Porta aleatória: porta fixa fazia o teste falar com um servidor velho
// esquecido de outra execução e passar/falhar pelo motivo errado.
const PORT = 3100 + Math.floor(Math.random() * 800);
const base = `http://localhost:${PORT}`;
const errorLogPath = `/tmp/palco-error-log-test-${PORT}.json`;
const server = spawn('node', ['server.js'], {
  env: {
    ...process.env, PORT: String(PORT),
    ERROR_LOG_PATH: errorLogPath, ERROR_LOG_MAX: '3',
    SUGGESTIONS_PATH: `/tmp/palco-suggestions-test-${PORT}.json`,
  },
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

  // busca no servidor: meta leve, resultados filtrados, sugestões
  const meta = await req('/api/meta');
  assert.equal(meta.data.total, catalog.data.songs.length);
  assert.ok(meta.data.styles.length > 1 && meta.data.origins.length >= 1);
  const busca = await req('/api/search?style=Rock&limit=5');
  assert.ok(busca.data.total > 0 && busca.data.songs.length === 5);
  assert.ok(busca.data.songs.every((s) => s.style === 'Rock'));
  const buscaTexto = await req(`/api/search?q=${encodeURIComponent(s1.title.split(' ')[0])}&limit=5`);
  assert.ok(buscaTexto.data.total >= 1);
  const sugestoes = await req('/api/artists?q=a');
  assert.deepEqual(sugestoes.data.artists, [], 'sugestão só com 2+ letras');
  console.log('ok meta + busca no servidor + sugestões');
  // sugerir inclusão: registra agregado, lê de volta, limpa só revisão
  const sug1 = await post('/api/suggest-song', { title: 'Música Teste Sugestão', artist: 'Banda Teste', name: 'Elder' });
  assert.equal(sug1.status, 201);
  const sug2 = await post('/api/suggest-song', { title: 'musica teste sugestao', artist: 'banda teste' });
  assert.equal(sug2.data.suggestion.count, 2, 'sugestão repetida agrega no contador');
  const sugLista = await req('/api/suggestions');
  assert.ok(sugLista.data.suggestions.some((x) => x.key === sug1.data.suggestion.key),
    'sugestão aparece na leitura da revisão');
  const sugSemTitulo = await post('/api/suggest-song', { title: '  ' });
  assert.equal(sugSemTitulo.status, 400);
  const sugLimpaSemChave = await post('/api/suggestions/clear', { keys: [sug1.data.suggestion.key] });
  assert.equal(sugLimpaSemChave.status, 403, 'limpeza sem chave da revisão é recusada');
  const sugLimpa = await req('/api/suggestions/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-error-log-admin': 'palco-livre-revisao' },
    body: JSON.stringify({ keys: [sug1.data.suggestion.key] }),
  });
  assert.equal(sugLimpa.data.removed, 1);
  console.log('ok sugerir inclusão agregada + limpeza protegida');


  // busca parcial e com erro de digitação (pedido do Elder, 2026-12-20)
  const buscar = async (params) =>
    (await req(`/api/search?${new URLSearchParams({ limit: '10', ...params })}`)).data;
  const parcial = await buscar({ q: 'park' });
  assert.ok(parcial.songs.some((s) => s.artist === 'Linkin Park'),
    '"park" acha Linkin Park');
  for (const errado of ['linkim park', 'lincon park', 'link park']) {
    const r = await buscar({ q: errado });
    assert.ok(r.songs.some((s) => s.artist === 'Linkin Park'),
      `"${errado}" acha Linkin Park`);
  }
  for (const errado of ['megadet', 'megadteh', 'megadeth']) {
    const r = await buscar({ q: errado });
    assert.ok(r.songs.some((s) => s.artist === 'Megadeth'),
      `"${errado}" acha Megadeth`);
  }
  const tituloErrado = await buscar({ q: 'nunb linkin' });
  assert.ok(tituloErrado.songs.some((s) => s.title === 'NUMB' && s.artist === 'Linkin Park'),
    'título com letra trocada acha NUMB');
  const exata = await buscar({ q: 'numb linkin park' });
  assert.equal(exata.songs[0].title, 'NUMB', 'busca exata continua no topo');
  assert.equal(exata.songs[0].artist, 'Linkin Park');
  const artistaErrado = await buscar({ artist: 'linkim park' });
  assert.ok(artistaErrado.total > 0 &&
    artistaErrado.songs.some((s) => s.artist === 'Linkin Park'),
    'filtro de artista tolera erro de digitação');
  const sugestaoErrada = await req('/api/artists?q=linkim');
  assert.ok(sugestaoErrada.data.artists.includes('Linkin Park'),
    'sugestão de artista tolera erro de digitação');
  console.log('ok busca parcial + erro de digitação (título e artista)');

  // rodízio justo: quem cantou menos vai primeiro, um por volta
  const room2 = await post('/api/rooms', {});
  const code2 = room2.data.code;
  const [a1, a2, a3, b1, c1, b2] = catalog.data.songs.slice(10, 16);
  const pedir = (song, singerId, name) =>
    post(`/api/rooms/${code2}/queue`, { videoId: song.videoId, singerId, name });
  let st2 = await pedir(a1, 'cel-a', 'Ana'); // toca direto
  assert.equal(st2.data.current.videoId, a1.videoId);
  await pedir(a2, 'cel-a', 'Ana');
  await pedir(a3, 'cel-a', 'Ana');
  await pedir(b1, 'cel-b', 'Beto');
  st2 = await pedir(c1, 'cel-c', 'Cida');
  assert.deepEqual(st2.data.queue.map((i) => i.videoId),
    [b1.videoId, c1.videoId, a2.videoId, a3.videoId],
    'quem ainda não cantou passa na frente da 2ª/3ª da Ana');
  st2 = await post(`/api/rooms/${code2}/control`, { action: 'next' });
  assert.equal(st2.data.current.videoId, b1.videoId);
  st2 = await pedir(b2, 'cel-b', 'Beto');
  assert.deepEqual(st2.data.queue.map((i) => i.videoId),
    [c1.videoId, a2.videoId, b2.videoId, a3.videoId],
    'segunda volta intercala Ana e Beto depois da Cida');
  const a2Item = st2.data.queue.find((i) => i.videoId === a2.videoId).itemId;
  st2 = await req(`/api/rooms/${code2}/queue/${a2Item}`, { method: 'DELETE' });
  assert.deepEqual(st2.data.queue.map((i) => i.videoId),
    [c1.videoId, a3.videoId, b2.videoId],
    'remover devolve a vaga: a próxima da Ana sobe de volta');
  console.log('ok rodízio justo na fila');

  // posição, espera estimada e "meu pedido" para quem pergunta
  const meuEstado = await req(`/api/rooms/${code2}/state?me=cel-a`);
  assert.equal(meuEstado.data.current.mine, false);
  const meuPedido = meuEstado.data.queue.find((i) => i.videoId === a3.videoId);
  assert.equal(meuPedido.mine, true);
  assert.equal(meuPedido.position, 2);
  assert.ok(meuPedido.waitSec > 0, 'espera estimada presente');
  const prog = await post(`/api/rooms/${code2}/progress`, {
    itemId: meuEstado.data.current.itemId, remainingSec: 30, durationSec: 200,
  });
  assert.equal(prog.status, 200);
  const depoisProg = await req(`/api/rooms/${code2}/state?me=cel-c`);
  assert.ok(depoisProg.data.queue[0].waitSec <= 31,
    'espera usa o restante real informado pela TV');
  console.log('ok posição + espera estimada + progresso da TV');

  const missing = await req('/api/rooms/0000/state');
  assert.equal(missing.status, 404);
  console.log('ok sala inexistente = 404');

  // presença entra na lista e mexe na versão uma vez só
  st = await post(`/api/rooms/${code}/presence`, { id: 'cel-1', name: 'Elder' });
  assert.equal(st.data.members.length, 1);
  const v1 = st.data.version;
  st = await post(`/api/rooms/${code}/presence`, { id: 'cel-1', name: 'Elder' });
  assert.equal(st.data.version, v1, 'presença repetida não muda a versão');
  console.log('ok presença + versão estável');

  // ação desconhecida e música fora do catálogo
  assert.equal((await post(`/api/rooms/${code}/control`, { action: 'explodir' })).status, 400);
  assert.equal((await post(`/api/rooms/${code}/queue`, { videoId: 'nao-existe', name: '' })).status, 400);
  console.log('ok validações de entrada');

  // estático: página abre, traversal não vaza arquivo, header de segurança presente
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  const traversal = await fetch(`${base}/../server.js`);
  assert.ok(!(await traversal.text()).includes('createServer'), 'não vaza o server.js');
  console.log('ok estático + segurança básica');

  // log de erros de reprodução: registra, agrega, teto e limpeza
  const rep1 = await post('/api/report-error',
    { videoId: 'TESTE-LOG-ERRO', code: 150, source: 'player', skipped: true, title: 'Teste', artist: 'Teste' });
  assert.equal(rep1.status, 201);
  assert.equal(rep1.data.count, 1);
  const rep2 = await post('/api/report-error',
    { videoId: 'TESTE-LOG-ERRO', code: 101, source: 'player', skipped: true });
  assert.equal(rep2.data.count, 2, 'mesmo vídeo agrega no mesmo registro');
  assert.equal((await post('/api/report-error', { videoId: '!!', code: 150 })).status, 400);
  let log = await req('/api/error-log');
  const entrada = log.data.errors.find((e) => e.videoId === 'TESTE-LOG-ERRO');
  assert.ok(entrada, 'error-log retorna o registro');
  assert.equal(entrada.count, 2);
  assert.equal(entrada.skippedCount, 2);
  assert.equal(entrada.lastCode, '101');
  assert.equal(entrada.inCatalog, false);
  // teto de registros (ERROR_LOG_MAX=3 neste teste): mais antigos saem
  for (const id of ['TESTE-LOG-AAAA', 'TESTE-LOG-BBBB', 'TESTE-LOG-CCCC']) {
    await post('/api/report-error', { videoId: id, code: 100, source: 'player' });
  }
  log = await req('/api/error-log');
  assert.ok(log.data.total <= 3, `teto respeitado (total=${log.data.total})`);
  // limpeza só com o header da revisão
  assert.equal((await post('/api/error-log/clear', { all: true })).status, 403);
  const limpeza = await req('/api/error-log/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-error-log-admin': 'palco-livre-revisao' },
    body: JSON.stringify({ all: true }),
  });
  assert.equal(limpeza.status, 200);
  assert.equal(limpeza.data.total, 0);
  log = await req('/api/error-log');
  assert.equal(log.data.total, 0, 'log zerado após limpeza');
  console.log('ok log de erros: agrega + teto + limpeza protegida');

  console.log('\nSmoke test passou.');
} finally {
  server.kill();
}
