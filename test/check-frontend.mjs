// Garante que o JavaScript inline do public/index.html pelo menos compila.
// (Um erro de sintaxe aqui deixa a página presa na tela de carregamento.)
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (!scripts.length) throw new Error('nenhum script inline encontrado');
for (const code of scripts) new Function(code); // só compila, não executa
console.log(`ok sintaxe do frontend (${scripts.length} script inline)`);

// Controles somem 100% e clique de acordar sem ação (pedido do Elder:
// primeiro clique acorda os botões, o seguinte executa a ação).
const checks = [
  [/body\.hide-ui \.player-foot,body\.hide-ui \.now-chip\{opacity:0;/, 'controles somem 100% com UI escondida'],
  [/body\.hide-ui \.player-foot \*,body\.hide-ui \.now-chip \*\{pointer-events:none!important\}/, 'filhos sem hit test com UI escondida'],
  [/suprimirClique/, 'supressão do clique de acordar'],
  [/addEventListener\('click'[\s\S]*?stopImmediatePropagation\(\)[\s\S]*?capture: true/, 'click suprimido em capture'],
  [/addEventListener\('pointerdown', acordarSemAcao, \{ capture: true \}\)/, 'pointerdown acorda sem ação'],
  // Som: clique de acordar ativa o som; nada remuta por cima do gesto.
  [/const acordarSemAcao = \(\) => \{[\s\S]*?ativarSom\(\);/, 'clique de acordar ativa o som'],
  [/function agendarTentativasSom\(\)/, 'som tenta ativar sozinho com tentativas repetidas'],
  [/if \(soundOn\) \{ player\.unMute\(\); return; \}/, 'tentativa automática não remuta após interação'],
  [/const ativarSom = \(\) => \{\n(?!.*if \(soundOn\) return;)/, 'ativarSom sem early-return que trava mudo'],
  [/\.sound-gate\{[^}]*z-index:8/, 'sound-gate acima da camada transparente'],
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
