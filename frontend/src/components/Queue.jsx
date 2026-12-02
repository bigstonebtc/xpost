import { useState, useEffect, useRef, useMemo } from 'react'
import { api } from '../api'
import { toJstDate, formatJst } from '../utils/jst'
import { addedSegments } from '../utils/diff'

const s = {
  card: { background: 'var(--surface)', borderRadius: '8px', padding: '16px', marginBottom: '10px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' },
  cardFailed: { border: '2px solid var(--red)' },
  modeInfo: { fontSize: '13px', color: 'var(--text-gray)', marginBottom: '16px' },
  failedBadge: { display: 'inline-block', fontSize: '12px', color: 'var(--red)', fontWeight: 'bold', marginBottom: '8px' },
  text: { fontSize: '15px', lineHeight: '1.6', marginBottom: '10px', whiteSpace: 'pre-wrap' },
  meta: (over) => ({ fontSize: '12px', color: over ? 'var(--red)' : 'var(--text-light)', marginBottom: '8px' }),
  btnRow: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  btn: (color) => ({ padding: '6px 14px', border: 'none', borderRadius: '20px', cursor: 'pointer', fontSize: '13px', background: color, color: '#fff', fontWeight: 'bold' }),
  textarea: { width: '100%', padding: '10px', border: '1px solid var(--border-input)', borderRadius: '6px', fontSize: '15px', lineHeight: '1.6', resize: 'vertical', minHeight: '160px', fontFamily: 'inherit', boxSizing: 'border-box' },
  counter: (over) => ({ fontSize: '12px', textAlign: 'right', marginBottom: '8px', color: over ? 'var(--red)' : 'var(--text-muted)' }),
  topBar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', marginTop: '20px' },
  clearBtn: { padding: '8px 14px', background: 'var(--surface)', color: 'var(--red)', border: '1px solid var(--red)', borderRadius: '6px', cursor: 'pointer', fontSize: '13px' },
  rescheduleAllBtn: { padding: '8px 14px', background: '#38a169', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: 'bold' },
  scheduled: { fontSize: '12px', color: 'var(--text-gray)', marginTop: '6px' },
  newsPanel: { marginTop: '10px', padding: '12px', background: 'var(--surface-subtle-3)', border: '1px solid var(--border)', borderRadius: '6px' },
  newsTitle: { fontSize: '14px', fontWeight: 'bold', marginBottom: '6px' },
  newsMeta: { fontSize: '13px', color: 'var(--text-2)', marginBottom: '2px' },
  newsSummary: { fontSize: '13px', marginTop: '8px', marginBottom: '8px', lineHeight: '1.5' },
  newsErr: { fontSize: '13px', color: 'var(--red)' },
  newsCost: { fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px', marginBottom: '4px' },
  newsArticle: (selected) => ({
    display: 'block',
    padding: '10px',
    marginBottom: '8px',
    border: selected ? '2px solid var(--green)' : '1px solid var(--border)',
    borderRadius: '6px',
    background: selected ? 'var(--selected-bg)' : 'var(--surface)',
    cursor: 'pointer',
  }),
  newsArticleHeader: { display: 'flex', alignItems: 'flex-start', gap: '8px', marginBottom: '6px' },
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
  modal: { background: 'var(--surface)', padding: '20px', width: '100%', maxWidth: '420px', borderRadius: '8px' },
  modalTitle: { fontSize: '16px', fontWeight: 'bold', marginBottom: '14px' },
  detailRow: { fontSize: '13px', marginBottom: '8px', lineHeight: '1.6', wordBreak: 'break-word' },
  detailLabel: { color: 'var(--text-muted)', marginRight: '6px' },
  detailOriginal: { whiteSpace: 'pre-wrap', marginTop: '4px', padding: '8px', background: 'var(--surface-subtle-5)', borderRadius: '4px' },
  reviewAdded: { color: 'var(--blue)' },
  modeRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '16px' },
  reviewSelector: { position: 'relative', flexShrink: 0 },
  reviewBtn: { padding: '3px 10px', background: 'var(--surface)', color: 'var(--text-slate)', border: '1px solid var(--border-slate)', borderRadius: '12px', cursor: 'pointer', fontSize: '12px' },
  reviewMenuOverlay: { position: 'fixed', inset: 0, zIndex: 999 },
  reviewMenu: { position: 'absolute', right: 0, top: '100%', marginTop: '4px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '6px', boxShadow: '0 2px 8px rgba(0,0,0,0.15)', zIndex: 1000, minWidth: '180px', maxHeight: '300px', overflowY: 'auto' },
  reviewMenuItem: (active) => ({ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', border: 'none', background: active ? 'var(--accent-bg)' : 'var(--surface)', cursor: 'pointer', fontSize: '13px', fontWeight: active ? 'bold' : 'normal' }),
}

// 未予約カードのボタン列（最大8個）を、スマホ幅でも1行に収めて discard を常に右端に置くための縮小スタイル。
// インラインスタイルはメディアクエリを書けないため、この列にだけクラスを付けて !important で上書きする。
// 幅に余裕のある画面（PC等）では従来どおりの見た目のまま。
const COMPACT_ACTIONS_CSS = `
@media (max-width: 600px) {
  .queue-actions { flex-wrap: nowrap !important; gap: 3px !important; }
  .queue-actions > button { flex: 1 1 auto; padding: 6px 4px !important; font-size: 12px !important; white-space: nowrap; }
}
@media (max-width: 400px) {
  .queue-actions { gap: 2px !important; }
  .queue-actions > button { padding: 6px 3px !important; font-size: 11px !important; }
}
`

const ATTACHED_URL_RE = /(?:^|\n)(https?:\/\/\S+)\s*$/

function hasAttachedNewsUrl(content) {
  return ATTACHED_URL_RE.test(content)
}

// レビューを経て予約された投稿の本文。元のツイートと比べて追加・変更された箇所を青字にする
function ReviewedText({ original, content }) {
  // 差分計算（文字単位LCS）はカードの再描画のたびに走らせない。本文が変わったときだけ計算し直す
  const segments = useMemo(() => addedSegments(original, content), [original, content])
  return segments.map((seg, i) =>
    seg.added ? <span key={i} style={s.reviewAdded}>{seg.text}</span> : <span key={i}>{seg.text}</span>
  )
}

function GenDetailModal({ tweet, showOriginal, onClose }) {
  const mouseDownOnOverlay = useRef(false)
  return (
    <div
      style={s.overlay}
      onMouseDown={e => { mouseDownOnOverlay.current = e.target === e.currentTarget }}
      onClick={e => {
        if (mouseDownOnOverlay.current && e.target === e.currentTarget) onClose()
        mouseDownOnOverlay.current = false
      }}
    >
      <div style={s.modal}>
        <div style={s.modalTitle}>Details</div>
        <div style={s.detailRow}><span style={s.detailLabel}>Topic:</span>{tweet.used_topic || '—'}</div>
        <div style={s.detailRow}><span style={s.detailLabel}>Type:</span>{tweet.used_type || '—'}</div>
        {showOriginal && (
          <div style={s.detailRow}>
            <span style={s.detailLabel}>元のツイート:</span>
            <div style={s.detailOriginal}>{tweet.original_content}</div>
          </div>
        )}
        <div style={s.btnRow}>
          <button style={s.btn('#718096')} onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

function ReviewPromptSelector({ reviewPrompt, onChange }) {
  const [open, setOpen] = useState(false)
  const [prompts, setPrompts] = useState(null)
  const [saving, setSaving] = useState(false)

  const handleOpen = async () => {
    setOpen(true)
    try { setPrompts(await api.listPrompts()) }
    catch (e) { alert(e.message); setOpen(false) }
  }

  const handleSelect = async (filename) => {
    setSaving(true)
    try {
      const res = await api.updateReviewPrompt(filename)
      onChange(res.review_prompt)
      setOpen(false)
    } catch (e) {
      alert(e.message)
    } finally {
      setSaving(false)
    }
  }

  const current = reviewPrompt?.filename || null
  return (
    <div style={s.reviewSelector}>
      <button style={s.reviewBtn} onClick={handleOpen} title="Schedule 時に使うレビュー用プロンプト（なし＝レビューしない）">
        Review: {reviewPrompt?.name || 'なし'}
      </button>
      {open && (
        <>
          <div style={s.reviewMenuOverlay} onClick={() => setOpen(false)} />
          <div style={s.reviewMenu}>
            {prompts == null ? (
              <div style={{ padding: '8px 12px', fontSize: '13px', color: 'var(--text-muted)' }}>読み込み中...</div>
            ) : (
              <>
                <button style={s.reviewMenuItem(current == null)} onClick={() => handleSelect(null)} disabled={saving}>なし</button>
                {prompts.map(p => (
                  <button key={p.filename} style={s.reviewMenuItem(current === p.filename)} onClick={() => handleSelect(p.filename)} disabled={saving}>
                    {p.name}
                  </button>
                ))}
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// 処理中に文言を切り替えても幅が変わらないボタンラベル。両方の文言を同じセルに重ね、
// 見えない方も幅を確保するので、切り替えでボタン幅や行の折り返しが変わらない（画面がずれない）
function StableLabel({ label, busyLabel, busy }) {
  return (
    <span style={{ display: 'inline-grid' }}>
      <span style={{ gridArea: '1 / 1', visibility: busy ? 'hidden' : 'visible' }}>{label}</span>
      <span style={{ gridArea: '1 / 1', visibility: busy ? 'visible' : 'hidden' }}>{busyLabel}</span>
    </span>
  )
}

function TweetCard({ tweet, reviewActive, onRefresh, onUpdateContent }) {
  const [editing, setEditing] = useState(false)
  const [editText, setEditText] = useState(tweet.content)
  const [loading, setLoading] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [posting, setPosting] = useState(false)
  const [imagePreviewUrl, setImagePreviewUrl] = useState(() => {
    if (!tweet.image_path) return null
    const filename = tweet.image_path.split('/').pop()
    return `/xpost/api/images/preview/${filename}`
  })
  const fileInputRef = useRef(null)
  const [newsPanelOpen, setNewsPanelOpen] = useState(false)
  const [newsLoading, setNewsLoading] = useState(false)
  const [newsResult, setNewsResult] = useState(null)
  const [newsPattern, setNewsPattern] = useState(0)
  const [newsExcludeUrls, setNewsExcludeUrls] = useState([])
  const [selectedArticleUrl, setSelectedArticleUrl] = useState(null)
  const [showDetail, setShowDetail] = useState(false)
  const [showGenDetail, setShowGenDetail] = useState(false)

  const isScheduled = tweet.status === 'scheduled'
  const isFailed = tweet.status === 'failed'
  const charCount = editText.length
  const over = charCount > 1024
  const hasNewsUrl = hasAttachedNewsUrl(tweet.content)

  const formatScheduled = (iso) => {
    if (!iso) return ''
    const target = new Date(iso)
    const diffMs = target - Date.now()
    if (diffMs <= 0) return '投稿間近'
    const totalMin = Math.floor(diffMs / 60000)
    const days = Math.floor(totalMin / 1440)
    const hours = Math.floor((totalMin % 1440) / 60)
    const mins = totalMin % 60
    const dd = String(days).padStart(2, '0')
    const hh = String(hours).padStart(2, '0')
    const mm = String(mins).padStart(2, '0')
    // 閲覧者のブラウザのタイムゾーンに関係なく、常にJSTで表示する
    const jst = toJstDate(iso)
    const y = jst.getUTCFullYear()
    const mo = jst.getUTCMonth() + 1
    const d = jst.getUTCDate()
    const th = String(jst.getUTCHours()).padStart(2, '0')
    const tm = String(jst.getUTCMinutes()).padStart(2, '0')
    return `${y}-${mo}-${d} ${th}:${tm} JST(${dd} d ${hh} h ${mm} m) 投稿予定`
  }

  const handlePost = async () => {
    setLoading(true)
    setPosting(true)
    try {
      await api.post(tweet.id)
    } catch (e) {
      alert(e.message)
    } finally {
      onRefresh()
      setLoading(false)
      setPosting(false)
    }
  }

  const handleSchedule = async () => {
    setLoading(true)
    setScheduling(true)
    try { await api.schedule(tweet.id); onRefresh() }
    catch (e) { alert(e.message) }
    finally { setLoading(false); setScheduling(false) }
  }

  const handleUnschedule = async () => {
    setLoading(true)
    try { await api.unschedule(tweet.id); onRefresh() }
    catch (e) { alert(e.message) }
    finally { setLoading(false) }
  }

  const handleDiscard = async () => {
    setLoading(true)
    try { await api.discard(tweet.id); onRefresh() }
    catch (e) { alert(e.message) }
    finally { setLoading(false) }
  }

  const handleReschedule = async () => {
    setLoading(true)
    try { await api.reschedule(tweet.id); onRefresh() }
    catch (e) { alert(e.message) }
    finally { setLoading(false) }
  }

  const handleDone = async () => {
    if (over) return alert('1024文字を超えています')
    setLoading(true)
    try {
      await api.edit(tweet.id, editText)
      onUpdateContent(tweet.id, editText)
      setEditing(false)
    }
    catch (e) { alert(e.message) }
    finally { setLoading(false) }
  }

  const handleCancelEdit = () => {
    setEditText(tweet.content)
    setEditing(false)
  }

  const handlePicClick = () => fileInputRef.current.click()

  const handleFileSelect = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    const ALLOWED = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
    if (!ALLOWED.includes(file.type)) {
      alert('JPEG / PNG / GIF / WEBP のみ対応しています')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      alert('ファイルサイズは5MB以内にしてください')
      return
    }
    setLoading(true)
    try {
      const result = await api.uploadImage(tweet.id, file)
      setImagePreviewUrl(result.preview_url)
    } catch (e) { alert(e.message) }
    finally { setLoading(false) }
  }

  const handleDeleteImage = async () => {
    setLoading(true)
    try {
      await api.deleteImage(tweet.id)
      setImagePreviewUrl(null)
    } catch (e) { alert(e.message) }
    finally { setLoading(false) }
  }

  const runNewsSearch = async (pattern, excludeUrls) => {
    setNewsLoading(true)
    setNewsResult(null)
    setSelectedArticleUrl(null)
    try {
      const res = await api.searchNews(tweet.id, pattern, excludeUrls)
      setNewsResult(res)
      if (res.found && res.articles?.length > 0) {
        setSelectedArticleUrl(res.articles[0].url)
      }
    } catch (e) {
      setNewsResult({ found: false, reason: e.message })
    } finally {
      setNewsLoading(false)
    }
  }

  const handleNewsOpen = () => {
    setNewsPanelOpen(true)
    setNewsPattern(0)
    setNewsExcludeUrls([])
    runNewsSearch(0, [])
  }

  const handleNewsRetry = () => {
    const nextPattern = (newsPattern + 1) % 6
    const shownUrls = newsResult?.found ? newsResult.articles.map(a => a.url).filter(Boolean) : []
    const nextExclude = [...newsExcludeUrls, ...shownUrls]
    setNewsPattern(nextPattern)
    setNewsExcludeUrls(nextExclude)
    runNewsSearch(nextPattern, nextExclude)
  }

  const handleNewsOK = async () => {
    if (!selectedArticleUrl) return
    setLoading(true)
    try {
      const updated = await api.attachNews(tweet.id, selectedArticleUrl)
      onUpdateContent(tweet.id, updated.content)
      setNewsPanelOpen(false)
      setNewsResult(null)
      setSelectedArticleUrl(null)
    } catch (e) {
      alert(e.message)
    } finally {
      setLoading(false)
    }
  }

  const handleNewsClose = () => {
    setNewsPanelOpen(false)
    setNewsResult(null)
    setSelectedArticleUrl(null)
  }

  const handleNewsDelete = async () => {
    setLoading(true)
    try {
      const updated = await api.removeNews(tweet.id)
      onUpdateContent(tweet.id, updated.content)
    } catch (e) {
      alert(e.message)
    } finally {
      setLoading(false)
    }
  }

  const isRecent = (dateStr) => {
    if (!dateStr) return false
    const d = new Date(dateStr)
    return !isNaN(d) && (Date.now() - d) < 365 * 24 * 3600 * 1000
  }

  return (
    <div style={isFailed ? { ...s.card, ...s.cardFailed } : s.card}>
      <input
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        style={{ display: 'none' }}
        ref={fileInputRef}
        onChange={handleFileSelect}
      />
      {editing ? (
        <>
          <textarea
            style={{ ...s.textarea, borderColor: over ? 'var(--red)' : 'var(--border-input)' }}
            value={editText}
            onChange={e => setEditText(e.target.value)}
            autoFocus
          />
          <div style={s.counter(over)}>{charCount}/1024</div>
          <div style={s.btnRow}>
            <button style={s.btn('#2b6cb0')} onClick={handleDone} disabled={loading || over}>done</button>
            <button style={s.btn('#718096')} onClick={handleCancelEdit} disabled={loading}>cancel</button>
          </div>
        </>
      ) : (
        <>
          {isFailed && <div style={s.failedBadge}>⚠ 投稿失敗</div>}
          <div style={s.text}>
            {isScheduled && tweet.original_content
              ? <ReviewedText original={tweet.original_content} content={tweet.content} />
              : tweet.content}
          </div>
          <div style={s.meta(tweet.content.length > 140)}>{tweet.content.length}文字</div>
          {imagePreviewUrl && (
            <img
              src={imagePreviewUrl}
              alt="添付画像"
              // 添付画像は原寸（最大5MB）なので、画面に近づいたカードの分だけ読み込む
              loading="lazy"
              decoding="async"
              style={{ width: '100%', maxHeight: '200px', objectFit: 'cover', borderRadius: '6px', marginBottom: '8px' }}
            />
          )}
          {isFailed ? (
            <>
              <div style={s.btnRow}>
                <button style={s.btn('#718096')} onClick={() => setShowDetail(true)} disabled={loading}>詳細</button>
                <button style={s.btn('#38a169')} onClick={handleReschedule} disabled={loading}>Reschedule</button>
                <button style={s.btn('#e53e3e')} onClick={handleDiscard} disabled={loading}>削除</button>
              </div>
              {showDetail && (
                <div style={s.overlay} onClick={e => e.target === e.currentTarget && setShowDetail(false)}>
                  <div style={s.modal}>
                    <div style={s.modalTitle}>Error Details</div>
                    <div style={s.detailRow}><span style={s.detailLabel}>Error Code:</span>{tweet.error_code || '—'}</div>
                    <div style={{ ...s.detailRow, whiteSpace: 'pre-wrap' }}><span style={s.detailLabel}>Message:</span>{tweet.error_message || '—'}</div>
                    <div style={s.detailRow}><span style={s.detailLabel}>Failed at:</span>{tweet.failed_at ? formatJst(tweet.failed_at, { withSeconds: true }) : '—'}</div>
                    <div style={s.detailRow}><span style={s.detailLabel}>Attempts:</span>{tweet.retry_attempt ?? 0}/3</div>
                    <div style={s.btnRow}>
                      <button style={s.btn('#718096')} onClick={() => setShowDetail(false)}>Close</button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : isScheduled ? (
            <>
              <div style={s.scheduled}>{formatScheduled(tweet.scheduled_at)}</div>
              <div style={{ ...s.btnRow, marginTop: '8px' }}>
                <button style={s.btn('#718096')} onClick={handleUnschedule} disabled={loading}>unschedule</button>
                <button style={s.btn('#718096')} onClick={() => setShowGenDetail(true)} disabled={loading}>details</button>
                <button style={s.btn('#e53e3e')} onClick={handleDiscard} disabled={loading}>delete</button>
              </div>
              {showGenDetail && (
                <GenDetailModal tweet={tweet} showOriginal={!!tweet.original_content} onClose={() => setShowGenDetail(false)} />
              )}
            </>
          ) : (
            <>
              <div style={s.btnRow} className="queue-actions">
                <button
                  style={{ ...s.btn('#38a169'), cursor: scheduling ? 'progress' : 'pointer' }}
                  onClick={handleSchedule}
                  disabled={loading}
                >
                  <StableLabel label="Schedule" busyLabel={reviewActive ? 'Reviewing' : '予約中…'} busy={scheduling} />
                </button>
                <button
                  style={{ ...s.btn('#2b6cb0'), cursor: posting ? 'progress' : 'pointer' }}
                  onClick={handlePost}
                  disabled={loading}
                >
                  {/* レビュー・出口IPの切り替えを含めて数十秒かかることがあるため処理中は Posting と表示する */}
                  <StableLabel label="Post now" busyLabel="Posting" busy={posting} />
                </button>
                {imagePreviewUrl ? (
                  <>
                    <button style={s.btn('#805ad5')} onClick={handlePicClick} disabled={loading}>pic差替</button>
                    <button style={s.btn('#e53e3e')} onClick={handleDeleteImage} disabled={loading}>pic削除</button>
                  </>
                ) : (
                  <button style={s.btn('#805ad5')} onClick={handlePicClick} disabled={loading}>pic</button>
                )}
                {hasNewsUrl ? (
                  <button style={s.btn('#dd8800')} onClick={handleNewsDelete} disabled={loading}>news削除</button>
                ) : (
                  <button style={s.btn('#dd8800')} onClick={handleNewsOpen} disabled={loading}>news</button>
                )}
                <button style={s.btn('#718096')} onClick={() => setEditing(true)} disabled={loading}>edit</button>
                <button style={s.btn('#718096')} onClick={() => setShowGenDetail(true)} disabled={loading}>details</button>
                <button style={s.btn('#e53e3e')} onClick={handleDiscard} disabled={loading}>discard</button>
              </div>

              {showGenDetail && (
                <GenDetailModal tweet={tweet} showOriginal={false} onClose={() => setShowGenDetail(false)} />
              )}

              {newsPanelOpen && (
                <div style={s.newsPanel}>
                  {newsLoading && <p>記事を検索しています...</p>}

                  {!newsLoading && newsResult && !newsResult.found && (
                    <>
                      <p style={s.newsErr}>記事が見つかりませんでした{newsResult.reason ? `：${newsResult.reason}` : ''}</p>
                      {newsResult.tokens != null && (
                        <div style={s.newsCost}>{newsResult.tokens.toLocaleString('en-US')} token ($ {newsResult.cost_usd.toFixed(2)})</div>
                      )}
                      <div style={s.btnRow}>
                        <button style={s.btn('#2b6cb0')} onClick={handleNewsRetry}>再取得</button>
                        <button style={s.btn('#718096')} onClick={handleNewsClose}>閉じる</button>
                      </div>
                    </>
                  )}

                  {!newsLoading && newsResult && newsResult.found && (
                    <>
                      {newsResult.articles.map((a, i) => (
                        <label
                          key={a.url || i}
                          style={s.newsArticle(selectedArticleUrl === a.url)}
                          onClick={() => setSelectedArticleUrl(a.url)}
                        >
                          <div style={s.newsArticleHeader}>
                            <input
                              type="radio"
                              name={`news-article-${tweet.id}`}
                              checked={selectedArticleUrl === a.url}
                              onChange={() => setSelectedArticleUrl(a.url)}
                            />
                            <span style={s.newsTitle}>{a.title}</span>
                          </div>
                          <div style={s.newsMeta}>媒体：{a.media}{a.rating != null ? ` ／ 評価：${a.rating}` : ''}</div>
                          <div style={s.newsMeta}>発行日：{a.published_date}{isRecent(a.published_date) ? ' ✅ 直近' : ''}</div>
                          <div style={s.newsMeta}>
                            URL：<a href={a.url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{a.url}</a>
                          </div>
                          <div style={s.newsSummary}>{a.snippet}</div>
                        </label>
                      ))}
                      {newsResult.tokens != null && (
                        <div style={s.newsCost}>{newsResult.tokens.toLocaleString('en-US')} token ($ {newsResult.cost_usd.toFixed(2)})</div>
                      )}
                      <div style={s.btnRow}>
                        <button style={s.btn('#38a169')} onClick={handleNewsOK} disabled={loading || !selectedArticleUrl}>OK</button>
                        <button style={s.btn('#2b6cb0')} onClick={handleNewsRetry} disabled={loading}>再取得</button>
                        <button style={s.btn('#718096')} onClick={handleNewsClose} disabled={loading}>閉じる</button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

export default function Queue() {
  const [tweets, setTweets] = useState([])
  const [loading, setLoading] = useState(false)
  const [scheduleDaysAhead, setScheduleDaysAhead] = useState(null)
  const [reviewPrompt, setReviewPrompt] = useState(null)
  const [rescheduling, setRescheduling] = useState(false)

  const load = () => api.queue().then(setTweets).catch(e => alert(e.message))

  useEffect(() => { load() }, [])
  useEffect(() => {
    api.getPostingSettings().then(s => {
      setScheduleDaysAhead(s.schedule_days_ahead)
      setReviewPrompt(s.review_prompt)
    }).catch(() => {})
  }, [])

  const handleClear = async () => {
    if (!confirm('未スケジュールのツイートを全件削除しますか？')) return
    try { await api.clearQueue(); await load() }
    catch (e) { alert(e.message) }
  }

  const scheduledCount = tweets.filter(t => t.status === 'scheduled').length
  const unscheduledCount = tweets.filter(t => t.status === 'queued').length

  const handleRescheduleAll = async () => {
    if (!confirm(`スケジュール済みの${scheduledCount}件を一旦戻し、改めてランダムにスケジュールし直しますか？`)) return
    setRescheduling(true)
    try {
      const res = await api.rescheduleAll()
      await load()
      alert(`${res.rescheduled}件を再スケジュールしました`)
    } catch (e) {
      alert(e.message)
    } finally {
      setRescheduling(false)
    }
  }

  const handleUpdateContent = (id, content) => {
    setTweets(prev => prev.map(t => t.id === id ? { ...t, content } : t))
  }

  return (
    <div>
      <style>{COMPACT_ACTIONS_CSS}</style>
      <div style={s.topBar}>
        <h2 style={{ fontSize: '18px' }}>キュー（{tweets.length}件）</h2>
        <div style={s.btnRow}>
          {scheduledCount > 0 && (
            <button style={s.rescheduleAllBtn} onClick={handleRescheduleAll} disabled={rescheduling}>
              {rescheduling ? '再スケジュール中...' : 'Reschedule all'}
            </button>
          )}
          {unscheduledCount > 0 && <button style={s.clearBtn} onClick={handleClear}>Delete unscheduled</button>}
        </div>
      </div>
      {scheduleDaysAhead != null && (
        <div style={s.modeRow}>
          <p style={{ ...s.modeInfo, marginBottom: 0 }}>現在の投稿モード：明日から{scheduleDaysAhead}日間にランダムに投稿</p>
          <ReviewPromptSelector reviewPrompt={reviewPrompt} onChange={setReviewPrompt} />
        </div>
      )}
      {tweets.length === 0 && <p style={{ color: 'var(--text-light)', textAlign: 'center', marginTop: '40px' }}>キューが空です</p>}
      {tweets.map(t => <TweetCard key={t.id} tweet={t} reviewActive={!!reviewPrompt} onRefresh={load} onUpdateContent={handleUpdateContent} />)}
    </div>
  )
}
