import { postInit } from './api/auth'
import { preloadFeed } from './api/feed-cache'
import { getCloudItem, LANG_KEY, ONBOARDED_KEY } from './telegram/cloud-storage'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './features/entry/TelegramEntry.css'
import { resolveLang, translator } from './i18n/index'
import { installTelegramTheme } from './telegram/theme'

const tg = window.Telegram?.WebApp
const disposeTheme = installTelegramTheme(tg, document.documentElement)
if (import.meta.hot) import.meta.hot.dispose(disposeTheme)
if (tg) {
  tg.ready()
  tg.expand()
  try {
    tg.setHeaderColor?.('bg_color')
    if (tg.initData && tg.isVersionAtLeast('8.0') && tg.isFullscreen)
      tg.exitFullscreen?.()
  } catch {}
}

const root = createRoot(document.getElementById('root')!)
function showLoadError() {
  const t = translator(resolveLang(navigator.language))
  root.render(
    <main className="centered">
      <div className="card">
        <h2>⚠️ {t('error_title')}</h2>
        <p className="error">{t('entry_load_error')}</p>
        <button type="button" onClick={() => window.location.reload()}>
          {t('mtonga_retry')}
        </button>
      </div>
    </main>,
  )
}
if (!tg?.initData) {
  document.documentElement.dataset.entry = 'public'
  void import('./features/entry/TelegramEntry')
    .then(({ TelegramEntry }) => {
      root.render(<TelegramEntry />)
    })
    .catch(showLoadError)
} else {
  const app = import('./app/App')
  const session = postInit()
  const onboarded = getCloudItem(ONBOARDED_KEY).catch(() => null)
  const language = getCloudItem(LANG_KEY).catch(() => null)
  preloadFeed()
  void Promise.all([app, session])
    .then(([{ App }, result]) => {
      root.render(
        <App session={result} onboarded={onboarded} language={language} />,
      )
    })
    .catch(showLoadError)
}
