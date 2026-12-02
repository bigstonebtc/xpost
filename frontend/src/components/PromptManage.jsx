import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../api'

const s = {
  page: { paddingBottom: '40px' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', marginTop: '20px' },
  title: { fontSize: '18px', fontWeight: 'bold' },
  newBtn: { padding: '8px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' },
  headerBtns: { display: 'flex', gap: '8px' },
  backupBtn: { padding: '8px 16px', background: 'var(--surface)', color: 'var(--primary-text)', border: '1px solid var(--primary-text)', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' },
  card: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '16px', marginBottom: '12px' },
  cardHeader: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' },
  cardTitle: { fontSize: '16px', fontWeight: 'bold', flex: 1 },
  docList: { fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px' },
  btnRow: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  editBtn: { padding: '7px 14px', background: '#2b6cb0', color: '#fff', border: 'none', borderRadius: '20px', cursor: 'pointer', fontSize: '13px' },
  delBtn: { padding: '7px 14px', background: '#e53e3e', color: '#fff', border: 'none', borderRadius: '20px', cursor: 'pointer', fontSize: '13px' },
  // modal
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'stretch', justifyContent: 'center', zIndex: 1000 },
  modal: { background: 'var(--surface)', padding: '24px', width: '100%', maxWidth: '900px', display: 'flex', flexDirection: 'column', overflowY: 'auto' },
  modalTitle: { fontSize: '16px', fontWeight: 'bold', marginBottom: '16px' },
  label: { fontSize: '13px', color: 'var(--text-2)', marginBottom: '4px', display: 'block' },
  input: { width: '100%', padding: '8px', border: '1px solid var(--border-strong)', borderRadius: '6px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '12px' },
  textarea: { width: '100%', padding: '8px', border: '1px solid var(--border-strong)', borderRadius: '6px', fontSize: '13px', fontFamily: 'monospace', lineHeight: '1.6', resize: 'vertical', minHeight: '400px', flex: 1, boxSizing: 'border-box', marginBottom: '12px' },
  checkboxList: { marginBottom: '12px', maxHeight: '160px', overflowY: 'auto', border: '1px solid var(--border-soft)', borderRadius: '6px', padding: '8px', flexShrink: 0 },
  checkboxRow: { display: 'flex', alignItems: 'center', gap: '8px', padding: '3px 0', fontSize: '13px' },
  modalBtnRow: { display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '4px' },
  saveBtn: { padding: '8px 20px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' },
  cancelBtn: { padding: '8px 16px', background: 'var(--surface)', color: 'var(--text-gray)', border: '1px solid var(--border-strong)', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' },
  errMsg: { color: 'var(--red)', fontSize: '13px', marginBottom: '8px' },
  warnMsg: { color: 'var(--orange)', fontSize: '13px', marginBottom: '8px' },
  successMsg: { color: 'var(--green)', fontSize: '13px', marginBottom: '8px' },
  empty: { color: 'var(--text-light)', textAlign: 'center', marginTop: '40px' },
  hint: { color: 'var(--text-faint)', marginLeft: '6px', fontWeight: 'normal' },
  checkboxRowPlain: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', marginBottom: '12px' },
  hiddenBadge: { display: 'inline-block', fontSize: '11px', color: 'var(--text-muted)', background: 'var(--surface-2)', borderRadius: '4px', padding: '2px 6px', marginLeft: '8px' },
}

function PromptModal({ initial, documents, onSave, onClose, keepOpenOnSave }) {
  const [name, setName] = useState(initial?.name || '')
  const [selectedDocs, setSelectedDocs] = useState(initial?.documents || [])
  const [visible, setVisible] = useState(initial ? initial.visible !== false : true)
  const [body, setBody] = useState(initial?.body || '')
  const [err, setErr] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [saving, setSaving] = useState(false)
  const mouseDownOnOverlay = useRef(false)

  const toggleDoc = (doc) => {
    setSelectedDocs(prev =>
      prev.includes(doc) ? prev.filter(d => d !== doc) : [...prev, doc]
    )
  }

  // ヒント表示のみの簡易チェック（保存データには影響しない）
  const topicWarning = body.includes('{topic}') && !/^\s*topics\s*=/m.test(body)
  const typeWarning = body.includes('{type}') && !/^\s*types\s*=/m.test(body)

  const handleSave = async () => {
    if (!name.trim()) { setErr('プロンプト名は必須です'); return }
    if (name.trim().length > 50) { setErr('プロンプト名は50文字以内です'); return }
    if (!body.trim()) { setErr('プロンプト本文は必須です'); return }
    setErr('')
    setSuccessMsg('')
    setSaving(true)
    try {
      await onSave({ name: name.trim(), documents: selectedDocs, visible, body })
      if (keepOpenOnSave) {
        setSuccessMsg('保存しました')
        setSaving(false)
      }
    } catch (e) {
      setErr(e.message)
      setSaving(false)
    }
  }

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
        <div style={s.modalTitle}>{initial ? 'プロンプトを編集' : '新規プロンプト作成'}</div>
        {err && <p style={s.errMsg}>{err}</p>}
        {successMsg && <p style={s.successMsg}>{successMsg}</p>}

        <label style={s.label}>プロンプト名 <span style={{ color: 'var(--red)' }}>*</span></label>
        <input style={s.input} value={name} onChange={e => setName(e.target.value)} placeholder="例：相続税・論点型" maxLength={50} />

        <label style={s.label}>参照資料（複数選択可）</label>
        <div style={s.checkboxList}>
          {documents.length === 0
            ? <span style={{ fontSize: '12px', color: 'var(--text-faint)' }}>/app/documents/ に資料ファイルがありません</span>
            : documents.map(doc => (
              <label key={doc} style={s.checkboxRow}>
                <input type="checkbox" checked={selectedDocs.includes(doc)} onChange={() => toggleDoc(doc)} />
                {doc}
              </label>
            ))
          }
        </div>

        <label style={s.checkboxRowPlain}>
          <input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />
          ツイート作成画面に表示する
        </label>

        <label style={s.label}>プロンプト本文 <span style={{ color: 'var(--red)' }}>*</span><span style={s.hint}>入力した内容がそのまま保存されます（#コメント可）。本文の前に必ず「[prompt]」の行を書いてください（無いと保存できません）。論点リスト・型リストを使う場合は「[prompt]」より前に「topics =」「types =」（1行1項目、インデント）を書きます</span></label>
        {topicWarning && <p style={s.warnMsg}>⚠ 本文に {'{topic}'} がありますが、論点リストが空です</p>}
        {typeWarning && <p style={s.warnMsg}>⚠ 本文に {'{type}'} がありますが、型リストが空です</p>}
        <textarea style={s.textarea} value={body} onChange={e => setBody(e.target.value)} spellCheck={false} />

        <div style={s.modalBtnRow}>
          <button style={s.cancelBtn} onClick={onClose} disabled={saving}>キャンセル</button>
          <button style={s.saveBtn} onClick={handleSave} disabled={saving}>{saving ? '保存中...' : '保存'}</button>
        </div>
      </div>
    </div>
  )
}

function PromptRow({ prompt, documents, onRefresh }) {
  const [showEdit, setShowEdit] = useState(false)

  const handleDelete = async () => {
    if (!confirm(`「${prompt.name}」を削除しますか？`)) return
    try {
      await api.deletePrompt(prompt.filename)
      onRefresh()
    } catch (e) {
      alert(e.message)
    }
  }

  const handleEdit = async ({ name, documents: docs, visible, body }) => {
    await api.updatePrompt(prompt.filename, { name, documents: docs, visible, body })
    onRefresh()
  }

  return (
    <>
      <div style={s.card}>
        <div style={s.cardHeader}>
          <span style={{ fontSize: '18px' }}>📝</span>
          <span style={s.cardTitle}>{prompt.name}</span>
          {prompt.visible === false && <span style={s.hiddenBadge}>ツイート作成では非表示</span>}
        </div>
        <div style={s.docList}>
          {prompt.documents.length > 0
            ? `参照資料: ${prompt.documents.join(' / ')}`
            : '参照資料: なし'}
        </div>
        <div style={s.btnRow}>
          <button style={s.editBtn} onClick={() => setShowEdit(true)}>編集</button>
          <button style={s.delBtn} onClick={handleDelete}>削除</button>
        </div>
      </div>
      {showEdit && (
        <PromptModal
          initial={prompt}
          documents={documents}
          onSave={handleEdit}
          onClose={() => setShowEdit(false)}
          keepOpenOnSave
        />
      )}
    </>
  )
}

export default function PromptManage() {
  const [prompts, setPrompts] = useState([])
  const [documents, setDocuments] = useState([])
  const [loading, setLoading] = useState(true)
  const [showNew, setShowNew] = useState(false)
  const [backingUp, setBackingUp] = useState(false)

  const load = useCallback(async () => {
    try {
      const [ps, ds] = await Promise.all([api.listPrompts(), api.listDocuments()])
      setPrompts(ps)
      setDocuments(ds.documents || [])
    } catch (e) {
      alert(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleCreate = async ({ name, documents: docs, visible, body }) => {
    await api.createPrompt({ name, documents: docs, visible, body })
    setShowNew(false)
    load()
  }

  const handleBackup = async () => {
    setBackingUp(true)
    try {
      await api.downloadPromptBackup()
    } catch (e) {
      alert(e.message)
    } finally {
      setBackingUp(false)
    }
  }

  if (loading) return <p style={{ color: 'var(--text-muted)', textAlign: 'center', marginTop: '40px' }}>読み込み中...</p>

  return (
    <div style={s.page}>
      <div style={s.header}>
        <h2 style={s.title}>プロンプト管理</h2>
        <div style={s.headerBtns}>
          <button style={s.backupBtn} onClick={handleBackup} disabled={backingUp}>
            {backingUp ? 'バックアップ中...' : 'プロンプトのバックアップ'}
          </button>
          <button style={s.newBtn} onClick={() => setShowNew(true)}>＋ 新規プロンプト作成</button>
        </div>
      </div>

      {prompts.length === 0 && (
        <p style={s.empty}>プロンプトがありません。「＋ 新規プロンプト作成」から作成してください。</p>
      )}

      {prompts.map(p => (
        <PromptRow key={p.filename} prompt={p} documents={documents} onRefresh={load} />
      ))}

      {showNew && (
        <PromptModal
          initial={null}
          documents={documents}
          onSave={handleCreate}
          onClose={() => setShowNew(false)}
        />
      )}
    </div>
  )
}
