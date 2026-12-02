import { useState, useEffect, useCallback } from 'react'
import { api } from '../api'
import { formatJst } from '../utils/jst'

const styles = {
  section: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '20px', marginBottom: '20px' },
  sectionTitle: { fontSize: '16px', fontWeight: 'bold', marginBottom: '16px', paddingBottom: '10px', borderBottom: '1px solid var(--border-soft)' },
  saveBtn: { marginTop: '14px', padding: '8px 20px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' },
  radioRow: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 0' },
  radioLabel: { display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontSize: '14px' },
  radioDesc: { fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' },
  errMsg: { color: 'var(--danger)', fontSize: '13px', marginTop: '8px' },
  successMsg: { color: 'var(--success)', fontSize: '13px', marginTop: '8px' },
  statusRow: { display: 'flex', gap: '8px', fontSize: '14px', marginBottom: '6px' },
  statusLabel: { color: 'var(--text-muted)', minWidth: '110px' },
  badgeOk: { color: 'var(--success)', fontWeight: 'bold' },
  badgeErr: { color: 'var(--danger)', fontWeight: 'bold' },
  btnRow: { display: 'flex', gap: '8px', marginTop: '14px' },
  secondaryBtn: { padding: '8px 16px', background: 'var(--surface)', color: 'var(--primary-text)', border: '1px solid var(--border-strong)', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' },
  note: { fontSize: '12px', color: 'var(--text-muted)', marginTop: '10px', lineHeight: '1.6' },
  warnBadge: { color: 'var(--orange)', fontWeight: 'bold' },
}

// 予約範囲：明日から何日間か（今日は含まない）
const SCHEDULE_DAYS_AHEAD_MIN = 4
const SCHEDULE_DAYS_AHEAD_MAX = 13
const SCHEDULE_DAYS_AHEAD_OPTIONS = Array.from(
  { length: SCHEDULE_DAYS_AHEAD_MAX - SCHEDULE_DAYS_AHEAD_MIN + 1 },
  (_, i) => SCHEDULE_DAYS_AHEAD_MIN + i
)

export default function PostSettings() {
  const [scheduleDaysAhead, setScheduleDaysAhead] = useState(9)
  const [dailyLimit, setDailyLimit] = useState(10)
  const [allowOver140, setAllowOver140] = useState(true)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savingLimit, setSavingLimit] = useState(false)
  const [savingCharLimit, setSavingCharLimit] = useState(false)
  const [msg, setMsg] = useState({ type: '', text: '' })
  const [limitMsg, setLimitMsg] = useState({ type: '', text: '' })
  const [charLimitMsg, setCharLimitMsg] = useState({ type: '', text: '' })

  const [torStatus, setTorStatus] = useState(null)
  const [torChecking, setTorChecking] = useState(false)
  const [torRestarting, setTorRestarting] = useState(false)
  const [torMsg, setTorMsg] = useState({ type: '', text: '' })

  const [postingMode, setPostingMode] = useState('tor')
  const [defaultMode, setDefaultMode] = useState('tor')
  const [modeNote, setModeNote] = useState('')
  const [savingMode, setSavingMode] = useState(false)
  const [modeMsg, setModeMsg] = useState({ type: '', text: '' })

  const load = useCallback(async () => {
    try {
      const postingData = await api.getPostingSettings()
      setDailyLimit(postingData.daily_schedule_limit ?? 10)
      setScheduleDaysAhead(postingData.schedule_days_ahead ?? 9)
      setAllowOver140(postingData.allow_over_140 ?? true)
      setPostingMode(postingData.posting_mode || 'tor')
      setDefaultMode(postingData.default_mode || 'tor')
      setModeNote(postingData.note || '')
    } catch (e) {
      setMsg({ type: 'err', text: e.message })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => { checkTorStatus() }, [])

  const checkTorStatus = async () => {
    setTorChecking(true)
    try {
      const s = await api.torStatus()
      setTorStatus(s)
    } catch (e) {
      setTorMsg({ type: 'err', text: e.message })
    } finally {
      setTorChecking(false)
    }
  }

  const restartTor = async () => {
    if (!confirm('Torコンテナを再起動しますか？（数十秒かかります）')) return
    setTorRestarting(true)
    setTorMsg({ type: '', text: '' })
    try {
      const s = await api.torRestart()
      setTorStatus(s)
      setTorMsg({ type: 'ok', text: '再起動しました ✓' })
    } catch (e) {
      setTorMsg({ type: 'err', text: e.message })
    } finally {
      setTorRestarting(false)
    }
  }

  const saveMode = async () => {
    setSavingMode(true)
    setModeMsg({ type: '', text: '' })
    try {
      const res = await api.updatePostingMode(postingMode)
      setDefaultMode(res.default_mode)
      setModeNote(res.note)
      setModeMsg({ type: 'ok', text: res.message })
    } catch (e) {
      setModeMsg({ type: 'err', text: e.message })
    } finally {
      setSavingMode(false)
    }
  }

  const flash = (type, text) => {
    setMsg({ type, text })
    setTimeout(() => setMsg({ type: '', text: '' }), 3000)
  }

  const flashLimit = (type, text) => {
    setLimitMsg({ type, text })
    setTimeout(() => setLimitMsg({ type: '', text: '' }), 3000)
  }

  const flashCharLimit = (type, text) => {
    setCharLimitMsg({ type, text })
    setTimeout(() => setCharLimitMsg({ type: '', text: '' }), 3000)
  }

  const saveAllowOver140 = async (checked) => {
    setAllowOver140(checked)
    setSavingCharLimit(true)
    try {
      await api.updateAllowOver140(checked)
      flashCharLimit('ok', '保存しました ✓')
    } catch (e) {
      setAllowOver140(!checked)
      flashCharLimit('err', e.message)
    } finally {
      setSavingCharLimit(false)
    }
  }

  const saveLimit = async () => {
    const val = Number(dailyLimit)
    if (!Number.isInteger(val) || val < 1) {
      flashLimit('err', '1以上の整数を入力してください')
      return
    }
    setSavingLimit(true)
    try {
      await api.updatePostingSettings(val)
      flashLimit('ok', '保存しました ✓')
    } catch (e) {
      flashLimit('err', e.message)
    } finally {
      setSavingLimit(false)
    }
  }

  const save = async () => {
    const val = Number(scheduleDaysAhead)
    if (!Number.isInteger(val) || val < SCHEDULE_DAYS_AHEAD_MIN || val > SCHEDULE_DAYS_AHEAD_MAX) {
      flash('err', `${SCHEDULE_DAYS_AHEAD_MIN}〜${SCHEDULE_DAYS_AHEAD_MAX}の整数で指定してください`)
      return
    }
    setSaving(true)
    try {
      await api.updateScheduleDaysAhead(val)
      flash('ok', '保存しました')
    } catch (e) {
      flash('err', e.message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p style={{ color: 'var(--text-muted)', textAlign: 'center', marginTop: '40px' }}>読み込み中...</p>

  return (
    <div>
      {msg.text && <p style={msg.type === 'ok' ? styles.successMsg : styles.errMsg}>{msg.text}</p>}

      <div style={styles.section}>
        <div style={styles.sectionTitle}>Tor Service</div>
        <div style={styles.statusRow}>
          <span style={styles.statusLabel}>Status:</span>
          {torStatus
            ? <span style={torStatus.tor_connected ? styles.badgeOk : styles.badgeErr}>
                {torStatus.tor_connected ? 'Active' : 'Error'}
              </span>
            : <span style={{ color: 'var(--text-muted)' }}>{torChecking ? '確認中...' : '未確認'}</span>}
        </div>
        <div style={styles.statusRow}>
          <span style={styles.statusLabel}>Exit IP:</span>
          <span>{torStatus?.exit_ip || '—'}</span>
        </div>
        <div style={styles.statusRow}>
          <span style={styles.statusLabel}>Last Checked:</span>
          <span>{torStatus?.last_verified_at ? formatJst(torStatus.last_verified_at, { withSeconds: true }) : '—'}</span>
        </div>
        {torStatus && !torStatus.tor_connected && torStatus.error && (
          <p style={styles.errMsg}>{torStatus.error}</p>
        )}
        {torMsg.text && <p style={torMsg.type === 'ok' ? styles.successMsg : styles.errMsg}>{torMsg.text}</p>}
        <div style={styles.btnRow}>
          <button style={styles.secondaryBtn} onClick={checkTorStatus} disabled={torChecking || torRestarting}>
            {torChecking ? '確認中...' : 'Check Status'}
          </button>
          <button style={styles.secondaryBtn} onClick={restartTor} disabled={torChecking || torRestarting}>
            {torRestarting ? '再起動中...' : 'Restart'}
          </button>
        </div>
        <p style={styles.note}>Torが起動していない・出口IPを確認できない場合、投稿は一切実行されません。</p>
      </div>

      <div style={styles.section}>
        <div style={styles.sectionTitle}>Posting Mode</div>
        <p style={{ fontSize: '13px', color: 'var(--text-2)', marginBottom: '4px' }}>
          現在の設定：{postingMode === 'tor' ? 'Tor Mode' : 'Direct Mode'}
        </p>
        <div style={styles.radioRow}>
          <label style={styles.radioLabel}>
            <input type="radio" name="postingMode" value="tor" checked={postingMode === 'tor'} onChange={() => setPostingMode('tor')} />
            <div>
              <div>Tor Mode（推奨）</div>
              <div style={styles.radioDesc}>Tor ネットワーク経由で投稿します</div>
            </div>
          </label>
          <label style={{ ...styles.radioLabel, opacity: 0.5, cursor: 'not-allowed' }}>
            <input type="radio" name="postingMode" value="direct" checked={postingMode === 'direct'} disabled />
            <div>
              <div>Direct Mode（緊急用） <span style={styles.warnBadge}>⚠️</span></div>
              <div style={styles.radioDesc}>Tor を経由せず直接投稿します。VPS の IP が X に記録されます。</div>
            </div>
          </label>
        </div>
        <p style={styles.note}>Direct ModeへのUIからの切り替えは現在無効化されています。</p>
        {modeMsg.text && <p style={modeMsg.type === 'ok' ? styles.successMsg : styles.errMsg}>{modeMsg.text}</p>}
        <button style={styles.saveBtn} onClick={saveMode} disabled={savingMode}>
          {savingMode ? '保存中...' : '保存'}
        </button>
        <p style={styles.note}>
          デフォルト：{defaultMode === 'tor' ? 'Tor Mode' : 'Direct Mode'}（.env の POSTING_MODE）<br />
          {modeNote || 'Docker 再起動でデフォルト値に戻ります'}
        </p>
      </div>

      <div style={styles.section}>
        <div style={styles.sectionTitle}>キュー設定</div>
        <div style={{ padding: '12px 0', borderBottom: '1px solid var(--border-faint)', marginBottom: '4px' }}>
          <div style={{ fontSize: '14px', marginBottom: '10px', fontWeight: '500' }}>1日のSchedule投稿上限</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <input
              type="number"
              min="1"
              step="1"
              value={dailyLimit}
              onChange={e => setDailyLimit(e.target.value)}
              style={{ width: '80px', padding: '7px 10px', border: '1px solid var(--border-dark)', borderRadius: '4px', fontSize: '14px' }}
            />
            <span style={{ fontSize: '13px', color: 'var(--text-2)' }}>件</span>
          </div>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px', marginBottom: '0' }}>
            ※ Post nowでの投稿はカウントされません。土日はこの値から3件引いた件数（最低1件）が上限になります。
          </p>
          {limitMsg.text && <p style={limitMsg.type === 'ok' ? styles.successMsg : styles.errMsg}>{limitMsg.text}</p>}
          <button style={styles.saveBtn} onClick={saveLimit} disabled={savingLimit}>
            {savingLimit ? '保存中...' : '保存'}
          </button>
        </div>
        <div style={{ padding: '12px 0' }}>
          <div style={{ fontSize: '14px', marginBottom: '10px', fontWeight: '500' }}>予約範囲</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '13px', color: 'var(--text-2)' }}>明日から</span>
            <select
              value={scheduleDaysAhead}
              onChange={e => setScheduleDaysAhead(e.target.value)}
              style={{ padding: '7px 10px', border: '1px solid var(--border-dark)', borderRadius: '4px', fontSize: '14px' }}
            >
              {SCHEDULE_DAYS_AHEAD_OPTIONS.map(n => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            <span style={{ fontSize: '13px', color: 'var(--text-2)' }}>日間にランダム投稿（今日は含まない）</span>
          </div>
          <p style={styles.note}>
            明日から{SCHEDULE_DAYS_AHEAD_MIN}〜{SCHEDULE_DAYS_AHEAD_MAX}日間の範囲で選べます。選んだ日数の間の、日中（JST 7:00〜19:59）のランダムなタイミングに投稿します（例：「明日から 3 日間」なら明日・明後日・3日後）。今日には予約されません。日ごとの件数は空き枠に応じて自動的に平準化されます（土日は上限が少なくなります）。
          </p>
        </div>
        <button style={styles.saveBtn} onClick={save} disabled={saving}>
          {saving ? '保存中...' : '保存'}
        </button>
        <div style={{ padding: '16px 0 0', borderTop: '1px solid var(--border-faint)', marginTop: '16px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', fontWeight: '500', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={allowOver140}
              disabled={savingCharLimit}
              onChange={e => saveAllowOver140(e.target.checked)}
            />
            140文字以上の投稿を許可する
          </label>
          <p style={styles.note}>
            オフにすると、140文字を超えるツイートはSchedule・Post nowのどちらもできなくなります。
          </p>
          {charLimitMsg.text && <p style={charLimitMsg.type === 'ok' ? styles.successMsg : styles.errMsg}>{charLimitMsg.text}</p>}
        </div>
      </div>
    </div>
  )
}
