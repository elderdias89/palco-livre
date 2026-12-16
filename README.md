# Palco Livre

Karaokê colaborativo e gratuito: a tela grande (TV) mostra o vídeo e um QR
code; cada pessoa abre o catálogo no próprio celular, pede a música e ela
entra na fila para tocar na TV. Os vídeos são karaokês públicos do YouTube,
tocados pelo player incorporado — nada é baixado nem hospedado aqui.

Site: https://palco-livre.onrender.com

## Como funciona

- **TV** (`/`): cria uma sala de 4 números, mostra o QR code grande e quem
  está na sala. Tocando, o vídeo ocupa a tela em 16:9, o mini-QR fica sempre
  visível e os controles (reiniciar, play/pause, próxima, volume, tela
  cheia) somem após ~3s e voltam ao mexer o cursor. Quando a música
  termina, a próxima entra sozinha; vídeo que não pode tocar incorporado é
  pulado com aviso.
- **Celular** (`/?sala=4821`): busca, filtro por estilo (inclui Jovem
  Guarda), por cantor/banda e por origem (Brasil, Portugal, Internacional,
  Anime e desenhos). **+ Fila** coloca a música na fila da sala em tempo
  real, com o nome de quem pediu.
- O estado das salas fica em memória no servidor (some se o serviço
  reiniciar; a TV cria uma sala nova automaticamente nesse caso).

## Regras do catálogo

Só vídeos de karaokê (sem versão cantada nem voz guia), com incorporação
liberada. Fora: gospel e músicas religiosas/JW, funk, natalinas, canais de
piano em excesso e canais com embed bloqueado (KaraFun, Sing King).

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
  filtros (gospel, Natal, funk, voz, canais banidos).
- `tools/mesclar_canais.py` — mescla os canais registrados no catálogo.
- `tools/classificar.py` — gêneros (`tools/generos.json`) + Jovem Guarda.
- `tools/publicar_catalogo.py` — fecha o catálogo: filtra, deduplica,
  classifica e gera as partes.
- `tools/revisao_semanal.py` — revisão semanal (links quebrados em fatia
  rotativa, novidades dos canais, filtros), agendada às quartas de manhã.

## Publicar

`render.yaml` pronto para o Render (plano free): repositório no GitHub +
serviço web apontando para ele, deploy automático a cada push na `main`.
