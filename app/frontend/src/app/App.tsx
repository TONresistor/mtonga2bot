import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { InitResponse } from '../api/types'
import { contentTargetFromStartParam } from '../features/board/suggestion-links'
import { I18nProvider, resolveLang, translator, type Lang } from '../i18n/index'
import {
  cachedPreference,
  rememberPreference,
  setCloudItem,
  LANG_KEY,
  ONBOARDED_KEY,
} from '../telegram/cloud-storage'
import { AppErrorBoundary } from './ErrorBoundary'
import { Main } from './Main'
import { readWelcomeReplay } from './experimental-features'

const Onboarding = lazy(() =>
  import('../features/onboarding/Onboarding').then((m) => ({
    default: m.Onboarding,
  })),
)

function preferredLanguage(saved: string | null, userLanguage?: string): Lang {
  return saved === 'en' || saved === 'ru' || saved === 'zh'
    ? saved
    : resolveLang(userLanguage)
}

export function App({
  session,
  onboarded,
  language,
}: {
  session: InitResponse
  onboarded: Promise<string | null>
  language: Promise<string | null>
}) {
  const { user } = session
  const initialContent = useMemo(
    () => contentTargetFromStartParam(session.start_param),
    [session.start_param],
  )
  const [startGuide, setStartGuide] = useState(false)
  const [replayWelcome] = useState(() => readWelcomeReplay(user.id))
  const [showWelcome, setShowWelcome] = useState<boolean | null>(() => {
    if (initialContent) return false
    if (replayWelcome) return true
    return cachedPreference(ONBOARDED_KEY, user.id) === '1' ? false : null
  })
  const [lang, setLang] = useState(() =>
    preferredLanguage(cachedPreference(LANG_KEY, user.id), user.language_code),
  )
  const t = useMemo(() => translator(lang), [lang])
  const languageChanged = useRef(false)

  useEffect(() => {
    void language.then((saved) => {
      if (languageChanged.current) return
      rememberPreference(LANG_KEY, user.id, saved)
      setLang(preferredLanguage(saved, user.language_code))
    })
    void onboarded.then((value) => {
      if (value === '1') rememberPreference(ONBOARDED_KEY, user.id, value)
      setShowWelcome((current) => current ?? value !== '1')
    })
  }, [language, onboarded, user.id, user.language_code])

  const changeLang = useCallback(
    (next: Lang) => {
      languageChanged.current = true
      setLang(next)
      rememberPreference(LANG_KEY, user.id, next)
      void setCloudItem(LANG_KEY, next)
      window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    },
    [user.id],
  )

  const handleDone = useCallback(() => {
    window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success')
    rememberPreference(ONBOARDED_KEY, user.id, '1')
    void setCloudItem(ONBOARDED_KEY, '1')
    setStartGuide(!replayWelcome)
    setShowWelcome(false)
  }, [user.id, replayWelcome])

  let content: ReactNode = null
  if (showWelcome) {
    content = (
      <Suspense fallback={null}>
        <Onboarding onDone={handleDone} />
      </Suspense>
    )
  } else if (showWelcome === false) {
    content = (
      <Main
        user={user}
        miniAppURL={session.mini_app_url}
        isAdmin={session.is_admin}
        initialContent={initialContent}
        startGuide={startGuide}
        onLanguageChange={changeLang}
      />
    )
  }

  return (
    <I18nProvider lang={lang}>
      <AppErrorBoundary
        title={t('error_title')}
        message={t('entry_load_error')}
        retryLabel={t('mtonga_retry')}
      >
        {content}
      </AppErrorBoundary>
    </I18nProvider>
  )
}
