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
_GENEROS_NORM = {_norm(k): v for k, v in {**GENEROS, **GENEROS_EXTRA}.items()
                 if v != "Natal"}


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


def estilo_de(artist):
    if eh_jovem_guarda(artist):
        return "Jovem Guarda"
    return _GENEROS_NORM.get(_norm(artist))


def classificar(songs):
    """Reaplica gênero/Jovem Guarda; corrige classificações erradas antigas."""
    mudancas = 0
    for s in songs:
        desejado = estilo_de(s.get("artist", ""))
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
