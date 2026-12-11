#!/usr/bin/env python3
"""Testes do parser de títulos: python3 tools/test_parser.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from extrair_catalogo import chave, parse_titulo  # noqa: E402

CASOS = [
    # (título, fonte, esperado)
    ("Bohemian Rhapsody - Queen | Karaoke Version | KaraFun", "ta",
     ("Bohemian Rhapsody", "Queen")),
    ("Livin' on a Prayer - Bon Jovi | Karaoke Version | KaraFun", "ta",
     ("Livin' on a Prayer", "Bon Jovi")),
    ("My Heart Will Go On - Céline Dion (Titanic) | Karaoke Version | KaraFun", "ta",
     ("My Heart Will Go On", "Céline Dion (Titanic)")),
    ("Karaokê 🎤 Chitãozinho & Xororó - Evidências", "at",
     ("Evidências", "Chitãozinho & Xororó")),
    ("Legião Urbana - Será (Karaokê)", "at",
     ("Será", "Legião Urbana")),
    ("Casa (Karaoke) - Fernando Daniel.", "ta", ("Casa", "Fernando Daniel")),
    ("Fernando Daniel - Melodia Da Saudade (Karaoke) Versão", "at", ("Melodia Da Saudade", "Fernando Daniel")),
    ("Ed Sheeran - Shape Of You (Karaoke Version)", "at", ("Shape Of You", "Ed Sheeran")),
    ("🎤 Karaokê - Asa Branca - Luiz Gonzaga (Festa Junina Karaokê)", "ta", ("Asa Branca", "Luiz Gonzaga")),
    ("Vídeo qualquer sem padrão", "ta", None),
]


def main():
    falhas = 0
    for titulo, ordem, esperado in CASOS:
        obtido = parse_titulo(titulo, ordem)
        ok = obtido == esperado
        print(f"{'ok ' if ok else 'FALHA'} {titulo!r} -> {obtido!r}")
        falhas += 0 if ok else 1
    assert chave("Evidências", "Chitãozinho & Xororó") == chave("evidencias", "chitaozinho e xororo".replace(" e ", " & "))
    print("ok  chave de deduplicação ignora acento e caixa")
    if falhas:
        sys.exit(f"{falhas} caso(s) falharam")
    print(f"\n{len(CASOS) + 1} testes passaram.")


if __name__ == "__main__":
    main()
