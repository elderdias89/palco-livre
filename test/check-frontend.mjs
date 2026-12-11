// Garante que o JavaScript inline do public/index.html pelo menos compila.
// (Um erro de sintaxe aqui deixa a página presa na tela de carregamento.)
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (!scripts.length) throw new Error('nenhum script inline encontrado');
for (const code of scripts) new Function(code); // só compila, não executa
console.log(`ok sintaxe do frontend (${scripts.length} script inline)`);
