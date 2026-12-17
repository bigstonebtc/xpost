import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import requests
import tweepy

from app.logger import get_logger
from app.services import posting_mode
from app.services.tor import circuit_id, circuit_proxy_url, lookup_exit_ip, renew_circuit
from app.user_registry import UserConfig, get_user_config
from app.utils.rate_limit import RateLimitExceeded, check_and_record

# ユーザーごとにtweepyクライアントをキャッシュする（APIキーがユーザーごとに異なるため）。
_clients: dict[str, tweepy.Client] = {}
_clients_v1: dict[str, tweepy.API] = {}


def invalidate_client(user_id: str) -> None:
    """APIキー変更時に呼び出し、古いキーで作られたクライアントを破棄する。"""
    _clients.pop(user_id, None)
    _clients_v1.pop(user_id, None)


# X API の送信先ホスト。Tor 経由だと旧ホスト（api.twitter.com）は Cloudflare のチャレンジページで
# 止められるが、api.x.com / upload.x.com は X 本体まで届く（2026-12 の調査で確認）。
# tweepy（4.17 時点でも）は旧ホストを使うため、ここで差し替える。
_X_API_HOST = "api.x.com"
_X_UPLOAD_HOST = "upload.x.com"
_LEGACY_API_PREFIX = "https://api.twitter.com/"


class _XHostSession(requests.Session):
    """tweepy.Client（v2）は送信先 https://api.twitter.com を処理の中に直接書いており設定で変えられないため、
    送る直前に URL のホストだけを api.x.com に置き換える。OAuth1 の署名は置き換え後の URL で作られる。"""

    def request(self, method, url, *args, **kwargs):
        if isinstance(url, str) and url.startswith(_LEGACY_API_PREFIX):
            url = f"https://{_X_API_HOST}/" + url[len(_LEGACY_API_PREFIX):]
        return super().request(method, url, *args, **kwargs)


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
    client.session = _XHostSession()
    auth_v1 = tweepy.OAuth1UserHandler(
        cfg.x_consumer_key,
        cfg.x_consumer_secret,
        cfg.x_access_token,
        cfg.x_access_token_secret,
    )
    # 画像アップロード（v1.1 media/upload）は upload_host、その他の v1.1 は host に送られる
    api_v1 = tweepy.API(auth_v1, host=_X_API_HOST, upload_host=_X_UPLOAD_HOST)

    _clients[user_id] = client
    _clients_v1[user_id] = api_v1
    return client, api_v1


def _apply_proxy(client: tweepy.Client, api_v1: tweepy.API, proxy_url: Optional[str]) -> None:
    """tweepyのHTTPプロキシ設定を切り替える。proxy_url が None なら直接接続（direct mode）。
    tor以外の経路が存在しないよう、呼び出しの直前に毎回設定し直す。"""
    if proxy_url:
        proxies = {"http": proxy_url, "https": proxy_url}
    else:
        proxies = {}
    client.session.proxies = proxies
    api_v1.proxy = dict(proxies)


def post_tweet(user_id: str, content: str, image_path: str = None, proxy_url: Optional[str] = None) -> str:
    """X APIへ1件投稿する。proxy_url（tor mode では回線用ユーザー名付きの Tor の URL）を経由する。
    Torが起動していない場合、tor経路の接続自体が失敗するため、tor以外の経路で
    投稿が成立することはない（direct modeを明示的に選択した場合を除く）。"""
    cfg = get_user_config(user_id)
    if cfg is None:
        raise RuntimeError(f"config not found for user={user_id}")

    client, api_v1 = _get_clients(user_id, cfg)
    _apply_proxy(client, api_v1, proxy_url)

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
    circuit: Optional[str] = None  # 最後の試行で使った回線用ユーザー名の識別子（tor mode のみ。ログ用）
    attempts: int = 1  # X への投稿を試みた回数（Cloudflare で回線を切り替えた再試行を含む）


# X のエラーレスポンス本文から error_message に残す最大文字数
_ERROR_BODY_MAX = 1000


# Cloudflare に止められた（X 本体に届く前に弾かれた）ことを表すエラーコード
CLOUDFLARE_BLOCK = "CLOUDFLARE_BLOCK"


def is_cloudflare_challenge(resp) -> bool:
    """X の手前の Cloudflare が返したチャレンジページ（「Just a moment...」）かどうか。
    X API のエラーは必ず JSON で返るので、403 で本文が HTML（Content-Type、または本文が
    <!DOCTYPE html で始まる）なら Cloudflare とみなす。Tor 出口IPの評判だけで止められており、
    投稿内容やアカウントは関係しない。"""
    if getattr(resp, "status_code", None) != 403:
        return False
    headers = getattr(resp, "headers", {}) or {}
    try:
        body = resp.text or ""
    except Exception:
        body = ""
    return "text/html" in (headers.get("Content-Type") or "").lower() or body.lstrip().lower().startswith("<!doctype html")


def describe_x_error(e: tweepy.errors.HTTPException, for_log: bool = False) -> str:
    """X API のエラーを、原因が分かる文章にする。

    tweepy の例外メッセージは本文の errors / detail しか拾わず、本文が JSON でないと
    「403 Forbidden」だけになる。そこでレスポンス本文を直接読み、
    - JSON なら title / detail / reason / errors[].message などのテキストを並べる
      （どれも無ければ JSON をそのまま残す）
    - 空や JSON でない（Tor の出口IPで弾かれた HTML など）場合は本文の先頭部分をそのまま残す
    for_log: True ならログ用に見出しを英語にする（ログファイルには英語のみを書く）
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
        return f"{head}\n" + ("(empty response body)" if for_log else "(レスポンス本文なし)")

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
    return f"{head}\n" + ("body (head): " if for_log else "本文（先頭）: ") + snippet


def _one_line(text: str) -> str:
    return " / ".join(l.strip() for l in (text or "").splitlines() if l.strip())


_MAX_RETRIES = 3
# Cloudflare に弾かれて回線を切り替えたあと、再試行するまでの短い待ち（秒）
_CLOUDFLARE_RETRY_WAIT_SECONDS = 3


def post_tweet_with_retry(
    user_id: str,
    content: str,
    image_path: str = None,
    tweet_id: int = None,
    new_circuit_first: bool = False,
    final_attempt: bool = True,
) -> PostResult:
    """Tor経由投稿のリトライ・エラー分類ロジック。

    - Tor接続エラー（プロキシに繋がらない等）: 最大3回リトライ（30秒→60秒待機）
    - Cloudflare のチャレンジページ（403 + HTML）: tor mode なら回線（SOCKS ユーザー名）を作り直して
      その場で再試行する（最大 CLOUDFLARE_MAX_RETRIES 回、数秒待つだけで投稿時刻はずらさない）。
      それでもダメなら error_code=CLOUDFLARE_BLOCK で失敗として返す
    - X APIエラー（JSON の 4xx/5xx）: リトライせず即座に失敗として返す。X が返した本文を error_message に残す
    - RateLimitExceeded（アプリ内レート制限）: リトライ・分類の対象外。呼び出し元にそのまま送出する

    tor mode では、投稿が通った回線はそのまま使い続ける（次の投稿も同じ出口）。
    new_circuit_first: 最初の試行から新しい回線を使う（予約投稿を Cloudflare でずらした後の再試行）
    final_attempt: False なら Cloudflare で失敗しても呼び出し側がさらに再試行する（ログを WARNING にする）
    """
    posting_logger = get_logger(user_id, "posting")
    mode = posting_mode.get_mode(user_id)
    cfg = get_user_config(user_id)
    max_cf_retries = cfg.cloudflare_max_retries if cfg else 2
    retry_attempt = 0
    cf_retries = 0
    attempts = 0

    if mode == "tor" and new_circuit_first:
        renew_circuit(user_id)

    def proxy_url() -> Optional[str]:
        return circuit_proxy_url(user_id, cfg.tor_proxy) if mode == "tor" and cfg else None

    def exit_ip(url: Optional[str]) -> Optional[str]:
        # 投稿と同じ回線用ユーザー名で調べる（別のユーザー名だと別の回線・出口になる）
        return lookup_exit_ip(url) if url else None

    while True:
        url = proxy_url()
        circuit = circuit_id(user_id) if url else None
        attempts += 1
        try:
            x_id = post_tweet(user_id, content, image_path, url)
            if retry_attempt:
                posting_logger.info(f"tweet_id={tweet_id} retry succeeded after {retry_attempt} attempt(s)")
            return PostResult(
                ok=True, x_tweet_id=x_id, posted_via_tor=(mode == "tor"), retry_attempt=retry_attempt,
                tor_exit_ip=exit_ip(url), attempts=attempts, circuit=circuit,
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
                    retry_attempt=retry_attempt, attempts=attempts,
                )

            retry_attempt += 1
            if retry_attempt >= _MAX_RETRIES:
                posting_logger.error(
                    f"tweet_id={tweet_id} status=failed error_code=TOR_CONNECTION_TIMEOUT "
                    f"error_message=\"{e}\" retry_attempts={retry_attempt} circuit={circuit}"
                )
                return PostResult(
                    ok=False, posted_via_tor=False,
                    error_code="TOR_CONNECTION_TIMEOUT", error_message=str(e),
                    retry_attempt=retry_attempt, attempts=attempts,
                )

            wait_seconds = 30 * retry_attempt
            posting_logger.warning(
                f"tweet_id={tweet_id} retry_attempt={retry_attempt} error_code=TOR_CONNECTION_TIMEOUT "
                f"error_message=\"{e}\" next_retry_in={wait_seconds}s circuit={circuit}"
            )
            time.sleep(wait_seconds)

        except tweepy.errors.HTTPException as e:
            status_code = getattr(e.response, "status_code", "UNKNOWN")
            cloudflare = is_cloudflare_challenge(e.response)
            error_code = CLOUDFLARE_BLOCK if cloudflare else f"X_API_{status_code}"
            tor_exit_ip = exit_ip(url)

            if cloudflare and mode == "tor" and cf_retries < max_cf_retries:
                # 弾かれた出口を捨て、別の回線に切り替えてその場で再試行する
                cf_retries += 1
                posting_logger.warning(
                    f"tweet_id={tweet_id} status=blocked error_code={CLOUDFLARE_BLOCK} "
                    f"retry={cf_retries}/{max_cf_retries} tor_exit_ip={tor_exit_ip} circuit={circuit} -> switching circuit and retrying"
                )
                renew_circuit(user_id)
                time.sleep(_CLOUDFLARE_RETRY_WAIT_SECONDS)
                continue

            message = describe_x_error(e)
            if cloudflare:
                message = "Cloudflare のチャレンジページ（Just a moment...）で止められました（Tor 出口IPの評判による。投稿内容・アカウントとは無関係）\n" + message
            if mode == "tor":
                # IPで弾かれたかどうかを後から判断できるよう、詳細にも出口IPを残す
                message += f"\ntor_exit_ip: {tor_exit_ip or '取得できませんでした'}"
                if cloudflare:
                    message += f"\n回線を切り替えての再試行: {cf_retries}/{max_cf_retries} 回"
            # Cloudflare で、呼び出し側（予約投稿）がさらに時刻をずらして再試行する場合は WARNING にとどめる。
            # message は画面表示用（日本語を含む）なので、ログには英語の詳細を別に組み立てて書く
            log_message = describe_x_error(e, for_log=True)
            if cloudflare:
                log_message = (
                    "Blocked by Cloudflare challenge page (Just a moment...) due to Tor exit IP reputation; "
                    "unrelated to tweet content or account\n" + log_message
                )
            log = posting_logger.warning if (cloudflare and not final_attempt) else posting_logger.error
            log(
                f"tweet_id={tweet_id} status={'blocked' if (cloudflare and not final_attempt) else 'failed'} "
                f"error_code={error_code} error_message=\"{_one_line(log_message)}\" posted_via_tor={mode == 'tor'} "
                f"tor_exit_ip={tor_exit_ip} circuit={circuit} attempts={attempts}"
                + (f" circuit_retries={cf_retries}/{max_cf_retries}" if cloudflare and mode == "tor" else "")
            )
            return PostResult(
                ok=False, posted_via_tor=(mode == "tor"),
                error_code=error_code, error_message=message,
                retry_attempt=retry_attempt, tor_exit_ip=tor_exit_ip, attempts=attempts, circuit=circuit,
            )

        except Exception as e:
            posting_logger.error(f"tweet_id={tweet_id} status=failed error_code=UNKNOWN_ERROR error_message=\"{e}\"", exc_info=True)
            return PostResult(
                ok=False, posted_via_tor=(mode == "tor"),
                error_code="UNKNOWN_ERROR", error_message=str(e),
                retry_attempt=retry_attempt, attempts=attempts,
            )
