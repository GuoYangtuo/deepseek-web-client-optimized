import { useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  loginOnline,
  registerOnline,
  setOnlineServerUrl,
  useOnlineAuth,
} from '../../services/online/auth.js'
import { Button } from '../base/Button.js'
import { showToast } from '../base/toastState.js'
import styles from './Settings.module.css'

/**
 * 添加账号：登录或注册后账号会加入数据列表并切换为当前数据源。
 * 注册时若本机有离线数据，会自动上传到新账号。
 */
export const OnlineAccountForm = ({ onAdded }: { onAdded?: () => void }) => {
  const t = useTranslate()
  const serverUrl = useOnlineAuth((state) => state.serverUrl)
  const busy = useOnlineAuth((state) => state.busy)
  const error = useOnlineAuth((state) => state.error)
  const migrating = useOnlineAuth((state) => state.migrating)
  const [url, setUrl] = useState(serverUrl)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [localError, setLocalError] = useState<TranslationKey | null>(null)

  const submit = async (kind: 'login' | 'register') => {
    const name = username.trim()
    if (name.length < 3) {
      setLocalError('onlineUsernameInvalid')
      return
    }
    if (password.length < 6) {
      setLocalError('onlinePasswordTooShort')
      return
    }
    setLocalError(null)
    setOnlineServerUrl(url)
    const ok =
      kind === 'login'
        ? await loginOnline(name, password)
        : await registerOnline(name, password)
    if (ok) {
      setPassword('')
      if (kind === 'login') {
        showToast({ key: 'onlineModeEnabled' })
      }
      onAdded?.()
    }
  }

  return (
    <div className={styles.cell}>
      <div className={styles.account}>
        <div className={styles.label}>{t('dataAddAccount')}</div>
        <div className={styles.description}>{t('dataAddAccountDescription')}</div>
        <div className={styles.accountFields}>
          <div className={styles.apiKeyInput}>
            <input
              type="url"
              inputMode="url"
              spellCheck={false}
              autoComplete="off"
              aria-label={t('onlineServerUrl')}
              placeholder={t('onlineServerUrlPlaceholder')}
              value={url}
              onChange={(event) => {
                setUrl(event.target.value)
                setLocalError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  void submit('login')
                }
              }}
            />
          </div>
          <div className={styles.apiKeyInput}>
            <input
              type="text"
              spellCheck={false}
              autoComplete="username"
              aria-label={t('onlineUsername')}
              placeholder={t('onlineUsername')}
              value={username}
              onChange={(event) => {
                setUsername(event.target.value)
                setLocalError(null)
              }}
            />
          </div>
          <div className={styles.apiKeyInput}>
            <input
              type="password"
              autoComplete="current-password"
              aria-label={t('onlinePassword')}
              placeholder={t('onlinePassword')}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
                setLocalError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  void submit('login')
                }
              }}
            />
          </div>
        </div>
        <div className={styles.accountActions}>
          <Button
            variant="primary"
            size="m"
            className={styles.cellButton}
            disabled={busy}
            onClick={() => void submit('login')}
          >
            {busy ? (migrating ? t('onlineMigratingShort') : t('onlineConnecting')) : t('onlineLogin')}
          </Button>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            disabled={busy}
            onClick={() => void submit('register')}
          >
            {t('onlineRegister')}
          </Button>
        </div>
        {localError ? <div className={styles.error}>{t(localError)}</div> : null}
        {error ? (
          <div className={styles.error}>
            {t(error.kind === 'login' ? 'onlineLoginFailed' : 'onlineRegisterFailed', {
              message: error.message,
            })}
          </div>
        ) : null}
        {migrating ? (
          <div className={styles.description}>
            {t('onlineMigrating', {
              processed: migrating.processed,
              total: migrating.total,
            })}
          </div>
        ) : null}
        <div className={styles.description}>{t('onlineLoginHint')}</div>
      </div>
    </div>
  )
}
