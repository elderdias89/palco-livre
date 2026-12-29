// Garante que o JavaScript inline do public/index.html pelo menos compila.
// (Um erro de sintaxe aqui deixa a página presa na tela de carregamento.)
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (!scripts.length) throw new Error('nenhum script inline encontrado');
for (const code of scripts) new Function(code); // só compila, não executa
console.log(`ok sintaxe do frontend (${scripts.length} script inline)`);

// TV sem botões de reprodução (pedido do Elder, 2026-12-29): nada de
// play/pause/reiniciar/próxima/volume/tela cheia/progresso na tela da
// TV — controle é só no celular de quem criou a sala. Clique/toque na
// TV só libera o som, sem mostrar botões.
for (const proibido of ['id="btn-play"', 'id="btn-restart"', 'id="btn-next"',
  'id="btn-full"', 'id="btn-sound"', 'player-foot', 'hide-ui', 'sound-gate',
  'id="volume"', 'progress-fill', 'mostrarUi', 'acordarSemAcao']) {
  if (html.includes(proibido)) throw new Error(`controle da TV ainda presente: ${proibido}`);
}
console.log('ok TV sem botões de reprodução/volume/tela cheia');
// Vamos começar SEMPRE ao abrir/atualizar (Elder, 2026-12-29): nada de
// lembrar som liberado e pular a tela inicial.
if (html.includes('palco-som-liberado')) throw new Error('memória de som liberado ainda presente: pularia o Vamos começar');
console.log('ok Vamos começar sempre, sem memória de som liberado');
const checks = [
  [/id="sound-hint"[^>]*>🔊 Toque na tela/, 'aviso discreto de toque p/ som, sem botão'],
  [/addEventListener\('pointerdown', ativarSom\)/, 'clique/toque na TV libera o som'],
  [/addEventListener\('keydown', ativarSom\)/, 'tecla na TV libera o som'],
  [/function volumeTv\(\)/, 'volume da TV sem controle na tela'],
  [/function agendarTentativasSom\(\)/, 'som reaplicado após o clique, com tentativas repetidas'],
  [/if \(!playerReady \|\| !soundOn\) return;/, 'sem som automático antes do Vamos começar'],
  [/const ativarSom = \(\) => \{\n(?!.*if \(soundOn\) return;)/, 'ativarSom sem early-return que trava mudo'],
  [/id="host-restart"/, 'controles seguem no celular do criador'],
  [/id="btn-start"[^>]*>▶ Vamos começar</, 'botão grande Vamos começar'],
  [/getElementById\('btn-start'\)\.onclick = ativarSom/, 'clique em Vamos começar libera o som'],
  [/class="start-screen" id="start-screen"/, 'tela Vamos começar sempre ao abrir/atualizar a TV'],
  [/let soundOn = false;/, 'som não vem liberado de visita anterior'],
  [/start-screen'\)\?\.classList\.toggle\('hidden', soundOn\)/, 'tela inicial some só após o clique (revela QR/sala atual)'],
  [/\.start-screen\{position:fixed;inset:0;z-index:30;display:flex;align-items:center;/, 'só o botão no meio, sem QR junto'],
  [/function updateAmbient\(\)/, 'música ambiente sintetizada (WebAudio, sem arquivo)'],
  [/state\.settings\?\.ambient !== false/, 'ambiente respeita configuração do criador'],
  [/!state\.current && !state\.voting && !countdownItemId/, 'ambiente só sem karaokê/votação/contagem'],
  [/stopAmbient\(\); \/\/ karaokê começando/, 'ambiente para quando a música começa'],
  [/setTargetAtTime\(0\.035/, 'ambiente em volume bem baixo com fade'],
  [/Música ambiente/, 'toggle Música ambiente nas configurações'],
  // Só o vídeo em si na TV (Elder, 2026-12-29): ponteiro nunca alcança
  // o iframe (grade/título do YouTube no hover), parâmetros limpos e
  // cobertura nossa opaca no início/pausa.
  [/\.player-wrap iframe,#yt-player\{[^}]*pointer-events:none!important/, 'iframe sem eventos de ponteiro'],
  [/\.cursor-layer\{position:absolute;inset:0;z-index:5;background:rgba\(0,0,0,\.01\)/, 'camada intercepta ponteiro até em navegador de TV'],
  [/iv_load_policy: 3, fs: 0, disablekb: 1/, 'playerVars limpos (sem anotações/tela cheia/teclado)'],
  [/controls: 0, rel: 0, modestbranding: 1/, 'sem controles nem relacionados do YouTube'],
  [/id="player-cover"/, 'cobertura limpa sobre o vídeo no início/pausa'],
  [/function updatePlayerCover\(\)/, 'cobertura liga/desliga pelo estado real'],
  [/!state\.playing \|\| startedItemId !== cur\.itemId/, 'cobre pausa e início até tocar de verdade'],
  [/startedItemId = appliedItemId;/, 'cobertura some quando toca (PLAYING)'],
  [/'pointermove', 'mousemove', 'wheel', 'contextmenu', 'dblclick'/, 'hover/roda/botão direito morrem na camada'],
  // Log de erros: onError do player reporta código + vídeo ao servidor.
  [/onError: \(e\) => \{[\s\S]*?fetch\('\/api\/report-error'/, 'onError reporta erro ao servidor'],
  [/code: e\?\.data/, 'relato leva o código do player (101/150 etc.)'],
];
// Filtro de origem removido do celular (pedido do Elder, 2026-12-20):
// nada de seletor Brasil/Portugal/Estados Unidos na busca.
for (const proibido of ['id="origin"', 'filterOrigin', 'catalogOrigins', 'Todas as origens']) {
  if (html.includes(proibido)) throw new Error(`filtro de origem ainda presente: ${proibido}`);
}
console.log('ok celular sem filtro de origem');
for (const [re, nome] of checks) {
  if (!re.test(html)) throw new Error(`check falhou: ${nome}`);
  console.log(`ok ${nome}`);
}

// Celular Ideia A (busca primeiro, aprovada 2026-12-26): uma busca só,
// sem campo de artista/abas/seções empilhadas; chips roláveis com
// Favoritos/Recentes; botão de sugerir inclusão; lista limpa com + circular; barra
// de fila fixa expansível embaixo.
for (const proibido of ['id="artist"', 'artist-list', 'id="tabs"', 'filterArtist',
  'Catálogo de Músicas', 'id="bottom-bar"', '+ Fila']) {
  if (html.includes(proibido)) throw new Error(`tela antiga ainda presente: ${proibido}`);
}
console.log('ok celular sem campo de artista/abas/seções empilhadas');
const checksA = [
  [/placeholder="Buscar música ou artista…"/, 'busca única grande'],
  [/\.chips\{[^}]*overflow-x:auto/, 'chips em linha rolável horizontal'],
  [/data-view="favoritos"[\s\S]*?♥ Favoritos/, 'chip ♥ Favoritos'],
  [/data-view="historico"[\s\S]*?↺ Recentes/, 'chip ↺ Recentes'],
  [/id="btn-suggest-open"[^>]*>Não achou\? Sugerir uma música</, 'botão discreto sugerir inclusão'],
  [/function abrirSugerirInclusao\(\)[\s\S]*?\/api\/suggest-song/, 'formulário envia p/ /api/suggest-song'],
  [/Sugestão enviada!/, 'confirmação amigável da sugestão'],
  [/data-suggest-open/, 'atalho de sugestão na busca sem resultado'],
  [/\.song-list\{flex:1;[^}]*overflow-y:auto/, 'rolagem só na lista'],
  [/\.add\{[^}]*border-radius:50%;\s*\n?\s*width:48px;height:48px/, 'botão + circular grande'],
  [/id="queue-bar"/, 'barra de fila fixa'],
  [/id="queue-panel"/, 'painel da fila expansível'],
  [/Na fila: \$\{fila\.length\}/, 'barra resume a fila'],
  [/sua vez em \$\{fmtEspera\(meu\.waitSec\)\}/, 'barra mostra espera da sua vez'],
  [/class="leave-btn" id="btn-leave"/, 'sair da sala discreto no topo'],
];
for (const [re, nome] of checksA) {
  if (!re.test(html)) throw new Error(`check Ideia A falhou: ${nome}`);
  console.log(`ok ${nome}`);
}

if (html.includes('🎲')) throw new Error('sorteio 🎲 não pode voltar: sugerir é inclusão');
console.log('ok sem sorteio 🎲');

// Pacote Karaoque (2026-12-29): TV limpa + lateral, reações live,
// controles/config só do criador, pedir música, votação e ranking.
for (const proibido of ['qr-mini', 'now-chip', 'bb-play', 'instagram']) {
  if (html.toLowerCase().includes(proibido)) {
    throw new Error(`elemento antigo/proibido ainda presente: ${proibido}`);
  }
}
console.log('ok sem mini-QR sobreposto/now-chip/controle de convidado/Instagram');
const checksK = [
  [/class="tv-sidebar"/, 'barra lateral direita na TV'],
  [/id="reactions-area"/, 'área de reações na lateral'],
  [/@keyframes float-up/, 'emojis flutuando estilo live'],
  [/function spawnReactions/, 'TV flutua reações novas'],
  [/id="tv-footer"/, 'rodapé fora do vídeo'],
  [/cantando`/, 'rodapé mostra quem canta'],
  [/＋ Pedir música/, 'botão grande pedir música'],
  [/id="btn-config"[^>]*⚙️|⚙️<\/button>/, 'engrenagem de configuração do criador'],
  [/Você criou a sala · controle com você/, 'selo de quem criou a sala'],
  [/Configurações da festa/, 'tela própria de configurações'],
  [/Só quem criou a sala mexe aqui/, 'configuração só do criador'],
  [/Inteligente[\s\S]*?Reveza pra todo mundo cantar/, 'fila inteligente explicada'],
  [/Ordem colocada[\s\S]*?ordem em que pediu/, 'fila ordem colocada explicada'],
  [/Votação no fim da música/, 'toggle de votação'],
  [/Ranking da noite/, 'toggle de ranking'],
  [/Reações da festa/, 'toggle de reações'],
  [/Salvar e voltar/, 'salvar configurações'],
  [/Voltar sem mudar/, 'voltar sem mudar'],
  [/Como o \$\{esc\(v\.name\)\} se saiu\?/, 'votação: Como o [nome] se saiu?'],
  [/data-emoji/, 'botões de reação no celular'],
  [/Seu nome \(aparece na TV e na fila\)/, 'nome do criador aparece na TV e na fila'],
];
for (const [re, nome] of checksK) {
  if (!re.test(html)) throw new Error(`check pacote 2026-12-29 falhou: ${nome}`);
  console.log(`ok ${nome}`);
}

if (html.toLowerCase().includes('karaokê da galera')) {
  throw new Error('texto "karaokê da galera" removido a pedido do Elder (achou brega)');
}
console.log('ok sem "karaokê da galera" na TV');

// Reações próprias em SVG (2026-12-29): nada de emoji de sistema nos
// botões nem flutuando na TV; mesmos significados.
for (const [re, nome] of [
  [/function reactionIcon\(emoji\)/, 'ícones de reação próprios em SVG'],
  [/Palminhas \(aplauso\)/, 'reação palminhas'],
  [/Carinha sorrindo/, 'reação carinha sorrindo'],
  [/Coraçãozinho/, 'reação coraçãozinho'],
  [/Macaquinho tapando o ouvido/, 'reação macaquinho tapando o ouvido'],
  [/el\.innerHTML = reactionIcon\(r\.emoji\)/, 'TV flutua ícone próprio, não emoji de sistema'],
  [/closest\?\.\('\[data-emoji\]'\)/, 'toque no SVG sobe até o botão (emoji certo)'],
  [/reactionSendQueue = reactionSendQueue\.then/, 'reações enviadas em fila, na ordem apertada'],
  [/setInterval\(pollReactions, 250\)/, 'TV busca reações a cada 250ms'],
  [/sort\(\(a, b\) => a\.seq - b\.seq\)/, 'TV consome reações em ordem de seq'],
  [/aria-label="Mandar reação: \$\{REACTION_LABELS\[e\]\}">\$\{reactionIcon\(e\)\}/, 'botões do celular com ícone próprio'],
  // Feição legível pequeninha na TV (fotos do Elder, sala 4031): olhos/boca
  // escuros e grossos na carinha e no macaquinho, nunca rosto liso.
  [/stroke="#1A0D00" stroke-width="9"/, 'carinha com olhos escuros e grossos'],
  [/fill="#4A1503" stroke="#2A1600"/, 'carinha com boca escura contrastante'],
  [/cx="37" cy="47" r="7\.5" fill="#0D0500"/, 'macaquinho com olhos grandes e escuros'],
  [/stroke="#2E1A0C" stroke-width="6" stroke-linecap="round"\/>/, 'macaquinho com boca grossa contrastante'],
  // Conjunto de 12 aprovado (2026-12-29): barra rolável, top no lugar da guitarra
  [/REACTION_EMOJIS = \["👏", "😄", "❤️", "🙉", "🔥", "⭐", "🎵", "🎤", "🎉", "💯", "😎", "👍"\]/, '12 reações aprovadas na ordem'],
  [/Fogo \(pegando fogo!\)/, 'reação fogo'],
  [/Microfone dourado \(elogio forte\)/, 'reação microfone dourado'],
  [/Top \(mandou bem demais!\)/, 'reação top (polegar pra cima)'],
  [/\.reaction-row\{[^}]*overflow-x:auto/, 'barra de reações rolável horizontal'],
  [/REACTION_EMOJIS\.map\(\(e\) =>/, 'celular monta barra com as 12'],
  [/25 \+ Math\.random\(\) \* 17/, 'reações flutuam em tamanho legível na TV'],
  // Traços brancos na TV (Elder, 2026-12-29): página declara tema escuro
  // p/ o navegador não inverter os traços; ícone sem recolorir e sem
  // filter flutuando na TV.
  [/<meta name="color-scheme" content="dark">/, 'página declara color-scheme dark (sem inversão na TV)'],
  [/forced-color-adjust:none/, 'ícones de reação sem recolorir pelo navegador'],
  [/\.float-emoji \.reaction-icon,\.burst-emoji \.reaction-icon,\.burst-pop \.reaction-icon\{filter:none\}/, 'reação flutuando/explodindo na TV sem filter'],
  // Sem trava prática + explosão estilo live (Elder, 2026-12-29)
  [/function spawnBursts\(bursts\)/, 'TV explode emoji repetido muitas vezes'],
  [/@keyframes burst-up/, 'animação da explosão na lateral'],
  [/className = 'burst-emoji'/, 'ícones grandes da explosão sobem juntos'],
  [/className = 'burst-pop'/, 'destaque breve da explosão'],
  [/spawnBursts\(data\.reactionBursts \|\| \[\]\)/, 'poll rápido entrega explosões à TV'],
  [/\.catch\(\(\) => \{\}\)/, 'envio de reação sem mensagem segurando a festa'],
]) {
  if (!re.test(html)) throw new Error(`check reações próprias falhou: ${nome}`);
  console.log(`ok ${nome}`);
}

// Sem trava prática de emojis (Elder, 2026-12-29): nada de mensagem
// segurando quem aperta um monte em sequência.
if (/calma com os emojis/i.test(html)) {
  throw new Error('mensagem de trava de emojis ainda presente no frontend');
}
console.log('ok sem mensagem de trava de emojis');

// Otimizações de capacidade (2026-12-29): busca menor com "Mostrar
// mais", debounce maior e polling adaptativo do celular (TV 1s e
// reações 250ms intactos).
for (const [re, nome] of [
  [/limit: '60'/, 'busca do celular pede 60 por vez'],
  [/data-mais="1"/, 'botão Mostrar mais na lista'],
  [/fetchSearch\(true\)/, 'Mostrar mais busca a próxima página (offset)'],
  [/\}, 350\); \/\/ debounce/, 'debounce de digitação 350ms'],
  [/function agendarRefresh|const agendarRefresh/, 'polling adaptativo do celular'],
  [/state\?\.voting \|\| \(state\?\.current && restante != null && restante < 15\)\s*\n?\s*\? 700 : 2000/, 'celular rápido na votação/fim da música, 2s no resto'],
]) {
  if (!re.test(html)) throw new Error(`check otimização falhou: ${nome}`);
  console.log(`ok ${nome}`);
}

// Recuperação de sala + nova versão (Elder, 2026-12-29): deploy não
// derruba a festa; página nova atualiza em momento seguro.
for (const [re, nome] of [
  [/palco-sala-recuperacao-v1/, 'retrato da sala guardado no aparelho'],
  [/if \(data\?\.recovery\) saveRecovery\(data\.recovery\)/, 'estado salva retrato local'],
  [/\/restore`/, 'aparelho recria sala sumida com mesmo código'],
  [/Sala #\$\{roomCode\} recuperada/, 'aviso de sala recuperada'],
  [/clearRecovery\(roomCode\); \/\/ saiu de propósito/, 'sair da sala não ressuscita retrato'],
  [/const snap = loadRecovery\(\);/, 'TV reaberta volta p/ festa recente'],
  [/startSeconds: retomar/, 'música retoma do ponto aproximado'],
  [/updateRecoveryPosition\(player\.getCurrentTime/, 'TV mantém posição no retrato'],
  [/__PALCO_PAGE_VERSION__/, 'versão da página injetada pelo servidor'],
  [/function notePageVersion/, 'detecta nova versão pelo estado'],
  [/phoneView !== 'config'/, 'celular não atualiza no meio das configurações'],
  [/!state\?\.current && !state\?\.voting && !countdownItemId/, 'TV só atualiza entre músicas'],
  [/Nova versão — toque para atualizar/, 'aviso discreto de nova versão'],
  [/atualiza entre as músicas/, 'TV avisa sem interromper a música'],
  [/setInterval\(maybeAutoReload, 3000\)/, 'checa momento seguro de atualizar'],
]) {
  if (!re.test(html)) throw new Error(`check recuperação/versão falhou: ${nome}`);
  console.log(`ok ${nome}`);
}
