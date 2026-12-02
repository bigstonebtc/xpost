import secrets
import threading
import time
from datetime import datetime, timezone
from urllib.parse import quote, urlsplit, urlunsplit

import requests

from app.logger import system_logger

# Tor Project公式のチェックAPI。Tor経由かどうか(IsTor)と出口IPを同時に確認できる
_CHECK_URL = "https://check.torproject.org/api/ip"

# Torコンテナは全ユーザー共有（docker-compose.yml上に1つだけ存在する）。
# docker restart対象コンテナの検索ラベル値はインフラ構成であり、ユーザーごとの
# env.confには含めない。
TOR_COMPOSE_SERVICE = "tor"

_last_status = {
    "status": "error",
    "tor_connected": False,
    "exit_ip": None,
    "error": "起動後まだ確認していません",
    "last_verified_at": None,
}


def check_status(tor_proxy: str, tor_timeout: int) -> dict:
    """Tor SOCKS5プロキシ経由で外部サービスに接続し、実際にTor経由になっているか、
    出口IPが何かを確認する。"""
    proxies = {"http": tor_proxy, "https": tor_proxy}
    now = datetime.now(timezone.utc).isoformat()

    try:
        resp = requests.get(_CHECK_URL, proxies=proxies, timeout=tor_timeout)
        resp.raise_for_status()
        data = resp.json()
        exit_ip = data.get("IP")
        is_tor = bool(data.get("IsTor"))

        if not is_tor:
            result = {
                "status": "error",
                "tor_connected": False,
                "exit_ip": exit_ip,
                "error": "Tor経由での接続を確認できませんでした（IsTor=false）",
                "last_verified_at": now,
            }
        else:
            result = {
                "status": "ok",
                "tor_connected": True,
                "exit_ip": exit_ip,
                "error": None,
                "last_verified_at": now,
            }
    except Exception as e:
        result = {
            "status": "error",
            "tor_connected": False,
            "exit_ip": None,
            "error": f"Cannot connect to Tor proxy at {tor_proxy}: {e}",
            "last_verified_at": now,
        }

    global _last_status
    _last_status = result
    return result


# ── 投稿用の回線（出口IP）の固定と切り替え ──
# Tor は SOCKS のユーザー名ごとに回線を分ける（torrc の IsolateSOCKSAuth）。xpost のユーザーごとに
# 「いま使っている回線用のユーザー名」をメモリ上に1つ持ち、投稿が通る限り同じ回線（出口）を使い続ける。
# Cloudflare に弾かれたら作り直して別の回線にする。ユーザー名には必ず xpost のユーザー名を含め、
# ユーザー間で回線（出口IP）を共有しない（同じ出口から複数アカウントが投稿すると X に結びつけられるため）。
# backend を再起動すると作り直される（保存はしない）。
_circuit_names: dict[str, str] = {}
_circuit_lock = threading.Lock()


def _new_circuit_name(user_id: str) -> str:
    return f"{user_id}-{secrets.token_hex(6)}"


def renew_circuit(user_id: str) -> str:
    """回線用のユーザー名を作り直す（次の接続から別の回線・出口になる）。"""
    with _circuit_lock:
        name = _circuit_names[user_id] = _new_circuit_name(user_id)
    return name


def circuit_id(user_id: str) -> str | None:
    """ログ用に、いまの回線用ユーザー名のランダム部分（12桁の16進）を返す。未作成なら None。
    同じ値なら同じユーザー名で接続している（出口が変わっていれば Tor 側が回線を作り直した）と判断できる。"""
    with _circuit_lock:
        name = _circuit_names.get(user_id)
    return name.rsplit("-", 1)[-1] if name else None


def circuit_proxy_url(user_id: str, tor_proxy: str) -> str:
    """tor_proxy（例: socks5h://tor:9050）に、そのユーザーの回線用ユーザー名を付けた URL を返す。
    パスワードは回線を分けるための目印にすぎないので固定値。"""
    with _circuit_lock:
        name = _circuit_names.get(user_id) or _circuit_names.setdefault(user_id, _new_circuit_name(user_id))
    parts = urlsplit(tor_proxy)
    host = parts.hostname or ""
    netloc = f"{quote(name, safe='')}:x@{host}" + (f":{parts.port}" if parts.port else "")
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


def lookup_exit_ip(tor_proxy: str, timeout: int = 10) -> str | None:
    """投稿ログ用に、いまの Tor 出口IPを調べる。取れなければ None（投稿処理は止めない）。
    投稿と同じ回線用ユーザー名付きの URL（circuit_proxy_url）を渡すこと。Tor は宛先ではなく
    ユーザー名で回線を分けるので、X への投稿と同じ回線（出口）の IP が分かる。"""
    try:
        resp = requests.get(_CHECK_URL, proxies={"http": tor_proxy, "https": tor_proxy}, timeout=timeout)
        return resp.json().get("IP")
    except Exception:
        return None


def get_cached_status() -> dict:
    return _last_status


def restart_tor_container(wait_healthy_seconds: int = 30) -> dict:
    """docker socket経由でtorコンテナを再起動し、healthyに戻るまで待ってからステータス確認する。
    Torコンテナは全ユーザー共有のため、この操作は全ユーザーの投稿処理に一時的に影響しうる。"""
    import docker

    client = docker.from_env()
    containers = client.containers.list(
        all=True,
        filters={"label": f"com.docker.compose.service={TOR_COMPOSE_SERVICE}"},
    )
    if not containers:
        raise RuntimeError(
            f"tor container not found (label com.docker.compose.service={TOR_COMPOSE_SERVICE})"
        )
    container = containers[0]
    system_logger.info(f"restarting tor container: {container.name} ({container.id[:12]})")
    container.restart(timeout=10)

    deadline = time.monotonic() + wait_healthy_seconds
    while time.monotonic() < deadline:
        container.reload()
        health = container.attrs.get("State", {}).get("Health", {}).get("Status")
        if health == "healthy":
            break
        time.sleep(2)
    else:
        system_logger.warning(f"timed out before tor container became healthy: {container.name}")

    return None
