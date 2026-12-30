# Palco Livre

Karaokê colaborativo e gratuito: a tela grande (TV) mostra o vídeo e um QR
code; cada pessoa abre o catálogo no próprio celular, pede a música e ela
entra na fila para tocar na TV. Os vídeos são karaokês públicos do YouTube,
tocados pelo player incorporado — nada é baixado nem hospedado aqui.

Site: https://palco-livre.onrender.com

## Como funciona

- **TV** (`/`): cria uma sala de 4 números, mostra o QR code grande e quem
  está na sala. Tocando, o vídeo fica inteiro à esquerda, sem nenhum
  botão de reprodução na tela (controle é só no celular de quem criou a
  sala; a primeira tela da TV é só o botão bem grande **▶ Vamos
  começar** no meio, sem mais nada em volta — ela aparece toda vez que
  a TV abre/atualiza; esse clique libera o som para a festa inteira e
  só então aparece a tela do QR code/estado atual da sala. Enquanto ninguém
  canta, toca uma **música ambiente** instrumental sintetizada no
  próprio navegador (WebAudio, sem arquivo), bem baixinho, parando na
  hora quando uma música começa;
  durante a música, clique/toque na TV só libera o som). Quando a música
  termina, a TV anuncia o próximo cantor com contagem regressiva de 5s
  (toque/tecla começa já) e a próxima entra sozinha; vídeo que não pode
  tocar incorporado é pulado com aviso. Wake Lock mantém a tela acordada
  durante a festa onde o navegador suporta.
- **Celular** (`/?sala=4821`, tela "busca primeiro"): uma busca só no
  servidor (o aparelho não baixa o catálogo inteiro), parcial e tolerante
  a erro de digitação no título e no artista ("park" acha Linkin Park;
  "linkim park" também), chips roláveis de estilo (inclui Jovem Guarda,
  Funk, ♥ Favoritos e ↺ Recentes) e lista limpa com botão **+** circular
  que coloca a música na fila da sala em tempo real, com o nome de quem
  pediu. A fila fica numa barra fixa embaixo (tocando agora, quantas
  aguardam e sua espera; tocar abre o painel para ver/remover). ♥ guarda
  favoritos e o histórico de pedidos fica no próprio aparelho (sem
  conta). Quem não acha a música usa **"Não achou? Sugerir uma música"**:
  a sugestão fica registrada no servidor (`POST /api/suggest-song`,
  agregada por música+artista em `GET /api/suggestions`, leitura só
  com o header da revisão) e a revisão semanal procura karaokê
  embedável e inclui o que encontrar, limpando as tratadas
  (`POST /api/suggestions/clear`, só revisão).
- **Rodízio justo**: a próxima música é de quem cantou menos na noite.
  Cada pedido entra na volta = quantas o cantor já cantou + quantas ele
  tem esperando; a fila ordena por (volta, ordem do pedido). Vários
  pedidos da mesma pessoa somam sem substituir — tocam um por volta — e
  quem chega depois entra na volta atual sem furar quem espera há mais
  tempo nela. No celular, cada pedido mostra posição e tempo estimado
  até tocar (duração real quando a TV já tocou a música; média declarada
  de 3min30 por música quando não conhecida).
- **Atualização não derruba a festa** (2026-12-29): TV e celulares
  guardam um retrato da sala no próprio aparelho (fila, música atual
  e posição aproximada, configurações, criador, ranking e votação
  aberta; sem lista de ids dos membros). Se o servidor reiniciar num deploy, o primeiro
  aparelho que voltar recria a sala com o **mesmo código**
  (`POST /api/rooms/:code/restore`, idempotente — os demais só
  entram); retrato vale 12h. O servidor também grava retratos em
  `rooms-state.json` como bônus p/ reinício do processo na mesma
  máquina (deploy troca o disco efêmero do Render free). Quando há
  **página nova publicada**, o estado avisa a versão: o celular se
  atualiza sozinho num momento seguro (fora de digitação,
  configurações e votação; senão mostra "Nova versão — toque para
  atualizar") e a TV só entre músicas/na espera, nunca no meio da
  música.

## Log de erros de reprodução

Quando um vídeo não toca na TV (erro do player do YouTube, ex.: 101/150 =
dono desativou a reprodução em outros sites) ou a guarda oEmbed recusa o
pedido (401/403), o servidor registra no log de erros (`GET /api/error-log`, leitura só
com o header da revisão), agregado
por `videoId` (título, artista, contagem, códigos, último erro; teto de
500 registros, sem nenhum dado pessoal). A TV continua pulando para a
próxima com aviso. O log fica em memória + `error-log.json` no disco do
servidor — no Render free o disco é efêmero, então restart/redeploy
apaga; por isso a revisão semanal lê o log como primeiro passo,
substitui/remove os vídeos confirmados e limpa os tratados
(`POST /api/error-log/clear`, só com o header da revisão).

## Regras do catálogo

Só vídeos de karaokê (sem versão cantada nem voz guia), com incorporação
liberada. Fora: gospel e músicas religiosas/JW, funk imoral (letra
explicitamente sexual/vulgar, apologia a crime/drogas, palavrão pesado;
funk limpo entra — regra do Elder em 2026-12-25), natalinas, músicas
de aniversário (Elder, 2026-12-29: eles não comemoram aniversário),
canais de piano em excesso e canais com embed bloqueado (KaraFun,
Sing King). Estilos incluem Infantil e Axé (revisão de 2026-12-29).

## Rodar local

```bash
npm start          # http://localhost:3000  (sem dependências, só Node >= 20)
npm test           # sintaxe do frontend + smoke test da API + parser de títulos
```

## Catálogo e ferramentas

`data/catalog.json` é a fonte; `data/catalog-1.json`…`catalog-N.json` são
as partes (~1 MB cada) que o `server.js` concatena em ordem numérica.
Ao mudar o catálogo, rode `python3 tools/publicar_catalogo.py` e faça o
bump da versão em `public/index.html` (`/api/catalog?v=N`).

- `tools/extrair_catalogo.py` — extração de canais, parser de títulos e
  filtros (gospel, Natal, funk imoral, voz, canais banidos).
- `tools/mesclar_canais.py` — mescla os canais registrados no catálogo.
- `tools/classificar.py` — gêneros (`tools/generos.json` +
  `tools/generos_extra.json`, mapa expandido dos artistas mais frequentes)
  + Jovem Guarda + heurísticas seguras (sufixos de canal, termo no nome,
  canal especializado).
- `tools/publicar_catalogo.py` — fecha o catálogo: filtra, deduplica,
  classifica e gera as partes.
- `tools/revisao_semanal.py` — revisão semanal (log de erros de
  reprodução primeiro, links quebrados em fatia rotativa, novidades dos
  canais, filtros), agendada às quartas de manhã.

## Publicar

`render.yaml` pronto para o Render (plano free): repositório no GitHub +
serviço web apontando para ele, deploy automático a cada push na `main`.


## Festa (2026-12-29)

- **TV tocando**: vídeo inteiro à esquerda, sem nada sobreposto; barra
  lateral direita com QR de entrada e reações 👏😄❤️🙉 flutuando estilo
  live; rodapé fora do vídeo com quem canta e a música. Sem botões de
  play/pause na TV (correção do Elder após testar, 2026-12-29): clique/
  toque/tecla só libera o som, com aviso discreto na lateral enquanto
  estiver mudo.
- **Quem criou a sala** (primeiro celular que entra; coloca o nome, que
  aparece na TV e na fila) tem os controles (pausar/avançar/reiniciar) e
  a tela de configurações ⚙️: fila inteligente (rodízio) ou ordem
  colocada, votação, ranking, reações e música ambiente ligados/desligados. Se o criador
  desconectar, o controle passa para outro membro; quando ele volta,
  volta para ele. Convidado vê fila, reações e o botão ＋ Pedir música.
- **Reações**: 12 ícones próprios em barra rolável no celular, sem
  trava prática — apertar um monte em sequência sobe tudo na TV. O
  mesmo emoji repetido 6 vezes em 4 segundos (sala toda) dispara uma
  explosão estilo live na barra lateral, com respiro de 8s por emoji.
- **Votação**: no fim da música, os outros membros dão estrelas
  ("Como o [nome] se saiu?"); ranking da noite na TV. Cantando sozinho,
  nem votação nem ranking aparecem.
