#!/usr/bin/env python3
"""Mescla canais novos no catalog.json existente, salvando a cada canal.
Uso: YTDLP=... python3 tools/mesclar_canais.py "Nome do Canal" [...]
Sem argumentos, mescla todos os canais de CANAIS_NOVOS."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from extrair_catalogo import (listar_canal, parse_titulo, chave,
                               eh_excluido, titulo_bloqueado)

# Só canais que PERMITEM incorporação do player (oEmbed ok).
# PianoNest fora por pedido do Elder (piano em excesso); Amilton fora
# (tutoriais/gospel, não é karaokê); KaraFun/Sing King bloqueiam embed.
CANAIS_NOVOS = [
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
    # Buracos do cruzamento com o Karaokê Digital (2026-12-11):
    # forró/piseiro, bailão/gaúcho, sertanejo raiz, brega/calypso.
    # oEmbed amostrado 200 em todos; fora: Karaokê 100% Gaúcho e
    # Deni Toledo Karaokê (oEmbed 401 = embed bloqueado).
    ('Ponto do Karaokê 2', "https://www.youtube.com/channel/UCRKCTVnBNVX9jDDNaFhPk1A/videos", "Brasil", "ta"),
    ('DIÓGENES SILVA STUDIO KARAOKÊ', "https://www.youtube.com/channel/UCrc4_NIt8nil6Qhbw0L4D9g/videos", "Brasil", "at"),
    ('Karaokê Viny Teclas', "https://www.youtube.com/channel/UCwBdkF_KXF5K1R8mUOkzz_w/videos", "Brasil", "ta"),
    ('KANTA KARAOKÊ', "https://www.youtube.com/channel/UCiucRR2MPmbUbhTWNgvDZRA/videos", "Brasil", "ta"),
    ('JJ Karaokê', "https://www.youtube.com/channel/UCi-XjnD_8FL-r41xhybNHzA/videos", "Brasil", "ta"),
    ('Palco Karaoke', "https://www.youtube.com/channel/UCeZWRVmQxJ11kdj1sFs85YQ/videos", "Brasil", "at"),
    ('Sfalsin Produções Karaokê', "https://www.youtube.com/channel/UC90F1AbHAWq2Y5qx5okFfXg/videos", "Brasil", "ta"),
    ('Cante Karaokê', "https://www.youtube.com/channel/UC1-LjhVhKpX6HDuNXmX8POw/videos", "Brasil", "ta"),
    ('CASSACO MUSIC', "https://www.youtube.com/channel/UCeHXNqEMtTT4AYLXLtYbo6w/videos", "Brasil", "ta"),
    ('Deni Toledo Karaokê 2', "https://www.youtube.com/channel/UCUuB-bvJPWdRGFf_nvy23xQ/videos", "Brasil", "ta"),
    ('KARAOKÊ JS STUDIO', "https://www.youtube.com/channel/UCmwruUX_6ProsybyUlsz_BQ/videos", "Brasil", "ta"),
    ('O Som Que Detona Produções', "https://www.youtube.com/channel/UC2tlwCytXpuU9ZwFbN1J9hQ/videos", "Brasil", "ta"),
    ('GP Karaokê', "https://www.youtube.com/channel/UCleyl1W0KxbGZGJJ36kzHQQ/videos", "Brasil", "at"),
    ('Claudio Gaia', "https://www.youtube.com/channel/UCHsHiuE_LppL223ya1Aozog/videos", "Brasil", "ta"),
    ('Karaoke em HD', "https://www.youtube.com/channel/UCy5dr4YHkR5iuU3R8AE4zMQ/videos", "Brasil", "at"),
    ('Isaac Carvalho - Playbacks', "https://www.youtube.com/channel/UCsfroHdbugYwi-1KlyeZwcA/videos", "Brasil", "ta"),
    ('KARAOKE DO MATTOS', "https://www.youtube.com/channel/UCBWOOeLK4vH4fB0sMxwsTMQ/videos", "Brasil", "ta"),
    ('JBR Alianças Karaokês', "https://www.youtube.com/channel/UCoT_YK9oIGH-tM8NF2nMY9g/videos", "Brasil", "ta"),
    ('Kantaokê', "https://www.youtube.com/channel/UCpkG8ghvi9cfPjw9vPXmuEQ/videos", "Brasil", "at"),
    ('Karaokê Show', "https://www.youtube.com/channel/UCY83_F3yZ6uRFLDUW9F5G2w/videos", "Brasil", "ta"),
    ('KARAOKE BREGAS DE RECIFE', "https://www.youtube.com/channel/UCh4ggSInQT4gAuZ2GAqxozg/videos", "Brasil", "at"),
    ('Ponto do Karaokê 3', "https://www.youtube.com/channel/UCkEUAI-G5YUSXOBcazgpnUA/videos", "Brasil", "ta"),
    ('Voxplay Karaokê Oficial', "https://www.youtube.com/channel/UCKdMwI91vN8UdyfQfrONnjw/videos", "Brasil", "ta"),
    ('Karaoke Forro das Antigas', "https://www.youtube.com/channel/UCtvjbKvOsrUyQJcoKj-sm-g/videos", "Brasil", "at"),
    ('Super Karaoke Oficial', "https://www.youtube.com/channel/UCjah9mBAnhioz47IfMM9vCw/videos", "Brasil", "ta"),
    ('KaraoCante BR', "https://www.youtube.com/channel/UCxhJxUG_7SK_7yxNFHuL5pg/videos", "Brasil", "at"),
    ('FEST-OKÊ', "https://www.youtube.com/channel/UCJh64PD-WSNjraqlV6NPGLw/videos", "Brasil", "at"),
    ('karaokê Kante Agora', "https://www.youtube.com/channel/UCbMiOnRSQv_LoM82eQ0NXBA/videos", "Brasil", "ta"),
    ('Palco Plays', "https://www.youtube.com/channel/UCynGfY-urhJSxDxRw-hg2SQ/videos", "Brasil", "at"),
    ('Karaoke com Letra', "https://www.youtube.com/channel/UCiGRfpciiuEo14D2FYx1TjA/videos", "Brasil", "ta"),
    ('Yellow Voice Karaoke', "https://www.youtube.com/channel/UCz0pEPefo7NkH_WyaasWqsQ/videos", "Brasil", "at"),
    ('Karaokê do MF', "https://www.youtube.com/channel/UCLau6DEl-D8hDRJxMcv6Psw/videos", "Brasil", "at"),
    ('SingUp Karaokê', "https://www.youtube.com/channel/UCCt_pF8Dgoi-qXNqwXnR0WA/videos", "Brasil", "ta"),
    ('Sigma Karaokês', "https://www.youtube.com/channel/UCEBVNcHptO5H8OAQ2Nae_Fw/videos", "Brasil", "ta"),
    ('Rgkaraokes', "https://www.youtube.com/channel/UCUSvBr36DTo0Xwt6D0oSNPg/videos", "Brasil", "ta"),
    ('Karaokê Line', "https://www.youtube.com/channel/UCR1SYiLw-DJWh37dkZMpL1g/videos", "Brasil", "ta"),
    ('HitsOkê', "https://www.youtube.com/channel/UCNWtiu0z0mSt3xuIZ_6a9ng/videos", "Brasil", "ta"),
    ('Power Mix Karaokê Oficial', "https://www.youtube.com/channel/UCGKTAgE0BY1gG4ygo-z1d6A/videos", "Brasil", "ta"),
    ('Hits Premium Karaokê', "https://www.youtube.com/channel/UCVZNa4ZzLjQ2g7G-71uJnLQ/videos", "Brasil", "ta"),
    ('Karaokê Premium FL', "https://www.youtube.com/channel/UC6UxCar-cXywm6z_ID9peZw/videos", "Brasil", "ta"),
    ('GOOD HOPE BRAZIL', "https://www.youtube.com/channel/UCqjJIoeqbKvDVrKhKgscOLw/videos", "Brasil", "ta"),
    ('Benil da Silva Ferreira', "https://www.youtube.com/channel/UCJ_YejsZgKVqTIDvnNb20Vw/videos", "Brasil", "ta"),
    ('Evandro Merchiori', "https://www.youtube.com/channel/UCrVQHgtEHsfHgBlH2hmydqg/videos", "Brasil", "ta"),
    ('Léo Ramos Karaokê', "https://www.youtube.com/channel/UCjGAg3E3-SmHpWCxb51924Q/videos", "Brasil", "ta"),
    ('Karaokê Betinho', "https://www.youtube.com/channel/UCVQyFGL4HVHescJ3X4U0Gqw/videos", "Brasil", "ta"),
    ('DIÓGENES SILVA', "https://www.youtube.com/channel/UCPt-kkiJbsgVu1y0ZXS48XQ/videos", "Brasil", "at"),
    # Anime/desenhos em português (2026-12-16, pedido do Elder):
    # temas PT-BR de anime e aberturas de desenhos, oEmbed 200.
    ('Karaoke Nostalgia', "https://www.youtube.com/channel/UC9gOYLlCgYpC56ykhlODXjQ/videos", "Anime e desenhos", "ta"),
    ('rafael pires', "https://www.youtube.com/channel/UCo8wnS89KqNkj2ypiPj9K8g/videos", "Anime e desenhos", "ta"),
    ('Karaokê Geek', "https://www.youtube.com/channel/UC2G7O_w68jZX8OXaUJ5PdKQ/videos", "Anime e desenhos", "ta"),
    # Pop português atual (2026-12-16, pedido do Elder): Diogo Piçarra,
    # Fernando Daniel, Os Quatro e Meia, D.A.M.A etc. oEmbed 200.
    # Fora: Cyborg Backing Tracks (oEmbed 401) e ChuvadeEstrelas
    # (previews "Demo" de 30s, ex. A Terra Gira só em demo).
    ('KARAOKEVOICE STAR', "https://www.youtube.com/channel/UCIMsb_zArkM-ccvAg6HNEuA/videos", "Portugal", "ta"),
    ('Karaoke Pop Português', "https://www.youtube.com/channel/UC34wgUmy4nT31TZeoyym8yw/videos", "Portugal", "ta"),
    ('Sing Portugal – Karaoke', "https://www.youtube.com/channel/UCSGzob3kK3rz_wkIaX2fO3A/videos", "Portugal", "ta"),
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
            if v["id"] in ids or titulo_bloqueado(v["title"]):
                continue
            parsed = parse_titulo(v["title"], ordem)
            if not parsed:
                continue
            title, artist = parsed
            if eh_excluido(title, artist, origem, canal) or eh_excluido(v["title"], "", origem, canal):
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
