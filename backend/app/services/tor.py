import time
from datetime import datetime, timezone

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


def lookup_exit_ip(tor_proxy: str, timeout: int = 10) -> str | None:
    """投稿ログ用に、いまの Tor 出口IPを調べる。取れなければ None（投稿処理は止めない）。
    同じ Tor プロキシ経由で調べるので、多くの場合は直前の X への接続と同じ回線（出口）になるが、
    Tor が回線を切り替えた直後などは異なることがある（目安として扱う）。"""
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
            f"torコンテナが見つかりません（label com.docker.compose.service={TOR_COMPOSE_SERVICE}）"
        )
    container = containers[0]
    system_logger.info(f"torコンテナを再起動します: {container.name} ({container.id[:12]})")
    container.restart(timeout=10)

    deadline = time.monotonic() + wait_healthy_seconds
    while time.monotonic() < deadline:
        container.reload()
        health = container.attrs.get("State", {}).get("Health", {}).get("Status")
        if health == "healthy":
            break
        time.sleep(2)
    else:
        system_logger.warning(f"torコンテナがhealthyになる前にタイムアウトしました: {container.name}")

    return None
