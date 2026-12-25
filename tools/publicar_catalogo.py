#!/usr/bin/env python3
"""Fecha o catálogo para publicação:
- remove gospel/JW, Natal, funk imoral (funk limpo entra), versões
  com voz e canais banidos;
- deduplica por videoId e por título+artista normalizado;
- remove o campo source;
- reaplica gêneros (generos.json) e Jovem Guarda (classificar.py);
- grava data/catalog.json e as partes data/catalog-1.json..catalog-N.json
  (~1 MB cada, para caber no push do GitHub; o server.js concatena).

Uso: python3 tools/publicar_catalogo.py
Depois: bump da versão em public/index.html (/api/catalog?v=N).
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from classificar import classificar
from extrair_catalogo import chave, eh_excluido

DATA = Path(__file__).parent.parent / "data"
LIMITE_PARTE = 1_050_000  # bytes aprox. por parte


def main():
    d = json.loads((DATA / "catalog.json").read_text(encoding="utf-8"))
    songs = d["songs"]
    antes = len(songs)

    filtradas = [s for s in songs if not eh_excluido(s["title"], s["artist"], s.get("origin"), s.get("channel"))]
    removidas_filtro = antes - len(filtradas)

    vistos_ids, vistos_chaves, unicas = set(), set(), []
    for s in filtradas:
        k = chave(s["title"], s["artist"])
        if s["videoId"] in vistos_ids or k in vistos_chaves:
            continue
        vistos_ids.add(s["videoId"])
        vistos_chaves.add(k)
        s.pop("source", None)
        unicas.append(s)
    removidas_dup = len(filtradas) - len(unicas)

    reclassificadas = classificar(unicas)
    unicas.sort(key=lambda s: (s["artist"].lower(), s["title"].lower()))

    (DATA / "catalog.json").write_text(
        json.dumps({"songs": unicas}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8")

    # partes ~1MB
    for antiga in DATA.glob("catalog-*.json"):
        antiga.unlink()
    partes, atual, tamanho = [], [], 12
    for s in unicas:
        item = json.dumps(s, ensure_ascii=False, separators=(",", ":"))
        if atual and tamanho + len(item.encode()) > LIMITE_PARTE:
            partes.append(atual)
            atual, tamanho = [], 12
        atual.append(s)
        tamanho += len(item.encode()) + 1
    if atual:
        partes.append(atual)
    for i, parte in enumerate(partes, 1):
        (DATA / f"catalog-{i}.json").write_text(
            json.dumps({"songs": parte}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8")

    print(f"antes={antes} filtro_gospel_natal_voz=-{removidas_filtro} "
          f"duplicadas=-{removidas_dup} reclassificadas={reclassificadas}")
    print(f"final={len(unicas)} partes={len(partes)} "
          f"({[len(p) for p in partes]})")


if __name__ == "__main__":
    main()
