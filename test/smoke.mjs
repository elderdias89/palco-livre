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
    SUGGESTIONS_PATH: `/tmp/palco-suggestions-test-${PORT}.json`, PALCO_VOTE_MS: '400',
    ROOMS_STATE_PATH: `/tmp/palco-rooms-test-${PORT}.json`,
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
const reqAdmin = (path) => req(path, {
  headers: { 'Content-Type': 'application/json', 'x-error-log-admin': 'palco-livre-revisao' },
});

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
  st = await post(`/api/rooms/${code}/queue`, { videoId: s3.videoId, name: '', singerId: 'cel-dono' });
  assert.equal(st.data.queue.length, 2);
  console.log('ok fila: 1 tocando + 2 aguardando');

  // duplicata é recusada
  const dup = await post(`/api/rooms/${code}/queue`, { videoId: s2.videoId, name: 'Outro' });
  assert.equal(dup.status, 409);
  console.log('ok duplicata recusada (409)');

  // pause / play / restart: participante pelo celular; source:'tv'
  // não pausa (TV não tem botão de reprodução)
  assert.equal((await post(`/api/rooms/${code}/control`,
    { action: 'pause', source: 'tv' })).status, 403, 'tv não pausa');
  st = await post(`/api/rooms/${code}/control`, { action: 'pause', singerId: 'cel-dono' });
  assert.equal(st.data.playing, false);
  st = await post(`/api/rooms/${code}/control`, { action: 'restart', singerId: 'cel-dono' });
  assert.equal(st.data.playing, true);
  assert.equal(st.data.restartToken, 1);
  console.log('ok pause/play/restart');

  // ended com itemId errado não pula; com o certo avança
  const currentItem = st.data.current.itemId;
  st = await post(`/api/rooms/${code}/control`, { action: 'ended', itemId: 'errado', source: 'tv' });
  assert.equal(st.data.current.itemId, currentItem);
  st = await post(`/api/rooms/${code}/control`, { action: 'ended', itemId: currentItem, source: 'tv' });
  // Há plateia na festa (cel-dono pediu a 3ª): abre votação antes de avançar.
  assert.ok(st.data.voting, 'fim natural com plateia abre votação');
  st = await post(`/api/rooms/${code}/vote`, { id: 'cel-dono', stars: 5 });
  assert.equal(st.data.current.videoId, s2.videoId);
  console.log('ok fim da música avança uma vez só');

  // remover da fila e próxima até esvaziar
  const queuedId = st.data.queue[0].itemId;
  st = await req(`/api/rooms/${code}/queue/${queuedId}?me=cel-dono`, { method: 'DELETE' });
  assert.equal(st.data.queue.length, 0);
  st = await post(`/api/rooms/${code}/control`, { action: 'next', source: 'tv' });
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
  // otimizações: busca repetida idêntica (cache), gzip e ETag/304
  const buscaRep = await req('/api/search?style=Rock&limit=5');
  assert.deepEqual(buscaRep.data, busca.data, 'busca repetida devolve o mesmo resultado');
  const pagina = await fetch(`${base}/`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(pagina.headers.get('content-encoding'), 'gzip', 'página inicial comprimida');
  const etag = pagina.headers.get('etag');
  assert.ok(etag, 'página inicial tem ETag');
  await pagina.arrayBuffer();
  const revalidada = await fetch(`${base}/`, { headers: { 'if-none-match': etag } });
  assert.equal(revalidada.status, 304, 'revalidação devolve 304 sem corpo');
  console.log('ok cache de busca + gzip + ETag/304');
  // sugerir inclusão: registra agregado, lê de volta, limpa só revisão
  const sug1 = await post('/api/suggest-song', { title: 'Música Teste Sugestão', artist: 'Banda Teste', name: 'Elder' });
  assert.equal(sug1.status, 201);
  const sug2 = await post('/api/suggest-song', { title: 'musica teste sugestao', artist: 'banda teste' });
  assert.equal(sug2.data.suggestion.count, 2, 'sugestão repetida agrega no contador');
  assert.equal((await req('/api/suggestions')).status, 403,
    'leitura de sugestões sem header da revisão é recusada');
  const sugLista = await reqAdmin('/api/suggestions');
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
  // Busca gigante é truncada (80 chars/6 termos): não trava o servidor.
  const tBusca = Date.now();
  const buscaGigante = await buscar({ q: 'linkin '.repeat(200) });
  assert.ok(buscaGigante.songs.some((s) => s.artist === 'Linkin Park'),
    'busca com 200 termos repetidos responde truncada');
  assert.ok(Date.now() - tBusca < 2000, 'busca gigante não trava o processo');
  console.log('ok busca truncada contra termo gigante');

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
  st2 = await post(`/api/rooms/${code2}/control`, { action: 'next', source: 'tv' });
  assert.equal(st2.data.current.videoId, b1.videoId);
  st2 = await pedir(b2, 'cel-b', 'Beto');
  assert.deepEqual(st2.data.queue.map((i) => i.videoId),
    [c1.videoId, a2.videoId, b2.videoId, a3.videoId],
    'segunda volta intercala Ana e Beto depois da Cida');
  const a2Item = st2.data.queue.find((i) => i.videoId === a2.videoId).itemId;
  st2 = await req(`/api/rooms/${code2}/queue/${a2Item}?me=cel-a`, { method: 'DELETE' });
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
  // Informe repetido na hora (fora do ritmo da TV) é ignorado.
  await post(`/api/rooms/${code2}/progress`, {
    itemId: meuEstado.data.current.itemId, remainingSec: 999, durationSec: 200,
  });
  const depoisProg2 = await req(`/api/rooms/${code2}/state?me=cel-c`);
  assert.ok(depoisProg2.data.queue[0].waitSec <= 31,
    'progresso fora do ritmo não contamina a espera');
  console.log('ok posição + espera estimada + progresso da TV');

  const missing = await req('/api/rooms/0000/state');
  assert.equal(missing.status, 404);
  console.log('ok sala inexistente = 404');

  // presença entra na lista e mexe na versão uma vez só
  st = await post(`/api/rooms/${code}/presence`, { id: 'cel-1', name: 'Elder' });
  assert.ok(st.data.members.length >= 1); // cel-dono já entrou ao pedir música
  const v1 = st.data.version;
  st = await post(`/api/rooms/${code}/presence`, { id: 'cel-1', name: 'Elder' });
  assert.equal(st.data.version, v1, 'presença repetida não muda a versão');
  console.log('ok presença + versão estável');

  // ação desconhecida e música fora do catálogo
  assert.equal((await post(`/api/rooms/${code}/control`, { action: 'explodir', source: 'tv' })).status, 400);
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
  assert.equal((await req('/api/error-log')).status, 403,
    'leitura do log sem header da revisão é recusada');
  let log = await reqAdmin('/api/error-log');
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
  log = await reqAdmin('/api/error-log');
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
  log = await reqAdmin('/api/error-log');
  assert.equal(log.data.total, 0, 'log zerado após limpeza');
  console.log('ok log de erros: agrega + teto + limpeza protegida');


  // ===== pacote 2026-12-29: papéis, config, reações, votação =====
  const room3 = await post('/api/rooms', {});
  const code3 = room3.data.code;
  // primeiro celular que entra vira criador (com nome)
  let st3 = await post(`/api/rooms/${code3}/presence`, { id: 'dono', name: 'Elder' });
  assert.equal(st3.data.isCreator, true);
  assert.equal(st3.data.isController, true);
  assert.equal(st3.data.creatorName, 'Elder');
  st3 = await post(`/api/rooms/${code3}/presence`, { id: 'gui', name: 'Gui' });
  assert.equal(st3.data.isCreator, false);
  assert.equal(st3.data.isController, false);
  assert.equal(st3.data.members.find((m) => m.name === 'Elder').isCreator, true);
  const [k1, k2, k3, k4] = catalog.data.songs.slice(20, 24);
  st3 = await post(`/api/rooms/${code3}/queue`, { videoId: k1.videoId, singerId: 'dono', name: 'Elder' });
  assert.equal(st3.data.current.name, 'Elder', 'nome do criador na fila/TV');
  await post(`/api/rooms/${code3}/queue`, { videoId: k2.videoId, singerId: 'gui', name: 'Gui' });
  // controles de reprodução p/ todos os participantes (Elder,
  // 2026-12-29); configurações continuam só do criador
  st3 = await post(`/api/rooms/${code3}/control`, { action: 'pause', singerId: 'gui' });
  assert.equal(st3.status, 200, 'convidado pausa pelo celular');
  assert.equal(st3.data.playing, false);
  st3 = await post(`/api/rooms/${code3}/control`, { action: 'play', singerId: 'gui' });
  assert.equal(st3.data.playing, true, 'convidado continua pelo celular');
  assert.equal((await post(`/api/rooms/${code3}/control`,
    { action: 'pause', singerId: 'estranho' })).status, 403, 'quem não está na sala não controla');
  assert.equal((await post(`/api/rooms/${code3}/settings`,
    { singerId: 'gui', queueMode: 'order' })).status, 403, 'convidado sem configuração');
  st3 = await post(`/api/rooms/${code3}/control`, { action: 'pause', singerId: 'dono' });
  assert.equal(st3.data.playing, false, 'criador pausa pelo celular');
  st3 = await post(`/api/rooms/${code3}/control`, { action: 'play', singerId: 'dono' });
  assert.equal(st3.data.playing, true);
  // configurações do criador: fila ordem x inteligente
  await post(`/api/rooms/${code3}/queue`, { videoId: k3.videoId, singerId: 'dono', name: 'Elder' });
  st3 = await req(`/api/rooms/${code3}/state?me=dono`);
  assert.deepEqual(st3.data.queue.map((i) => i.videoId), [k2.videoId, k3.videoId],
    'inteligente: Gui (não cantou) antes da 2ª do Elder');
  st3 = await post(`/api/rooms/${code3}/settings`, { singerId: 'dono', queueMode: 'order' });
  assert.equal(st3.data.settings.queueMode, 'order');
  st3 = await post(`/api/rooms/${code3}/queue`, { videoId: k4.videoId, singerId: 'dono', name: 'Elder' });
  assert.deepEqual(st3.data.queue.map((i) => i.videoId), [k2.videoId, k3.videoId, k4.videoId],
    'ordem colocada: ordem de chegada');
  await post(`/api/rooms/${code3}/settings`, { singerId: 'dono', queueMode: 'smart' });
  console.log('ok papéis: controles p/ todos, configurações só do criador; fila inteligente x ordem');

  // reações: whitelist + sem trava prática + desligar nas configurações
  const rea = await post(`/api/rooms/${code3}/reactions`, { id: 'gui', emoji: '👏' });
  assert.equal(rea.status, 201);
  assert.equal((await post(`/api/rooms/${code3}/reactions`,
    { id: 'estranho', emoji: '👏' })).status, 403, 'reação de fora da sala é recusada');
  assert.equal((await post(`/api/rooms/${code3}/reactions`, { id: 'gui', emoji: '💩' })).status, 400);
  // Sem trava (pedido do Elder, 2026-12-29): aperto logo em seguida,
  // sem intervalo mínimo, é aceito — nada de 429/"calma com os emojis".
  assert.equal((await post(`/api/rooms/${code3}/reactions`, { id: 'gui', emoji: '❤️' })).status, 201,
    'sem trava prática entre apertos');
  st3 = await req(`/api/rooms/${code3}/state`);
  assert.ok(st3.data.reactions.some((r) => r.emoji === '👏'), 'reação no estado p/ TV');
  // sequência apertada = sequência entregue à TV (mapeamento + ordem),
  // sem esperar entre apertos
  const seqAntes = st3.data.reactionSeq;
  for (const emoji of ['❤️', '👏', '🙉', '😄']) {
    assert.equal((await post(`/api/rooms/${code3}/reactions`, { id: 'gui', emoji })).status, 201);
  }
  const novas = await req(`/api/rooms/${code3}/reactions?since=${seqAntes}`);
  assert.deepEqual(novas.data.reactions.map((r) => r.emoji), ['❤️', '👏', '🙉', '😄'],
    'TV recebe exatamente os ícones apertados, na ordem');
  // conjunto expandido de 12 (2026-12-29): novas aceitas e na ordem, top incluso
  const seqNovas = novas.data.reactionSeq;
  for (const emoji of ['🔥', '⭐', '🎵', '🎤', '🎉', '💯', '😎', '👍']) {
    assert.equal((await post(`/api/rooms/${code3}/reactions`, { id: 'gui', emoji })).status, 201,
      `reação nova aceita: ${emoji}`);
  }
  const novas2 = await req(`/api/rooms/${code3}/reactions?since=${seqNovas}`);
  assert.deepEqual(novas2.data.reactions.map((r) => r.emoji),
    ['🔥', '⭐', '🎵', '🎤', '🎉', '💯', '😎', '👍'],
    'TV recebe as 8 novas na ordem apertada');
  // Um monte de emojis de uma vez (Elder, 2026-12-29): 60 apertos
  // seguidos da mesma pessoa, sem espera, todos aceitos e entregues.
  const seqMonte = (await req(`/api/rooms/${code3}/reactions?since=0`)).data.reactionSeq;
  for (let i = 0; i < 60; i++) {
    const r = await post(`/api/rooms/${code3}/reactions`, { id: 'gui', emoji: '🎉' });
    assert.equal(r.status, 201, `aperto ${i + 1}/60 aceito sem trava`);
    assert.ok(!r.data.dropped, 'nenhum aperto descartado');
  }
  const monte = await req(`/api/rooms/${code3}/reactions?since=${seqMonte}`);
  assert.equal(monte.data.reactions.filter((r) => r.emoji === '🎉').length, 60,
    'os 60 emojis chegam para a TV');
  // Explosão estilo live: mesmo emoji 6x em 4s (sala toda) dispara uma
  // explosão; continuar apertando no respiro não dispara outra.
  const roomBurst = await post('/api/rooms', {});
  const codeBurst = roomBurst.data.code;
  for (let i = 0; i < 6; i++) {
    await post(`/api/rooms/${codeBurst}/presence`, { id: `p${i}`, name: `P${i}` });
  }
  let burstResp = null;
  for (let i = 0; i < 5; i++) {
    burstResp = await post(`/api/rooms/${codeBurst}/reactions`, { id: `p${i}`, emoji: '🔥' });
    assert.equal(burstResp.data.burst, null, 'abaixo do limiar não explode');
  }
  burstResp = await post(`/api/rooms/${codeBurst}/reactions`, { id: 'p5', emoji: '🔥' });
  assert.equal(burstResp.data.burst?.emoji, '🔥', '6º do mesmo emoji em 4s explode');
  assert.ok(burstResp.data.burst.count >= 6, 'explosão registra a contagem');
  for (let i = 0; i < 6; i++) {
    burstResp = await post(`/api/rooms/${codeBurst}/reactions`, { id: 'p0', emoji: '🔥' });
    assert.equal(burstResp.data.burst, null, 'respiro: não explode sem parar');
  }
  const burstsTv = await req(`/api/rooms/${codeBurst}/reactions?since=0`);
  assert.equal(burstsTv.data.reactionBursts.length, 1, 'TV recebe uma explosão');
  assert.equal(burstsTv.data.reactionBursts[0].emoji, '🔥');
  const stBurst = await req(`/api/rooms/${codeBurst}/state`);
  assert.equal(stBurst.data.reactionBursts.length, 1, 'explosão também no estado');
  console.log('ok sem trava prática (60 apertos) e explosão no limiar com respiro');
  await post(`/api/rooms/${code3}/settings`, { singerId: 'dono', reactions: false });
  assert.equal((await post(`/api/rooms/${code3}/reactions`, { id: 'dono', emoji: '😄' })).status, 403,
    'reações desligadas recusam');
  await post(`/api/rooms/${code3}/settings`, { singerId: 'dono', reactions: true });
  assert.equal(st3.data.settings.ambient, true, 'música ambiente ligada por padrão');
  st3 = await post(`/api/rooms/${code3}/settings`, { singerId: 'dono', ambient: false });
  assert.equal(st3.data.settings.ambient, false, 'criador desliga música ambiente');
  st3 = await post(`/api/rooms/${code3}/settings`, { singerId: 'dono', ambient: true });
  assert.equal(st3.data.settings.ambient, true, 'criador religa música ambiente');
  console.log('ok reações com whitelist, sem trava prática e liga/desliga');

  // votação: fim natural abre, cantor não vota em si, ranking agrega
  const itemK1 = st3.data.current.itemId;
  st3 = await post(`/api/rooms/${code3}/control`,
    { action: 'ended', itemId: itemK1, source: 'tv' });
  assert.ok(st3.data.voting, 'votação abre no fim da música');
  assert.equal(st3.data.voting.name, 'Elder');
  assert.equal(st3.data.current, null, 'próxima espera a votação');
  assert.equal((await post(`/api/rooms/${code3}/vote`, { id: 'dono', stars: 5 })).status, 403,
    'cantor não vota em si');
  st3 = await post(`/api/rooms/${code3}/vote`, { id: 'gui', stars: 5 });
  assert.equal(st3.data.voting, null, 'todos votaram: fecha e avança');
  assert.equal(st3.data.current.videoId, k2.videoId, 'próxima música entra após votar');
  assert.equal(st3.data.lastVoteResult.average, 5);
  assert.deepEqual(st3.data.ranking, [{ name: 'Elder', average: 5, votes: 1 }]);
  console.log('ok votação + ranking da noite');

  // voto só de membro + pause durante a votação é respeitado
  const itemK2 = st3.data.current.itemId;
  st3 = await post(`/api/rooms/${code3}/control`,
    { action: 'ended', itemId: itemK2, source: 'tv' });
  assert.ok(st3.data.voting, 'votação abre de novo');
  assert.equal((await post(`/api/rooms/${code3}/vote`,
    { id: 'estranho-inventado', stars: 1 })).status, 403,
    'id inventado não vota');
  st3 = await req(`/api/rooms/${code3}/state?me=estranho-inventado`);
  assert.equal(st3.data.voting.canVote, false, 'estranho nem vê botão de votar');
  assert.equal(st3.data.voting.eligibleCount, 1, 'estranho não vira elegível');
  st3 = await post(`/api/rooms/${code3}/control`, { action: 'pause', singerId: 'gui' });
  assert.equal(st3.data.paused, true, 'pause na votação registrado');
  st3 = await post(`/api/rooms/${code3}/vote`, { id: 'dono', stars: 4 });
  assert.equal(st3.data.voting, null, 'votação fecha e avança');
  assert.equal(st3.data.current.videoId, k3.videoId, 'próxima entra');
  assert.equal(st3.data.playing, false, 'próxima entra pausada (pause na votação)');
  st3 = await post(`/api/rooms/${code3}/control`, { action: 'play', singerId: 'dono' });
  assert.equal(st3.data.playing, true, 'play retoma normalmente');
  console.log('ok voto só de membro + pause na votação respeitado');

  // passagem de controle: criador sai, outro assume; criador volta, reassume
  st3 = await post(`/api/rooms/${code3}/presence`, { id: 'dono', leave: true });
  st3 = await req(`/api/rooms/${code3}/state?me=gui`);
  assert.equal(st3.data.isController, true, 'controle passa para quem ficou');
  assert.equal((await post(`/api/rooms/${code3}/settings`,
    { singerId: 'gui', ambient: false })).status, 403,
    'substituto não herda as configurações');
  assert.equal((await post(`/api/rooms/${code3}/settings`,
    { singerId: 'dono', ambient: true })).status, 200,
    'criador manda nas configurações mesmo fora da sala');
  st3 = await post(`/api/rooms/${code3}/presence`, { id: 'dono', name: 'Elder' });
  assert.equal(st3.data.isController, true, 'criador que volta reassume o controle');
  st3 = await req(`/api/rooms/${code3}/state?me=gui`);
  assert.equal(st3.data.isController, false);
  console.log('ok passagem e retorno do controle');

  // cantor sozinho: sem votação nem ranking; votação desligada idem
  const room4 = await post('/api/rooms', {});
  const code4 = room4.data.code;
  await post(`/api/rooms/${code4}/presence`, { id: 'solo', name: 'Solo' });
  const [w1, w2] = catalog.data.songs.slice(30, 32);
  let st4 = await post(`/api/rooms/${code4}/queue`, { videoId: w1.videoId, singerId: 'solo', name: 'Solo' });
  await post(`/api/rooms/${code4}/queue`, { videoId: w2.videoId, singerId: 'solo', name: 'Solo' });
  st4 = await post(`/api/rooms/${code4}/control`,
    { action: 'ended', itemId: st4.data.current.itemId, source: 'tv' });
  assert.equal(st4.data.voting, null, 'sozinho não abre votação');
  assert.equal(st4.data.current.videoId, w2.videoId, 'sozinho avança direto');
  assert.deepEqual(st4.data.ranking, [], 'sozinho sem ranking');
  console.log('ok cantor sozinho sem votação/ranking');

  // ===== recuperação de sala após reinício (deploy não derruba a festa) =====
  // Retrato guardado pelo aparelho + posição da música atual.
  await post(`/api/rooms/${code3}/progress`, {
    itemId: (await req(`/api/rooms/${code3}/state?me=dono`)).data.current.itemId,
    remainingSec: 120, durationSec: 200,
  });
  const antes = await req(`/api/rooms/${code3}/state?me=dono`);
  const snap = antes.data.recovery;
  assert.ok(snap?.token && snap.code === code3, 'estado traz retrato com token');
  assert.equal(snap.members, undefined, 'retrato sem lista de ids dos membros');
  assert.equal(snap.controllerId, undefined, 'retrato sem controllerId');
  assert.equal(snap.creatorId, 'dono', 'retrato mantém creatorId');
  assert.equal(snap.creatorName, 'Elder', 'retrato mantém nome do criador');
  assert.equal(antes.data.current.positionSec, 80, 'posição aproximada no estado');
  assert.ok(antes.data.pageVersion, 'estado traz versão da página');
  const semMudanca = await req(`/api/rooms/${code3}/state?me=dono&v=${antes.data.version}`);
  assert.equal(semMudanca.data.recovery, undefined, 'polling sem mudança não carrega retrato');
  // Idempotente na mesma encarnação; token de outra festa = 409.
  const idem = await post(`/api/rooms/${code3}/restore`,
    { snapshot: snap, token: snap.token, me: { id: 'gui', name: 'Gui' } });
  assert.equal(idem.status, 200);
  assert.equal(idem.data.restored, false, 'sala viva não é sobrescrita');
  const outraFesta = await post(`/api/rooms/${code3}/restore`,
    { snapshot: { ...snap, token: 'token-de-outra-festa-123456' },
      token: 'token-de-outra-festa-123456', me: { id: 'gui' } });
  assert.equal(outraFesta.status, 409, 'retrato de outra festa não entra na sala');
  const velha = await post('/api/rooms/9876/restore', {
    snapshot: { ...snap, code: '9876', savedAt: Date.now() - 13 * 60 * 60 * 1000 },
    token: snap.token, me: { id: 'dono' },
  });
  assert.equal(velha.status, 410, 'festa de 13h atrás não ressuscita');

  // Reinício de verdade: servidor novo, disco vazio (deploy), o
  // aparelho restaura a sala com o mesmo código e estado.
  const PORT2 = PORT + 1000;
  const base2 = `http://localhost:${PORT2}`;
  const server2 = spawn('node', ['server.js'], {
    env: {
      ...process.env, PORT: String(PORT2),
      ERROR_LOG_PATH: `/tmp/palco-error-log-test2-${PORT}.json`,
      SUGGESTIONS_PATH: `/tmp/palco-suggestions-test2-${PORT}.json`,
      ROOMS_STATE_PATH: `/tmp/palco-rooms-test2-${PORT}.json`,
      PALCO_VOTE_MS: '400',
    },
    stdio: 'pipe',
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(`${base2}/healthz`)).ok) break; } catch { /* subindo */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const req2 = async (path, options = {}) => {
      const res = await fetch(base2 + path, {
        headers: { 'Content-Type': 'application/json' }, ...options,
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const post2 = (path, body) => req2(path, { method: 'POST', body: JSON.stringify(body) });
    assert.equal((await req2(`/api/rooms/${code3}/state`)).status, 404,
      'após reinício a sala sumiu do servidor');
    const restaurada = await post2(`/api/rooms/${code3}/restore`, {
      snapshot: snap, token: snap.token, me: { id: 'gui', name: 'Gui', role: 'phone' },
    });
    assert.equal(restaurada.status, 201);
    assert.equal(restaurada.data.restored, true);
    assert.equal(restaurada.data.code, code3, 'mesmo código após o reinício');
    assert.equal(restaurada.data.current.videoId, antes.data.current.videoId,
      'mesma música atual');
    assert.equal(restaurada.data.current.itemId, antes.data.current.itemId,
      'mesmo item (TV não recarrega o vídeo)');
    assert.ok(restaurada.data.current.positionSec >= 80 &&
      restaurada.data.current.positionSec < 90, 'retoma do ponto aproximado');
    assert.deepEqual(restaurada.data.queue.map((i) => i.videoId),
      antes.data.queue.map((i) => i.videoId), 'fila restaurada na ordem');
    assert.deepEqual(restaurada.data.settings, antes.data.settings, 'configurações restauradas');
    assert.equal(restaurada.data.creatorName, 'Elder', 'criador preservado');
    assert.deepEqual(restaurada.data.ranking, antes.data.ranking, 'ranking restaurado');
    // Segundo aparelho voltando: só entra, não duplica nem reseta.
    const segundo = await post2(`/api/rooms/${code3}/restore`, {
      snapshot: snap, token: snap.token, me: { id: 'dono', name: 'Elder', role: 'phone' },
    });
    assert.equal(segundo.data.restored, false);
    assert.equal(segundo.data.isCreator, true, 'criador que volta reassume');
    assert.equal(segundo.data.isController, true);
    // Votação aberta na queda, já vencida: fecha com os votos dados.
    const snapVoto = {
      ...snap, code: '9877', current: null,
      voting: {
        itemId: 'item-voto', singerKey: 'id:dono', singerId: 'dono',
        name: 'Elder', videoId: k1.videoId, eligible: ['gui'],
        votes: [['gui', 4]], remainingMs: 0, expiredMs: 60000,
      },
    };
    const voto = await post2('/api/rooms/9877/restore',
      { snapshot: snapVoto, token: snap.token, me: { id: 'gui', name: 'Gui' } });
    assert.equal(voto.status, 201);
    assert.equal(voto.data.voting, null, 'votação vencida fecha na restauração');
    assert.equal(voto.data.lastVoteResult.average, 4, 'voto já dado é agregado');
    assert.ok(voto.data.current, 'fila avança após fechar a votação');
    // Música fora do catálogo no retrato é descartada, não quebra.
    const snapLixo = {
      ...snap, code: '9878',
      queue: [...snap.queue, { itemId: 'x1', videoId: 'nao-existe', name: 'X', singerKey: 'id:x', seq: 999 }],
    };
    const lixo = await post2('/api/rooms/9878/restore',
      { snapshot: snapLixo, token: snap.token, me: { id: 'dono' } });
    assert.equal(lixo.status, 201);
    assert.ok(!lixo.data.queue.some((i) => i.videoId === 'nao-existe'),
      'item fora do catálogo descartado na restauração');
    // itemId com HTML (XSS via restore) é descartado na sanitização.
    const videoLivre = catalog.data.songs.find((x) =>
      x.videoId !== snap.current?.videoId &&
      !snap.queue.some((i) => i.videoId === x.videoId));
    const snapXss = {
      ...snap, code: '9879', current: null,
      queue: [{ itemId: 'x"><svg onload=alert(1)>', videoId: videoLivre.videoId,
        name: 'X', singerKey: 'id:x', seq: 1000 }],
    };
    const xss = await post2('/api/rooms/9879/restore',
      { snapshot: snapXss, token: snap.token, me: { id: 'dono' } });
    assert.equal(xss.status, 201);
    assert.ok(!xss.data.queue.some((i) => String(i.itemId).includes('<')),
      'itemId com HTML não entra na sala restaurada');
    console.log('ok recuperação pós-reinício: mesmo código/fila/criador/ranking/posição');
  } finally {
    server2.kill();
  }

  // Plateia com celular bloqueado durante a música (relato do Elder,
  // 2026-12-29): presença curta expira, mas a votação abre mesmo
  // assim para quem só assistiu — inclusive o anfitrião.
  const PORT3 = PORT + 2000;
  const base3 = `http://localhost:${PORT3}`;
  const server3 = spawn('node', ['server.js'], {
    env: {
      ...process.env, PORT: String(PORT3),
      ERROR_LOG_PATH: `/tmp/palco-error-log-test3-${PORT}.json`,
      SUGGESTIONS_PATH: `/tmp/palco-suggestions-test3-${PORT}.json`,
      ROOMS_STATE_PATH: `/tmp/palco-rooms-test3-${PORT}.json`,
      PALCO_VOTE_MS: '5000', PALCO_PRESENCE_MS: '300',
    },
    stdio: 'pipe',
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(`${base3}/healthz`)).ok) break; } catch { /* subindo */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const req3 = async (path, options = {}) => {
      const res = await fetch(base3 + path, {
        headers: { 'Content-Type': 'application/json' }, ...options,
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const post3 = (path, body) => req3(path, { method: 'POST', body: JSON.stringify(body) });
    const room5 = await post3('/api/rooms', {});
    const code5 = room5.data.code;
    await post3(`/api/rooms/${code5}/presence`, { id: 'dono', name: 'Elder' });
    await post3(`/api/rooms/${code5}/presence`, { id: 'gui', name: 'Gui' });
    const [v1, v2] = catalog.data.songs.slice(40, 42);
    let st5 = await post3(`/api/rooms/${code5}/queue`,
      { videoId: v1.videoId, singerId: 'gui', name: 'Gui' });
    await post3(`/api/rooms/${code5}/queue`,
      { videoId: v2.videoId, singerId: 'dono', name: 'Elder' });
    // Celulares bloqueados durante a música: presença de 20s expira.
    await new Promise((r) => setTimeout(r, 500));
    st5 = await post3(`/api/rooms/${code5}/control`,
      { action: 'ended', itemId: st5.data.current.itemId, source: 'tv' });
    assert.ok(st5.data.voting, 'votação abre mesmo com a plateia de tela apagada');
    assert.equal(st5.data.voting.name, 'Gui');
    st5 = await req3(`/api/rooms/${code5}/state?me=dono`);
    assert.equal(st5.data.voting.canVote, true, 'anfitrião que assistiu pode votar');
    assert.equal(st5.data.voting.eligibleCount, 1, 'plateia = só o anfitrião');
    st5 = await post3(`/api/rooms/${code5}/vote`, { id: 'dono', stars: 4 });
    assert.equal(st5.data.voting, null, 'voto da plateia fecha e avança');
    assert.deepEqual(st5.data.ranking, [{ name: 'Gui', average: 4, votes: 1 }]);
    console.log('ok votação abre p/ plateia de celular bloqueado (anfitrião incluso)');
  } finally {
    server3.kill();
  }

  // Body JSON null/não-objeto: normalizado, sem vazar erro interno.
  for (const [path, esperado] of [
    [`/api/rooms/${code3}/queue`, 400],
    [`/api/rooms/${code3}/control`, 400],
    [`/api/rooms/${code3}/presence`, 400],
    [`/api/rooms/${code3}/settings`, 403],
    [`/api/rooms/${code3}/reactions`, 400],
    ['/api/suggest-song', 400],
    ['/api/report-error', 400],
  ]) {
    const r = await req(path, { method: 'POST', body: 'null' });
    assert.equal(r.status, esperado, `body null em ${path} = ${esperado}`);
    assert.ok(!String(r.data.error || '').includes('Cannot read'),
      `body null em ${path} não vaza erro interno`);
  }
  console.log('ok body null normalizado sem vazar erro interno');

  console.log('\nSmoke test passou.');
} finally {
  server.kill();
}
