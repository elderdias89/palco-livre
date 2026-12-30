#!/usr/bin/env python3
"""Revisão semanal do catálogo do Palco Livre (pedido do Elder, 2026-12-11).

0. Log de erros de reprodução (pedido do Elder, 2026-12-20): busca
   GET https://palco-livre.onrender.com/api/error-log (header da
   revisão x-error-log-admin) ANTES de tudo —
   são os vídeos que não tocaram de verdade na TV (erro do player,
   ex.: 101/150) ou foram recusados pela guarda oEmbed. Cada um é
   confirmado (oEmbed 401/403/404 ou código 100/101/150 do player),
   substituído por karaokê equivalente embedável quando der (tentando
   para todos os reportados, não só classificados) ou removido.
   Depois de publicar e verificar ao vivo, limpe os tratados:
     python3 tools/revisao_semanal.py --limpar-log id1,id2,...
   Atenção: o log vive em memória + disco efêmero do Render free;
   restart/redeploy apaga. Por isso ele é o passo 0, toda semana.
1. Limpeza pelos filtros permanentes (gospel/JW, Natal, funk imoral
   [funk limpo entra — regra do Elder 2026-12-25], voz, canais
   banidos) via extrair_catalogo.eh_excluido.
2. Links quebrados: fatia rotativa do catálogo via oEmbed do YouTube
   (progresso em tools/revisao-controle.json, retomando do último videoId
   verificado). 401/403 = embed bloqueado; 404 confirmado em 2ª checagem =
   removido/privado. Para música classificada (popular), procura substituto
   karaokê embedável via yt-dlp ytsearch. Para tudo se houver 429.
3. Novidades: últimos vídeos de cada canal registrado (mesclar_canais +
   extrair_catalogo), com os mesmos filtros, dedupe por videoId e por
   título+artista, e oEmbed confirmado antes de entrar.

Uso: YTDLP=tools/.venv-ytdlp/bin/yt-dlp python3 tools/revisao_semanal.py
     [--fatia 3000] [--novidades-por-canal 30] [--sem-log-erros]
     python3 tools/revisao_semanal.py --limpar-log id1,id2  (só limpa)
Depois: python3 tools/publicar_catalogo.py, bump /api/catalog?v=N, npm test.
"""
import argparse
import json
import re
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from extrair_catalogo import (CANAIS, YTDLP, chave, eh_excluido, eh_funk_imoral,
                              eh_gospel, eh_natal, eh_voz, listar_canal,
                              parse_titulo, titulo_bloqueado)
from mesclar_canais import CANAIS_NOVOS

RAIZ = Path(__file__).parent.parent
CATALOGO = RAIZ / "data" / "catalog.json"
CONTROLE = Path(__file__).parent / "revisao-controle.json"


def oembed(video_id):
    """200 ok; 401/403 embed bloqueado; 404 removido/privado; 429 rate limit."""
    url = "https://www.youtube.com/oembed?" + urllib.parse.urlencode(
        {"url": f"https://www.youtube.com/watch?v={video_id}",
         "format": "json"})
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=12) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception:
        return 0  # rede/timeout: inconclusivo, não remove


SITE = "https://palco-livre.onrender.com"


def buscar_log_erros():
    """Registros do log de erros ao vivo; [] se o site não responder."""
    try:
        req = urllib.request.Request(
            f"{SITE}/api/error-log",
            headers={"User-Agent": "Mozilla/5.0",
                     "x-error-log-admin": "palco-livre-revisao"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8")).get("errors", [])
    except Exception as e:
        print(f"log de erros: não consegui buscar ({e}); seguindo sem ele",
              flush=True)
        return []


def limpar_log_erros(video_ids):
    """Apaga do log os ids já tratados (só depois de publicar/verificar)."""
    if not video_ids:
        return 0
    dados = json.dumps({"videoIds": list(video_ids)}).encode("utf-8")
    req = urllib.request.Request(
        f"{SITE}/api/error-log/clear", data=dados, method="POST",
        headers={"Content-Type": "application/json",
                 "x-error-log-admin": "palco-livre-revisao"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8")).get("removed", 0)


def erro_confirmado(registro):
    """True se o vídeo está mesmo quebrado/embed-bloqueado.

    Código 100/101/150 do player é definitivo (removido ou reprodução
    em outros sites desativada). Os demais (2, 5, oEmbed) confirmam
    pelo oEmbed; 429 levanta para parar o escopo.
    """
    codigos = {str(c) for c in (registro.get("codes") or {})}
    if codigos & {"100", "101", "150"}:
        return True
    status = oembed(registro["videoId"])
    if status == 429:
        raise RuntimeError("429 no oEmbed ao confirmar log de erros")
    return status in (401, 403, 404, 400)


def checar_fatia(songs, fatia, controle):
    """Verifica a próxima fatia rotativa; devolve (quebrados, stats)."""
    inicio = 0
    ultimo = controle.get("ultimo_video_id")
    if ultimo:
        for i, s in enumerate(songs):
            if s["videoId"] == ultimo:
                inicio = i + 1
                break
    ordem = list(range(inicio, len(songs))) + list(range(0, inicio))
    alvos = [songs[i] for i in ordem[:fatia]]
    quebrados, inconclusivos, verificados, rate_limit = [], 0, 0, False
    with ThreadPoolExecutor(max_workers=3) as pool:
        for song, status in zip(alvos, pool.map(
                lambda s: oembed(s["videoId"]), alvos)):
            if status == 429:
                rate_limit = True
                break
            verificados += 1
            if status == 200:
                continue
            if status in (401, 403, 404, 400):
                time.sleep(1)
                if oembed(song["videoId"]) in (401, 403, 404, 400):
                    quebrados.append((song, status))
                else:
                    inconclusivos += 1
            else:
                inconclusivos += 1
    if verificados:
        controle["ultimo_video_id"] = alvos[verificados - 1]["videoId"]
        controle["posicao"] = (inicio + verificados) % max(len(songs), 1)
    stats = {"verificados": verificados, "quebrados": len(quebrados),
             "inconclusivos": inconclusivos, "rate_limit_429": rate_limit,
             "inicio": inicio}
    return quebrados, stats


def substituto(song, ids_existentes):
    """Procura karaokê embedável da mesma música (só p/ classificadas)."""
    busca = f"ytsearch5:{song['title']} {song['artist']} karaoke"
    proc = subprocess.run(
        [YTDLP, "--flat-playlist", "--dump-json", busca],
        capture_output=True, text=True, timeout=60)
    for linha in proc.stdout.splitlines():
        try:
            v = json.loads(linha)
        except json.JSONDecodeError:
            continue
        vid, titulo = v.get("id"), v.get("title") or ""
        if not vid or vid in ids_existentes:
            continue
        if not re.search(r"karaok|playback", titulo, re.I):
            continue
        if titulo_bloqueado(titulo) or eh_excluido(
                titulo, "", song.get("origin")):
            continue
        if oembed(vid) == 200:
            return vid
    return None


def _norm(texto):
    texto = unicodedata.normalize("NFKD", texto or "").lower()
    return "".join(c for c in texto if not unicodedata.combining(c))


def novidades(songs, por_canal):
    canais, vistos_url = [], set()
    for nome, url, origem, ordem in CANAIS_NOVOS:
        if url not in vistos_url:
            vistos_url.add(url)
            canais.append((nome, url, origem, ordem))
    for nome, url, _fonte, origem, ordem in CANAIS:
        if url not in vistos_url:
            vistos_url.add(url)
            canais.append((nome, url, origem, ordem))

    def listar(canal):
        nome, url, origem, ordem = canal
        return canal, listar_canal(url, por_canal)

    ids = {s["videoId"] for s in songs}
    chaves = {chave(s["title"], s["artist"]) for s in songs}
    candidatas = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for (nome, url, origem, ordem), videos in pool.map(listar, canais):
            canal_karaoke = bool(re.search(
                r"karaok|playback", _norm(nome)))
            for v in videos:
                bruto = v.get("title") or ""
                if v["id"] in ids or titulo_bloqueado(bruto):
                    continue
                # Só karaokê: canal de karaokê ou título dizendo isso
                # (evita não-karaokê de canais mistos tipo Phizzy).
                if not canal_karaoke and not re.search(
                        r"karaok|playback|instrumental|com letra|lyrics",
                        _norm(bruto)):
                    continue
                parsed = parse_titulo(bruto, ordem)
                if not parsed:
                    continue
                title, artist = parsed
                if eh_excluido(title, artist, origem, nome) or \
                        eh_excluido(bruto, "", origem, nome):
                    continue
                k = chave(title, artist)
                if k in chaves:
                    continue
                chaves.add(k)
                ids.add(v["id"])
                estilo = "Anime" if re.search(
                    r"\banime\b|romaji", _norm(bruto)) else "Outros"
                candidatas.append({
                    "videoId": v["id"], "title": title, "artist": artist,
                    "style": estilo, "channel": nome, "origin": origem})
    # Só entra com embed confirmado (oEmbed 200).
    novas, bloqueadas = [], 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        for song, status in zip(candidatas, pool.map(
                lambda s: oembed(s["videoId"]), candidatas)):
            if status == 429:
                break
            if status == 200:
                novas.append(song)
            else:
                bloqueadas += 1
    por_canal_novas = {}
    for s in novas:
        por_canal_novas[s["channel"]] = por_canal_novas.get(s["channel"], 0) + 1
    return novas, {"canais_lidos": len(canais),
                   "candidatas": len(candidatas),
                   "embed_bloqueado_ou_inconclusivo": bloqueadas,
                   "por_canal": dict(sorted(
                       por_canal_novas.items(), key=lambda x: -x[1]))}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--fatia", type=int, default=3000)
    ap.add_argument("--novidades-por-canal", type=int, default=30)
    ap.add_argument("--sem-log-erros", action="store_true",
                    help="pula o passo 0 (log de erros de reprodução)")
    ap.add_argument("--limpar-log", default="",
                    help="só limpa estes videoIds do log (vírgula) e sai")
    args = ap.parse_args()
    if args.limpar_log:
        ids = [i.strip() for i in args.limpar_log.split(",") if i.strip()]
        print(f"log de erros: {limpar_log_erros(ids)} registro(s) limpo(s)")
        return

    d = json.loads(CATALOGO.read_text(encoding="utf-8"))
    songs = d["songs"]
    total_antes = len(songs)
    controle = {}
    if CONTROLE.exists():
        controle = json.loads(CONTROLE.read_text(encoding="utf-8"))

    # 1. Filtros permanentes sobre o que já está no catálogo.
    contagem = {
        "funk_imoral": sum(eh_funk_imoral(s["title"], s["artist"], s.get("origin"))
                    for s in songs),
        "gospel": sum(eh_gospel(s["title"], s["artist"]) for s in songs),
        "natal": sum(eh_natal(s["title"], s["artist"]) for s in songs),
        "voz": sum(eh_voz(s["title"], s["artist"]) for s in songs),
    }
    songs = [s for s in songs if not eh_excluido(
        s["title"], s["artist"], s.get("origin"), s.get("channel"))]
    removidas_filtro = total_antes - len(songs)
    print(f"filtros: {contagem} removidas={removidas_filtro} "
          f"restam={len(songs)}", flush=True)

    # 0. Log de erros de reprodução: quem não tocou na TV entra na
    # frente da fila de quebrados (substituto tentado para todos).
    reportados, tratados_log, inconclusivos_log = [], [], []
    if not args.sem_log_erros:
        por_id = {s["videoId"]: s for s in songs}
        for registro in buscar_log_erros():
            song = por_id.get(registro.get("videoId"))
            if not song:
                # Fora do catálogo (teste ou já removido): tratado.
                tratados_log.append(registro["videoId"])
                continue
            try:
                confirmado = erro_confirmado(registro)
            except RuntimeError as e:
                print(f"log de erros: {e}; parando confirmações",
                      flush=True)
                break
            if confirmado:
                reportados.append((song, f"log:{registro.get('lastCode')}"))
                tratados_log.append(song["videoId"])
            else:
                inconclusivos_log.append(song["videoId"])
        print(f"log de erros: {len(reportados)} confirmado(s), "
              f"{len(inconclusivos_log)} inconclusivo(s) ficam no log",
              flush=True)

    # 2. Links quebrados (fatia rotativa).
    quebrados, stats_links = checar_fatia(songs, args.fatia, controle)
    ids_reportados = {s["videoId"] for s, _ in reportados}
    quebrados = reportados + [(s, st) for s, st in quebrados
                               if s["videoId"] not in ids_reportados]
    ids_quebrados = {s["videoId"] for s, _ in quebrados}
    substituidas = 0
    ids_existentes = {s["videoId"] for s in songs}
    for song, status in quebrados:
        print(f"  quebrado {status}: {song['artist']} - {song['title']} "
              f"({song['videoId']})", flush=True)
        if song["videoId"] in ids_reportados or \
                song.get("style") not in (None, "Outros"):
            novo_id = substituto(song, ids_existentes)
            if novo_id:
                song["videoId"] = novo_id
                ids_existentes.add(novo_id)
                ids_quebrados.discard(novo_id)
                substituidas += 1
                print(f"    substituído por {novo_id}", flush=True)
    songs = [s for s in songs if s["videoId"] not in ids_quebrados]
    removidas_quebradas = len(quebrados) - substituidas
    print(f"links: {stats_links} removidas={removidas_quebradas} "
          f"substituidas={substituidas} restam={len(songs)}", flush=True)

    # 3. Novidades dos canais registrados.
    novas, stats_novas = novidades(songs, args.novidades_por_canal)
    songs.extend(novas)
    songs.sort(key=lambda s: (s["artist"].lower(), s["title"].lower()))
    print(f"novidades: {len(novas)} {stats_novas}", flush=True)

    CATALOGO.write_text(json.dumps({"songs": songs}, ensure_ascii=False,
                                   separators=(",", ":")), encoding="utf-8")
    relatorio = {
        "data": date.today().isoformat(), "total_antes": total_antes,
        "filtros": contagem, "removidas_filtro": removidas_filtro,
        "links": stats_links, "removidas_quebradas": removidas_quebradas,
        "substituidas": substituidas, "novas": len(novas),
        "log_erros_confirmados": len(reportados),
        "log_erros_inconclusivos": inconclusivos_log,
        "log_erros_tratados_para_limpar": tratados_log,
        "novidades": stats_novas, "total_depois": len(songs),
        "quebrados_detalhe": [
            {"artist": s["artist"], "title": s["title"],
             "videoId": s["videoId"], "status": st} for s, st in quebrados],
    }
    controle.setdefault("historico", []).append(relatorio)
    CONTROLE.write_text(json.dumps(controle, ensure_ascii=False, indent=1),
                        encoding="utf-8")
    print(json.dumps({k: v for k, v in relatorio.items()
                      if k != "quebrados_detalhe"}, ensure_ascii=False))
    if tratados_log:
        print("Depois de publicar e verificar ao vivo, limpe o log: "
              "python3 tools/revisao_semanal.py --limpar-log " +
              ",".join(tratados_log))


if __name__ == "__main__":
    main()
