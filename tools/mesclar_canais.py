#!/usr/bin/env python3
"""Mescla canais novos no catalog.json existente, salvando a cada canal.
Uso: YTDLP=... python3 tools/mesclar_canais.py "Nome do Canal" [...]
Sem argumentos, mescla todos os canais de CANAIS_NOVOS."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from extrair_catalogo import listar_canal, parse_titulo, chave, eh_gospel

# Só canais que PERMITEM incorporação do player (oEmbed ok).
CANAIS_NOVOS = [
    ("PianoNest", "https://www.youtube.com/channel/UClrvoh_d5IxPlu6-zbkjOzQ/videos", "Internacional", "at"),
    ("Stingray Karaoke", "https://www.youtube.com/channel/UCYi9TC1HC_U2kaRAK6I4FSQ/videos", "Internacional", "at"),
    ("CC Karaoke X", "https://www.youtube.com/channel/UCTQHT1Gj_D_Bc7P1REuMoAg/videos", "Internacional", "at"),
    ("PARTY TYME KARAOKE CHANNEL", "https://www.youtube.com/channel/UCWLqO9ztz16a_Ko4YB9PnFQ/videos", "Internacional", "at"),
    ("Zoom Karaoke Official", "https://www.youtube.com/channel/UCrk8mp-ugqtAbjif6JARjlw/videos", "Internacional", "at"),
    ("Funbox Karaoke", "https://www.youtube.com/channel/UCtPzvwooQ18YZ8Wq8Hka60g/videos", "Internacional", "at"),
    ("Karaoke All Stars", "https://www.youtube.com/channel/UCsWIEvqDVOojp0TAuMmG05Q/videos", "Internacional", "at"),
    ("LABSING", "https://www.youtube.com/channel/UCwqcovevwyKvHxSGO6Cgcww/videos", "Brasil", "at"),
    ("KARAiOK?", "https://www.youtube.com/channel/UCOb7GfodzYWygmxqqF6lrnQ/videos", "Brasil", "ta"),
    ("Karaokefy Brasil", "https://www.youtube.com/channel/UCIBBa6fkcIg8MsTsTyQclpg/videos", "Brasil", "at"),
    ("LG Karaokê Produções", "https://www.youtube.com/channel/UC8AbWF4gRAhbdRLtUuGI6Xg/videos", "Brasil", "ta"),
    ("Projeto Ac4", "https://www.youtube.com/channel/UCl4zLqFTDbOuTsxO4cHQ-Fw/videos", "Brasil", "at"),
    ("Karaokê Club", "https://www.youtube.com/channel/UCBNZrPqmJYXQSUkUgIVgLng/videos", "Brasil", "at"),
    ("LADO B KARAOKÊ", "https://www.youtube.com/channel/UCTdnrL7iHBSzhvKG68SPTgQ/videos", "Brasil", "at"),
    ("DeDeCult", "https://www.youtube.com/channel/UCWqma9AiEsW62gmxOFDLOYQ/videos", "Brasil", "at"),
    ("LiveSing Karaokê", "https://www.youtube.com/channel/UCQagzt26CnhHUhIaYYRJfFA/videos", "Brasil", "ta"),
    ("Germano Rocha", "https://www.youtube.com/channel/UC8ePOKxbr65St7MtpsEXpLQ/videos", "Brasil", "at"),
    ("Alysson Peña Karaokê", "https://www.youtube.com/channel/UCxPmLMwyvo7neH8zp5hb5PQ/videos", "Brasil", "at"),
    ("DOM Produções e Eventos", "https://www.youtube.com/channel/UC3F19ku9Ow3vdVNgL2Ssgew/videos", "Brasil", "at"),
    ("RapOke BH", "https://www.youtube.com/channel/UCs17qv3PZUxlElAcQD927_w/videos", "Brasil", "ta"),
    ("tmmjr Karaokê", "https://www.youtube.com/channel/UCF18GWXfqlcNCAtmxIqvsiQ/videos", "Brasil", "at"),
    ("Palco Livre Karaokê", "https://www.youtube.com/channel/UC-WOssMoMKO-TW7fMOYPhLQ/videos", "Brasil", "at"),
    ("ObsKure Karaoke", "https://www.youtube.com/channel/UCkXE7x417ME2iudNECaLUFA/videos", "Brasil", "at"),
    ("Sua Voz e Violão", "https://www.youtube.com/channel/UCGPtwSksVkbWmstoUPe-7_A/videos", "Brasil", "at"),
    ("Play Da Galera", "https://www.youtube.com/channel/UCO3cyeN_sjvSwXX8PGxqIZA/videos", "Brasil", "at"),
    ("ZeroSputnik Karaokê", "https://www.youtube.com/channel/UCe9abJ2WOPWcij_Zbgz6mNQ/videos", "Brasil", "at"),
    ("Gabioke", "https://www.youtube.com/channel/UCAwuQR6SPNAHz9v7NbBmRDg/videos", "Brasil", "ta"),
    ("InstruMetal Karaoke", "https://www.youtube.com/channel/UCuxKD1OaJoudqTkRyZMTYug/videos", "Internacional", "ta"),
    ("RrroooaaarrR Metal Karaoke", "https://www.youtube.com/channel/UCAXQW-x0GTrfrNzg7JCq1Dg/videos", "Internacional", "at"),
    ("Slam Karaoke", "https://www.youtube.com/channel/UCbTi9IkEu0W1W-B3PpFEa4A/videos", "Internacional", "at"),
    ("Espada Karaoke", "https://www.youtube.com/channel/UCvUToOhr79grikpkAp2x2VQ/videos", "Internacional", "at"),
    ("Kantarolar", "https://www.youtube.com/channel/UCAltFkGOFogB6j0rqW0_Skg/videos", "Portugal", "at"),
    ("Musisi Karaoke", "https://www.youtube.com/channel/UCJw1qyMF4m3ZIBWdhogkcsw/videos", "Internacional", "ta"),
    ("BJM Karaoke", "https://www.youtube.com/channel/UCojgJQINpMe2Xl9M_tqJ8oQ/videos", "Brasil", "at"),
    ("Karaokê no Tom", "https://www.youtube.com/channel/UCt95Uns87NTBOX_GCYd3Y5w/videos", "Brasil", "ta"),
    ("CARLONNET", "https://www.youtube.com/channel/UCVeKYYBkDrAjQWDvjw-Zoew/videos", "Internacional", "ta"),
    ("Phizzy", "https://www.youtube.com/channel/UCcV1EjpBgmIKkQRTO2g529g/videos", "Internacional", "ta"),
]

CATALOGO = Path(__file__).parent.parent / "data" / "catalog.json"


def main():
    nomes = sys.argv[1:]
    canais = [c for c in CANAIS_NOVOS if not nomes or c[0] in nomes]
    d = json.loads(CATALOGO.read_text(encoding="utf-8"))
    songs = d["songs"]
    ids = {s["videoId"] for s in songs}
    vistos = {chave(s["title"], s["artist"]) for s in songs}
    for canal, url, origem, ordem in canais:
        videos = listar_canal(url, 100000)
        novos = 0
        for v in videos:
            if v["id"] in ids:
                continue
            parsed = parse_titulo(v["title"], ordem)
            if not parsed:
                continue
            title, artist = parsed
            if eh_gospel(title, artist):
                continue
            k = chave(title, artist)
            if k in vistos:
                continue
            vistos.add(k)
            ids.add(v["id"])
            songs.append({"videoId": v["id"], "title": title, "artist": artist,
                          "style": "Outros", "source": "Outro canal",
                          "channel": canal, "origin": origem})
            novos += 1
        songs.sort(key=lambda s: (s["artist"].lower(), s["title"].lower()))
        CATALOGO.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{canal}: {len(videos)} vídeos, {novos} novas, total {len(songs)}", flush=True)
    print("final", len(songs))


if __name__ == "__main__":
    main()
