import { useState } from 'react'
import { THEME_OPTIONS, getThemePreference, setThemePreference } from '../utils/theme'

const styles = {
  section: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '20px', marginBottom: '20px' },
  sectionTitle: { fontSize: '16px', fontWeight: 'bold', marginBottom: '16px', paddingBottom: '10px', borderBottom: '1px solid var(--border-soft)' },
  radioRow: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '4px 0' },
  radioLabel: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px' },
  note: { fontSize: '12px', color: 'var(--text-muted)', marginTop: '14px', lineHeight: '1.6' },
}

export default function DisplaySettings() {
  const [theme, setTheme] = useState(getThemePreference)

  const change = (value) => {
    setTheme(value)
    setThemePreference(value)
  }

  return (
    <div style={styles.section}>
      <div style={styles.sectionTitle}>カラーモード</div>
      <div style={styles.radioRow}>
        {THEME_OPTIONS.map(o => (
          <label key={o.value} style={styles.radioLabel}>
            <input type="radio" name="theme" value={o.value} checked={theme === o.value} onChange={() => change(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
      <div style={styles.note}>
        選ぶとすぐに切り替わります。設定はこのブラウザ（端末）ごとに保存されます。
      </div>
    </div>
  )
}
