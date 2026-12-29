#!/usr/bin/env python3
"""Classificação de estilos do catálogo: mapa tools/generos.json +
Jovem Guarda por lista de artistas (pedido do Elder).

Correção 2026-12-11: a Jovem Guarda era por substring e "diana"
classificou Diana Krall (Jazz) e Diana Ross (R&B) como Jovem Guarda.
Agora o casamento é por nome inteiro (ou nome seguido de colaboração),
e "Diana" só casa exato — é a cantora brasileira da Jovem Guarda.
"""
import json
import re
import unicodedata
from pathlib import Path

GENEROS = json.loads((Path(__file__).parent / "generos.json").read_text(encoding="utf-8"))
# Mapa expandido 2026-12-16: 2.400 artistas mais frequentes do "Outros"
# classificados por frequência (tools/classificacao/lote*.txt); quem não
# foi reconhecido com confiança ficou fora e continua "Outros".
_EXTRA_PATH = Path(__file__).parent / "generos_extra.json"
GENEROS_EXPANDIDO = (json.loads(_EXTRA_PATH.read_text(encoding="utf-8"))
                     if _EXTRA_PATH.exists() else {})

# Artistas dos buracos do cruzamento com o Karaokê Digital (2026-12-11)
# e clássicos que faltavam no mapa.
GENEROS_EXTRA = {
    "Queen": "Rock", "Angra": "Rock", "Sepultura": "Rock",
    "Helloween": "Rock", "Megadeth": "Rock", "Plebe Rude": "Rock",
    "Aviões do Forró": "Forró", "Avioes do Forro": "Forró",
    "Xand Avião": "Forró", "Márcia Fellipe": "Forró",
    "Jonas Esticado": "Forró", "Gabriel Diniz": "Forró",
    "Flávio José": "Forró", "Leo Santana": "Pagode",
    "Léo Santana": "Pagode", "Musa do Calypso": "Brega",
    "Tayrone Cigano": "Brega", "Tayrone": "Brega",
    "Rogério Som": "Brega", "Banda San Marino": "Brega",
    "San Marino": "Brega", "Os Monarcas": "Brega",
    "Tchê Garotos": "Brega", "Corpo e Alma": "Brega",
    "Corpo & Alma": "Brega", "Teodoro e Sampaio": "Sertanejo",
    "Teodoro & Sampaio": "Sertanejo", "Gino e Geno": "Sertanejo",
    "Gino & Geno": "Sertanejo", "Trio Parada Dura": "Sertanejo",
    "Danilo e Davi": "Sertanejo", "Fiduma e Jeca": "Sertanejo",
    "Diana Krall": "Jazz", "Diana Ross": "R&B",
    # Funk limpo permitido (Elder, 2026-12-25); Projota é rap.
    "MC Leozinho": "Funk", "Projota": "Hip Hop",
    # Revisão 2026-12-29 (Elder): infantis, axé e funk limpo de festa.
    "Cantiga infantil": "Infantil", "Galinha Pintadinha": "Infantil",
    "Xuxa": "Infantil", "Trem da Alegria": "Infantil",
    "Palavra Cantada": "Infantil", "Bob Zoom": "Infantil",
    "Animadinhos": "Infantil", "Mundo Bita": "Infantil",
    "Ivete Sangalo": "Axé", "Claudia Leitte": "Axé",
    "Daniela Mercury": "Axé", "Chiclete com Banana": "Axé",
    "Asa de Águia": "Axé", "É o Tchan": "Axé",
    "Harmonia do Samba": "Axé", "Parangolé": "Axé", "Psirico": "Axé",
    "Timbalada": "Axé", "Olodum": "Axé", "Banda Eva": "Axé",
    "Cheiro de Amor": "Axé", "Ara Ketu": "Axé", "Netinho": "Axé",
    "Gilmelândia": "Axé", "Margareth Menezes": "Axé",
    "Luiz Caldas": "Axé", "Durval Lelys": "Axé", "Bell Marques": "Axé",
    "Saulo Fernandes": "Axé", "Tomate": "Axé",
    "Jammil e Uma Noites": "Axé", "Babado Novo": "Axé",
    "Claudinho e Buchecha": "Funk", "Latino": "Funk",
    "Bonde do Tigrão": "Funk", "MC Marcinho": "Funk",
    "Furacão 2000": "Funk", "DJ Marlboro": "Funk", "MC Sapão": "Funk",
    "MC Guimê": "Funk", "Lexa": "Funk", "MC Fioti": "Funk",
    "MC Kekel": "Funk", "MC Ryan SP": "Funk", "MC IG": "Funk",
    "MC Cabelinho": "Funk", "MC Poze do Rodo": "Funk",
    "Diana Ross & The Supremes": "R&B",
}

JOVEM_GUARDA = [
    "Roberto Carlos", "Erasmo Carlos", "Wanderléa", "Jerry Adriani",
    "Eduardo Araújo", "Ronnie Von", "Golden Boys",
    "Renato e Seus Blue Caps", "Os Incríveis", "Martinha", "Rosemary",
    "Wanderley Cardoso", "Agnaldo Timóteo", "Agnaldo Rayol",
    "Clara Nunes", "José Augusto", "Diana", "Peninha",
    "Marcos Roberto", "José Roberto", "Sérgio Reis", "Tony Campello",
    "Celly Campello", "George Freedman", "The Fevers", "Os Vips",
    "Lilian", "Ed Wilson", "Dori Edson", "Paulo Sérgio",
    "Evaldo Braga", "Waldick Soriano", "Cauby Peixoto", "Nelson Ned",
    "Jair Rodrigues", "Wilson Simonal", "Emílio Santiago", "Tim Maia",
    "Silvinha", "Jovem Guarda", "The Originals",
]
# Nomes curtos/genéricos: só casam o artista exato (nada de substring).
_EXATOS = {"diana", "lilian", "martinha", "rosemary", "peninha"}


def _norm(texto):
    texto = unicodedata.normalize("NFKD", texto or "").lower()
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", texto).strip()


_JG_NORM = [_norm(a) for a in JOVEM_GUARDA]
_GENEROS_NORM = {_norm(k): v for k, v in
                 {**GENEROS, **GENEROS_EXPANDIDO, **GENEROS_EXTRA}.items()
                 if v not in ("Natal", "Outros")}

# Canais especializados o bastante para o gênero vir do canal.
_CANAL_GENERO = {
    "rrroooaaarrr metal karaoke": "Rock",
    "instrumetal karaoke": "Rock",
    "phizzy": "Desenhos",
    "karaoke bregas de recife": "Brega",
    "karaoke forro das antigas": "Forró",
    "karaoke pop português": "Pop",
    "karaoke pop portugues": "Pop",
    "rapoke bh": "Hip Hop",
}

# Termo no nome do artista que já diz o gênero (palavra inteira).
_TERMOS_GENERO = [
    (r"\bforro\b", "Forró"),
    (r"\bpiseiro\b|\bpisadinha\b|\bvaqueiro\b", "Forró"),
    (r"\bpagode\b", "Pagode"),
    (r"\bsamba\b", "Samba"),
    (r"\bsertanejo\b", "Sertanejo"),
    (r"\bbrega\b|\barrocha\b", "Brega"),
    (r"\bmetal\b", "Rock"),
    (r"\bdisney\b", "Desenhos"),
]


def _variantes(artist):
    """Grafias equivalentes do mesmo artista para consultar o mapa:
    sem sufixos de canal ("Playback | Letra & Música", "Karaoke",
    "em HD"), & <-> e, sem colaboração (feat/com/participação)."""
    base = (artist or "").strip()
    limpo = re.sub(r"\s*playback.*$", "", base, flags=re.I)
    limpo = re.sub(r"\s*\|.*$", "", limpo)
    limpo = re.sub(r"\s+(karaoke|karaokê|em hd|oficial|official)$", "",
                   limpo, flags=re.I).strip()
    variantes = [base, limpo]
    for v in list(variantes):
        variantes.append(v.replace("&", "e"))
        variantes.append(re.sub(r"\s+e\s+", " & ", v))
        variantes.append(re.split(r"\s+(?:feat\.?|ft\.?|com|part\.?)\s+",
                                  v, flags=re.I)[0].strip())
    # Dupla "X e Y" conhecida só como "X & Y" e vice-versa já coberta;
    # tenta também o primeiro nome de colaboração com vírgula.
    variantes.append(base.split(",")[0].strip())
    vistas, resultado = set(), []
    for v in variantes:
        n = _norm(v)
        if n and n not in vistas:
            vistas.add(n)
            resultado.append(v)
    return resultado


def eh_jovem_guarda(artist):
    a = _norm(artist)
    if a in _EXATOS:
        return a in _JG_NORM
    if a.startswith("diana /"):  # "Diana / Oh! Carol" = Diana brasileira
        return True
    for nome in _JG_NORM:
        if nome in _EXATOS:
            continue
        if a == nome or a.startswith(nome + " e ") or a.startswith(nome + " & ") \
                or a.startswith(nome + " com ") or a.startswith(nome + " feat"):
            return True
    return False


def estilo_de(artist, channel=None):
    if eh_jovem_guarda(artist):
        return "Jovem Guarda"
    for variante in _variantes(artist):
        genero = _GENEROS_NORM.get(_norm(variante))
        if genero:
            return genero
        if eh_jovem_guarda(variante):
            return "Jovem Guarda"
    nome = _norm(artist)
    for padrao, genero in _TERMOS_GENERO:
        if re.search(padrao, nome):
            return genero
    if channel:
        return _CANAL_GENERO.get(_norm(channel))
    return None


def classificar(songs):
    """Reaplica gênero/Jovem Guarda; corrige classificações erradas antigas."""
    mudancas = 0
    for s in songs:
        desejado = estilo_de(s.get("artist", ""), s.get("channel"))
        # Falso positivo antigo da Jovem Guarda (ex.: Diana Ross & ...):
        # se está Jovem Guarda mas o artista não é da lista, rebaixa.
        if s.get("style") == "Jovem Guarda" and not eh_jovem_guarda(s.get("artist", "")):
            s["style"] = desejado or "Outros"
            mudancas += 1
        elif desejado and s.get("style") != desejado and (
                s.get("style") in ("Outros", "Jovem Guarda", None)
                or desejado == "Jovem Guarda"):
            s["style"] = desejado
            mudancas += 1
    return mudancas
