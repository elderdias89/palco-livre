# Auditoria do Palco Livre — 2026-12-16

Pedido de Elder: analisar todo o projeto em busca de bugs e oportunidades
de melhoria, removendo elementos irrelevantes/desnecessários ou criando
coisas novas. Bugs claros e melhorias pequenas foram corrigidos e
publicados nesta rodada; funcionalidades maiores ficaram como propostas
no fim, aguardando escolha.

Estado auditado: catálogo v15, 87.459 músicas, site no Render
(healthz ok; /api/catalog gzip 2,43 MB; index 41 KB).

## Bugs corrigidos (publicados)

### Críticos/altos
1. **Celular remontava a lista a cada segundo.** O polling de 1s chamava
   `renderPhoneDynamic()` → `renderSongList()`, que filtrava as 87 mil
   músicas normalizando título/artista de novo e remontava 150 cards —
   a cada segundo, mesmo sem nada mudar. Agora o cliente compara a
   `version` do estado e só redesenha quando algo muda; a busca usa
   índice pré-computado uma vez na carga, com debounce de 120 ms.
2. **Datalist com ~30 mil artistas.** O filtro de cantor/banda montava
   29.983 `<option>` de uma vez no celular. Agora as sugestões aparecem
   só com 2+ letras digitadas, no máximo 60.
3. **TV baixava o catálogo inteiro à toa** (2,43 MB gzip + parse de
   87 mil itens) sem usar: a música atual já vem enriquecida no estado
   da sala. Agora só o celular baixa o catálogo.
4. **"Sair da sala" não mostrava o formulário de entrada.** Com
   `?sala=` vazio, o celular abria o catálogo como se estivesse
   conectado numa sala inexistente. Agora mostra o formulário do código.
5. **Sala inválida apagava o código digitado.** O erro era redesenhado a
   cada segundo pelo polling, limpando o campo de entrada. Agora o erro
   é mostrado uma vez só.
6. **TV presa em sala morta após reinício do serviço.** Salas vivem em
   memória; se o Render reinicia, a TV ficava mostrando QR de uma sala
   que não existe mais. Agora ela detecta o 404, cria sala nova, troca
   o QR e avisa para escanear de novo.
7. **Criação de salas sem teto podia travar o servidor.** Códigos têm
   4 dígitos (9.000 combinações); encher as salas fazia o `newCode()`
   girar para sempre. Agora: teto de 500 salas + rate limit de criação
   por IP (30/min), fila máx. 100, membros máx. 200 por sala.
8. **Corrida na fila permitia duplicata.** Dois celulares pedindo a
   mesma música ao mesmo tempo passavam os dois pela checagem enquanto
   o oEmbed respondia. Agora a duplicata é re-checada depois do await.

### Médios/baixos
9. **Partes do catálogo fora de ordem**: `sort()` lexicográfico lia
   catalog-1, 10, 11, 12, 13, 2… — a ordem de busca/resultados ficava
   embaralhada. Agora ordem numérica.
10. **readBody seguia acumulando após o limite** de 64 KB (rejeitava a
    promise mas continuava guardando chunks). Agora para e destrói a
    requisição; mensagens de erro em português.
11. **Cache de embed sem teto** (crescia para sempre). Teto de 5.000
    entradas com descarte da mais antiga.
12. **Player podia tocar a música errada** se a fila andasse enquanto a
    API do YouTube carregava. Ao ficar pronto, ele confere e carrega a
    música atual.
13. **Erro de vídeo podia pular a música errada**: o "next" atrasado de
    2,5 s agora só avança se a música com erro ainda for a atual.
14. **Traversal de caminho estático** com checagem de prefixo sem
    separador (`public2` passaria). Corrigido + headers de segurança
    (`nosniff`, `Referrer-Policy`, `X-Frame-Options`) em tudo.
15. **Smoke test em porta fixa** falava com servidor velho esquecido de
    outra execução (aconteceu nesta auditoria). Porta aleatória agora,
    e testes novos: presença/versão, validações, estático/traversal.
16. Polling sobreposto (requisições empilhadas em rede lenta) e polling
    de celular com a aba escondida: guard + pausa quando oculto.

## Removido (morto/irrelevante)

- **Sidebar da TV inteira** (card da sala, copiar link, criar nova sala,
  "a seguir na fila") e a **barra "tocando agora"** abaixo do player:
  nunca eram visíveis — a tela de espera (idle) cobre tudo quando nada
  toca e o modo tocando escondia os dois. HTML, CSS e JS removidos;
  "Nova sala" continua no rodapé da tela de espera, como aprovado.
- CSS morto/duplicado: `.idle .logo/p/.code`, `.qr-card`, `.nowbar`,
  `.side`, altura duplicada de `.progress`, `.badge` duplicado,
  variáveis `--gold`/`--cyan` (eram só apelidos do accent).
- Resto de template `${''}` e o selo "versão cantada" (campo `kind`
  vocal não existe no catálogo e violaria a regra de só karaokê).
- README e descrição do package.json reescritos: falavam em KaraFun
  como fonte principal e 19.456 músicas; hoje são 87 mil de 173 canais,
  sem KaraFun/Sing King.

## Melhorias aplicadas

- Volume da TV persiste entre sessões (`localStorage`).
- Acessibilidade básica: `aria-label` nos controles da TV e nos filtros
  do celular, `aria-pressed` nos chips de estilo.
- Tela cheia sem erro não tratado; `thumb()` com `encodeURIComponent`.
- Presença só mexe na `version` quando alguém entra/sai/muda de nome
  (é o que permite ao cliente não redesenhar à toa).

## Qualidade do catálogo (observações, sem mexer nos dados)

- 87.459 músicas, 173 canais, 29.983 artistas; sem videoId duplicado,
  sem duplicata exata título+artista, ids todos válidos.
- **"Outros" ainda é 70,5%** (61.677). Os filtros de estilo só enxergam
  30% do catálogo. Classificar os artistas restantes do mapa
  `generos.json` é o maior ganho de descoberta disponível.
- Título/artista trocados ainda aparecem (ex.: as 3 primeiras músicas
  do catálogo: artista vazio, "Steven Universe" como artista, título
  entre aspas). 3.340 títulos ainda contêm a palavra "karaoke".
  1 artista vazio, 3 títulos vazios.
- Duplicatas "quase iguais" restantes: ~3.160 grupos menores (2–4
  repetições) aguardando a limpa por curtidas — a revisão semanal pode
  absorver um lote por semana.
- Portugal 736 (0,8%) e Anime/desenhos 135 continuam os filtros mais
  magros, mesmo após as expansões de hoje.

## Propostas aguardando escolha de Elder (não implementadas)

Priorizadas por benefício/custo:

1. **Rodízio justo na fila** — quem pediu entra em rodízio: a próxima
   música é de quem cantou menos na noite, não simplesmente a primeira
   da fila. Evita uma pessoa monopolizar. Custo médio (servidor +
   exibição), risco baixo-médio (muda comportamento da fila).
2. **Classificar o "Outros"** — gerar o mapa de gêneros dos artistas
   que faltam (por frequência) e reaplicar. Sem mudança visual; os
   chips de estilo passam a valer para quase tudo. Custo baixo-médio.
3. **Favoritos e histórico no celular** — estrela nas músicas e "suas
   últimas pedidas", tudo em `localStorage`, sem conta. Custo baixo.
4. **Busca no servidor / catálogo fatiado** — o celular baixa 2,43 MB
   e parseia 87 mil itens; com busca via API (`/api/search?q=`) a
   abertura fica leve até em celular fraco e o catálogo pode crescer
   sem custo no aparelho. Custo médio, mexe no fluxo do celular.
5. **Wake Lock na TV** — impedir a tela de apagar/descansar durante a
   festa (onde o navegador suportar). Custo baixo.
6. **Limpa das duplicatas menores por curtidas** em lotes semanais
   dentro da revisão de quarta. Custo baixo (rotina já existe).
7. **Modo dueto** — duas pessoas cantam juntas: pedido com dois nomes
   e exibição na TV. Custo baixo-médio, é mais enfeite que função.
8. **Pontuação/ranking da noite** — inspirado no Karaokê Digital, mas
   sem acesso ao áudio não há como pontuar canto de verdade; seria
   votação da galera pelo celular (👏). Custo médio.
9. **Persistir salas** — hoje reinício do Render apaga a fila (a TV já
   se recupera criando sala nova). Persistir exigiria banco externo;
   custo/risco altos para o ganho numa festa. Não recomendo agora.
10. **CSP e rate limit geral da API** — endurecer além do básico já
    aplicado. Custo baixo, benefício só contra abuso público.

## Propostas 1–4 implementadas (Elder: "Todas exceto a 5")

Rodada seguinte, mesmo dia, catálogo v16:

1. **Rodízio justo na fila** — volta = já cantou + esperando; fila ordena
   por (volta, chegada); remoção devolve a vaga. Celular mostra posição,
   tempo estimado (duração real aprendida da TV; média declarada de
   3min30) e destaca os próprios pedidos.
2. **"Outros" classificado** — 2.400 artistas mais frequentes classificados
   por frequência (`tools/generos_extra.json`) + heurísticas seguras:
   **Outros 70,5% → 35,9%** (61.677 → 31.427 de 87.459).
3. **Favoritos + histórico no celular** — ♥ nas músicas, abas
   Catálogo/Favoritos/Histórico, tudo em `localStorage`, sem conta.
4. **Busca no servidor + Wake Lock** — `/api/meta`, `/api/search`,
   `/api/artists`; celular baixa ~25 KB em vez de 2,43 MB. Wake Lock na
   TV com reacquisição ao voltar o foco.
5. Extra pedido depois: **anúncio de próximo cantor** na TV com contagem
   de 5s entre músicas (toque/tecla começa já).

Não implementado (escolha de Elder): modo dueto, votação/ranking e limpa
das duplicatas menores.

## Verificação

- `npm test` completo passando (frontend, smoke com os testes novos,
  parser).
- Teste funcional local: catálogo, sala, fila, duplicata 409, presença,
  versão estável.
- Publicação e conferência ao vivo registradas no relatório da rodada.
