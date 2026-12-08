import clsx from 'clsx'
import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslate, type TranslationKey, type TranslationParams } from '../../i18n/index.js'
import { exportHistory, clearHistory, importHistory } from '../../services/chat/backup.js'
import { clearSourceDrafts } from '../../services/chat/drafts.js'
import { initFolders, useFolderStore } from '../../services/chat/folders.js'
import { initChat, useChatStore } from '../../services/chat/store.js'
import {
  activateAccount,
  activateOffline,
  deleteAccount,
  logoutAccount,
  useOnlineAuth,
  type OnlineAccount,
} from '../../services/online/auth.js'
import { IconButton } from '../base/IconButton.js'
import { Menu, type MenuOption } from '../base/Menu.js'
import { Modal } from '../base/Modal.js'
import { Button } from '../base/Button.js'
import {
  IconCheckOutline16,
  IconDownloadOutline16,
  IconEllipsisOutline16,
  IconPlusOutline16,
  IconRightUpOutline14,
  IconTrashOutline16,
  IconUploadOutline14,
  IconWarningOutline16,
} from '../base/icons.js'
import { OnlineAccountForm } from './OnlineAccount.js'
import styles from './Settings.module.css'

/** 数据源：本机浏览器数据或某个已添加的账号 */
type Target =
  | { kind: 'offline' }
  | { kind: 'account'; userId: string; username: string; serverUrl: string }

type AccountTarget = Extract<Target, { kind: 'account' }>

type Operation = {
  kind: 'export' | 'import' | 'clear' | 'logout' | 'delete'
  targetKey: string
}

type Status = {
  key: TranslationKey
  params?: TranslationParams
  error?: boolean
}

const accountTarget = (account: OnlineAccount): AccountTarget => ({
  kind: 'account',
  userId: account.userId,
  username: account.username,
  serverUrl: account.serverUrl,
})

const keyOf = (target: Target) => (target.kind === 'offline' ? 'offline' : target.userId)

/** 等待切换数据源后的首次加载结束；超时返回 false，避免一直卡在处理中 */
const waitForData = () =>
  new Promise<boolean>((resolve) => {
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      unsubscribeChat()
      unsubscribeFolders()
      resolve(ok)
    }
    const check = () => {
      const chat = useChatStore.getState()
      const folders = useFolderStore.getState()
      if ((chat.ready || chat.initError) && folders.ready) {
        finish(true)
      }
    }
    const timer = setTimeout(() => finish(false), 30_000)
    const unsubscribeChat = useChatStore.subscribe(check)
    const unsubscribeFolders = useFolderStore.subscribe(check)
    check()
  })

/** 让目标成为当前数据源并等待数据加载完成 */
const ensureTarget = async (target: Target): Promise<boolean> => {
  const activeUserId = useOnlineAuth.getState().activeUserId
  if (target.kind === 'offline') {
    if (activeUserId !== null) {
      activateOffline()
    }
  } else if (activeUserId !== target.userId) {
    activateAccount(target.userId)
  }
  const expected = target.kind === 'offline' ? null : target.userId
  if (useOnlineAuth.getState().activeUserId !== expected) {
    return false
  }
  const chat = useChatStore.getState()
  if (!chat.ready && !chat.initError) {
    void initChat()
  }
  if (!useFolderStore.getState().ready) {
    void initFolders()
  }
  return waitForData()
}

/**
 * 数据管理里的数据源列表：第一项是本地缓存，之后是已添加的账号。
 * 点击切换数据源，每项右侧的图标按钮对该项执行导出、导入、清空；
 * 账号项末尾的三个点可以退出登录或注销账号。
 */
export const DataModeList = () => {
  const t = useTranslate()
  const accounts = useOnlineAuth((state) => state.accounts)
  const activeUserId = useOnlineAuth((state) => state.activeUserId)
  const authBusy = useOnlineAuth((state) => state.busy)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<Operation | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [progress, setProgress] = useState<{ processed: number; total: number } | null>(null)
  const [pendingImport, setPendingImport] = useState<{ file: File; target: Target } | null>(null)
  const [pendingClear, setPendingClear] = useState<Target | null>(null)
  const [pendingDelete, setPendingDelete] = useState<AccountTarget | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const importTarget = useRef<Target | null>(null)

  const nameOf = (target: Target) =>
    target.kind === 'offline' ? t('dataTargetOffline') : target.username

  // 导入导出或登录注册进行中时锁定列表，避免数据源在中途被切换
  const locked = busy !== null || authBusy

  const switchTo = (target: Target) => {
    if (locked) {
      return
    }
    if (target.kind === 'offline') {
      if (activeUserId === null) {
        return
      }
      activateOffline()
    } else {
      if (activeUserId === target.userId) {
        return
      }
      activateAccount(target.userId)
    }
    setStatus(null)
  }

  /** 切换数据源后执行操作；操作期间禁用列表，避免中途切到别处 */
  const run = async (
    operation: Operation,
    target: Target,
    task: () => Promise<void>,
    failKey: TranslationKey
  ) => {
    setStatus(null)
    setBusy(operation)
    try {
      if (!(await ensureTarget(target))) {
        setStatus({ key: 'dataTargetUnavailable', error: true })
        return
      }
      await task()
    } catch (error) {
      setStatus({
        key: failKey,
        params: { message: error instanceof Error ? error.message : String(error) },
        error: true,
      })
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  const onExport = (target: Target) => {
    if (locked) {
      return
    }
    void run(
      { kind: 'export', targetKey: keyOf(target) },
      target,
      async () => {
        if (useChatStore.getState().initError) {
          setStatus({ key: 'dataTargetUnavailable', error: true })
          return
        }
        if (useChatStore.getState().sessions.length === 0) {
          setStatus({ key: 'dataExportEmpty' })
          return
        }
        const { name, blob } = await exportHistory()
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = name
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
        setStatus({ key: 'dataExported' })
      },
      'dataExportFailed'
    )
  }

  // 文件选择框必须在点击的手势里打开，因此先记住目标，选完文件再确认导入
  const onPickImport = (target: Target) => {
    if (locked) {
      return
    }
    importTarget.current = target
    fileInput.current?.click()
  }

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    const target = importTarget.current
    importTarget.current = null
    if (file && target) {
      setPendingImport({ file, target })
    }
  }

  const confirmImport = async () => {
    const pending = pendingImport
    if (!pending) {
      return
    }
    setPendingImport(null)
    setProgress({ processed: 0, total: 0 })
    await run(
      { kind: 'import', targetKey: keyOf(pending.target) },
      pending.target,
      async () => {
        const count = await importHistory(pending.file, (processed, total) =>
          setProgress({ processed, total })
        )
        setStatus({
          key: count === 1 ? 'historyImportedOne' : 'historyImported',
          params: { count },
        })
      },
      'dataImportFailed'
    )
  }

  const confirmClear = async () => {
    const target = pendingClear
    if (!target) {
      return
    }
    setPendingClear(null)
    await run({ kind: 'clear', targetKey: keyOf(target) }, target, async () => {
      await clearHistory()
      setStatus({ key: 'dataCleared' })
    }, 'historyDeleteFailed')
  }

  /** 退出登录：吊销令牌并从列表移除，正在使用的账号会回到本地缓存 */
  const onLogout = async (target: AccountTarget) => {
    if (locked) {
      return
    }
    setStatus(null)
    setBusy({ kind: 'logout', targetKey: target.userId })
    try {
      await logoutAccount(target.userId)
      setStatus({ key: 'dataLoggedOut' })
    } catch (error) {
      setStatus({
        key: 'dataLogoutFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
        error: true,
      })
    } finally {
      setBusy(null)
    }
  }

  const confirmDelete = async () => {
    const target = pendingDelete
    if (!target) {
      return
    }
    setPendingDelete(null)
    setStatus(null)
    setBusy({ kind: 'delete', targetKey: target.userId })
    try {
      await deleteAccount(target.userId)
      clearSourceDrafts(target.userId)
      setStatus({ key: 'dataAccountDeleted', params: { name: target.username } })
    } catch (error) {
      setStatus({
        key: 'dataDeleteAccountFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
        error: true,
      })
    } finally {
      setBusy(null)
    }
  }

  const accountMenu = (target: AccountTarget): MenuOption[] => [
    {
      key: 'logout',
      label: t('dataLogout'),
      icon: <IconRightUpOutline14 />,
      onSelect: () => void onLogout(target),
    },
    {
      key: 'delete-account',
      label: t('dataDeleteAccount'),
      icon: <IconWarningOutline16 />,
      danger: true,
      onSelect: () => setPendingDelete(target),
    },
  ]

  const row = (target: Target, active: boolean, description: string) => {
    const name = nameOf(target)
    const working = busy?.targetKey === keyOf(target)
    return (
      <div
        key={target.kind === 'offline' ? 'offline' : target.userId}
        className={clsx(styles.dataRow, active && styles.dataRowActive)}
        role="listitem"
      >
        <button
          type="button"
          className={styles.dataRowMain}
          aria-current={active ? 'true' : undefined}
          disabled={locked}
          onClick={() => switchTo(target)}
        >
          <span className={styles.dataRowCheck}>{active ? <IconCheckOutline16 /> : null}</span>
          <span className={styles.dataRowText}>
            <span className={styles.dataRowName}>{name}</span>
            <span className={styles.dataRowDescription}>{description}</span>
          </span>
        </button>
        <div className={styles.dataRowActions}>
          <IconButton
            icon={<IconDownloadOutline16 />}
            tooltip={t('dataExport')}
            disabled={locked}
            onClick={() => onExport(target)}
          />
          <IconButton
            icon={<IconUploadOutline14 />}
            tooltip={t('dataImport')}
            disabled={locked}
            onClick={() => onPickImport(target)}
          />
          <IconButton
            icon={<IconTrashOutline16 />}
            tooltip={t('dataClear')}
            disabled={locked}
            onClick={() => {
              if (!locked) {
                setPendingClear(target)
              }
            }}
          />
          {target.kind === 'account' ? (
            <Menu options={accountMenu(target)}>
              {({ toggle }) => (
                <IconButton
                  icon={<IconEllipsisOutline16 />}
                  tooltip={t('more')}
                  tooltipPlacement="bottom"
                  disabled={locked}
                  onClick={toggle}
                />
              )}
            </Menu>
          ) : null}
        </div>
        {working && busy && busy.kind !== 'import' ? (
          <span className={styles.dataRowStatus}>{t('dataWorking')}</span>
        ) : null}
      </div>
    )
  }

  return (
    <div className={styles.dataList}>
      <div className={styles.dataHeader}>
        <div className={styles.dataHeaderTitle}>
          <div className={styles.label}>{t('dataListTitle')}</div>
          <button
            type="button"
            className={styles.dataAdd}
            disabled={locked}
            onClick={() => setAdding((value) => !value)}
          >
            {adding ? (
              t('cancel')
            ) : (
              <>
                <IconPlusOutline16 />
                {t('dataAddAccount')}
              </>
            )}
          </button>
        </div>
        <div className={styles.description}>{t('dataListDescription')}</div>
      </div>
      <div role="list" className={styles.dataListItems}>
        {row({ kind: 'offline' }, activeUserId === null, t('dataTargetOfflineDescription'))}
        {accounts.map((account) =>
          row(
            accountTarget(account),
            activeUserId === account.userId,
            t('dataTargetAccountDescription', { server: account.serverUrl })
          )
        )}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={onFileChange}
      />
      {busy?.kind === 'import' ? (
        <div className={styles.importProgress}>
          <div
            className={styles.importTrack}
            role="progressbar"
            aria-label={t('dataImport')}
            aria-valuemin={0}
            aria-valuemax={progress?.total ?? 0}
            aria-valuenow={progress?.processed ?? 0}
          >
            <span
              style={{
                width: `${
                  progress?.total ? ((progress.processed / progress.total) * 100) : 0
                }%`,
              }}
            />
          </div>
          <span>
            {progress?.processed ?? 0} / {progress?.total ?? 0}
          </span>
        </div>
      ) : null}
      {status ? (
        <div className={clsx(styles.description, status.error && styles.error)}>
          {t(status.key, status.params)}
        </div>
      ) : null}
      {adding ? <OnlineAccountForm onAdded={() => setAdding(false)} /> : null}

      {pendingImport ? (
        <Modal
          title={t('dataImportConfirmTitle')}
          className={styles.importConfirm}
          onClose={() => setPendingImport(null)}
          footer={
            <>
              <Button variant="outlined" size="m" autoFocus onClick={() => setPendingImport(null)}>
                {t('cancel')}
              </Button>
              <Button variant="dangerOutlined" size="m" onClick={() => void confirmImport()}>
                {t('historyImportConfirm')}
              </Button>
            </>
          }
        >
          <div className={styles.importConfirmText}>
            {t('dataImportConfirmDescription', { name: nameOf(pendingImport.target) })}
          </div>
        </Modal>
      ) : null}

      {pendingClear ? (
        <Modal
          title={t('dataClearConfirmTitle')}
          className={styles.importConfirm}
          onClose={() => setPendingClear(null)}
          footer={
            <>
              <Button variant="outlined" size="m" autoFocus onClick={() => setPendingClear(null)}>
                {t('cancel')}
              </Button>
              <Button variant="dangerOutlined" size="m" onClick={() => void confirmClear()}>
                {t('dataClear')}
              </Button>
            </>
          }
        >
          <div className={styles.importConfirmText}>
            {t('dataClearConfirmDescription', { name: nameOf(pendingClear) })}
          </div>
        </Modal>
      ) : null}

      {pendingDelete ? (
        <Modal
          title={t('dataDeleteAccountConfirmTitle')}
          className={styles.importConfirm}
          onClose={() => setPendingDelete(null)}
          footer={
            <>
              <Button variant="outlined" size="m" autoFocus onClick={() => setPendingDelete(null)}>
                {t('cancel')}
              </Button>
              <Button variant="dangerOutlined" size="m" onClick={() => void confirmDelete()}>
                {t('dataDeleteAccount')}
              </Button>
            </>
          }
        >
          <div className={styles.importConfirmText}>
            {t('dataDeleteAccountConfirmDescription', { name: pendingDelete.username })}
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
