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
    # PianoNest fora por pedido do Elder (piano em excesso, 2026-12-11).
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
    if len(partes) > 2 and re.search(
            r"^\W*(piano\s+)?karaok[êe]\b|sing along", partes[-1], re.I):
        texto = " - ".join(partes[:-1])
    texto = EMOJI_RE.sub(" ", texto)
    texto = LIXO_RE.sub(" ", texto)
    texto = re.sub(r"#\S+", " ", texto)
    return re.sub(r"\s+", " ", texto).strip(" -|·.")


# Artistas conhecidos para títulos sem separador ("ROGÉRIO SOM MÁGICA
# KARAOKÊ", "QUARTO TRISTE RIONEGRO & SOLIMÕES KARAOKE DO MATTOS").
ARTISTAS_EXTRA = [
    "Rogério Som", "Tayrone Cigano", "Raphaela Santos", "Priscila Senna",
    "Banda Labaredas", "Kelvis Duran", "Wanderley Andrade",
    "Silvanno Salles", "Seu Desejo", "Rionegro e Solimões",
    "Rionegro & Solimões", "Gian e Giovane", "Gian & Giovane",
    "Matogrosso e Mathias", "Matogrosso & Mathias", "Simone Mendes",
    "Maiara e Maraísa", "Maiara & Maraísa", "Rick e Renner",
    "Rick & Renner", "Milionário e José Rico", "Beto Barbosa",
    "Alcymar Monteiro", "Luiz Gonzaga", "Fernando Mendes",
    "Zeca Baleiro", "KLB", "Vander Lee", "Aviões do Forró",
    "Xand Avião", "Márcia Fellipe", "Jonas Esticado", "Gabriel Diniz",
    "Flávio José", "Leo Santana", "Léo Santana", "Musa do Calypso",
    "Banda San Marino", "Os Monarcas", "Tchê Garotos", "Corpo e Alma",
    "Teodoro e Sampaio", "Teodoro & Sampaio", "Gino e Geno",
    "Trio Parada Dura", "Danilo e Davi", "Fiduma e Jeca",
    "Calcinha Preta", "Wesley Safadão", "Luan Santana", "Raul Seixas",
    "Banda Amor Secreto", "Pablo", "Unha Pintada", "Rey Vaqueiro",
    "Taty Girl", "Batista Lima", "Limão com Mel", "Mastruz com Leite",
    "Barões da Pisadinha", "Os Barões da Pisadinha", "Zé Vaqueiro",
    "João Gomes", "Henry Freitas", "Natanzinho Lima", "Eric Land",
    "Tarcísio do Acordeon", "Iguinho e Lulinha", "Banda San Marino",
    "Musical JM", "Brilha Som", "Os Serranos", "Baitaca",
    "Garotos de Ouro", "Chê Lokedo", "Tchê Chaleira", "Banda Passarela",
    "Banda Atlantis", "Os Atuais", "Banda Pérola Negra", "Lagrimas",
    "Cristiano Neves", "Roberto Leal", "The Fevers", "Jair Rodrigues",
    "Zezé Di Camargo e Luciano", "Zezé Di Camargo & Luciano",
    "Chitãozinho e Xororó", "Bruno e Marrone", "Bruno & Marrone",
    "Jorge e Mateus", "Henrique e Juliano", "Zé Neto e Cristiano",
    "Gusttavo Lima", "Marília Mendonça", "Eduardo Costa", "Leonardo",
    "Daniel", "Amado Batista", "Reginaldo Rossi", "Roberto Carlos",
    "Legião Urbana", "Zé Ramalho", "Ana Castela", "Pablo do Arrocha",
    "Niedson Furacão", "Ray Douglas", "Banda Iza Show", "Tonny Brasil",
    "Wanderley Andrade", "Musa", "Samara", "Alemão do Forró",
]


def _norm_txt(texto):
    texto = unicodedata.normalize("NFKD", texto or "").lower()
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", texto).strip()


def _artistas_conhecidos():
    try:
        generos = json.loads((Path(__file__).parent / "generos.json")
                             .read_text(encoding="utf-8"))
        nomes = list(generos) + ARTISTAS_EXTRA
    except Exception:
        nomes = ARTISTAS_EXTRA
    pares = sorted({(_norm_txt(n), n) for n in nomes if len(_norm_txt(n)) > 2},
                   key=lambda p: -len(p[0]))
    return pares


_ARTISTAS = None

_SEGMENTO_LIXO = re.compile(
    r"^(karaok[êe]\b.*|arranjo\b.*|power mix\b.*|by \w+.*|com letra\b.*|"
    r"vers[ãa]o karaok[êe].*|playback\b.*|tom (feminino|masculino|baixo|alto).*|"
    r"karaok[êe] (version|vers[ãa]o).*|cover|hd|4k|oficial|com back|sem back|"
    r"seresta|forr[óo]|bail[ãa]o|mod[ãa]o|ga[úu]cho|arrocha|piseiro|"
    r"vr|gch|smp|frr|stn|prn|brg|mpb|ia)$", re.I)


def _limpar_segmentos(partes):
    limpas = []
    for p in partes:
        p = p.strip(" -|·.")
        if not p or _SEGMENTO_LIXO.match(p):
            continue
        p = re.sub(r"^vers[ãa]o\s+", "", p, flags=re.I)  # "VERSÃO HENRY FREITAS"
        limpas.append(p)
    return limpas


def _parse_sem_separador(titulo):
    """'ARTISTA TÍTULO KARAOKÊ' ou 'TÍTULO ARTISTA KARAOKÊ DO MATTOS'."""
    global _ARTISTAS
    if _ARTISTAS is None:
        _ARTISTAS = _artistas_conhecidos()
    t = re.sub(r"\b(karaok[êe]|karaoke do mattos|playback)\b.*$", "",
               titulo, flags=re.I).strip(" -|·.")
    t = re.sub(r"\b(vol\.?\s*\d+|jn|projeto .+|\d+ anos)\s*$", "", t,
               flags=re.I).strip()
    norm = _norm_txt(t)
    for nome_norm, nome in _ARTISTAS:
        if norm.startswith(nome_norm + " "):
            resto = norm[len(nome_norm):].strip()
            if len(resto) > 1:
                return resto.title(), nome
        if norm.endswith(" " + nome_norm):
            resto = norm[: -len(nome_norm)].strip()
            if len(resto) > 1:
                return resto.title(), nome
    return None


def _talvez_trocar(title, artist):
    global _ARTISTAS
    if _ARTISTAS is None:
        _ARTISTAS = _artistas_conhecidos()
    conhecidos = {n for n, _ in _ARTISTAS}
    if _norm_txt(title) in conhecidos and _norm_txt(artist) not in conhecidos:
        return artist, title
    return title, artist


def parse_titulo(titulo: str, ordem: str):
    """Devolve (musica, artista) ou None se não der para separar."""
    titulo = titulo.strip()
    m = KARAFUN_RE.match(titulo)
    if m:
        return limpar(m.group("title")), limpar(m.group("artist"))

    # "KARAOKÊ DE ARROCHA - TÍTULO (ARTISTA)"
    m = re.match(r"karaok[êe] de \w+\s*[-–—]\s*(.+?)\s*\(([^)]+)\)\s*$",
                 titulo, re.I)
    if m and not re.search(r"leia|descri", m.group(2), re.I):
        return limpar(m.group(1)), limpar(m.group(2))

    # "** Karaoke ** Título ** Artista **" (ordem varia; decide o artista conhecido)
    if "**" in titulo:
        partes = _limpar_segmentos(titulo.split("**"))
        if len(partes) >= 2:
            return _talvez_trocar(limpar(partes[0]), limpar(partes[1]))

    # "KARAOKÊ | ARTISTA | TÍTULO | COVER"
    if "|" in titulo:
        partes = _limpar_segmentos(titulo.split("|"))
        if len(partes) >= 2:
            if ordem == "ta":
                return _talvez_trocar(limpar(partes[0]), limpar(partes[1]))
            return _talvez_trocar(limpar(partes[1]), limpar(partes[0]))

    # "Artista • Título • SIGLA" (videokê) / "Título • Artista"
    if "•" in titulo:
        partes = _limpar_segmentos(titulo.split("•"))
        if len(partes) >= 2:
            if ordem == "ta":
                return limpar(partes[0]), limpar(partes[1])
            return limpar(partes[1]), limpar(partes[0])

    # "TÍTULO = ARTISTA - KARAOKÊ"
    if " = " in titulo:
        esq, dir_ = titulo.split(" = ", 1)
        dir_ = SUFIXO_RE.sub("", dir_)
        return limpar(esq), limpar(dir_)

    # "Karaoke Artista, Título" (brega de Recife)
    m = re.match(r"karaok[êe]\s+([^,]{2,60}),\s*(.+)$", titulo, re.I)
    if m:
        return limpar(m.group(2)), limpar(m.group(1))

    # "Artista   Título - Karaokê" (três espaços)
    if re.search(r"\S\s{2,}\S", titulo):
        partes = _limpar_segmentos(
            [re.sub(r"\s+(vol\.?\s*\d+|karaoke do mattos|jn)\b.*$", "",
                    SUFIXO_RE.sub("", p), flags=re.I)
             for p in re.split(r"\s{2,}", titulo)])
        if len(partes) >= 2:
            if ordem == "ta":
                return limpar(partes[0]), limpar(" ".join(partes[1:]))
            return limpar(" ".join(partes[1:])), limpar(partes[0])

    t = re.sub(r"^playback\s*[-–—]\s*", "", titulo, flags=re.I)
    t = PREFIXO_RE.sub("", t)
    t = SUFIXO_RE.sub("", t)
    t = limpar(t)
    t = re.sub(r"\s+(vers[ãa]o|version)\s*$", "", t, flags=re.I)
    partes = _limpar_segmentos(
        [p for p in re.split(r"\s+[-–—]\s+", t) if p.strip(" -|·.")])
    if len(partes) < 2:
        return _parse_sem_separador(titulo)
    if ordem == "ta":
        title, artist = partes[0], " - ".join(partes[1:])
    else:
        artist, title = partes[0], " - ".join(partes[1:])
    title, artist = limpar(title), limpar(artist)
    artist = re.sub(r"\s+(karaok[êe]|power mix.*|com letra.*)$", "",
                    artist, flags=re.I).strip()
    # Troca óbvia: "título" é artista conhecido e "artista" não é.
    global _ARTISTAS
    if _ARTISTAS is None:
        _ARTISTAS = _artistas_conhecidos()
    conhecidos = {n for n, _ in _ARTISTAS}
    if _norm_txt(title) in conhecidos and _norm_txt(artist) not in conhecidos:
        title, artist = artist, title
    if len(title) > 1 and len(artist) > 1:
        return title, artist
    return _parse_sem_separador(titulo)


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
            if eh_excluido(title, artist, origem, canal) or eh_excluido(v["title"], "", origem, canal):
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
    # vistos no cruzamento com o Karaokê Digital (2026-12-11):
    "jozyanne", "rose nascimento", "voz da verdade", "andre valadao",
    "mariana valadao", "jamily", "daniel e samuel", "alisson e neide",
    "rozeane ribeiro", "alda celia", "marcelo nascimento",
    "isadora pompeo", "valesca mayssa", "maria marcal", "midian lima",
    "samuel messias", "davi sacer", "nivea soares", "soraya moraes",
    "vanilda bordieri", "lauriete", "shirley carvalhaes",
    "mattos nascimento", "jefferson e suellen", "eternal harmony",
    # revisão semanal 2026-12-16: gospel que escapava (título com Jesus
    # mas artista fora da lista; seculares tipo Personal Jesus ficam):
    "dorinda clark-cole", "fred hammond", "shirley caesar", "sandi patty",
    "katy nichole", "todd dulaney", "here be lions", "jon reddick",
    "jordan feliz", "josh wilson", "forrest frank", "norman hutchins",
    "kurt carr", "walter hawkins", "richard smallwood", "karen peck",
    "the cathedrals", "the lesters", "the mckameys", "the nelons",
    "florida boys", "heaven bound", "tony allysson", "kailane frauches",
    "padre alessandro campos", "danubia do menino jesus", "zezinho de deus",
    "mandisa", "dc talk",
]
GOSPEL_TERMOS += [
    "jesus te ama", "jesus cristo me mandou", "com jesus eu posso",
    "jesus meu esposo", "jantar para jesus", "jesus chama lazaro",
    "passa la em casa jesus", "o nome de jesus", "jesus olhou pra mim",
    "mandamentos de jesus", "sem jesus eu nao", "jesus filho de davi",
    "deus provera", "tua luz me guia", "i have decided to follow jesus",
    "jesus wants me for a sunbeam", "o how i love jesus",
    "shine jesus shine", "we want to see jesus", "i'd rather have jesus",
    "i speak jesus", "victory belongs to jesus", "in jesus name",
    "jesus is alive", "jesus is coming back", "nobody like jesus",
    "jesus be a fence", "sing me a song about jesus",
    "can the world see jesus", "jesus is a rock", "jesus is everywhere",
    "jesus is just alright", "come to jesus", "jesus is waiting",
    "walk around me jesus", "when jesus is all that i have",
    "we shall see jesus", "jesus has risen", "jesus is coming soon",
    "i'm going through jesus", "the love of jesus",
    "i want to thank you jesus", "eis-me aqui",
]
# Títulos seculares que esbarram nos termos acima e ficam.
GOSPEL_EXCECOES = ["this is gospel", "ave maria pro nosso amor"]


def _norm(texto):
    texto = unicodedata.normalize("NFKD", texto).lower()
    return "".join(c for c in texto if not unicodedata.combining(c))


_GOSPEL_ARTISTAS_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(a) for a in GOSPEL_ARTISTAS) + r")\b")
_GOSPEL_TERMOS_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(t) for t in GOSPEL_TERMOS) + r")\b")


def eh_gospel(title, artist):
    titulo, artista = _norm(title), _norm(artist)
    if any(e in titulo or e in artista for e in GOSPEL_EXCECOES):
        return False
    # "Christian (Female Key)" é gospel; Christian & Ralf / Christian e
    # Cristiano / Christian Chávez são seculares e ficam.
    if artista == "christian" or artista.startswith("christian ("):
        return True
    if _GOSPEL_ARTISTAS_RE.search(artista):
        return True
    return bool(_GOSPEL_TERMOS_RE.search(titulo + " " + artista))


# --- Filtro Natal (pedido do Elder em 2026-12-11: sem músicas de Natal) ---
NATAL_TERMOS = [
    "christmas", "natal", "jingle bell", "jingle bells", "santa claus",
    "santa baby", "noite feliz", "merry xmas", "feliz natal", "xmas",
    # revisão semanal 2026-12-23: natalinas em espanhol/inglês que
    # escapavam (Navidad, Rudolph, Silent Night, Jingle Bell Rock...).
    # Frases precisas para não pegar Kevin Rudolph, Sleigh Bells etc.
    "navidad", "noche de paz", "campana sobre campana", "adeste fideles",
    "rudolph the red", "rudolph, the red", "run rudolph",
    "grandma got run over by a reindeer", "silent night", "o holy night",
    "winter wonderland", "it's cold outside", "sleigh ride",
    "mistletoe", "deck the halls", "herald angels", "joy to the world",
    "o come all ye faithful", "let it snow", "bate o sino",
    "sino de belem", "boas festas", "away in a manger",
    "little drummer boy", "first noel", "o little town of bethlehem",
    "god rest ye merry", "we three kings", "angels we have heard",
    "what child is this", "carol of the bells", "los peces en el rio",
]
# "Natal" também é cidade/álbum em títulos seculares raros; o termo solto
# fica porque o Elder pediu remoção ampla e o custo é baixo.
# Exceções seculares com título de natalina: Joy to the World do Three
# Dog Night e Silent Night do Bon Jovi não são canções de Natal.
NATAL_EXCECOES = ["three dog night", "bon jovi"]


_NATAL_RE = re.compile(r"\b(?:" + "|".join(re.escape(t) for t in NATAL_TERMOS) + r")\b")


def eh_natal(title, artist):
    texto = _norm(title) + " " + _norm(artist)
    if any(e in texto for e in NATAL_EXCECOES):
        return False
    return bool(_NATAL_RE.search(texto))


# --- Filtro aniversário (pedido do Elder em 2026-12-29: eles não
# comemoram aniversário; sem "Parabéns pra Você" nem músicas de
# aniversário, como as natalinas). "Parabéns" solto (ex.: "Parabéns
# amor") não é necessariamente de aniversário e fica. ---
_ANIVERSARIO_RE = re.compile(
    r"\baniversario\b|\b(?:un)?happy birthday\b|\bcumpleanos\b|"
    r"\bparabens (?:pra|para) (?:voce|vc)\b|\bparabens da xuxa\b")


def eh_aniversario(title, artist):
    texto = _norm(title) + " " + _norm(artist)
    return bool(_ANIVERSARIO_RE.search(texto))


# --- Filtro funk (regra NOVA do Elder em 2026-12-25, substitui a
# proibição total de 2026-12-11: "Pode colocar funks que não forem
# imorais"). Funk leve, romântico, dançante e de festa limpa ENTRA
# (ex.: "Se Ela Dança, Eu Danço", do MC Leozinho). Fora continua o funk
# imoral: letra explicitamente sexual/vulgar, apologia a crime/drogas
# e palavrão pesado. Como o filtro só enxerga título+artista, o bloqueio
# é por termos explícitos no título/artista; a revisão semanal confere
# os funks novos que entrarem. Falsos positivos que FICAM: Art
# Garfunkel, "funky", Uptown Funk, Grand Funk Railroad, MC Hammer/Lyte/
# Ren e outros MCs do hip hop internacional, Racionais MC's (rap) e
# Funk Como Le Gusta (samba-funk). ---
FUNK_EXCECOES = [
    "racionais", "funk como le gusta", "uptown funk", "grand funk",
    "dam-funk", "dam funk", "farley", "five alarm funk", "instant funk",
    "mind funk", "bring in the funk", "get the funk out",
    "funk my life up", "mc hammer", "mc lyte", "mc ren", "mc serch",
    "mc lars", "mc chris", "mc 900", "mc shan", "stereo mc",
    "ultramagnetic mc", "young mc", "bomfunk", "transmaniacon mc",
    "mc king kong", "mc's act like",
]
# Termos fortes e leves: só bloqueiam quando parece funk, para não
# purgar o catálogo antigo de outros gêneros (ex.: "Crack The
# Shutters", "Traficante do Amor") — a regra do Elder é sobre funk.
_IMORAL_FORTE = [
    "putaria", "buceta", "piroca", "xoxota", "xota", "fuder", "fode",
    "trepar", "trepada", "sexo oral", "comando vermelho", "faccao",
    "boca de fumo", "traficante", "trafico de drogas", "cocaina",
    "crack", "puta que pariu", "caralho", "foda-se", "fodase",
]
_IMORAL_LEVE = [
    "novinha", "novinhas", "senta", "sentando", "sarra", "sarrando",
    "encoxa", "puta", "putas", "porra", "merda", "maconha", "fuzil",
    "pistola", "proibidao", "proibidoes", "assalto", "sequestro",
]
_IMORAL_FORTE_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(t) for t in _IMORAL_FORTE) + r")\b")
_IMORAL_LEVE_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(t) for t in _IMORAL_LEVE) + r")\b")


def _parece_funk(texto, origin=None):
    """MC brasileiro / "funk" / MTG no título ou artista."""
    if any(e in texto for e in FUNK_EXCECOES):
        return False
    if origin == "Internacional":
        return False  # MC/funk lá fora é hip hop/funk americano
    return bool(re.search(r"\bmc\b|\bfunk\b|\bfunkeir[oa]s?\b|\bmtg\b",
                          texto))


def eh_funk_imoral(title, artist, origin=None):
    """Funk imoral sai; funk limpo fica (regra do Elder, 2026-12-25)."""
    texto = _norm(title) + " " + _norm(artist)
    if not _parece_funk(texto, origin):
        return False
    return bool(_IMORAL_FORTE_RE.search(texto)
                or _IMORAL_LEVE_RE.search(texto))


# --- Versões com voz (só karaokê limpo; "back vocal" de apoio fica) ---
_VOZ_RE = re.compile(
    r"\(com voz\)|com voz original|voz original|guide vocal|"
    r"vocal cover|segunda voz|2a voz|com voz de (?!roberto carlos)|"
    # 2026-12-23: "ao vivo e com vozes" escapava (plural).
    r"com vozes\b")


def eh_voz(title, artist):
    texto = _norm(title) + " " + _norm(artist)
    if "ta com voz de sono" in texto or "com a voz do publico" in texto \
            or "sem a voz do publico" in texto:
        return False
    return bool(_VOZ_RE.search(texto))


# Canais banidos inteiros: Amilton (tutoriais/gospel, não é karaokê),
# PianoNest (piano em excesso), KaraFun/Sing King (embed bloqueado).
CANAIS_BANIDOS = ["amilton", "pianonest", "karafun", "sing king"]


def eh_excluido(title, artist, origin=None, channel=None):
    """Gospel/JW, Natal, aniversário, funk imoral, voz e canais banidos."""
    if channel and any(b in _norm(channel) for b in CANAIS_BANIDOS):
        return True
    return (eh_gospel(title, artist) or eh_natal(title, artist)
            or eh_aniversario(title, artist)
            or eh_funk_imoral(title, artist, origin) or eh_voz(title, artist))


# Medleys/sequências e versões com voz-guia não entram (só karaokê limpo).
_TITULO_BLOQUEADO_RE = re.compile(
    r"medley|sequ[êe]ncia|pout ?pourri|set especial|\d+\s*minutos|"
    r"2[ªa]\s*voz|segunda voz|com a voz|com vocais|vocal cover|"
    r"com voz\b|guide vocal|tom abaixo|tons abaixo|tom acima|"
    r"tons acima|tom e meio|meio tom|demonstra[çc][ãa]o|\bdemo\b|"
    r"top sertanejo|mega mix|super mix|^mix\b|^set\b", re.I)


def titulo_bloqueado(titulo_original):
    return bool(_TITULO_BLOQUEADO_RE.search(titulo_original or ""))


if __name__ == "__main__":
    main()
