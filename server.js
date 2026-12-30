'use strict';
/*
 * Palco Livre — protótipo de karaokê colaborativo (TV + celulares).
 * Sem dependências: só o Node. Estado das salas em memória (protótipo).
 *
 * Rotas:
 *   GET  /healthz
 *   GET  /api/catalog                            -> catálogo inteiro (compat.)
 *   GET  /api/meta                               -> total, estilos e origens
 *   GET  /api/search?q=&artist=&origin=&style=&limit=&offset=
 *   GET  /api/artists?q=                         -> sugestões de cantor/banda
 *   POST /api/suggest-song {title, artist}      -> sugerir inclusão no catálogo
 *   GET  /api/suggestions                        -> sugestões agregadas (revisão)
 *   POST /api/suggestions/clear {keys}           -> limpa tratadas (revisão)
 *   POST /api/rooms                              -> cria sala { code }
 *   POST /api/rooms/:code/restore {snapshot, token, me}
 *                                                -> recria sala que sumiu num
 *                                                   reinício, mesmo código
 *   GET  /api/rooms/:code/state                  -> estado (tocando, fila, play/pause)
 *   POST /api/rooms/:code/queue {videoId, name, singerId} -> pede música
 *   DELETE /api/rooms/:code/queue/:itemId        -> remove da fila
 *   POST /api/rooms/:code/presence {id, name}    -> presença do celular
 *   POST /api/rooms/:code/progress {itemId, remainingSec, durationSec}
 *                                                -> TV informa o andamento
 *   POST /api/rooms/:code/control {action, singerId, source}
 *                                                -> play | pause | restart | next | ended
 *   POST /api/rooms/:code/settings {singerId, queueMode, voting}
 *   POST /api/rooms/:code/reactions {id, emoji}  -> reação (12 do conjunto aprovado)
 *   POST /api/rooms/:code/vote {id, stars}       -> voto 1..5 no fim da música
 *
 * Papéis (2026-12-29): configurações SÓ de quem criou a sala
 * (primeiro celular que entra; a TV cria a sala sem celular) — nem o
 * substituto temporário mexe nelas. Controles de reprodução
 * (pausar/continuar/reiniciar/pular) no celular de TODOS os
 * participantes (pedido do Elder na mesma noite). O "controle"
 * (controllerId) só indica quem remove item dos outros / reassume
 * quando o criador volta; source:'tv' só avisa fim de música e pula
 * vídeo que não tocou (a TV não tem botões de reprodução).
 *   POST /api/report-error {videoId, code, source} -> TV/guarda oEmbed
 *                                                reporta vídeo que não tocou
 *   GET  /api/error-log                          -> erros agregados por vídeo
 *   POST /api/error-log/clear {videoIds}         -> limpa tratados (revisão)
 *
 * Fila com rodízio justo: a próxima música é de quem cantou menos na
 * noite. Cada pedido entra na "volta" = quantas o cantor já cantou +
 * quantas ele já tem esperando; a fila ordena por (volta, ordem do
 * pedido). Quem chega depois entra na volta atual sem furar quem espera
 * há mais tempo na mesma volta, e vários pedidos da mesma pessoa somam
 * sem substituir — eles só tocam um por volta.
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
const embedCache = new Map(); // videoId -> status HTTP do oEmbed (0 = rede)
function embedStatus(videoId) {
  if (embedCache.has(videoId)) return Promise.resolve(embedCache.get(videoId));
  return new Promise((resolve) => {
    const url = 'https://www.youtube.com/oembed?format=json&url=' +
      encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
    const req = https.get(url, { timeout: 4000 }, (r) => {
      r.resume();
      if (embedCache.size >= 5000) embedCache.delete(embedCache.keys().next().value);
      embedCache.set(videoId, r.statusCode);
      resolve(r.statusCode);
    });
    req.on('timeout', () => { req.destroy(); resolve(0); });
    req.on('error', () => resolve(0));
  });
}

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
// Catálogo dividido em partes (data/catalog-N.json) para caber no GitHub.
const catalog = { songs: [] };
for (const file of fs.readdirSync(path.join(__dirname, 'data'))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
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

// Índice de busca no servidor: o celular não baixa mais o catálogo
// inteiro (2,43 MB) só para abrir — busca, filtros e sugestões de
// artista vêm prontos da API.
function norm(t) {
  return String(t ?? '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}
const APELIDOS = { tiaguinho: 'thiaguinho', pericles: 'pericles' };
for (const s of catalog.songs) {
  s._titulo = norm(s.title);
  s._artista = norm(s.artist);
  s._busca = `${s._titulo} ${s._artista}`;
}
// Busca parcial e tolerante a erro de digitação (pedido do Elder,
// 2026-12-20): índice token -> músicas (máscara 1=título, 2=artista).
// "park" acha Linkin Park; "linkim"/"lincon" também. O vocabulário tem
// ~32 mil tokens, então varrer os tokens por termo é barato; a distância
// de edição só roda em tokens de tamanho parecido, com teto por tamanho.
const tokenIndex = new Map(); // token -> [[songIdx, mascara], ...]
const tokensDe = (t) => t.split(/[^a-z0-9]+/).filter(Boolean);
catalog.songs.forEach((s, idx) => {
  const vistos = new Map();
  for (const w of tokensDe(s._titulo)) vistos.set(w, (vistos.get(w) || 0) | 1);
  for (const w of tokensDe(s._artista)) vistos.set(w, (vistos.get(w) || 0) | 2);
  for (const [w, mascara] of vistos) {
    if (!tokenIndex.has(w)) tokenIndex.set(w, []);
    tokenIndex.get(w).push([idx, mascara]);
  }
});
// Lista plana p/ varredura rápida, com as letras ordenadas de cada
// token: o filtro de multiconjunto abaixo descarta quase todos os
// tokens antes da distância de edição (o gargalo medido em 2026-12-29).
const tokenList = [...tokenIndex.entries()].map(([token, entradas]) => ({
  token, entradas, ordenado: [...token].sort().join(''),
}));
// Cache LRU pequeno (buscas repetidas entre celulares/salas são o caso
// comum numa festa). Catálogo é fixo por processo: sem invalidação.
function lruGet(cache, key) {
  const v = cache.get(key);
  if (v !== undefined) { cache.delete(key); cache.set(key, v); }
  return v;
}
function lruSet(cache, key, value, max) {
  cache.set(key, value);
  while (cache.size > max) cache.delete(cache.keys().next().value);
}
const termoCache = new Map();
const searchCache = new Map(); // busca -> {body, gzip} prontos // "termo|mascara" -> Map songIdx -> pontos
// Distância de Damerau-Levenshtein (troca de letras vizinhas conta 1:
// "megadteh" ~ "megadeth"), com teto: acima do teto devolve teto+1.
function distanciaEdicao(a, b, teto) {
  if (Math.abs(a.length - b.length) > teto) return teto + 1;
  let anterior2 = null;
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    let menor = i;
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + custo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, anterior2[j - 2] + 1); // transposição
      }
      atual.push(v);
      if (v < menor) menor = v;
    }
    if (menor > teto) return teto + 1;
    anterior2 = anterior;
    anterior = atual;
  }
  return anterior[b.length];
}
// Qualidade do casamento termo x token: 0 exato, 1 prefixo (parcial),
// 2 pedaço no meio, 3/4 erro de digitação (distância 1/2). null = não casa.
function qualidadeToken(termo, token, ordenadoTermo, ordenadoToken) {
  if (token === termo) return 0;
  if (token.startsWith(termo)) return 1;
  if (termo.length >= 2 && token.includes(termo)) return 2;
  if (termo.length < 3 || token.length < 3) return null;
  const teto = termo.length <= 5 ? 1 : 2;
  if (Math.abs(termo.length - token.length) > teto) return null;
  if (termo.length === 3 && token[0] !== termo[0]) return null;
  // Filtro barato e seguro: cada edição conserta no máximo 1 letra
  // sobrando de cada lado (substituição), 1 de um lado (inserir/apagar)
  // ou 0 (transposição). Se sobram mais que o teto de algum lado, a
  // distância passa do teto — sem rodar a matriz de edição.
  if (ordenadoTermo && ordenadoToken) {
    let i = 0, j = 0, sobraTermo = 0, sobraToken = 0;
    while (i < ordenadoTermo.length && j < ordenadoToken.length) {
      if (ordenadoTermo[i] === ordenadoToken[j]) { i++; j++; }
      else if (ordenadoTermo[i] < ordenadoToken[j]) { sobraTermo++; i++; }
      else { sobraToken++; j++; }
      if (sobraTermo > teto || sobraToken > teto) return null;
    }
    if (sobraTermo + (ordenadoTermo.length - i) > teto ||
        sobraToken + (ordenadoToken.length - j) > teto) return null;
  }
  const d = distanciaEdicao(termo, token, teto);
  return d <= teto ? 2 + d : null;
}
// Um termo -> Map songIdx -> pontos (menor = melhor; artista ganha
// do título no mesmo nível). mascara: 1 só título, 2 só artista, 3 ambos.
function casarTermo(termo, mascara) {
  const cacheKey = `${termo}|${mascara}`;
  const emCache = lruGet(termoCache, cacheKey);
  if (emCache) return emCache; // quem chama copia antes de mutar
  const achados = new Map();
  const ordenadoTermo = [...termo].sort().join('');
  for (const { token, entradas, ordenado } of tokenList) {
    const q = qualidadeToken(termo, token, ordenadoTermo, ordenado);
    if (q === null) continue;
    for (const [idx, m] of entradas) {
      if (!(m & mascara)) continue;
      // Artista ganha do título no mesmo nível: "park" sozinho é
      // muito mais Linkin Park do que uma música chamada Park.
      const pontos = q * 2 + ((m & 2) && (mascara & 2) ? 0 : 1);
      if (!achados.has(idx) || pontos < achados.get(idx)) achados.set(idx, pontos);
    }
  }
  // Termo genérico ("de", "a") casa dezenas de milhares: não guardar.
  if (achados.size <= 8000) lruSet(termoCache, cacheKey, achados, 1500);
  return achados;
}
// Vários termos: a música precisa casar todos; pontos somam.
function casarTermos(termos, mascara) {
  let acc = null;
  for (const termo of termos) {
    const achados = casarTermo(termo, mascara);
    if (acc === null) { acc = new Map(achados); continue; } // cópia: o original pode estar em cache
    for (const [idx, pontos] of acc) {
      if (achados.has(idx)) acc.set(idx, pontos + achados.get(idx));
      else acc.delete(idx);
    }
    if (!acc.size) break;
  }
  return acc || new Map();
}
const artistCounts = new Map();
for (const s of catalog.songs) {
  if (s.artist) artistCounts.set(s.artist, (artistCounts.get(s.artist) || 0) + 1);
}
const artistIndex = [...artistCounts.entries()]
  .map(([nome, n]) => ({ nome, n, norm: norm(nome) }))
  .sort((a, b) => b.n - a.n || a.nome.localeCompare(b.nome, 'pt-BR'));
function countBy(key) {
  const m = new Map();
  for (const s of catalog.songs) {
    const v = s[key];
    if (v) m.set(v, (m.get(v) || 0) + 1);
  }
  return [...m.entries()].map(([nome, n]) => ({ nome, n }))
    .sort((a, b) => b.n - a.n || a.nome.localeCompare(b.nome, 'pt-BR'));
}
// Índices por estilo/origem (ordem do catálogo): abrir o celular pede
// a busca vazia; sem isto ela montava e ordenava as ~88 mil músicas.
const idxPorEstilo = new Map(), idxPorOrigem = new Map(), idxPorEstiloOrigem = new Map();
catalog.songs.forEach((s, idx) => {
  const push = (map, key) => { if (!map.has(key)) map.set(key, []); map.get(key).push(idx); };
  if (s.style) push(idxPorEstilo, s.style);
  if (s.origin) push(idxPorOrigem, s.origin);
  push(idxPorEstiloOrigem, `${s.style || ''}\0${s.origin || ''}`);
});
const catalogMeta = {
  total: catalog.songs.length,
  styles: countBy('style'),
  origins: countBy('origin'),
};
function publicSong(s) {
  return {
    videoId: s.videoId, title: s.title, artist: s.artist,
    style: s.style, channel: s.channel, origin: s.origin,
  };
}
/*
 * Log de erros de reprodução (pedido do Elder, 2026-12-20): quando um
 * vídeo não toca na TV (erro do player, ex.: 101/150 = dono desativou a
 * reprodução em outros sites) ou a guarda oEmbed recusa o pedido, o
 * servidor registra aqui, agregado por videoId. A revisão semanal lê
 * GET /api/error-log, substitui/remove os confirmados e limpa os
 * tratados via POST /api/error-log/clear.
 *
 * Persistência honesta: memória + arquivo JSON no disco do servidor.
 * No Render free o disco é efêmero — restart/redeploy apaga o arquivo
 * (e a memória). Não há serviço pago novo; a mitigação é a revisão ler
 * o endpoint toda semana e cada registro também ir para o log do
 * processo (console). Só videoId/título/artista/código/contagem: nada
 * de nome de cantor, sala ou IP.
 */
const ERROR_LOG_PATH = process.env.ERROR_LOG_PATH ||
  path.join(__dirname, 'error-log.json');
const ERROR_LOG_MAX = Math.max(1, Number(process.env.ERROR_LOG_MAX) || 500);
const errorLog = new Map(); // videoId -> registro agregado
try {
  const saved = JSON.parse(fs.readFileSync(ERROR_LOG_PATH, 'utf8'));
  for (const e of saved.errors || []) {
    if (e && typeof e.videoId === 'string') errorLog.set(e.videoId, e);
  }
} catch { /* sem arquivo ainda (ou disco novo): começa vazio */ }
let errorLogSaveTimer = null;
function saveErrorLog() {
  clearTimeout(errorLogSaveTimer);
  errorLogSaveTimer = setTimeout(() => {
    const tmp = `${ERROR_LOG_PATH}.tmp`;
    fs.writeFile(tmp, JSON.stringify({ errors: [...errorLog.values()] }), (err) => {
      if (err) return console.error('[error-log] não salvou:', err.message);
      fs.rename(tmp, ERROR_LOG_PATH, () => {});
    });
  }, 500);
  errorLogSaveTimer.unref?.();
}
function recordPlaybackError({ videoId, code, source, title, artist, skipped }) {
  const id = String(videoId || '').trim();
  if (!/^[\w-]{6,20}$/.test(id)) return null;
  const song = songsById.get(id);
  const now = new Date().toISOString();
  const clean = (v, max) => String(v || '').trim().slice(0, max) || null;
  let entry = errorLog.get(id);
  if (!entry) {
    entry = {
      videoId: id,
      title: song?.title || clean(title, 120),
      artist: song?.artist || clean(artist, 80),
      channel: song?.channel || null,
      inCatalog: Boolean(song),
      count: 0,
      skippedCount: 0,
      codes: {},
      sources: {},
      firstAt: now,
      lastAt: now,
      lastCode: null,
      lastSource: null,
    };
    errorLog.set(id, entry);
  }
  if (song) { // catálogo manda no título/artista; relato pode vir torto
    entry.title = song.title;
    entry.artist = song.artist;
    entry.channel = song.channel || entry.channel;
    entry.inCatalog = true;
  }
  const codeKey = String(Number(code) || code || 'desconhecido').slice(0, 16);
  const sourceKey = ['player', 'oembed'].includes(source) ? source : 'player';
  entry.count += 1;
  if (skipped) entry.skippedCount += 1;
  entry.codes[codeKey] = (entry.codes[codeKey] || 0) + 1;
  entry.sources[sourceKey] = (entry.sources[sourceKey] || 0) + 1;
  entry.lastAt = now;
  entry.lastCode = codeKey;
  entry.lastSource = sourceKey;
  // Teto: fora os mais antigos sem erro recente.
  while (errorLog.size > ERROR_LOG_MAX) {
    let oldestId = null, oldestAt = Infinity;
    for (const [vid, e] of errorLog) {
      const t = Date.parse(e.lastAt) || 0;
      if (t < oldestAt) { oldestAt = t; oldestId = vid; }
    }
    if (!oldestId || oldestId === id) break;
    errorLog.delete(oldestId);
  }
  console.log(`[error-log] ${id} código=${codeKey} fonte=${sourceKey}` +
    ` ${entry.artist || '?'} - ${entry.title || '?'} (x${entry.count})`);
  saveErrorLog();
  return entry;
}
// Rate limit simples dos relatos por IP (a TV reporta pouco; abuso não
// pode encher o log nem expulsar registros verdadeiros pelo teto).
const errorReports = new Map(); // ip -> [timestamps]
function errorReportAllowed(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .split(',')[0].trim();
  const now = Date.now();
  const hits = (errorReports.get(ip) || []).filter((t) => now - t < 60 * 1000);
  if (hits.length >= 60) return false;
  hits.push(now);
  errorReports.set(ip, hits);
  if (errorReports.size > 10000) errorReports.clear();
  return true;
}

/*
 * Sugestões de inclusão (pedido do Elder, 2026-12-26): quem não acha a
 * música no celular sugere pelo formulário "Não achou? Sugerir uma
 * música". Agregadas por música+artista com contador, no mesmo espírito
 * do log de erros: a revisão semanal lê GET /api/suggestions, procura
 * karaokê embedável respeitando as regras permanentes, adiciona o que
 * encontrar e limpa as tratadas via POST /api/suggestions/clear.
 * Mesma persistência honesta do log de erros (memória + arquivo no
 * disco efêmero do Render free; cópia diária silenciosa mitiga).
 * Só música/artista/contagem (+ nome do cantor, se ele tiver na sala).
 */
const SUGGESTIONS_PATH = process.env.SUGGESTIONS_PATH ||
  path.join(__dirname, 'suggestions.json');
const SUGGESTIONS_MAX = Math.max(1, Number(process.env.SUGGESTIONS_MAX) || 500);
const suggestions = new Map(); // chave norm(título)|norm(artista) -> registro
try {
  const saved = JSON.parse(fs.readFileSync(SUGGESTIONS_PATH, 'utf8'));
  for (const e of saved.suggestions || []) {
    if (e && typeof e.key === 'string') suggestions.set(e.key, e);
  }
} catch { /* sem arquivo ainda: começa vazio */ }
let suggestionsSaveTimer = null;
function saveSuggestions() {
  clearTimeout(suggestionsSaveTimer);
  suggestionsSaveTimer = setTimeout(() => {
    const tmp = `${SUGGESTIONS_PATH}.tmp`;
    fs.writeFile(tmp, JSON.stringify({ suggestions: [...suggestions.values()] }), (err) => {
      if (err) return console.error('[suggestions] não salvou:', err.message);
      fs.rename(tmp, SUGGESTIONS_PATH, () => {});
    });
  }, 500);
  suggestionsSaveTimer.unref?.();
}
function recordSuggestion({ title, artist, name }) {
  const cleanTitle = String(title || '').trim().slice(0, 120);
  const cleanArtist = String(artist || '').trim().slice(0, 80);
  if (!cleanTitle) return null;
  const key = `${norm(cleanTitle)}|${norm(cleanArtist)}`;
  const now = new Date().toISOString();
  let entry = suggestions.get(key);
  if (!entry) {
    entry = {
      key, title: cleanTitle, artist: cleanArtist || null,
      count: 0, firstAt: now, lastAt: now, lastName: null,
    };
    suggestions.set(key, entry);
  }
  entry.count += 1;
  entry.lastAt = now;
  const cleanName = String(name || '').trim().slice(0, 30);
  if (cleanName) entry.lastName = cleanName;
  while (suggestions.size > SUGGESTIONS_MAX) {
    let oldestKey = null, oldestAt = Infinity;
    for (const [k, e] of suggestions) {
      const t = Date.parse(e.lastAt) || 0;
      if (t < oldestAt) { oldestAt = t; oldestKey = k; }
    }
    if (!oldestKey || oldestKey === key) break;
    suggestions.delete(oldestKey);
  }
  console.log(`[suggestions] ${entry.artist || '?'} - ${entry.title} (x${entry.count})`);
  saveSuggestions();
  return entry;
}

function searchCatalog({ q, artist, origin, style, limit, offset }) {
  // Teto de entrada: q gigante com centenas de termos travava o
  // processo único por segundos (todas as salas). 80 chars / 6 termos
  // cobre qualquer busca real de música/artista.
  const termos = tokensDe(norm(String(q ?? '').slice(0, 80)))
    .slice(0, 6).map((t) => APELIDOS[t] || t);
  const termosArtista = tokensDe(norm(String(artist ?? '').slice(0, 80)))
    .slice(0, 6).map((t) => APELIDOS[t] || t);
  // Sem texto: catálogo inteiro (filtros de estilo/origem à parte).
  // Com texto: parcial e tolerante a erro, em título e artista.
  let pontos = termos.length ? casarTermos(termos, 3) : null;
  if (termosArtista.length) {
    const doArtista = casarTermos(termosArtista, 2);
    if (pontos === null) pontos = doArtista;
    else {
      for (const [idx, p] of pontos) {
        if (doArtista.has(idx)) pontos.set(idx, p + doArtista.get(idx));
        else pontos.delete(idx);
      }
    }
  }
  const frase = termos.join(' ');
  if (pontos === null) {
    // Sem texto: ordem do catálogo, página direto do índice.
    const lista = style && style !== 'Todos' && origin
      ? idxPorEstiloOrigem.get(`${style}\0${origin}`) || []
      : style && style !== 'Todos' ? idxPorEstilo.get(style) || []
      : origin ? idxPorOrigem.get(origin) || []
      : null;
    const total = lista ? lista.length : catalog.songs.length;
    const pagina = lista
      ? lista.slice(offset, offset + limit)
      : catalog.songs.slice(offset, offset + limit).map((_, i) => offset + i);
    return { total, songs: pagina.map((idx) => publicSong(catalog.songs[idx])) };
  }
  const hits = [];
  const candidatos = [...pontos.entries()];
  for (const [idx, p] of candidatos) {
    const s = catalog.songs[idx];
    if (style && style !== 'Todos' && s.style !== style) continue;
    if (origin && s.origin !== origin) continue;
    // Frase exata ganha de tudo: título começando, título contendo,
    // artista. Depois valem os pontos por termo (exato < parcial < erro).
    let rank = p;
    if (frase.includes(' ')) {
      if (s._titulo.startsWith(frase)) rank -= 100;
      else if (s._titulo.includes(frase)) rank -= 80;
      else if (s._artista.startsWith(frase)) rank -= 60;
      else if (s._artista.includes(frase)) rank -= 40;
    } else if (frase) {
      // Termo único: vale a qualidade por token (artista exato na
      // frente); só título/artista idênticos ao termo ganham bônus.
      if (s._titulo === frase) rank -= 10;
      else if (s._artista === frase) rank -= 9;
    }
    hits.push({ s, rank, idx });
  }
  const cmp = (a, b) => a.rank - b.rank || a.idx - b.idx;
  const k = offset + limit;
  let pagina;
  if (hits.length > k * 4 && k <= 1000) {
    // Só a página interessa: heap dos k melhores em vez de ordenar tudo
    // (termo genérico pode casar dezenas de milhares).
    const heap = [];
    for (const h of hits) {
      if (heap.length < k) {
        heap.push(h);
        let i = heap.length - 1;
        while (i > 0) { const pai = (i - 1) >> 1; if (cmp(heap[i], heap[pai]) <= 0) break; [heap[i], heap[pai]] = [heap[pai], heap[i]]; i = pai; }
      } else if (cmp(h, heap[0]) < 0) {
        heap[0] = h;
        let i = 0;
        for (;;) {
          const e = 2 * i + 1, d = e + 1;
          let maior = i;
          if (e < heap.length && cmp(heap[e], heap[maior]) > 0) maior = e;
          if (d < heap.length && cmp(heap[d], heap[maior]) > 0) maior = d;
          if (maior === i) break;
          [heap[i], heap[maior]] = [heap[maior], heap[i]]; i = maior;
        }
      }
    }
    pagina = heap.sort(cmp).slice(offset);
  } else {
    pagina = hits.sort(cmp).slice(offset, offset + limit);
  }
  return { total: hits.length, songs: pagina.map((h) => publicSong(h.s)) };
}

const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_ROOMS = 500; // códigos são 4 dígitos: sem teto, encher as salas trava o newCode
const MAX_QUEUE = 100;
const MAX_MEMBERS = 200;
const rooms = new Map();
// Durações aprendidas quando a TV toca (o catálogo não tem duração).
// Sem duração conhecida, a estimativa de espera usa a média declarada.
const durationByVideoId = new Map();
const AVG_SONG_SEC = 210; // 3min30 por música, média declarada na UI
// Rate limit simples de criação de salas por IP (atrás do proxy do Render).
const roomCreates = new Map(); // ip -> [timestamps]
function roomCreateAllowed(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .split(',')[0].trim();
  const now = Date.now();
  const hits = (roomCreates.get(ip) || []).filter((t) => now - t < 60 * 1000);
  if (hits.length >= 30) return false;
  hits.push(now);
  roomCreates.set(ip, hits);
  if (roomCreates.size > 10000) roomCreates.clear();
  return true;
}

function newCode() {
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (rooms.has(code));
  return code;
}

function createRoom(code = newCode(), recoveryToken = null) {
  const room = {
    code,
    // Token da encarnação da sala: vai no retrato de recuperação que
    // TV/celulares guardam localmente. Se o servidor reiniciar e o
    // código for reaproveitado por outra festa, um retrato antigo não
    // sobrescreve nem entra na sala nova (token não bate -> 409).
    recoveryToken: recoveryToken || crypto.randomBytes(24).toString('base64url'),
    current: null, // { itemId, videoId, name, singerKey, seq }
    queue: [], // idem, já na ordem real de reprodução (rodízio justo)
    sungCounts: new Map(), // singerKey -> quantas já cantou na noite
    seq: 0, // ordem de chegada dos pedidos (desempate dentro da volta)
    currentRemainingSec: null, // informado pela TV (player) via /progress
    currentDurationSec: null, // idem; p/ retomar a música do ponto certo
    progressAt: 0,
    members: new Map(), // id -> { name, lastSeen, gone, away }
    creatorId: null, // primeiro celular que entrou na sala
    creatorName: null, // nome do criador p/ exibir antes de ele voltar
    controllerId: null, // quem está com o controle agora
    settings: { queueMode: 'smart', voting: true, ranking: true, reactions: true, ambient: true },
    reactions: [], // {seq, emoji, at} recentes, p/ TV flutuar na lateral
    reactionSeq: 0,
    reactionHits: new Map(), // id -> [timestamps] teto técnico anti-loop
    reactionBursts: [], // {id, emoji, at, count} explosões estilo live
    reactionBurstSeq: 0,
    lastBurstAt: new Map(), // emoji -> at da última explosão (respiro)
    voting: null, // votação aberta no fim da música
    lastVoteResult: null,
    scores: new Map(), // singerKey -> {name,total,count} ranking da noite
    playing: false,
    // Pausaram durante a votação: a próxima música entra pausada
    // (startItem consome a flag). Pause normal da música atual não
    // usa isto — pular manualmente continua começando tocando.
    pauseAfterVoting: false,
    lastProgressReportAt: 0, // teto de frequência do /progress da TV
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
  scheduleRoomsSave();
}

// Identidade do cantor para o rodízio: id do aparelho quando vem,
// senão o nome normalizado; sem nome nem id, cada pedido é um cantor
// próprio (não trava a fila de ninguém).
function singerKeyOf(body, itemId) {
  const id = String(body?.singerId || '').trim().slice(0, 64);
  if (id) return `id:${id}`;
  const name = norm(body?.name);
  if (name) return `nome:${name}`;
  return `anon:${itemId}`;
}

// Reordena a fila pelo rodízio justo: volta de cada pedido = quantas o
// cantor já cantou + quantas ele tem esperando antes desta. Ordena por
// (volta, chegada). Recalcular a cada mudança faz remoção devolver a
// vaga: os pedidos seguintes da mesma pessoa sobem de volta.
function reorderQueue(room) {
  if (room.settings.queueMode === 'order') {
    room.queue.sort((a, b) => a.seq - b.seq);
    return;
  }
  const esperando = new Map();
  const comVolta = [...room.queue]
    .sort((a, b) => a.seq - b.seq)
    .map((item) => {
      const jaEsperando = esperando.get(item.singerKey) || 0;
      esperando.set(item.singerKey, jaEsperando + 1);
      return { item, volta: (room.sungCounts.get(item.singerKey) || 0) + jaEsperando };
    });
  comVolta.sort((a, b) => a.volta - b.volta || a.item.seq - b.item.seq);
  room.queue = comVolta.map((c) => c.item);
}

function startItem(room, item) {
  room.current = item;
  room.playing = Boolean(item) && !room.pauseAfterVoting;
  if (item) room.pauseAfterVoting = false; // flag consumida ao entrar
  room.currentRemainingSec = item
    ? (durationByVideoId.get(item.videoId) || AVG_SONG_SEC)
    : null;
  room.currentDurationSec = item
    ? (durationByVideoId.get(item.videoId) || null)
    : null;
  room.progressAt = Date.now();
  if (item) {
    room.sungCounts.set(item.singerKey, (room.sungCounts.get(item.singerKey) || 0) + 1);
  }
}


const PRESENCE_MS = Math.max(50, Number(process.env.PALCO_PRESENCE_MS) || 20000);
const VOTE_MS = Math.max(200, Number(process.env.PALCO_VOTE_MS) || 10000);
// Plateia da votação: quem está na festa, mesmo com o celular
// bloqueado durante a música (presença de 20s expira com a tela
// apagada e a votação nem abria p/ quem só assistiu — relato do
// Elder, 2026-12-29). Janela larga cobre a música inteira; quem
// saiu de verdade (leave) tem lastSeen zerado e fica fora.
const VOTE_AUDIENCE_MS = 15 * 60 * 1000;
const REACTION_EMOJIS = ['👏', '😄', '❤️', '🙉', '🔥', '⭐', '🎵', '🎤', '🎉', '💯', '😎', '👍'];
// Sem trava prática (pedido do Elder, 2026-12-29): apertar um monte de
// emojis em sequência é o uso normal da festa e todos sobem. Só um teto
// técnico bem alto contra loop/abuso automatizado, que uma pessoa
// apertando nunca alcança — e sem mensagem segurando ninguém.
const REACTION_TECH_LIMIT = 1000; // por id em 10s (loop, não dedo)
const REACTION_TECH_WINDOW_MS = 10000;
// Explosão estilo live: o mesmo emoji repetido muitas vezes em janela
// curta (somando todo mundo na sala) estoura na TV. Respiro por emoji
// p/ não explodir sem parar enquanto o pessoal continua apertando.
const BURST_COUNT = 6; // mesmo emoji...
const BURST_WINDOW_MS = 4000; // ...dentro de 4s dispara a explosão
const BURST_COOLDOWN_MS = 8000; // respiro mínimo entre explosões do mesmo emoji
function presentMembers(room) {
  const now = Date.now();
  return [...room.members.entries()]
    .filter(([, m]) => now - m.lastSeen < PRESENCE_MS)
    .map(([id, m]) => ({ id, name: m.name, lastSeen: m.lastSeen }));
}
// Quem está com o controle: o criador, se presente; senão o substituto
// atual, se ainda presente; senão outro membro presente (passagem).
// Criador que volta reassume na hora.
function resolveController(room) {
  const present = presentMembers(room);
  const ids = new Set(present.map((m) => m.id));
  let next = null;
  if (room.creatorId && ids.has(room.creatorId)) next = room.creatorId;
  else if (room.controllerId && ids.has(room.controllerId)) next = room.controllerId;
  else if (present.length) {
    next = present[Math.floor(Math.random() * present.length)].id;
  }
  if (next !== room.controllerId) {
    room.controllerId = next;
    room.version += 1;
  }
  return next;
}
function rankingOf(room) {
  if (!room.settings.ranking) return [];
  return [...room.scores.values()]
    .map((e) => ({ name: e.name, average: Math.round((e.total / e.count) * 10) / 10, votes: e.count }))
    .sort((a, b) => b.average - a.average || b.votes - a.votes);
}
// Fecha a votação (prazo ou todos votaram): agrega no ranking e
// avança para a próxima música.
function closeVoting(room) {
  const v = room.voting;
  if (!v) return;
  room.voting = null;
  const stars = [...v.votes.values()];
  const average = stars.length
    ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10
    : null;
  if (stars.length) {
    const entry = room.scores.get(v.singerKey) || { name: v.name, total: 0, count: 0 };
    entry.name = v.name || entry.name;
    entry.total += stars.reduce((a, b) => a + b, 0);
    entry.count += stars.length;
    room.scores.set(v.singerKey, entry);
  }
  room.lastVoteResult = {
    name: v.name, song: v.song, average, votes: stars.length, at: Date.now(),
  };
  startItem(room, room.queue.shift() || null);
  reorderQueue(room);
  touch(room);
}
function maybeCloseVoting(room) {
  if (room.voting && Date.now() >= room.voting.endsAt) closeVoting(room);
}
// Abre a votação do fim da música, se ligada e houver plateia.
// Cantor sozinho na sala: nem votação nem ranking. A plateia é quem
// está na festa (janela larga, ver VOTE_AUDIENCE_MS), não só quem
// está com o celular aceso neste segundo — e o cantor não precisa
// estar "presente" para a plateia poder votar nele.
function openVoting(room, finished) {
  if (!room.settings.voting || !finished) return false;
  const singerId = finished.singerKey.startsWith('id:')
    ? finished.singerKey.slice(3) : null;
  const now = Date.now();
  const eligible = [...room.members.entries()]
    .filter(([id, m]) => id !== singerId && m.lastSeen &&
      now - m.lastSeen < VOTE_AUDIENCE_MS)
    .map(([id]) => id);
  if (!eligible.length) return false;
  room.voting = {
    itemId: finished.itemId,
    singerKey: finished.singerKey,
    singerId,
    name: finished.name || 'quem cantou',
    song: songsById.has(finished.videoId)
      ? publicSong(songsById.get(finished.videoId)) : null,
    endsAt: Date.now() + VOTE_MS,
    eligible,
    votes: new Map(),
  };
  room.current = null;
  room.playing = false;
  room.currentRemainingSec = null;
  touch(room);
  return true;
}

function publicState(room, meId = '', opts = {}) {
  maybeCloseVoting(room);
  resolveController(room);
  const enrich = (item) => (item ? {
    itemId: item.itemId,
    videoId: item.videoId,
    name: item.name,
    mine: Boolean(meId) && item.singerKey === `id:${meId}`,
    song: songsById.has(item.videoId) ? publicSong(songsById.get(item.videoId)) : null,
  } : null);
  const current = enrich(room.current);
  if (current) {
    // Ponto aproximado da música: a TV usa para retomar de onde
    // estava se a página recarregar / a sala for restaurada.
    current.positionSec = currentPositionSec(room);
    current.durationSec = room.currentDurationSec;
  }
  // Tempo estimado até cada pedido: restante da atual (informado pela
  // TV, descontando o tempo desde o informe) + duração das anteriores
  // na fila (real quando a TV já tocou aquela música, senão a média).
  let espera = 0;
  if (room.current) {
    espera = room.currentRemainingSec ?? AVG_SONG_SEC;
    if (room.playing && room.progressAt) {
      espera = Math.max(0, espera - (Date.now() - room.progressAt) / 1000);
    }
  }
  const queue = room.queue.map((item, i) => {
    const entry = { ...enrich(item), position: i + 1, waitSec: Math.round(espera) };
    espera += durationByVideoId.get(item.videoId) || AVG_SONG_SEC;
    return entry;
  });
  const present = presentMembers(room);
  const nameOf = (id) => room.members.get(id)?.name || null;
  const v = room.voting;
  return {
    code: room.code,
    current,
    queue,
    playing: room.playing,
    paused: room.pauseAfterVoting,
    members: present.map((m) => ({
      name: m.name,
      isCreator: m.id === room.creatorId,
      isController: m.id === room.controllerId,
    })),
    settings: { ...room.settings },
    isCreator: Boolean(meId) && meId === room.creatorId,
    isController: Boolean(meId) && meId === room.controllerId,
    creatorName: room.creatorId ? (nameOf(room.creatorId) || room.creatorName) : null,
    controllerName: room.controllerId ? nameOf(room.controllerId) : null,
    reactions: room.reactions.filter((r) => Date.now() - r.at < 15000),
    reactionSeq: room.reactionSeq,
    reactionBursts: room.reactionBursts.filter((b) => Date.now() - b.at < 15000),
    voting: v ? {
      name: v.name,
      song: v.song,
      endsAt: v.endsAt,
      voteCount: v.votes.size,
      eligibleCount: v.eligible.length,
      // Só membro da festa vota (janela larga cobre celular
      // bloqueado; quem saiu de verdade tem gone/lastSeen zerado).
      canVote: Boolean(meId) && meId !== v.singerId &&
        Boolean(room.members.get(meId)) && !room.members.get(meId).gone &&
        room.members.get(meId).lastSeen &&
        Date.now() - room.members.get(meId).lastSeen < VOTE_AUDIENCE_MS,
      myVote: meId && v.votes.has(meId) ? v.votes.get(meId) : null,
    } : null,
    lastVoteResult: room.lastVoteResult,
    ranking: rankingOf(room),
    restartToken: room.restartToken,
    version: room.version,
    pageVersion: pageVersion(),
    // Retrato de recuperação: TV/celulares guardam no aparelho e, se
    // o servidor reiniciar (deploy), recriam a sala com o mesmo
    // código. Só vai quando algo mudou (opts.includeRecovery), para
    // o polling não carregar peso à toa.
    ...(opts.includeRecovery === false ? {} : { recovery: snapshotOf(room) }),
  };
}

function advance(room) {
  if (room.voting) { closeVoting(room); return; }
  startItem(room, room.queue.shift() || null);
  reorderQueue(room);
  touch(room);
}

/*
 * Recuperação de sala após reinício (pedido do Elder, 2026-12-29):
 * subir atualização não pode derrubar a festa. O disco do Render free
 * é efêmero e não há serviço externo novo, então quem guarda a sala
 * são os próprios aparelhos: TV e celulares salvam um retrato
 * (snapshot) no localStorage a cada mudança de estado. Se o servidor
 * reiniciar e a sala sumir, o primeiro aparelho que voltar recria a
 * sala com o MESMO código via POST /api/rooms/:code/restore; os
 * demais só entram (restauração idempotente, token confere).
 * Retrato vale 12h (mesmo TTL da sala): festa encerrada há muito
 * tempo não ressuscita. Como bônus, o servidor também grava os
 * retratos em disco (rooms-state.json) — ajuda em reinício do
 * processo na mesma máquina, mas deploy troca o disco, então a
 * recuperação de verdade é a dos aparelhos.
 * Segurança honesta: o código da sala já é a chave da festa (quem
 * tem o código entra); o token distingue a encarnação da sala e
 * impede retrato velho de sobrescrever/entrar numa sala nova com o
 * mesmo código. Tudo que vem no retrato é sanitizado e validado
 * contra o catálogo, com tetos de tamanho.
 */
const RECOVERY_TTL_MS = 12 * 60 * 60 * 1000;
function currentPositionSec(room) {
  if (!room.current || !room.currentDurationSec ||
      room.currentRemainingSec == null) return null;
  let remaining = room.currentRemainingSec;
  if (room.playing && room.progressAt) {
    remaining = Math.max(0, remaining - (Date.now() - room.progressAt) / 1000);
  }
  return Math.max(0, Math.round((room.currentDurationSec - remaining) * 10) / 10);
}
function snapshotItem(item) {
  return item ? {
    itemId: item.itemId, videoId: item.videoId, name: item.name,
    singerKey: item.singerKey, seq: item.seq,
  } : null;
}
// O que o retrato carrega — e o que NÃO carrega mais (2026-12-29):
// o retrato vai para todos os aparelhos da sala, então cada id aqui
// é visível p/ quem tem o código. Ficou só o necessário p/ restaurar
// a festa: token (autentica a encarnação da sala; sem ele qualquer
// retrato velho sobrescreveria uma sala nova), creatorId (só ele
// mexe nas configurações depois do restore) + creatorName (exibir
// antes de ele voltar), singerKey dos itens/contagens/ranking
// (rodízio justo, "meu pedido", remover o próprio item — p/ quem
// pediu com id de aparelho, a chave contém esse id; é o resíduo
// aceito) e eligible/votes da votação aberta (fechar agregando).
// Fora: controllerId (resolveController recalcula; configurações
// são do criador) e a lista de membros com ids (quem volta se
// reapresenta pela presença em segundos; quem não voltou não vota
// nem controla mesmo). Restore aceita retrato antigo COM
// members/controllerId (aparelhos da festa atual) sem quebrar.
function snapshotOf(room) {
  const now = Date.now();
  return {
    v: 1,
    code: room.code,
    token: room.recoveryToken,
    savedAt: now,
    version: room.version,
    seq: room.seq,
    restartToken: room.restartToken,
    playing: room.playing,
    pauseAfterVoting: room.pauseAfterVoting,
    current: room.current ? {
      ...snapshotItem(room.current),
      positionSec: currentPositionSec(room),
      durationSec: room.currentDurationSec,
      remainingSec: room.currentRemainingSec,
    } : null,
    queue: room.queue.map(snapshotItem),
    sungCounts: [...room.sungCounts.entries()],
    creatorId: room.creatorId,
    creatorName: room.creatorId
      ? (room.members.get(room.creatorId)?.name || room.creatorName) : null,
    settings: { ...room.settings },
    scores: [...room.scores.entries()],
    lastVoteResult: room.lastVoteResult,
    voting: room.voting ? {
      itemId: room.voting.itemId,
      singerKey: room.voting.singerKey,
      // singerId não vai: deriva do singerKey no restore.
      name: room.voting.name,
      videoId: room.voting.song?.videoId || null,
      eligible: [...room.voting.eligible],
      votes: [...room.voting.votes.entries()],
      remainingMs: Math.max(0, room.voting.endsAt - now),
      expiredMs: Math.max(0, now - room.voting.endsAt),
    } : null,
  };
}

const cleanId = (v, max = 64) => {
  const s = String(v ?? '').trim().slice(0, max);
  return s || null;
};
function sanitizeItem(raw, seenItems, seenVideos) {
  if (!raw || typeof raw !== 'object') return null;
  const itemId = cleanId(raw.itemId);
  const videoId = cleanId(raw.videoId, 20);
  // itemId volta p/ HTML de todos os celulares (data-remove): só o
  // formato que o servidor gera (UUID) ou equivalente seguro.
  if (!itemId || !/^[\w-]{1,64}$/.test(itemId) ||
      !videoId || !songsById.has(videoId)) return null;
  if (seenItems.has(itemId) || seenVideos.has(videoId)) return null;
  seenItems.add(itemId);
  seenVideos.add(videoId);
  return {
    itemId,
    videoId,
    name: String(raw.name || '').trim().slice(0, 30),
    singerKey: cleanId(raw.singerKey, 80) || `anon:${itemId}`,
    seq: Math.max(0, Math.min(1e9, Math.floor(Number(raw.seq) || 0))),
  };
}
// Recria a sala a partir do retrato. Devolve {room} ou {error, status}.
// Idempotente: se a sala já existe com o mesmo token, devolve a
// existente sem tocar em nada (vários aparelhos voltando ao mesmo
// tempo: o primeiro restaura, os demais só entram).
function restoreRoom(code, snap, token, me = {}) {
  if (!/^\d{4}$/.test(code)) return { error: 'Código de sala inválido.', status: 400 };
  if (!snap || typeof snap !== 'object' || snap.v !== 1 || snap.code !== code) {
    return { error: 'Retrato de recuperação inválido.', status: 400 };
  }
  const tok = cleanId(token, 128);
  if (!tok || tok.length < 16 || snap.token !== tok) {
    return { error: 'Token de recuperação não confere.', status: 403 };
  }
  const savedAt = Number(snap.savedAt);
  const age = Date.now() - savedAt;
  if (!isFinite(savedAt) || age > RECOVERY_TTL_MS || age < -5 * 60 * 1000) {
    return { error: 'Essa festa já encerrou há muito tempo.', status: 410 };
  }
  const existing = rooms.get(code);
  if (existing) {
    if (existing.recoveryToken !== tok) {
      return { error: 'Esse código já é de outra festa agora.', status: 409 };
    }
    // Quem voltou consta presente (criador que volta reassume).
    const meId = cleanId(me.id);
    if (meId) {
      const m = existing.members.get(meId);
      if (m) { m.lastSeen = Date.now(); m.gone = false; m.away = false; }
      else if (existing.members.size < MAX_MEMBERS) {
        existing.members.set(meId, {
          name: String(me.name || '').trim().slice(0, 30) || 'Convidado',
          lastSeen: Date.now(), gone: false, away: false,
        });
      }
    }
    return { room: existing, restored: false };
  }
  if (rooms.size >= MAX_ROOMS) {
    return { error: 'Muitas salas agora. Espera um minutinho.', status: 429 };
  }
  const room = createRoom(code, tok);
  // Configurações (whitelist)
  const s = snap.settings && typeof snap.settings === 'object' ? snap.settings : {};
  room.settings = {
    queueMode: s.queueMode === 'order' ? 'order' : 'smart',
    voting: s.voting !== false,
    ranking: s.ranking !== false,
    reactions: s.reactions !== false,
    ambient: s.ambient !== false,
  };
  room.creatorId = cleanId(snap.creatorId);
  // Retrato novo não traz controllerId (recalcula); antigo traz e é
  // aceito p/ não quebrar aparelhos com retrato da festa atual.
  room.controllerId = cleanId(snap.controllerId) || room.creatorId;
  room.creatorName = String(snap.creatorName || '').trim().slice(0, 30) || null;
  room.pauseAfterVoting = snap.pauseAfterVoting === true;
  room.seq = Math.max(0, Math.min(1e9, Math.floor(Number(snap.seq) || 0)));
  room.restartToken = Math.max(0, Math.floor(Number(snap.restartToken) || 0));
  room.version = Math.max(0, Math.floor(Number(snap.version) || 0)) + 1;
  // Membros: retrato novo não traz a lista (quem volta se reapresenta
  // pela presença); retrato antigo traz e é aceito, mas presença só
  // de quem voltou — ninguém finge estar na sala sem reconectar.
  const meId = cleanId(me.id);
  for (const m of (Array.isArray(snap.members) ? snap.members : []).slice(0, MAX_MEMBERS)) {
    const id = cleanId(m?.id);
    if (!id || room.members.has(id)) continue;
    room.members.set(id, {
      name: String(m.name || '').trim().slice(0, 30) || 'Convidado',
      lastSeen: id === meId ? Date.now() : 0,
      gone: id !== meId,
      away: id !== meId,
    });
  }
  if (meId && !room.members.has(meId)) {
    room.members.set(meId, {
      name: String(me.name || '').trim().slice(0, 30) || 'Convidado',
      lastSeen: Date.now(),
      gone: false,
      away: false,
    });
  }
  if (!room.creatorId && meId) { room.creatorId = meId; room.controllerId = meId; }
  if (meId && meId === room.creatorId && me.name) {
    room.creatorName = String(me.name).trim().slice(0, 30) || room.creatorName;
  }
  // Rodízio e ranking da noite
  for (const e of (Array.isArray(snap.sungCounts) ? snap.sungCounts : []).slice(0, 500)) {
    const key = cleanId(Array.isArray(e) ? e[0] : null, 80);
    const n = Math.floor(Number(Array.isArray(e) ? e[1] : 0));
    if (key && n > 0) room.sungCounts.set(key, Math.min(n, 10000));
  }
  for (const e of (Array.isArray(snap.scores) ? snap.scores : []).slice(0, MAX_MEMBERS)) {
    const key = cleanId(Array.isArray(e) ? e[0] : null, 80);
    const val = Array.isArray(e) ? e[1] : null;
    const count = Math.floor(Number(val?.count));
    const total = Number(val?.total);
    if (!key || !(count >= 1) || !isFinite(total)) continue;
    room.scores.set(key, {
      name: String(val.name || '').trim().slice(0, 30) || 'Cantor',
      count: Math.min(count, 10000),
      total: Math.max(count, Math.min(total, count * 5)),
    });
  }
  const lv = snap.lastVoteResult;
  room.lastVoteResult = lv && typeof lv === 'object' ? {
    name: String(lv.name || '').trim().slice(0, 30),
    song: lv.song?.videoId && songsById.has(lv.song.videoId)
      ? publicSong(songsById.get(lv.song.videoId)) : null,
    average: isFinite(Number(lv.average)) ? Number(lv.average) : null,
    votes: Math.max(0, Math.floor(Number(lv.votes) || 0)),
    at: Math.min(Date.now(), Math.max(0, Number(lv.at) || 0)),
  } : null;
  // Fila e música atual, validadas contra o catálogo
  const seenItems = new Set(), seenVideos = new Set();
  room.queue = (Array.isArray(snap.queue) ? snap.queue : [])
    .slice(0, MAX_QUEUE)
    .map((raw) => sanitizeItem(raw, seenItems, seenVideos))
    .filter(Boolean);
  const currentRaw = snap.current && typeof snap.current === 'object' ? snap.current : null;
  const current = currentRaw ? sanitizeItem(currentRaw, seenItems, seenVideos) : null;
  room.seq = Math.max(room.seq,
    ...room.queue.map((i) => i.seq), current ? current.seq : 0);
  reorderQueue(room);
  const elapsedSec = snap.playing ? Math.max(0, age / 1000) : 0;
  if (snap.voting && typeof snap.voting === 'object' && room.settings.voting) {
    // Votação aberta quando o servidor caiu: relógio pausa durante a
    // queda (remainingMs) ou, se já tinha vencido, fecha agregando
    // os votos já dados e avança.
    const v = snap.voting;
    const eligible = (Array.isArray(v.eligible) ? v.eligible : [])
      .map((id) => cleanId(id)).filter(Boolean).slice(0, MAX_MEMBERS);
    const votes = new Map();
    for (const e of (Array.isArray(v.votes) ? v.votes : []).slice(0, MAX_MEMBERS)) {
      const id = cleanId(Array.isArray(e) ? e[0] : null);
      const stars = Math.floor(Number(Array.isArray(e) ? e[1] : 0));
      if (id && stars >= 1 && stars <= 5) votes.set(id, stars);
    }
    const singerKeyVoto = cleanId(v.singerKey, 80) || 'anon:restaurada';
    room.voting = {
      itemId: /^[\w-]{1,64}$/.test(cleanId(v.itemId) || '')
        ? cleanId(v.itemId) : 'restaurada',
      singerKey: singerKeyVoto,
      // Retrato novo omite singerId: deriva do singerKey. Antigo traz.
      singerId: cleanId(v.singerId) ||
        (singerKeyVoto.startsWith('id:') ? singerKeyVoto.slice(3) : null),
      name: String(v.name || '').trim().slice(0, 30) || 'quem cantou',
      song: v.videoId && songsById.has(v.videoId)
        ? publicSong(songsById.get(v.videoId)) : null,
      endsAt: Date.now() + Math.min(VOTE_MS, Math.max(0, Number(v.remainingMs) || 0)),
      eligible,
      votes,
    };
    if (current) room.queue.unshift(current); // não perde a música
    reorderQueue(room);
    if (!(Number(v.remainingMs) > 0)) closeVoting(room);
  } else if (current) {
    const duration = Number(currentRaw.durationSec);
    const position = Number(currentRaw.positionSec);
    const hasPos = isFinite(position) && position >= 0;
    const posNow = hasPos ? position + elapsedSec : null;
    if (isFinite(duration) && duration > 0 && posNow != null && posNow > duration + 5) {
      // A música terminou na TV enquanto o servidor estava fora:
      // abre a votação dela (se houver plateia no retrato) ou avança.
      const singerId = current.singerKey.startsWith('id:')
        ? current.singerKey.slice(3) : null;
      const eligible = [...room.members.keys()].filter((id) => id !== singerId);
      if (room.settings.voting && room.members.size >= 2 && eligible.length) {
        room.voting = {
          itemId: current.itemId,
          singerKey: current.singerKey,
          singerId,
          name: current.name || 'quem cantou',
          song: publicSong(songsById.get(current.videoId)),
          endsAt: Date.now() + VOTE_MS,
          eligible,
          votes: new Map(),
        };
        room.current = null;
        room.playing = false;
      } else {
        startItem(room, room.queue.shift() || null);
        reorderQueue(room);
      }
    } else {
      // Retoma do ponto aproximado (posição do retrato + tempo da
      // queda, se estava tocando). Sem posição conhecida, recomeça.
      room.current = current;
      room.playing = snap.playing === true;
      room.currentDurationSec = isFinite(duration) && duration > 0 && duration <= 3600
        ? duration : (durationByVideoId.get(current.videoId) || null);
      room.currentRemainingSec = room.currentDurationSec && posNow != null
        ? Math.max(2, room.currentDurationSec - Math.min(posNow, room.currentDurationSec - 2))
        : (Number(currentRaw.remainingSec) > 0
          ? Math.min(3600, Number(currentRaw.remainingSec))
          : (room.currentDurationSec || AVG_SONG_SEC));
      room.progressAt = Date.now();
    }
  }
  room.updatedAt = Date.now();
  scheduleRoomsSave();
  console.log(`[recuperação] sala ${code} restaurada ` +
    `(fila=${room.queue.length}, atual=${room.current?.videoId || '-'}, ` +
    `votação=${Boolean(room.voting)})`);
  return { room, restored: true };
}

// Bônus no servidor: retratos em disco p/ reinício do processo na
// mesma máquina. Deploy troca o disco (efêmero), então isto NÃO
// substitui a recuperação pelos aparelhos — só cobre crash/restart.
const ROOMS_STATE_PATH = process.env.ROOMS_STATE_PATH ||
  path.join(__dirname, 'rooms-state.json');
let roomsSaveTimer = null;
function scheduleRoomsSave() {
  clearTimeout(roomsSaveTimer);
  roomsSaveTimer = setTimeout(() => {
    const tmp = `${ROOMS_STATE_PATH}.tmp`;
    const data = JSON.stringify({ rooms: [...rooms.values()].map(snapshotOf) });
    fs.writeFile(tmp, data, (err) => {
      if (err) return console.error('[salas] não salvou:', err.message);
      fs.rename(tmp, ROOMS_STATE_PATH, () => {});
    });
  }, 1000);
  roomsSaveTimer.unref?.();
}
function loadRoomsFromDisk() {
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(ROOMS_STATE_PATH, 'utf8'));
  } catch { return; } // sem arquivo (disco novo): aparelhos restauram
  for (const snap of (Array.isArray(saved.rooms) ? saved.rooms : []).slice(0, MAX_ROOMS)) {
    if (snap?.code && snap?.token) restoreRoom(snap.code, snap, snap.token, {});
  }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  const gzip = body.length > 1024 &&
    /\bgzip\b/.test(res._req?.headers['accept-encoding'] || '');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
    Vary: 'Accept-Encoding',
    ...SECURITY_HEADERS,
  });
  res.end(gzip ? zlib.gzipSync(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      data += chunk;
      if (data.length > 64 * 1024) {
        settled = true;
        reject(new Error('Corpo da requisição grande demais.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!data) return resolve({});
      try {
        const parsed = JSON.parse(data);
        // null/array/número/string não são corpo válido: normaliza
        // p/ {} em vez de vazar erro interno ("Cannot read
        // properties of null") nos endpoints.
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? parsed : {});
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    req.on('error', (err) => { if (!settled) { settled = true; reject(err); } });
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

const staticCache = new Map(); // filePath -> {mtimeMs,size,content,gzip,etag}
// Versão da página = hash do index.html. Vai injetada no HTML servido
// e em todo estado da sala: se um deploy publicar página nova, TV e
// celulares percebem e se atualizam num momento seguro (celular fora
// de digitação/config/votação; TV só entre músicas).
let pageVersionCache = { mtimeMs: 0, size: 0, version: 'dev' };
function pageVersion() {
  try {
    const fp = path.join(PUBLIC_DIR, 'index.html');
    const st = fs.statSync(fp);
    if (st.mtimeMs !== pageVersionCache.mtimeMs || st.size !== pageVersionCache.size) {
      const hash = crypto.createHash('sha256')
        .update(fs.readFileSync(fp)).digest('hex').slice(0, 12);
      pageVersionCache = { mtimeMs: st.mtimeMs, size: st.size, version: hash };
    }
  } catch { /* sem index: mantém a anterior */ }
  return pageVersionCache.version;
}
function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.join(PUBLIC_DIR, rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  const entregar = (fp) => {
    fs.stat(fp, (err, st) => {
      if (err || !st.isFile()) {
        // SPA fallback: qualquer rota desconhecida abre o app.
        if (fp !== path.join(PUBLIC_DIR, 'index.html')) {
          return entregar(path.join(PUBLIC_DIR, 'index.html'));
        }
        res.writeHead(404);
        return res.end('Not found');
      }
      let entry = staticCache.get(fp);
      if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
        let content = fs.readFileSync(fp);
        if (fp === path.join(PUBLIC_DIR, 'index.html')) {
          content = Buffer.from(
            content.toString('utf8').replaceAll('__PALCO_PAGE_VERSION__', pageVersion()));
        }
        entry = {
          mtimeMs: st.mtimeMs, size: st.size, content,
          gzip: content.length > 1024 ? zlib.gzipSync(content) : null,
          etag: `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`,
        };
        staticCache.set(fp, entry);
      }
      const headers = {
        'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream',
        'Cache-Control': 'no-cache', // revalida sempre, mas 304 não baixa o corpo
        ETag: entry.etag,
        Vary: 'Accept-Encoding',
        ...SECURITY_HEADERS,
      };
      if (req.headers['if-none-match'] === entry.etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      const gzip = entry.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      if (gzip) headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      res.end(gzip ? entry.gzip : entry.content);
    });
  };
  entregar(filePath);
}

// Leitura e limpeza da revisão semanal (error-log/suggestions):
// exigem o header da revisão. Com ERROR_LOG_TOKEN configurado, aceita
// Bearer ou o mesmo header com o token; sem token, o header fixo que
// tools/revisao_semanal.py já manda.
function reviewAuthorized(req) {
  const token = process.env.ERROR_LOG_TOKEN;
  if (token) {
    return req.headers.authorization === `Bearer ${token}` ||
      req.headers['x-error-log-admin'] === token;
  }
  return req.headers['x-error-log-admin'] === 'palco-livre-revisao';
}

async function handleApi(req, res, url) {
  res._req = req;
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

  if (req.method === 'GET' && url.pathname === '/api/meta') {
    return sendJson(res, 200, { ...catalogMeta, pageVersion: pageVersion() });
  }

  if (req.method === 'GET' && url.pathname === '/api/search') {
    const limit = Math.min(300, Math.max(1, Number(url.searchParams.get('limit')) || 150));
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const params = {
      q: url.searchParams.get('q') || '',
      artist: url.searchParams.get('artist') || '',
      origin: url.searchParams.get('origin') || '',
      style: url.searchParams.get('style') || '',
      limit,
      offset,
    };
    // Mesma busca de vários celulares/salas: resposta pronta (corpo e
    // gzip) em cache LRU. Catálogo fixo por processo, sem invalidação.
    const cacheKey = [norm(params.q), norm(params.artist), params.origin,
      params.style, limit, offset].join('|');
    let cached = lruGet(searchCache, cacheKey);
    if (!cached) {
      const body = Buffer.from(JSON.stringify(searchCatalog(params)));
      cached = { body, gzip: body.length > 1024 ? zlib.gzipSync(body) : null };
      lruSet(searchCache, cacheKey, cached, 300);
    }
    const gzip = cached.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
      Vary: 'Accept-Encoding',
      ...SECURITY_HEADERS,
    });
    return res.end(gzip ? cached.gzip : cached.body);
  }

  if (req.method === 'GET' && url.pathname === '/api/artists') {
    const termo = norm(String(url.searchParams.get('q') || '').slice(0, 80));
    if (termo.length < 2) return sendJson(res, 200, { artists: [] });
    const termosArt = tokensDe(termo).slice(0, 6).map((t) => APELIDOS[t] || t);
    const pontuados = [];
    for (const a of artistIndex) {
      if (a.norm.includes(termo)) { pontuados.push({ a, p: 0 }); continue; }
      const toks = tokensDe(a.norm);
      let p = 0, ok = true;
      for (const t of termosArt) {
        let melhor = null;
        for (const tok of toks) {
          const q = qualidadeToken(t, tok);
          if (q !== null && (melhor === null || q < melhor)) melhor = q;
        }
        if (melhor === null) { ok = false; break; }
        p += melhor + 1;
      }
      if (ok) pontuados.push({ a, p });
    }
    pontuados.sort((x, y) => x.p - y.p || y.a.n - x.a.n);
    return sendJson(res, 200, {
      artists: pontuados.slice(0, 60).map(({ a }) => a.nome),
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/suggest-song') {
    if (!errorReportAllowed(req)) {
      return sendJson(res, 429, { error: 'Muitas sugestões seguidas. Espera um pouquinho.' });
    }
    const body = await readBody(req);
    const entry = recordSuggestion(body || {});
    if (!entry) {
      return sendJson(res, 400, { error: 'Escreve o nome da música para sugerir.' });
    }
    return sendJson(res, 201, { ok: true, suggestion: entry });
  }

  if (req.method === 'GET' && url.pathname === '/api/suggestions') {
    if (!reviewAuthorized(req)) {
      return sendJson(res, 403, { error: 'Leitura só pela revisão semanal.' });
    }
    const list = [...suggestions.values()]
      .sort((a, b) => b.count - a.count || String(b.lastAt).localeCompare(String(a.lastAt)));
    return sendJson(res, 200, { total: list.length, suggestions: list });
  }

  if (req.method === 'POST' && url.pathname === '/api/suggestions/clear') {
    if (!reviewAuthorized(req)) {
      return sendJson(res, 403, { error: 'Limpeza só pela revisão semanal.' });
    }
    const body = await readBody(req);
    let removed = 0;
    if (body?.all === true) {
      removed = suggestions.size;
      suggestions.clear();
    } else {
      for (const key of Array.isArray(body?.keys) ? body.keys : []) {
        if (suggestions.delete(String(key))) removed += 1;
      }
    }
    saveSuggestions();
    return sendJson(res, 200, { ok: true, removed, total: suggestions.size });
  }

  if (req.method === 'POST' && url.pathname === '/api/report-error') {
    if (!errorReportAllowed(req)) {
      return sendJson(res, 429, { error: 'Muitos relatos de erro agora.' });
    }
    const body = await readBody(req);
    const entry = recordPlaybackError({
      videoId: body.videoId,
      code: body.code,
      source: body.source,
      title: body.title,
      artist: body.artist,
      skipped: body.skipped === true,
      // body.room é aceito mas não guardado: log sem dado pessoal.
    });
    if (!entry) return sendJson(res, 400, { error: 'videoId inválido.' });
    return sendJson(res, 201, { ok: true, videoId: entry.videoId, count: entry.count });
  }

  if (req.method === 'GET' && url.pathname === '/api/error-log') {
    if (!reviewAuthorized(req)) {
      return sendJson(res, 403, { error: 'Leitura só pela revisão semanal.' });
    }
    const errors = [...errorLog.values()]
      .sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
    return sendJson(res, 200, {
      total: errors.length,
      generatedAt: new Date().toISOString(),
      persistence: 'memória + arquivo no disco do servidor (efêmero no Render free: restart/redeploy apaga)',
      errors,
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/error-log/clear') {
    // Limpeza é da revisão semanal, não do uso comum.
    if (!reviewAuthorized(req)) {
      return sendJson(res, 403, { error: 'Limpeza só pela revisão semanal.' });
    }
    const body = await readBody(req);
    let removed = 0;
    if (body.all === true) {
      removed = errorLog.size;
      errorLog.clear();
    } else {
      for (const id of Array.isArray(body.videoIds) ? body.videoIds.slice(0, 1000) : []) {
        if (errorLog.delete(String(id))) removed += 1;
      }
    }
    saveErrorLog();
    return sendJson(res, 200, { ok: true, removed, total: errorLog.size });
  }

  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    if (rooms.size >= MAX_ROOMS || !roomCreateAllowed(req)) {
      return sendJson(res, 429, { error: 'Muitas salas criadas agora. Espera um minutinho e tenta de novo.' });
    }
    const room = createRoom();
    const body = await readBody(req).catch(() => ({}));
    const cid = String(body?.creatorId || '').trim().slice(0, 64);
    if (cid) { room.creatorId = cid; room.controllerId = cid; }
    return sendJson(res, 201, publicState(room, cid));
  }

  if (parts[1] === 'rooms' && parts[2]) {
    // Restauração pós-reinício: a sala pode não existir (é o ponto).
    if (req.method === 'POST' && parts[3] === 'restore') {
      if (!rooms.has(parts[2]) && !roomCreateAllowed(req)) {
        return sendJson(res, 429, { error: 'Muitas tentativas agora. Espera um minutinho.' });
      }
      const body = await readBody(req);
      const result = restoreRoom(parts[2], body.snapshot, body.token, body.me || {});
      if (result.error) return sendJson(res, result.status, { error: result.error });
      const meId = cleanId(body.me?.id) || '';
      return sendJson(res, result.restored ? 201 : 200, {
        ...publicState(result.room, meId),
        restored: result.restored,
      });
    }
    const room = rooms.get(parts[2]);
    if (!room) return sendJson(res, 404, { error: 'Sala não encontrada. Confira o código.' });

    if (req.method === 'GET' && parts[3] === 'state') {
      // Retrato só quando a versão mudou p/ quem pergunta (banda).
      const known = url.searchParams.get('v');
      return sendJson(res, 200, publicState(room, url.searchParams.get('me') || '', {
        includeRecovery: known === null || Number(known) !== room.version,
      }));
    }

    if (req.method === 'POST' && parts[3] === 'progress') {
      const body = await readBody(req);
      // Só a música atual (itemId confere) e no ritmo da TV (relata a
      // cada 5s): teto de 1 informe/2s por sala limita relato falso
      // repetido sem exigir token novo da TV já aberta. Quem tem o
      // código já entra na festa e controla a reprodução, então isto
      // é contenção, não autenticação.
      const agora = Date.now();
      if (room.current && body.itemId === room.current.itemId &&
          agora - room.lastProgressReportAt >= 2000) {
        room.lastProgressReportAt = agora;
        const remaining = Number(body.remainingSec);
        const duration = Number(body.durationSec);
        if (isFinite(duration) && duration > 0 && duration <= 3600) {
          room.currentDurationSec = Math.round(duration);
          if (durationByVideoId.size >= 20000) durationByVideoId.clear();
          durationByVideoId.set(room.current.videoId, Math.round(duration));
        }
        if (isFinite(remaining) && remaining >= 0 && remaining <= 3600) {
          // Restante nunca passa da duração conhecida (+ folga).
          room.currentRemainingSec = room.currentDurationSec
            ? Math.min(remaining, room.currentDurationSec + 5)
            : remaining;
          room.progressAt = agora;
        }
        scheduleRoomsSave(); // posição p/ retomar se o processo cair
      }
      // Sem bump de versão: progresso não redesenha a tela de ninguém;
      // a estimativa é recalculada a cada leitura de estado.
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && parts[3] === 'presence') {
      const body = await readBody(req);
      const id = String(body.id || '').slice(0, 64);
      if (!id) return sendJson(res, 400, { error: 'Presença sem identificação.' });
      const name = String(body.name || '').trim().slice(0, 30) || 'Convidado';
      const now = Date.now();
      // Quem some (celular bloqueado) vira "away", não "gone": gone é
      // só quem saiu de verdade (leave) ou não voltou após restore.
      // A distinção importa: plateia de tela apagada continua votando
      // e controlando; quem saiu, não. O registro fica nos dois casos.
      for (const m of room.members.values()) {
        if (m.lastSeen && now - m.lastSeen >= PRESENCE_MS && !m.away && !m.gone) {
          m.away = true;
          room.version += 1;
        }
      }
      if (body.leave === true) {
        const m = room.members.get(id);
        if (m && !m.gone) {
          m.gone = true; m.away = false; m.lastSeen = 0; room.version += 1;
        }
        room.updatedAt = now;
        scheduleRoomsSave();
        return sendJson(res, 200, publicState(room, id, {
          includeRecovery: Number(body.knownVersion) !== room.version,
        }));
      }
      const existing = room.members.get(id);
      if (!existing && room.members.size >= MAX_MEMBERS) {
        // Abre vaga tirando um ausente (nunca criador/controlador).
        for (const [mid, m] of room.members) {
          if ((m.gone || m.away) && mid !== room.creatorId && mid !== room.controllerId) {
            room.members.delete(mid);
            break;
          }
        }
        if (room.members.size >= MAX_MEMBERS) {
          return sendJson(res, 429, { error: 'Sala cheia.' });
        }
      }
      if (!existing || existing.name !== name || existing.gone || existing.away) {
        room.version += 1;
      }
      room.members.set(id, { name, lastSeen: now, gone: false, away: false });
      // Primeiro celular que entra cria a festa: vira o criador e
      // fica com o controle e as configurações.
      if (!room.creatorId) { room.creatorId = id; room.controllerId = id; room.version += 1; }
      if (id === room.creatorId) room.creatorName = name;
      room.updatedAt = now;
      scheduleRoomsSave();
      return sendJson(res, 200, publicState(room, id, {
        includeRecovery: Number(body.knownVersion) !== room.version,
      }));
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
      if (room.queue.length >= MAX_QUEUE) {
        return sendJson(res, 429, { error: 'A fila está cheia. Espera tocar algumas músicas.' });
      }
      const embedCode = await embedStatus(song.videoId);
      if (embedCode === 401 || embedCode === 403) {
        // Guarda recusou: entra no log para a revisão semanal substituir.
        recordPlaybackError({ videoId: song.videoId, code: embedCode, source: 'oembed' });
        return sendJson(res, 422, { error: 'O dono deste vídeo desativou a reprodução em outros sites. Escolhe outra versão da música.' });
      }
      // Outro celular pode ter pedido a mesma música (ou lotado a
      // fila) enquanto o oEmbed respondia: reconfere os dois tetos.
      if ((room.current && room.current.videoId === song.videoId) ||
          room.queue.some((i) => i.videoId === song.videoId)) {
        return sendJson(res, 409, { error: 'Essa música já está tocando ou na fila.' });
      }
      if (room.queue.length >= MAX_QUEUE) {
        return sendJson(res, 429, { error: 'A fila está cheia. Espera tocar algumas músicas.' });
      }
      const itemId = crypto.randomUUID();
      const item = {
        itemId,
        videoId: song.videoId,
        name,
        singerKey: singerKeyOf(body, itemId),
        seq: ++room.seq,
      };
      const sid = String(body.singerId || '').trim().slice(0, 64);
      if (sid && !room.creatorId) {
        room.creatorId = sid; room.controllerId = sid;
        if (name) room.creatorName = name;
        if (!room.members.has(sid)) {
          room.members.set(sid, {
            name: name || 'Convidado', lastSeen: Date.now(), gone: false, away: false,
          });
        }
      }
      if (!room.current && !room.voting) {
        startItem(room, item);
      } else {
        room.queue.push(item);
        reorderQueue(room);
      }
      touch(room);
      return sendJson(res, 201, publicState(room, body.singerId || ''));
    }

    if (req.method === 'DELETE' && parts[3] === 'queue' && parts[4]) {
      const me = url.searchParams.get('me') || '';
      resolveController(room);
      const alvo = room.queue.find((i) => i.itemId === parts[4]);
      if (alvo && me !== room.controllerId && alvo.singerKey !== `id:${me}`) {
        return sendJson(res, 403, { error: 'Só quem pediu ou quem criou a sala remove da fila.' });
      }
      const before = room.queue.length;
      room.queue = room.queue.filter((i) => i.itemId !== parts[4]);
      if (room.queue.length === before) {
        return sendJson(res, 404, { error: 'Item não está mais na fila.' });
      }
      reorderQueue(room);
      touch(room);
      return sendJson(res, 200, publicState(room, url.searchParams.get('me') || ''));
    }


    if (req.method === 'POST' && parts[3] === 'settings') {
      const body = await readBody(req);
      // Só o criador, mesmo de tela bloqueada: o substituto temporário
      // (controllerId) não herda a engrenagem.
      if (!body.singerId || body.singerId !== room.creatorId) {
        return sendJson(res, 403, { error: 'As configurações são de quem criou a sala.' });
      }
      if (body.queueMode !== undefined) {
        if (!['smart', 'order'].includes(body.queueMode)) {
          return sendJson(res, 400, { error: 'Modo de fila desconhecido.' });
        }
        room.settings.queueMode = body.queueMode;
        reorderQueue(room);
      }
      for (const key of ['voting', 'ranking', 'reactions', 'ambient']) {
        if (body[key] !== undefined) room.settings[key] = body[key] === true;
      }
      if (!room.settings.voting && room.voting) closeVoting(room);
      touch(room);
      return sendJson(res, 200, publicState(room, body.singerId));
    }

    if (req.method === 'GET' && parts[3] === 'reactions') {
      const since = Number(url.searchParams.get('since')) || 0;
      return sendJson(res, 200, {
        reactions: room.reactions.filter((r) => r.seq > since && Date.now() - r.at < 15000),
        reactionSeq: room.reactionSeq,
        reactionBursts: room.reactionBursts.filter((b) => Date.now() - b.at < 15000),
      });
    }

    if (req.method === 'POST' && parts[3] === 'reactions') {
      const body = await readBody(req);
      if (!room.settings.reactions) {
        return sendJson(res, 403, { error: 'As reações estão desligadas nesta sala.' });
      }
      const emoji = String(body.emoji || '');
      if (!REACTION_EMOJIS.includes(emoji)) {
        return sendJson(res, 400, { error: 'Emoji de reação desconhecido.' });
      }
      const id = String(body.id || '').slice(0, 64);
      const membroReacao = id ? room.members.get(id) : null;
      if (!membroReacao || membroReacao.gone) {
        return sendJson(res, 403, { error: 'Entra na sala pelo celular para reagir.' });
      }
      const now = Date.now();
      // Sem trava prática: nenhum intervalo mínimo entre apertos e
      // nenhum limite que uma pessoa alcance. O teto abaixo só existe
      // contra loop automatizado; acima dele, descarta em silêncio
      // (sem mensagem de "chega de emojis" para ninguém).
      const hits = (room.reactionHits.get(id) || [])
        .filter((t) => now - t < REACTION_TECH_WINDOW_MS);
      if (hits.length >= REACTION_TECH_LIMIT) {
        return sendJson(res, 201, { ok: true, seq: room.reactionSeq, dropped: true });
      }
      hits.push(now);
      room.reactionHits.set(id, hits);
      room.reactionSeq += 1;
      room.reactions.push({ seq: room.reactionSeq, emoji, at: now });
      room.reactions = room.reactions.filter((r) => now - r.at < 15000).slice(-400);
      // Explosão estilo live: mesmo emoji BURST_COUNT vezes na janela,
      // somando todo mundo na sala, com respiro por emoji.
      let burst = null;
      const recentes = room.reactions
        .filter((r) => r.emoji === emoji && now - r.at < BURST_WINDOW_MS).length;
      if (recentes >= BURST_COUNT &&
          now - (room.lastBurstAt.get(emoji) || 0) >= BURST_COOLDOWN_MS) {
        room.lastBurstAt.set(emoji, now);
        room.reactionBurstSeq += 1;
        burst = { id: room.reactionBurstSeq, emoji, at: now, count: recentes };
        room.reactionBursts.push(burst);
        room.reactionBursts = room.reactionBursts
          .filter((b) => now - b.at < 15000).slice(-20);
      }
      room.updatedAt = now;
      // Sem bump de versão: reação não redesenha a tela de ninguém;
      // a TV lê reactionSeq a cada poll e flutua as novas na lateral.
      return sendJson(res, 201, { ok: true, seq: room.reactionSeq, burst });
    }

    if (req.method === 'POST' && parts[3] === 'vote') {
      const body = await readBody(req);
      maybeCloseVoting(room);
      if (!room.voting) {
        return sendJson(res, 409, { error: 'A votação já fechou.' });
      }
      const id = String(body.id || '').slice(0, 64);
      const stars = Number(body.stars);
      if (!id || !Number.isInteger(stars) || stars < 1 || stars > 5) {
        return sendJson(res, 400, { error: 'Voto de 1 a 5 estrelas.' });
      }
      if (id === room.voting.singerId) {
        return sendJson(res, 403, { error: 'Quem cantou não vota em si.' });
      }
      // Só membro da festa vota: presente ou na janela larga de 15min
      // (celular bloqueado durante a música; away pode, gone não).
      // Id inventado não entra nem como elegível.
      const votante = room.members.get(id);
      if (!votante || votante.gone || !votante.lastSeen ||
          Date.now() - votante.lastSeen >= VOTE_AUDIENCE_MS) {
        return sendJson(res, 403, { error: 'Só quem está na festa vota.' });
      }
      // Membro que apareceu para votar entra na conta, mesmo se não
      // estava na lista inicial de plateia (voltou com o celular agora).
      if (!room.voting.eligible.includes(id)) room.voting.eligible.push(id);
      room.voting.votes.set(id, stars);
      room.version += 1;
      room.updatedAt = Date.now();
      // Todos os elegíveis votaram: fecha e a festa anda.
      if (room.voting.eligible.every((eid) => room.voting.votes.has(eid))) {
        closeVoting(room);
      }
      return sendJson(res, 200, publicState(room, id));
    }

    if (req.method === 'POST' && parts[3] === 'control') {
      const body = await readBody(req);
      resolveController(room);
      const daTv = body.source === 'tv';
      // Controles de reprodução p/ todos os participantes da festa
      // (Elder, 2026-12-29); 'ended' continua só da TV/controlador,
      // p/ ninguém pular a votação avisando fim falso.
      // source:'tv' sem token (TV já aberta não tem segredo p/
      // apresentar): só as ações que a TV de verdade usa — 'ended'
      // (itemId conferido abaixo) e 'next' p/ pular vídeo que não
      // tocou (itemId, quando vem, precisa ser o da música atual;
      // página antiga da TV não manda itemId no next e continua
      // funcionando). Play/pause/restart via 'tv' não existe na UI
      // da TV e agora é recusado: quem pausa é participante.
      // Resíduo honesto: quem tem o código entra na festa e controla
      // como participante de qualquer jeito — o código é a chave.
      const membro = body.singerId ? room.members.get(body.singerId) : null;
      const participante = Boolean(membro && !membro.gone);
      const comControle = Boolean(body.singerId) && body.singerId === room.controllerId;
      if (!['play', 'pause', 'restart', 'next', 'ended'].includes(body.action)) {
        return sendJson(res, 400, { error: 'Ação desconhecida.' });
      }
      const tvPode = daTv && (body.action === 'ended' ||
        (body.action === 'next' &&
          (!body.itemId || body.itemId === room.current?.itemId ||
           body.itemId === room.voting?.itemId)));
      if (!tvPode && !(participante && body.action !== 'ended') && !comControle) {
        return sendJson(res, 403, {
          error: 'Entra na sala pelo celular para usar os controles.',
        });
      }
      switch (body.action) {
        case 'play':
          room.pauseAfterVoting = false; // play na votação cancela o pause
          if (room.current) room.playing = true;
          room.progressAt = Date.now();
          break;
        case 'pause':
          if (room.voting) {
            // Pausar na votação: a próxima entra pausada (startItem
            // consome a flag ao fechar a votação).
            room.pauseAfterVoting = true;
          } else if (room.playing && room.currentRemainingSec != null && room.progressAt) {
            room.currentRemainingSec = Math.max(0,
              room.currentRemainingSec - (Date.now() - room.progressAt) / 1000);
          }
          room.playing = false;
          room.progressAt = Date.now();
          break;
        case 'restart':
          room.pauseAfterVoting = false;
          if (room.current) {
            room.restartToken += 1;
            room.playing = true;
            room.currentRemainingSec = room.currentDurationSec || AVG_SONG_SEC;
            room.progressAt = Date.now();
            room.lastProgressReportAt = 0; // TV relata a posição nova já
          }
          break;
        case 'next':
          advance(room);
          return sendJson(res, 200, publicState(room, body.singerId || ''));
        case 'ended':
          // Só avança se o fim é da música que a TV diz que terminou
          // (evita pular duas vezes se dois aparelhos avisarem).
          // Fim natural abre a votação (se ligada e com plateia);
          // sem votação, avança direto como antes.
          if (room.current && body.itemId === room.current.itemId) {
            const finished = room.current;
            if (!openVoting(room, finished)) advance(room);
          }
          return sendJson(res, 200, publicState(room, body.singerId || ''));
        default:
          return sendJson(res, 400, { error: 'Ação desconhecida.' });
      }
      touch(room);
      return sendJson(res, 200, publicState(room, body.singerId || ''));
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
    // Erros esperados do corpo da requisição têm mensagem própria;
    // o resto não vaza detalhe interno p/ o cliente.
    if (/^(JSON inválido|Corpo da requisição)/.test(err.message || '')) {
      return sendJson(res, 400, { error: err.message });
    }
    console.error('[api]', err);
    return sendJson(res, 500, { error: 'Erro inesperado. Tenta de novo.' });
  }
});

// Limpeza de salas velhas (12h sem atividade).
setInterval(() => {
  const now = Date.now();
  let mudou = false;
  for (const [code, room] of rooms) {
    if (now - room.updatedAt > ROOM_TTL_MS) { rooms.delete(code); mudou = true; }
  }
  if (mudou) scheduleRoomsSave();
}, 30 * 60 * 1000).unref();

// Reinício do processo na mesma máquina: salas voltam do disco.
// Deploy troca o disco — aí quem restaura são TV/celulares.
loadRoomsFromDisk();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Palco Livre no ar em http://localhost:${PORT}`);
  });
}

module.exports = { server };
