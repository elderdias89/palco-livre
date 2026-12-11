#!/usr/bin/env python3
"""
Gera o maior catálogo possível em data/catalog.json.

Como nada é armazenado (a reprodução é pelo player incorporado do
YouTube), o catálogo pode ser enorme: entram TODOS os karaokês dos
canais abaixo, sem duplicar música+artista.

Ordem = prioridade na deduplicação:
  1. KaraFun Karaoke (a base principal)
  2. Sing King (internacional)
  3. Canais brasileiros (Muramatsu, Singer!, Viguiba, Clubinho,
     Karaokê Show, Gabibis) — Brasil, animes e desenhos em português
  4. Canais portugueses (Will Som, Karaoke Pop Português, Tune,
     Espacial) — Fernando Daniel, Diogo Piçarra, Carolina Deslandes,
     Xutos, Rui Veloso etc.

As músicas curadas à mão no catalog.json atual (estilo classificado,
origem Brasil/Portugal/EUA/Anime e desenhos) são preservadas e têm
prioridade sobre as extraídas. As extraídas entram com estilo "Outros".

Usa o yt-dlp apenas para ler METADADOS públicos; nenhum vídeo é baixado.

Uso:
  pip install yt-dlp
  python3 tools/extrair_catalogo.py                 # catálogo completo
  python3 tools/extrair_catalogo.py --limite 200    # teste rápido por canal
"""
import argparse
import json
import os
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

YTDLP = os.environ.get("YTDLP", "yt-dlp")

# nome, URL do canal, fonte, origem, ordem no título ("ta"=música-artista,
# "at"=artista-música)
CANAIS = [
    # KaraFun e Sing King BLOQUEIAM a incorporação do player (oEmbed 401):
    # fora do catálogo, senão a TV mostra "reprodução em outros sites desativada".
    ("PianoNest", "https://www.youtube.com/channel/UClrvoh_d5IxPlu6-zbkjOzQ/videos", "Outro canal", "Internacional", "at"),
    ("Stingray Karaoke", "https://www.youtube.com/channel/UCYi9TC1HC_U2kaRAK6I4FSQ/videos", "Outro canal", "Internacional", "at"),
    ("CC Karaoke X", "https://www.youtube.com/channel/UCTQHT1Gj_D_Bc7P1REuMoAg/videos", "Outro canal", "Internacional", "at"),
    ("Muramatsu Karaoke", "https://www.youtube.com/channel/UC-SM2X-QPVX1S4VqeLlMbhA/videos", "Outro canal", "Brasil", "ta"),
    ("Singer! Karaokê", "https://www.youtube.com/channel/UCUjCVq8rtiO5vr6U_i5iUXw/videos", "Outro canal", "Brasil", "ta"),
    ("Viguiba Karaokê", "https://www.youtube.com/channel/UCS88MWJ-SwKfYNS_zDi4xuQ/videos", "Outro canal", "Brasil", "ta"),
    ("Clubinho do Karaokê", "https://www.youtube.com/channel/UCFJOrnVeCIlJu1GYzslYtEA/videos", "Outro canal", "Brasil", "at"),
    ("Karaokê Show Oficial", "https://www.youtube.com/channel/UCQW7oQh5sZaImSgfAIIGk6g/videos", "Outro canal", "Brasil", "ta"),
    ("Gabibis Karaokê", "https://www.youtube.com/channel/UC4iwtMIX8oudvSZwgbCjb0Q/videos", "Outro canal", "Brasil", "ta"),
    ("Will Som Karaoke", "https://www.youtube.com/channel/UCV98FfCu-FfdMpg3VX0GAIQ/videos", "Outro canal", "Portugal", "ta"),
    ("Karaoke Pop Português", "https://www.youtube.com/channel/UC34wgUmy4nT31TZeoyym8yw/videos", "Outro canal", "Portugal", "at"),
    ("Tune Karaoke", "https://www.youtube.com/channel/UCZqdEpsxeFbhN-Gdn4jLPsQ/videos", "Outro canal", "Portugal", "at"),
    ("Espacial Karaoke", "https://www.youtube.com/channel/UCXvAiLiCg-IE7m0fDMw1Zuw/videos", "Outro canal", "Portugal", "at"),
    ("Let's Sing Karaoke", "https://www.youtube.com/channel/UCOlp_Uj5xbz6gzMyZvaxlnQ/videos", "Outro canal", "Brasil", "ta"),
    ("Karaoke & CIA", "https://www.youtube.com/channel/UCxfwjg4q_meF1OAg-4f7ryA/videos", "Outro canal", "Brasil", "at"),
    ("PARTY TYME KARAOKE em português", "https://www.youtube.com/channel/UCRrOA_X2TwJ7btL5xNxAhtQ/videos", "Outro canal", "Brasil", "at"),
]

KARAFUN_RE = re.compile(r"^(?P<title>.+?)\s+-\s+(?P<artist>.+?)\s*\|\s*Karaoke Version\s*\|\s*KaraFun\s*$", re.I)
LIXO_RE = re.compile(
    r"\s*[\(\[][^\)\]]*(karaok[êe]|playback|com letra|vers[ãa]o|version|cover|hd|4k|oficial|portugu[êe]s|letra|lyrics)[^\)\]]*[\)\]]\s*",
    re.I,
)
PREFIXO_RE = re.compile(r"^[^\w]*(karaok[êe]|samba-ok[êe])\b\s*(?:[-–—:]\s*)?", re.I)
SUFIXO_RE = re.compile(r"\s*[-–—|]\s*karaok[êe](\s+version|\s+vers[ãa]o)?\s*\.?\s*$", re.I)
EMOJI_RE = re.compile(r"[\U0001F000-\U0001FAFF☀-➿⭐🎤]+", re.UNICODE)


def limpar(texto: str) -> str:
    # Sufixo de canal tipo "- Piano Karaoke Instrumental Cover with Lyrics":
    # só remove o último segmento se ele falar de karaokê.
    partes = re.split(r"\s+[-–—|]\s+", texto)
    if len(partes) > 2 and re.search(r"\b(karaok[êe]|sing along)\b", partes[-1], re.I):
        texto = " - ".join(partes[:-1])
    texto = EMOJI_RE.sub(" ", texto)
    texto = LIXO_RE.sub(" ", texto)
    texto = re.sub(r"#\S+", " ", texto)
    return re.sub(r"\s+", " ", texto).strip(" -|·.")


def parse_titulo(titulo: str, ordem: str):
    """Devolve (musica, artista) ou None se não der para separar."""
    titulo = titulo.strip()
    m = KARAFUN_RE.match(titulo)
    if m:
        return limpar(m.group("title")), limpar(m.group("artist"))
    t = PREFIXO_RE.sub("", titulo)
    t = SUFIXO_RE.sub("", t)
    t = limpar(t)
    # "Música (Karaoke) - Artista" já virou "Música - Artista" no limpar;
    # idem "Artista - Música (Karaoke) Versão" -> sobra "Versão" no fim
    t = re.sub(r"\s+(vers[ãa]o|version)\s*$", "", t, flags=re.I)
    partes = [p.strip(" -|·.") for p in re.split(r"\s+[-–—•]\s+", t) if p.strip(" -|·.")]
    if len(partes) < 2:
        return None
    if ordem == "ta":
        title, artist = partes[0], " - ".join(partes[1:])
    else:
        artist, title = partes[0], " - ".join(partes[1:])
    title, artist = limpar(title), limpar(artist)
    if len(title) > 1 and len(artist) > 1:
        return title, artist
    return None


def chave(title: str, artist: str) -> str:
    texto = unicodedata.normalize("NFKD", f"{title} {artist}").lower()
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", texto).strip()


def listar_canal(url: str, limite: int):
    cmd = [YTDLP, "--flat-playlist", "--dump-json",
           "--playlist-end", str(limite), url]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(f"  ! yt-dlp falhou em {url}:\n{proc.stderr[-800:]}", file=sys.stderr)
        return []
    videos = []
    for linha in proc.stdout.splitlines():
        try:
            v = json.loads(linha)
        except json.JSONDecodeError:
            continue
        if v.get("id") and v.get("title"):
            videos.append(v)
    return videos


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--limite", type=int, default=100000)
    ap.add_argument("--so-novos", type=int, default=0, help="preserva o catálogo atual e só lê os N últimos canais da lista")
    ap.add_argument("--saida", default=str(Path(__file__).parent.parent / "data" / "catalog.json"))
    args = ap.parse_args()
    saida = Path(args.saida)

    # Curadas à mão (estilo != Outros ou com kind) têm prioridade.
    songs, vistos, ids = [], {}, set()
    if saida.exists():
        atual = json.loads(saida.read_text(encoding="utf-8"))
        for s in atual.get("songs", []):
            if args.so_novos or s.get("style") != "Outros" or s.get("kind"):
                songs.append(s)
                vistos[chave(s["title"], s["artist"])] = "curada"
                ids.add(s["videoId"])
    print(f"Curadas preservadas: {len(songs)}")

    ignorados = 0
    for canal, url, fonte, origem, ordem in (CANAIS[-args.so_novos:] if args.so_novos else CANAIS):
        print(f"[{origem}] {canal} ...", flush=True)
        videos = listar_canal(url, args.limite)
        novos = 0
        for v in videos:
            if v["id"] in ids:
                continue
            parsed = parse_titulo(v["title"], ordem)
            if not parsed:
                ignorados += 1
                continue
            title, artist = parsed
            if eh_gospel(title, artist):
                continue
            k = chave(title, artist)
            if k in vistos:
                continue
            vistos[k] = canal
            ids.add(v["id"])
            songs.append({
                "videoId": v["id"], "title": title, "artist": artist,
                "style": "Outros", "source": fonte, "channel": canal,
                "origin": origem,
            })
            novos += 1
        print(f"  {len(videos)} vídeos lidos, {novos} músicas novas (total {len(songs)})", flush=True)

    songs.sort(key=lambda s: (s["artist"].lower(), s["title"].lower()))
    saida.parent.mkdir(parents=True, exist_ok=True)
    saida.write_text(json.dumps(
        {"note": "Curadas à mão + extração completa dos canais (tools/extrair_catalogo.py). Reprodução pelo player incorporado do YouTube; nada é armazenado.",
         "songs": songs}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\nCatálogo: {len(songs)} músicas ({ignorados} títulos fora do padrão) -> {saida}")



# --- Filtro gospel/JW (pedido do Elder: nada gospel neste catálogo;
# o material JW já vive no Karaokê Teocrático do Show da Adoração) ---
GOSPEL_TERMOS = [
    "salmo", "salmos", "gospel", "louvor", "louvarei", "adoracao",
    "adorarei", "igreja", "espirito santo", "cantico", "canticos",
    "jeova", "biblia", "evangelho", "hosana", "worship",
    "amazing grace", "ave maria", "nossa senhora", "deus e fiel",
    "deus cuida", "senhor jesus", "gloria a deus", "palavra de deus",
    "reino de deus", "filho de deus", "mae de deus", "pentecostal",
    "missionario", "hino da vitoria", "what a friend we have in jesus",
    "jesus is love", "jesus loves", "jesus saves", "praise the lord",
    "oh happy day", "this little light", "goodness of god",
    "how great thou art", "i can only imagine", "because he lives",
    "blessed assurance", "holy holy holy", "the lord's prayer",
    "lord i lift your name", "here i am to worship", "oceans where feet may fail",
    "what a beautiful name", "reckless love", "holy forever",
    "faz um milagre em mim", "ninguem explica deus", "lugar secreto",
    "ressuscita-me", "atos 2", "eu te louvarei", "harpa crista", "harpa",
    "hino da harpa", "crista", "cristao", "cantado com letra", "opus dei",
    "grande e o senhor", "alvo mais que a neve", "formosa jerusalem",
    "christian harp", "com voz original", "with guide vocal", "vocal cover",
]
GOSPEL_ARTISTAS = [
    "anderson freire", "cassiane", "bruna karla", "gabriela rocha",
    "aline barros", "fernandinho", "diante do trono", "hillsong",
    "elevation worship", "bethel music", "chris tomlin", "lauren daigle",
    "kirk franklin", "cece winans", "eyshila", "damares",
    "thalles roberto", "preto no branco", "eugenio jorge", "gospel singer",
    "jesus culture", "maverick city", "for king & country", "casting crowns",
    "mercyme", "phil wickham", "cory asbury", "kari jobe", "tamela mann",
    "regis danese", "sarah farias", "kleber lucas", "david quinlan",
    "fernanda brum", "ludmila ferber", "ana paula valadao",
    "leonardo goncalves", "kemuel", "casa worship", "fhop music",
    "padre marcelo rossi", "frei gilson", "brandon lake", "tim hughes",
    "tennessee gospel society", "edwin hawkins singers", "donnie mcclurkin",
    "adhemar de campos", "banda opus dei", "harpa crista", "amy grant",
    "andre & felipe", "padre zezinho", "third day", "zach williams",
    "anne wilson", "we the kingdom", "the greenes", "j neto",
    "anjos de resgate", "the singing americans", "alvaro tito",
    "padre fabio de melo", "padre antonio maria", "aaron shust",
    "clay crosse", "alvin darling", "ademir gomes",
]
# Títulos seculares que esbarram nos termos acima e ficam.
GOSPEL_EXCECOES = ["this is gospel", "ave maria pro nosso amor"]


def _norm(texto):
    texto = unicodedata.normalize("NFKD", texto).lower()
    return "".join(c for c in texto if not unicodedata.combining(c))


def eh_gospel(title, artist):
    titulo, artista = _norm(title), _norm(artist)
    if any(e in titulo or e in artista for e in GOSPEL_EXCECOES):
        return False
    if any(re.search(r"\b" + re.escape(a) + r"\b", artista) for a in GOSPEL_ARTISTAS):
        return True
    texto = titulo + " " + artista
    return any(re.search(r"\b" + re.escape(t) + r"\b", texto) for t in GOSPEL_TERMOS)


if __name__ == "__main__":
    main()
