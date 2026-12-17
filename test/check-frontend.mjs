// Garante que o JavaScript inline do public/index.html pelo menos compila.
// (Um erro de sintaxe aqui deixa a página presa na tela de carregamento.)
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (!scripts.length) throw new Error('nenhum script inline encontrado');
for (const code of scripts) new Function(code); // só compila, não executa
console.log(`ok sintaxe do frontend (${scripts.length} script inline)`);

// Controles discretos (nunca somem 100%) e clique de acordar sem ação:
// regressão do relato do Elder na TV (clique acordava e pausava junto).
const checks = [
  [/body\.hide-ui \.player-foot,body\.hide-ui \.now-chip\{opacity:\.18/, 'opacity residual .18'],
  [/body\.hide-ui \.player-foot \*,body\.hide-ui \.now-chip \*\{pointer-events:none!important\}/, 'filhos sem hit test com UI escondida'],
  [/suprimirClique/, 'supressão do clique de acordar'],
  [/addEventListener\('click'[\s\S]*?stopImmediatePropagation\(\)[\s\S]*?capture: true/, 'click suprimido em capture'],
  [/addEventListener\('pointerdown', acordarSemAcao, \{ capture: true \}\)/, 'pointerdown acorda sem ação'],
];
for (const [re, nome] of checks) {
  if (!re.test(html)) throw new Error(`check falhou: ${nome}`);
  console.log(`ok ${nome}`);
}
