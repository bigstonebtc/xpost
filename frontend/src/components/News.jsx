import { useState, useEffect, useCallback } from 'react'
import { api } from '../api'

const styles = {
  topBar: { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px', flexWrap: 'wrap' },
  fetchBtn: { padding: '8px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' },
  debugBtn: { padding: '8px 14px', background: 'var(--surface)', color: 'var(--text-2)', border: '1px solid var(--border-strong)', borderRadius: '6px', cursor: 'pointer', fontSize: '13px' },
  nextFetch: { fontSize: '13px', color: 'var(--text-3)' },
  debugBox: { background: 'var(--surface-subtle)', border: '1px solid var(--border-cool)', borderRadius: '6px', padding: '12px', marginBottom: '16px', fontSize: '12px', fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: '300px', overflowY: 'auto' },
  card: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '16px', marginBottom: '16px' },
  cardHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' },
  cardTitle: { fontWeight: 'bold', fontSize: '15px', flex: 1, marginRight: '8px', lineHeight: '1.4' },
  cardMeta: { fontSize: '12px', color: 'var(--text-muted)', whiteSpace: 'nowrap' },
  tweetBox: { background: 'var(--surface-subtle)', border: '1px solid var(--border-cool)', borderRadius: '6px', padding: '12px', marginTop: '10px', fontSize: '14px', lineHeight: '1.6', whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
  charCount: { fontSize: '12px', textAlign: 'right', marginTop: '4px' },
  charCountOk: { color: 'var(--text-muted)' },
  charCountOver: { color: 'var(--danger)', fontWeight: 'bold' },
  actions: { display: 'flex', gap: '8px', marginTop: '12px' },
  btnPrimary: { padding: '6px 14px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '5px', cursor: 'pointer', fontSize: '13px' },
  btnSecondary: { padding: '6px 14px', background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: '5px', cursor: 'pointer', fontSize: '13px' },
  btnDanger: { padding: '6px 14px', background: 'var(--surface)', color: 'var(--danger)', border: '1px solid var(--danger)', borderRadius: '5px', cursor: 'pointer', fontSize: '13px' },
  empty: { textAlign: 'center', color: 'var(--text-muted)', padding: '40px 0', fontSize: '14px' },
  errMsg: { color: 'var(--danger)', fontSize: '13px', marginTop: '8px' },
}

const X_URL_CHARS = 23
const TWEET_LIMIT = 140

function timeAgo(isoStr) {
  if (!isoStr) return ''
  const diff = Date.now() - new Date(isoStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return `${mins}分前`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}時間前`
  return `${Math.floor(hrs / 24)}日前`
}

function CharCounter({ text }) {
  const count = (text?.length || 0) + X_URL_CHARS
  const isOver = count > TWEET_LIMIT
  return (
    <div style={{ ...styles.charCount, ...(isOver ? styles.charCountOver : styles.charCountOk) }}>
      {count}/{TWEET_LIMIT}文字
    </div>
  )
}

function formatDebugInfo(info) {
  const lines = []
  lines.push(`=== DB統計 ===`)
  const s = info.db_stats
  lines.push(`pending: ${s.pending}件  AI却下: ${s.skipped_ai}件  キュー済: ${s.queued}件  合計: ${s.total}件`)
  lines.push('')
  lines.push('=== RSSソース ===')
  for (const src of info.sources) {
    if (src.error) {
      lines.push(`[エラー] ${src.name}: ${src.error}`)
    } else {
      lines.push(`[OK] ${src.name} — 合計${src.total_entries}件 / 48h以内${src.recent_entries}件`)
      for (const t of src.sample_titles) {
        const age = t.age_hours != null ? `${t.age_hours}h` : '不明'
        const flag = t.recent ? '✓' : '古い'
        lines.push(`  ${flag} (${age}) ${t.title}`)
      }
    }
  }
  return lines.join('\n')
}

export default function News() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [fetching, setFetching] = useState(false)
  const [loadingIds, setLoadingIds] = useState({})
  const [err, setErr] = useState('')
  const [debugInfo, setDebugInfo] = useState(null)
  const [debugging, setDebugging] = useState(false)

  const load = useCallback(async () => {
    try {
      const data = await api.newsList()
      setItems(data)
      return data.length
    } catch (e) {
      setErr(e.message)
      return 0
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleFetch = async () => {
    setFetching(true)
    setErr('')
    const prevCount = items.length
    try {
      await api.newsFetch()
      let attempts = 0
      const poll = async () => {
        attempts++
        const count = await load()
        if (count > prevCount || attempts >= 10) {
          setFetching(false)
        } else {
          setTimeout(poll, 30000)
        }
      }
      setTimeout(poll, 30000)
    } catch (e) {
      setErr(e.message)
      setFetching(false)
    }
  }

  const handleClearAiSkipped = async () => {
    if (!window.confirm('AI判定でNGとなった記事をDBから削除します。次回取得時に再判定されます。続けますか？')) return
    try {
      const res = await api.newsClearAiSkipped()
      setErr(`${res.deleted}件のAI却下記事を削除しました。「今すぐ取得」を押してください。`)
    } catch (e) {
      setErr(e.message)
    }
  }

  const handleDebug = async () => {
    setDebugging(true)
    setDebugInfo(null)
    try {
      const res = await api.newsDebug()
      setDebugInfo(res)
    } catch (e) {
      setDebugInfo({ error: e.message })
    } finally {
      setDebugging(false)
    }
  }

  const setItemLoading = (id, val) => setLoadingIds(prev => ({ ...prev, [id]: val }))

  const handleAddToQueue = async (id) => {
    setItemLoading(id, 'queue')
    setErr('')
    try {
      await api.newsAddToQueue(id)
      setItems(prev => prev.filter(i => i.id !== id))
    } catch (e) {
      setErr(e.message)
    } finally {
      setItemLoading(id, null)
    }
  }

  const handleSkip = async (id) => {
    setItemLoading(id, 'skip')
    setErr('')
    try {
      await api.newsSkip(id)
      setItems(prev => prev.filter(i => i.id !== id))
    } catch (e) {
      setErr(e.message)
    } finally {
      setItemLoading(id, null)
    }
  }

  const handleRegenerate = async (id) => {
    setItemLoading(id, 'regen')
    setErr('')
    try {
      const res = await api.newsRegenerate(id)
      setItems(prev => prev.map(i => i.id === id ? { ...i, tweet_text: res.tweet_text } : i))
    } catch (e) {
      setErr(e.message)
    } finally {
      setItemLoading(id, null)
    }
  }

  if (loading) return <p style={{ color: 'var(--text-muted)', textAlign: 'center', marginTop: '40px' }}>読み込み中...</p>

  return (
    <div>
      <div style={styles.topBar}>
        <button style={styles.fetchBtn} onClick={handleFetch} disabled={fetching}>
          {fetching ? 'バックグラウンド取得中...' : '今すぐ取得'}
        </button>
        {fetching && <button style={styles.debugBtn} onClick={load}>手動リロード</button>}
        <button style={styles.debugBtn} onClick={handleDebug} disabled={debugging}>
          {debugging ? '診断中...' : 'RSS診断'}
        </button>
        <button style={{ ...styles.debugBtn, color: 'var(--red)', borderColor: 'var(--red)' }} onClick={handleClearAiSkipped}>
          AI却下リセット
        </button>
        <span style={styles.nextFetch}>未確認: {items.length}件</span>
      </div>

      {debugInfo && (
        <div style={styles.debugBox}>
          {debugInfo.error
            ? `エラー: ${debugInfo.error}`
            : formatDebugInfo(debugInfo)
          }
        </div>
      )}

      {err && <p style={styles.errMsg}>{err}</p>}

      {items.length === 0 && !err && (
        <div style={styles.empty}>未確認のニュース記事はありません</div>
      )}

      {items.map(item => {
        const busy = loadingIds[item.id]
        return (
          <div key={item.id} style={styles.card}>
            <div style={styles.cardHeader}>
              <div style={styles.cardTitle}>{item.title}</div>
              <div style={styles.cardMeta}>
                {item.source_name && `${item.source_name} | `}{timeAgo(item.fetched_at)}
              </div>
            </div>

            {item.tweet_text ? (
              <>
                <div style={styles.tweetBox}>
                  {item.tweet_text}
                  {'\n'}{item.url}
                </div>
                <CharCounter text={item.tweet_text} />
              </>
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: '13px', marginTop: '8px' }}>ツイート未生成</div>
            )}

            <div style={styles.actions}>
              <button style={styles.btnPrimary} onClick={() => handleAddToQueue(item.id)} disabled={!!busy}>
                {busy === 'queue' ? '処理中...' : 'キューに追加'}
              </button>
              <button style={styles.btnSecondary} onClick={() => handleRegenerate(item.id)} disabled={!!busy}>
                {busy === 'regen' ? '生成中...' : '再生成'}
              </button>
              <button style={styles.btnDanger} onClick={() => handleSkip(item.id)} disabled={!!busy}>
                {busy === 'skip' ? '処理中...' : 'スキップ'}
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
