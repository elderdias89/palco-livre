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
