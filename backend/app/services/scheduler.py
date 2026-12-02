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


def _execute_post(user_id: str, tweet_id: int):
    from app.database import session_for
    from app.models.tweet import Tweet, TweetStatus
    from app.services.poster import CLOUDFLARE_BLOCK, post_tweet_with_retry
    from app.user_registry import get_user_config
    from pathlib import Path

    posting_logger = get_logger(user_id, "posting")
    db = session_for(user_id)
    try:
        tweet = db.query(Tweet).filter(Tweet.id == tweet_id).first()
        if not tweet:
            posting_logger.warning(f"tweet_id={tweet_id} not found")
            return
        if tweet.status != TweetStatus.scheduled:
            posting_logger.warning(f"tweet_id={tweet_id} status is not scheduled: {tweet.status}")
            return
        posting_logger.info(f"schedule executed: tweet_id={tweet_id}")
        # Cloudflare に1巡すべて弾かれたら、予約のまま時刻をずらしてもう1巡試す（予約投稿のみ）。
        # ずらした結果 19:59 を過ぎたり、日ごとの上限を超えたりしても、そのまま投稿する
        cfg = get_user_config(user_id)
        max_reschedules = cfg.cloudflare_max_reschedules if cfg else 1
        reschedule_minutes = cfg.cloudflare_reschedule_minutes if cfg else 12
        rescheduled = tweet.cloudflare_retry_count  # これまでにずらした回数
        image_path = tweet.image_path
        started_at = time.monotonic()
        result = post_tweet_with_retry(
            user_id, tweet.content, image_path, tweet_id=tweet_id,
            # ずらした後の最初の試行は、必ず新しい回線（SOCKS ユーザー名）で行う
            new_circuit_first=rescheduled > 0,
            final_attempt=rescheduled >= max_reschedules,
        )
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
                f"tor_exit_ip={result.tor_exit_ip} circuit={result.circuit} attempts={result.attempts} "
                f"in {elapsed:.1f}s"
            )
        elif (
            result.error_code == CLOUDFLARE_BLOCK and result.posted_via_tor
            and rescheduled < max_reschedules
        ):
            # 予約のまま時刻だけ後ろにずらす。次のジョブは新しい回線で試す
            tweet.cloudflare_retry_count = rescheduled + 1
            next_run = datetime.now(timezone.utc) + timedelta(minutes=reschedule_minutes)
            tweet.scheduled_at = next_run
            tweet.error_code = result.error_code
            tweet.error_message = result.error_message
            tweet.posted_via_tor = result.posted_via_tor
            db.commit()
            schedule_tweet(user_id, tweet_id, next_run)
            posting_logger.warning(
                f"tweet_id={tweet_id} error_code={CLOUDFLARE_BLOCK} "
                f"reschedule={tweet.cloudflare_retry_count}/{max_reschedules} tor_exit_ip={result.tor_exit_ip} "
                f"circuit={result.circuit} next_run_at={next_run.isoformat()}"
            )
        else:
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
    news_logger.info("auto news fetch started")
    try:
        stats = fetch_and_process(user_id)
        news_logger.info(f"auto news fetch completed: {stats}")
    except Exception as e:
        news_logger.error(f"news fetch error: {e}", exc_info=True)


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
                app_logger.info(f"news fetch job registered: slot={slot.slot_number} hour={slot.hour}JST")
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
