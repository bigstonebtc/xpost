import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import requests
import tweepy

from app.logger import get_logger
from app.services import posting_mode
from app.services.tor import lookup_exit_ip
from app.user_registry import UserConfig, get_user_config
from app.utils.rate_limit import RateLimitExceeded, check_and_record

# ユーザーごとにtweepyクライアントをキャッシュする（APIキーがユーザーごとに異なるため）。
_clients: dict[str, tweepy.Client] = {}
_clients_v1: dict[str, tweepy.API] = {}


def invalidate_client(user_id: str) -> None:
    """APIキー変更時に呼び出し、古いキーで作られたクライアントを破棄する。"""
    _clients.pop(user_id, None)
    _clients_v1.pop(user_id, None)


def _get_clients(user_id: str, cfg: UserConfig) -> tuple[tweepy.Client, tweepy.API]:
    client = _clients.get(user_id)
    api_v1 = _clients_v1.get(user_id)
    if client is not None and api_v1 is not None:
        return client, api_v1

    client = tweepy.Client(
        consumer_key=cfg.x_consumer_key,
        consumer_secret=cfg.x_consumer_secret,
        access_token=cfg.x_access_token,
        access_token_secret=cfg.x_access_token_secret,
    )
    auth_v1 = tweepy.OAuth1UserHandler(
        cfg.x_consumer_key,
        cfg.x_consumer_secret,
        cfg.x_access_token,
        cfg.x_access_token_secret,
    )
    api_v1 = tweepy.API(auth_v1)

    _clients[user_id] = client
    _clients_v1[user_id] = api_v1
    return client, api_v1


def _apply_proxy(client: tweepy.Client, api_v1: tweepy.API, mode: str, tor_proxy: str) -> None:
    """現在の投稿モードに応じてtweepyのHTTPプロキシ設定を切り替える。
    tor以外の経路が存在しないよう、呼び出しの直前に毎回設定し直す。"""
    if mode == "tor":
        proxies = {"http": tor_proxy, "https": tor_proxy}
    else:
        proxies = {}
    client.session.proxies = proxies
    api_v1.proxy = dict(proxies)


def post_tweet(user_id: str, content: str, image_path: str = None) -> str:
    """X APIへ1件投稿する。現在の posting_mode（tor/direct）に従ってプロキシを設定する。
    Torが起動していない場合、tor経路の接続自体が失敗するため、tor以外の経路で
    投稿が成立することはない（direct modeを明示的に選択した場合を除く）。"""
    cfg = get_user_config(user_id)
    if cfg is None:
        raise RuntimeError(f"user={user_id} の設定が見つかりません")

    client, api_v1 = _get_clients(user_id, cfg)
    mode = posting_mode.get_mode(user_id)
    _apply_proxy(client, api_v1, mode, cfg.tor_proxy)

    check_and_record(user_id, "x_api")
    media_ids = None
    if image_path and Path(image_path).exists():
        media = api_v1.media_upload(filename=image_path)
        media_ids = [str(media.media_id)]
    response = client.create_tweet(text=content, media_ids=media_ids)
    return str(response.data["id"])


@dataclass
class PostResult:
    ok: bool
    x_tweet_id: Optional[str] = None
    posted_via_tor: bool = False
    error_code: Optional[str] = None
    error_message: Optional[str] = None
    retry_attempt: int = 0
    tor_exit_ip: Optional[str] = None


# X のエラーレスポンス本文から error_message に残す最大文字数
_ERROR_BODY_MAX = 1000


# Cloudflare に止められた（X 本体に届く前に弾かれた）ことを表すエラーコード
CLOUDFLARE_BLOCK = "CLOUDFLARE_BLOCK"


def is_cloudflare_challenge(resp) -> bool:
    """X の手前の Cloudflare が返したチャレンジページ（「Just a moment...」）かどうか。
    X API のエラーは必ず JSON で返るので、403 で HTML が返ってきたら Cloudflare とみなす。
    Tor 出口IPの評判だけで止められており、投稿内容やアカウントは関係しない。"""
    if getattr(resp, "status_code", None) != 403:
        return False
    headers = getattr(resp, "headers", {}) or {}
    if (headers.get("cf-mitigated") or "").lower() == "challenge":
        return True
    try:
        body = resp.text or ""
    except Exception:
        body = ""
    is_html = "text/html" in (headers.get("Content-Type") or "").lower() or body.lstrip().lower().startswith("<!doctype html")
    return is_html and ("Just a moment" in body or "cf-chl" in body or "challenge-platform" in body)


def describe_x_error(e: tweepy.errors.HTTPException) -> str:
    """X API のエラーを、原因が分かる文章にする。

    tweepy の例外メッセージは本文の errors / detail しか拾わず、本文が JSON でないと
    「403 Forbidden」だけになる。そこでレスポンス本文を直接読み、
    - JSON なら title / detail / reason / errors[].message などのテキストを並べる
      （どれも無ければ JSON をそのまま残す）
    - 空や JSON でない（Tor の出口IPで弾かれた HTML など）場合は本文の先頭部分をそのまま残す
    """
    resp = e.response
    status = getattr(resp, "status_code", "UNKNOWN")
    reason = getattr(resp, "reason", "") or ""
    head = f"{status} {reason}".strip()

    try:
        body = resp.text or ""
    except Exception:
        body = ""
    if not body.strip():
        return f"{head}\n(レスポンス本文なし)"

    try:
        data = resp.json()
    except Exception:
        data = None

    if isinstance(data, dict):
        lines = []
        for key in ("title", "detail", "reason", "type"):
            if isinstance(data.get(key), str) and data[key].strip():
                lines.append(f"{key}: {data[key].strip()}")
        errors = data.get("errors") or []
        if isinstance(data.get("error"), (str, dict)):
            errors = list(errors) + [data["error"]]
        for err in errors:
            if isinstance(err, str):
                lines.append(f"error: {err}")
            elif isinstance(err, dict):
                code = err.get("code")
                msg = err.get("message") or err.get("detail") or err.get("title")
                if msg:
                    lines.append(f"error: {f'{code} - ' if code is not None else ''}{msg}")
        if lines:
            return head + "\n" + "\n".join(lines)

    # JSON だが説明が見つからない、または JSON でない場合は本文の先頭をそのまま残す
    snippet = " ".join(body.split())[:_ERROR_BODY_MAX]
    return f"{head}\n本文（先頭）: {snippet}"


def _one_line(text: str) -> str:
    return " / ".join(l.strip() for l in (text or "").splitlines() if l.strip())


_MAX_RETRIES = 3


def post_tweet_with_retry(user_id: str, content: str, image_path: str = None, tweet_id: int = None) -> PostResult:
    """Tor経由投稿のリトライ・エラー分類ロジック。

    - Tor接続エラー（プロキシに繋がらない等）: 最大3回リトライ（30秒→60秒待機）
    - X APIエラー（4xx/5xx）: リトライせず即座に失敗として返す。X が返した本文を error_message に残す
    - RateLimitExceeded（アプリ内レート制限）: リトライ・分類の対象外。呼び出し元にそのまま送出する

    tor モードでは、X への接続ができた場合（成功・X APIエラー）に Tor 出口IPを調べて
    PostResult.tor_exit_ip とログに残す。
    """
    posting_logger = get_logger(user_id, "posting")
    mode = posting_mode.get_mode(user_id)
    retry_attempt = 0

    def exit_ip() -> Optional[str]:
        if mode != "tor":
            return None
        cfg = get_user_config(user_id)
        return lookup_exit_ip(cfg.tor_proxy) if cfg else None

    while True:
        try:
            x_id = post_tweet(user_id, content, image_path)
            if retry_attempt:
                posting_logger.info(f"tweet_id={tweet_id} retry succeeded after {retry_attempt} attempt(s)")
            return PostResult(
                ok=True, x_tweet_id=x_id, posted_via_tor=(mode == "tor"), retry_attempt=retry_attempt,
                tor_exit_ip=exit_ip(),
            )

        except RateLimitExceeded:
            raise

        except (requests.exceptions.ConnectionError, requests.exceptions.Timeout) as e:
            if mode != "tor":
                # direct modeでの接続失敗はTorと無関係。リトライせず即座に失敗させる
                posting_logger.error(f"tweet_id={tweet_id} status=failed error_code=CONNECTION_ERROR error_message=\"{e}\"")
                return PostResult(
                    ok=False, posted_via_tor=False,
                    error_code="CONNECTION_ERROR", error_message=str(e),
                    retry_attempt=retry_attempt,
                )

            retry_attempt += 1
            if retry_attempt >= _MAX_RETRIES:
                posting_logger.error(
                    f"tweet_id={tweet_id} status=failed error_code=TOR_CONNECTION_TIMEOUT "
                    f"error_message=\"{e}\" retry_attempts={retry_attempt}"
                )
                return PostResult(
                    ok=False, posted_via_tor=False,
                    error_code="TOR_CONNECTION_TIMEOUT", error_message=str(e),
                    retry_attempt=retry_attempt,
                )

            wait_seconds = 30 * retry_attempt
            posting_logger.warning(
                f"tweet_id={tweet_id} retry_attempt={retry_attempt} error_code=TOR_CONNECTION_TIMEOUT "
                f"error_message=\"{e}\" next_retry_in={wait_seconds}s"
            )
            time.sleep(wait_seconds)

        except tweepy.errors.HTTPException as e:
            status_code = getattr(e.response, "status_code", "UNKNOWN")
            cloudflare = is_cloudflare_challenge(e.response)
            error_code = CLOUDFLARE_BLOCK if cloudflare else f"X_API_{status_code}"
            message = describe_x_error(e)
            if cloudflare:
                message = "Cloudflare のチャレンジページ（Just a moment...）で止められました（Tor 出口IPの評判による。投稿内容・アカウントとは無関係）\n" + message
            tor_exit_ip = exit_ip()
            if mode == "tor":
                # IPで弾かれたかどうかを後から判断できるよう、詳細にも出口IPを残す
                message += f"\ntor_exit_ip: {tor_exit_ip or '取得できませんでした'}"
            # Cloudflare の場合は呼び出し側（予約投稿）が時刻をずらして再試行するため WARNING にとどめる
            log = posting_logger.warning if cloudflare else posting_logger.error
            log(
                f"tweet_id={tweet_id} status={'blocked' if cloudflare else 'failed'} error_code={error_code} "
                f"error_message=\"{_one_line(message)}\" posted_via_tor={mode == 'tor'} tor_exit_ip={tor_exit_ip}"
            )
            return PostResult(
                ok=False, posted_via_tor=(mode == "tor"),
                error_code=error_code, error_message=message,
                retry_attempt=retry_attempt, tor_exit_ip=tor_exit_ip,
            )

        except Exception as e:
            posting_logger.error(f"tweet_id={tweet_id} status=failed error_code=UNKNOWN_ERROR error_message=\"{e}\"", exc_info=True)
            return PostResult(
                ok=False, posted_via_tor=(mode == "tor"),
                error_code="UNKNOWN_ERROR", error_message=str(e),
                retry_attempt=retry_attempt,
            )
