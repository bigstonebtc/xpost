import time
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from datetime import datetime, timedelta, timezone

from app.logger import get_logger
from app.utils.rate_limit import RateLimitExceeded

scheduler = BackgroundScheduler(timezone="UTC")
scheduler.start()


def _tweet_job_id(user_id: str, tweet_id: int) -> str:
    return f"tweet:{user_id}:{tweet_id}"


def _news_fetch_job_id(user_id: str, slot_number: int) -> str:
    return f"news_fetch:{user_id}:{slot_number}"


# 予約投稿が Cloudflare に止められたときの再試行。Tor は回線を使い始めてから約10分で
# 切り替えるので、余裕をみて12分後にずらす。この回数を超えたら failed にする（最大約36分遅れ）。
# ずらした結果 19:59 を過ぎたり、日ごとの上限を超えたりしても、そのまま投稿する（再試行なので）
CLOUDFLARE_RETRY_DELAY = timedelta(minutes=12)
CLOUDFLARE_MAX_RETRIES = 3


def _execute_post(user_id: str, tweet_id: int):
    from app.database import session_for
    from app.models.tweet import Tweet, TweetStatus
    from app.services.poster import CLOUDFLARE_BLOCK, post_tweet_with_retry
    from pathlib import Path

    posting_logger = get_logger(user_id, "posting")
    db = session_for(user_id)
    try:
        tweet = db.query(Tweet).filter(Tweet.id == tweet_id).first()
        if not tweet:
            posting_logger.warning(f"tweet_id={tweet_id} が見つかりません")
            return
        if tweet.status != TweetStatus.scheduled:
            posting_logger.warning(f"tweet_id={tweet_id} のステータスが scheduled ではありません: {tweet.status}")
            return
        posting_logger.info(f"schedule executed: tweet_id={tweet_id}")
        image_path = tweet.image_path
        started_at = time.monotonic()
        result = post_tweet_with_retry(user_id, tweet.content, image_path, tweet_id=tweet_id)
        elapsed = time.monotonic() - started_at

        if result.ok:
            tweet.status = TweetStatus.posted
            tweet.posted_at = datetime.now(timezone.utc)
            tweet.x_tweet_id = result.x_tweet_id
            tweet.posted_via_tor = result.posted_via_tor
            tweet.image_path = None
            tweet.error_code = None
            tweet.error_message = None
            tweet.retry_attempt = result.retry_attempt
            tweet.cloudflare_retry_count = 0
            db.commit()
            if image_path:
                Path(image_path).unlink(missing_ok=True)
            posting_logger.info(
                f"posted tweet_id={tweet_id} x_id={result.x_tweet_id} posted_via_tor={result.posted_via_tor} "
                f"tor_exit_ip={result.tor_exit_ip} "
                f"in {elapsed:.1f}s"
            )
        elif result.error_code == CLOUDFLARE_BLOCK and tweet.cloudflare_retry_count < CLOUDFLARE_MAX_RETRIES:
            # 予約のまま時刻だけ後ろにずらす。次のジョブのころには Tor の出口が変わっている
            tweet.cloudflare_retry_count += 1
            next_run = datetime.now(timezone.utc) + CLOUDFLARE_RETRY_DELAY
            tweet.scheduled_at = next_run
            tweet.error_code = result.error_code
            tweet.error_message = result.error_message
            tweet.posted_via_tor = result.posted_via_tor
            db.commit()
            schedule_tweet(user_id, tweet_id, next_run)
            posting_logger.warning(
                f"tweet_id={tweet_id} error_code={CLOUDFLARE_BLOCK} "
                f"retry={tweet.cloudflare_retry_count}/{CLOUDFLARE_MAX_RETRIES} tor_exit_ip={result.tor_exit_ip} "
                f"next_run_at={next_run.isoformat()}"
            )
        else:
            if result.error_code == CLOUDFLARE_BLOCK:
                posting_logger.error(
                    f"tweet_id={tweet_id} error_code={CLOUDFLARE_BLOCK} "
                    f"retry={tweet.cloudflare_retry_count}/{CLOUDFLARE_MAX_RETRIES} の再試行でも投稿できなかったため failed にします "
                    f"tor_exit_ip={result.tor_exit_ip}"
                )
            tweet.status = TweetStatus.failed
            tweet.error_code = result.error_code
            tweet.error_message = result.error_message
            tweet.retry_attempt = result.retry_attempt
            tweet.posted_via_tor = result.posted_via_tor
            tweet.failed_at = datetime.now(timezone.utc)
            db.commit()
    except RateLimitExceeded:
        posting_logger.warning(f"posting skipped tweet_id={tweet_id}: x_api rate limit exceeded")
        db.rollback()
    except Exception as e:
        posting_logger.error(f"posting failed tweet_id={tweet_id}: {e}", exc_info=True)
        db.rollback()
    finally:
        db.close()


def schedule_tweet(user_id: str, tweet_id: int, run_at: datetime):
    scheduler.add_job(
        _execute_post,
        trigger="date",
        run_date=run_at,
        args=[user_id, tweet_id],
        id=_tweet_job_id(user_id, tweet_id),
        replace_existing=True,
    )


def unschedule_tweet(user_id: str, tweet_id: int):
    try:
        scheduler.remove_job(_tweet_job_id(user_id, tweet_id))
    except Exception:
        pass


def _run_news_fetch(user_id: str):
    from app.services.news_fetcher import fetch_and_process
    news_logger = get_logger(user_id, "news")
    news_logger.info("ニュース自動取得開始")
    try:
        stats = fetch_and_process(user_id)
        news_logger.info(f"ニュース自動取得完了: {stats}")
    except Exception as e:
        news_logger.error(f"ニュース取得エラー: {e}", exc_info=True)


def setup_news_fetch_jobs(user_id: str):
    from app.database import session_for
    from app.models.news import FetchSchedule

    app_logger = get_logger(user_id, "app")
    db = session_for(user_id)
    try:
        slots = db.query(FetchSchedule).order_by(FetchSchedule.slot_number).all()
        for slot in slots:
            job_id = _news_fetch_job_id(user_id, slot.slot_number)
            if slot.is_enabled:
                scheduler.add_job(
                    _run_news_fetch,
                    trigger=CronTrigger(hour=slot.hour, minute=0, timezone="Asia/Tokyo"),
                    args=[user_id],
                    id=job_id,
                    replace_existing=True,
                )
                app_logger.info(f"ニュース取得ジョブ登録: slot={slot.slot_number} hour={slot.hour}JST")
            else:
                try:
                    scheduler.remove_job(job_id)
                except Exception:
                    pass
    finally:
        db.close()


def reload_news_fetch_jobs(user_id: str):
    prefix = f"news_fetch:{user_id}:"
    for job in scheduler.get_jobs():
        if job.id.startswith(prefix):
            scheduler.remove_job(job.id)
    setup_news_fetch_jobs(user_id)
