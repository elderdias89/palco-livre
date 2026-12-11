# Palco Livre

Karaokê colaborativo e gratuito: a tela grande (TV) mostra o vídeo e um QR
code; cada pessoa abre o catálogo no próprio celular, pede a música e ela
entra na fila para tocar na TV. Os vídeos são os karaokês públicos do
YouTube — primeiro os do canal **KaraFun Karaoke**, completados por outros
canais onde o KaraFun não tem a música. Nada é baixado: a reprodução é pelo
player incorporado do YouTube.

## Como funciona

- **TV** (`/`): cria uma sala de 4 números, mostra o QR code, a fila
  "a seguir" e os controles (reiniciar, play/pause, próxima, volume, tela
  cheia). Quando a música termina, a próxima entra sozinha.
- **Celular** (`/?sala=4821`): busca direta, filtro por estilo, por
  cantor/banda e por origem (Brasil, Portugal, Estados Unidos, Anime e
  desenhos). Toque em **+ Fila** e a música entra na fila da sala em tempo
  real, com o nome de quem pediu.
- Se o vídeo não puder tocar incorporado, a TV avisa e pula para a próxima.

## Rodar local

```bash
npm start          # http://localhost:3000  (sem dependências, só Node >= 20)
npm test           # smoke test da API + testes do parser de títulos
```

## Catálogo

`data/catalog.json` tem **19.456 músicas** (2026-12-11): 10.204 do KaraFun e o restante dos canais complementares, deduplicado. Por cima da extração completa ficam as músicas curadas à mão
montado a partir das músicas mais cantadas em karaokê no **Brasil**
(pesquisa KWC Brasil: Evidências, Olhos Coloridos, Como Nossos Pais...),
em **Portugal** (Xutos & Pontapés, Rui Veloso, Quim Barreiros...), nos
**Estados Unidos** (Tennessee Whiskey, Sweet Caroline, I Want It That
Way...) e de **animes e desenhos** em português (Sorriso Resplandecente,
Hakuna Matata, Livre Estou...), sempre com vídeo verificado um a um.

Para gerar o catálogo completo a partir dos canais:

```bash
pip install yt-dlp
python3 tools/extrair_catalogo.py --limite 200   # teste rápido por canal
python3 tools/extrair_catalogo.py                # completo
```

O extrator lê só metadados públicos, separa música/artista pelo padrão de
título de cada canal, deduplica (KaraFun tem prioridade) e grava o JSON.
O estilo entra como "Outros" e é classificado em lotes com revisão.

## Publicar

`render.yaml` pronto para o Render (plano free), igual aos outros projetos:
repositório no GitHub + serviço web apontando para ele. O estado das salas
fica em memória (some se o serviço reiniciar) — suficiente para o protótipo.

## Próximos passos

1. Rodar o extrator e classificar estilos do catálogo completo.
2. Conferir quais vídeos permitem incorporação e trocar os bloqueados.
3. Fila com "quem canta" por pessoa e rodízio justo entre pedidos.
4. Modo dueto/duas filas, favoritos e histórico da noite.
