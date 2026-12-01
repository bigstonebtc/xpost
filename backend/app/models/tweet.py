from sqlalchemy import Column, Integer, String, Enum as SAEnum, ForeignKey, Text, Boolean
from sqlalchemy.sql import func
from app.database import Base
from app.db_types import TZDateTime
import enum
from datetime import datetime, timezone


class TweetStatus(str, enum.Enum):
    queued = "queued"
    scheduled = "scheduled"
    posted = "posted"
    discarded = "discarded"
    failed = "failed"


class Tweet(Base):
    __tablename__ = "tweets"

    id = Column(Integer, primary_key=True, index=True)
    content = Column(String(1024), nullable=False)
    status = Column(SAEnum(TweetStatus), default=TweetStatus.queued, nullable=False)
    scheduled_at = Column(TZDateTime(), nullable=True)
    posted_at = Column(TZDateTime(), nullable=True)
    x_tweet_id = Column(String, nullable=True)
    created_at = Column(TZDateTime(), server_default=func.now())
    updated_at = Column(TZDateTime(), onupdate=func.now())
    source_type = Column(String(20), default="manual", nullable=True)
    news_item_id = Column(Integer, ForeignKey("news_items.id"), nullable=True)
    image_path = Column(String(500), nullable=True)
    # --- Tor 経由投稿 ---
    error_code = Column(String(50), nullable=True)
    error_message = Column(Text, nullable=True)
    retry_attempt = Column(Integer, default=0, nullable=False)
    failed_at = Column(TZDateTime(), nullable=True)
    posted_via_tor = Column(Boolean, default=False, nullable=False)
    # --- 生成時に使用したtopic/type（プロンプトに{topic}/{type}が含まれる場合のみ記録） ---
    used_topic = Column(Text, nullable=True)
    used_type = Column(Text, nullable=True)
    # --- 予約時レビューで書き換える前の本文。レビュー付きで予約されたときだけ値を持つ ---
    original_content = Column(String(1024), nullable=True)
    # --- 未予約の一覧に入った日時（作成時、投稿失敗→Reschedule、予約済み→unschedule）。キュー一覧の並び順に使う。
    # 作成時はアプリ側で入れる（DB 任せの created_at は環境によって入らないことがあり、並び順が崩れたため）。
    # この列ができる前の投稿は NULL なので、並べるときは created_at で補う ---
    queued_at = Column(TZDateTime(), nullable=True, default=lambda: datetime.now(timezone.utc))
    # --- 予約投稿が Cloudflare に止められ、時刻をずらして再試行した回数（予約し直すと0に戻す） ---
    cloudflare_retry_count = Column(Integer, default=0, nullable=False)
