// 画面の色（ライト／ダーク）の設定。ブラウザ（端末）ごとに localStorage に保存する。
// 描画前の初期適用は index.html のインラインスクリプトが行う（キー名・値を揃えること）。
const STORAGE_KEY = 'xpost-theme'

export const THEME_OPTIONS = [
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
  { value: 'system', label: '端末の設定に合わせる' },
]

const media = () => (window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null)

export function getThemePreference() {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return THEME_OPTIONS.some(o => o.value === v) ? v : 'light'
  } catch {
    return 'light'
  }
}

function applyTheme(pref) {
  const dark = pref === 'dark' || (pref === 'system' && !!media()?.matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
}

export function setThemePreference(pref) {
  try {
    localStorage.setItem(STORAGE_KEY, pref)
  } catch {
    // 保存できなくても、この画面を開いている間は切り替える
  }
  applyTheme(pref)
}

// 「端末の設定に合わせる」のとき、端末側の切り替えに追従する
export function watchSystemTheme() {
  const m = media()
  if (!m) return
  const onChange = () => {
    if (getThemePreference() === 'system') applyTheme('system')
  }
  m.addEventListener ? m.addEventListener('change', onChange) : m.addListener(onChange)
}
