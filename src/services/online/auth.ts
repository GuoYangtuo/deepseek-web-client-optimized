import { create } from 'zustand'
import { showToast } from '../../components/base/toastState.js'
import {
  api,
  DEFAULT_SERVER_URL,
  setUnauthorizedHandler,
  type ApiContext,
  type OnlineUser,
} from './api.js'
import { migrateLocalHistory } from './migrate.js'

const KEYS = {
  serverUrl: 'chat-demo:online-server-url',
  accounts: 'chat-demo:online-accounts',
  activeUser: 'chat-demo:online-active-user',
  // 旧版本只保存一个账号，启动时迁移到账号列表
  legacyToken: 'chat-demo:online-token',
  legacyUser: 'chat-demo:online-user',
} as const

export type OnlineAccount = {
  userId: string
  username: string
  serverUrl: string
  token: string
}

export type OnlineAuthError = {
  kind: 'login' | 'register'
  message: string
}

type OnlineAuthState = {
  /** 已保存的账号及其令牌，按添加顺序排列 */
  accounts: OnlineAccount[]
  /** 当前使用的账号 ID；null 表示离线模式 */
  activeUserId: string | null
  /** 添加账号表单默认的服务器地址 */
  serverUrl: string
  busy: boolean
  error: OnlineAuthError | null
  /** 注册后正在把本机离线数据上传到新账号时的进度 */
  migrating: { processed: number; total: number } | null
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 允许只填主机和端口，自动补上 http://。 */
const normalizeServerUrl = (value: string) => {
  const raw = value.trim().replace(/\/+$/, '')
  if (!raw) {
    return DEFAULT_SERVER_URL
  }
  return /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
}

const readAccounts = (): OnlineAccount[] => {
  try {
    const parsed = JSON.parse(read(KEYS.accounts) ?? 'null') as unknown
    if (Array.isArray(parsed)) {
      return parsed.flatMap((item) => {
        const account = item as Partial<OnlineAccount>
        return typeof account.userId === 'string' &&
          typeof account.username === 'string' &&
          typeof account.serverUrl === 'string' &&
          typeof account.token === 'string'
          ? [
              {
                userId: account.userId,
                username: account.username,
                serverUrl: account.serverUrl,
                token: account.token,
              },
            ]
          : []
      })
    }
  } catch {
    // 记录损坏时按没有账号处理
  }
  return []
}

const writeAccounts = (accounts: OnlineAccount[], activeUserId: string | null) => {
  write(KEYS.accounts, JSON.stringify(accounts))
  write(KEYS.activeUser, activeUserId)
}

const migrateLegacyAccount = (): { accounts: OnlineAccount[]; activeUserId: string | null } => {
  const token = read(KEYS.legacyToken)
  let user: { id?: unknown; username?: unknown } | null = null
  try {
    const parsed: unknown = JSON.parse(read(KEYS.legacyUser) ?? 'null')
    user = typeof parsed === 'object' && parsed !== null ? parsed : null
  } catch {
    user = null
  }
  if (!token || !user || typeof user.id !== 'string' || typeof user.username !== 'string') {
    return { accounts: [], activeUserId: null }
  }
  const account: OnlineAccount = {
    userId: user.id,
    username: user.username,
    serverUrl: normalizeServerUrl(read(KEYS.serverUrl) ?? ''),
    token,
  }
  write(KEYS.legacyToken, null)
  write(KEYS.legacyUser, null)
  return { accounts: [account], activeUserId: account.userId }
}

const initialServerUrl = () => normalizeServerUrl(read(KEYS.serverUrl) ?? '')

const initialAccounts = (): { accounts: OnlineAccount[]; activeUserId: string | null } => {
  const stored = readAccounts()
  if (stored.length > 0) {
    const active = read(KEYS.activeUser)
    return {
      accounts: stored,
      activeUserId: stored.some((account) => account.userId === active) ? active : null,
    }
  }
  const legacy = migrateLegacyAccount()
  if (legacy.accounts.length > 0) {
    writeAccounts(legacy.accounts, legacy.activeUserId)
  }
  return legacy
}

const initial = initialAccounts()

export const useOnlineAuth = create<OnlineAuthState>(() => ({
  accounts: initial.accounts,
  activeUserId: initial.activeUserId,
  serverUrl: initialServerUrl(),
  busy: false,
  error: null,
  migrating: null,
}))

export const getActiveAccount = (): OnlineAccount | null => {
  const state = useOnlineAuth.getState()
  if (state.activeUserId === null) {
    return null
  }
  return state.accounts.find((account) => account.userId === state.activeUserId) ?? null
}

/** 在线模式的判定：当前选中的是账号即在线，否则使用本机 IndexedDB。 */
export const isOnlineMode = () => getActiveAccount() !== null

export const getApiContext = (): ApiContext => {
  const account = getActiveAccount()
  return account
    ? { serverUrl: account.serverUrl, token: account.token }
    : { serverUrl: useOnlineAuth.getState().serverUrl, token: null }
}

type ChangeListener = () => void
const listeners = new Set<ChangeListener>()

/** 登录、退出或令牌失效时通知界面重新加载数据（切换存储来源）。 */
export const onOnlineAuthChange = (listener: ChangeListener) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const notify = () => {
  for (const listener of listeners) {
    listener()
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const applySession = (result: { token: string; user: OnlineUser }, serverUrl: string) => {
  const state = useOnlineAuth.getState()
  const account: OnlineAccount = {
    userId: result.user.id,
    username: result.user.username,
    serverUrl,
    token: result.token,
  }
  const accounts = [
    ...state.accounts.filter(
      (item) =>
        item.userId !== account.userId &&
        !(
          item.serverUrl === account.serverUrl &&
          item.username.toLowerCase() === account.username.toLowerCase()
        )
    ),
    account,
  ]
  writeAccounts(accounts, account.userId)
  useOnlineAuth.setState({ accounts, activeUserId: account.userId, error: null })
  notify()
}

/** 切换到离线模式；保留已添加的账号。 */
export const activateOffline = () => {
  if (useOnlineAuth.getState().activeUserId === null) {
    return
  }
  writeAccounts(useOnlineAuth.getState().accounts, null)
  useOnlineAuth.setState({ activeUserId: null, error: null })
  notify()
}

/** 切换到已保存的账号。 */
export const activateAccount = (userId: string) => {
  const state = useOnlineAuth.getState()
  if (state.activeUserId === userId || !state.accounts.some((item) => item.userId === userId)) {
    return
  }
  writeAccounts(state.accounts, userId)
  useOnlineAuth.setState({ activeUserId: userId, error: null })
  notify()
}

const removeAccount = (userId: string) => {
  const state = useOnlineAuth.getState()
  const accounts = state.accounts.filter((item) => item.userId !== userId)
  const activeUserId = state.activeUserId === userId ? null : state.activeUserId
  writeAccounts(accounts, activeUserId)
  useOnlineAuth.setState({ accounts, activeUserId, error: null, migrating: null })
}

/**
 * 退出登录：吊销该账号的令牌并从列表移除；正在使用的账号被移除时回到本地数据。
 * 服务器不可达也照常移除本地账号，本地已缓存的历史对话仍可查看。
 */
export const logoutAccount = async (userId: string): Promise<void> => {
  const account = useOnlineAuth.getState().accounts.find((item) => item.userId === userId)
  if (!account) {
    return
  }
  await api.logout({ serverUrl: account.serverUrl, token: account.token }).catch(() => {})
  const wasActive = useOnlineAuth.getState().activeUserId === userId
  removeAccount(userId)
  if (wasActive) {
    notify()
  }
}

/** 注销账号：删除服务器上的账号与全部数据，再从列表移除。 */
export const deleteAccount = async (userId: string): Promise<void> => {
  const account = useOnlineAuth.getState().accounts.find((item) => item.userId === userId)
  if (!account) {
    return
  }
  await api.deleteAccount({ serverUrl: account.serverUrl, token: account.token })
  const wasActive = useOnlineAuth.getState().activeUserId === userId
  removeAccount(userId)
  if (wasActive) {
    notify()
  }
}

/** 服务器地址只作为添加账号表单的默认值，已有账号保留各自的地址。 */
export const setOnlineServerUrl = (url: string) => {
  const serverUrl = normalizeServerUrl(url)
  write(KEYS.serverUrl, serverUrl)
  useOnlineAuth.setState({ serverUrl })
}

const submitCredentials = async (
  kind: 'login' | 'register',
  username: string,
  password: string
): Promise<boolean> => {
  useOnlineAuth.setState({ busy: true, error: null, migrating: null })
  try {
    const context: ApiContext = { serverUrl: useOnlineAuth.getState().serverUrl, token: null }
    const result =
      kind === 'login'
        ? await api.login(context, username, password)
        : await api.register(context, username, password)
    let migrated = 0
    let migrateError: string | null = null
    if (kind === 'register') {
      // 注册新账号时，若本机存在离线数据则自动搬到该账号
      try {
        migrated = await migrateLocalHistory(
          { serverUrl: context.serverUrl, token: result.token },
          (processed, total) => useOnlineAuth.setState({ migrating: { processed, total } })
        )
      } catch (error) {
        migrateError = messageOf(error)
      }
      useOnlineAuth.setState({ migrating: null })
    }
    applySession(result, context.serverUrl)
    if (kind === 'register') {
      if (migrateError) {
        showToast({
          type: 'error',
          key: 'onlineMigrateFailed',
          params: { message: migrateError },
        })
      } else if (migrated > 0) {
        showToast({ key: 'onlineMigrated', params: { count: migrated } })
      } else {
        showToast({ key: 'onlineModeEnabled' })
      }
    }
    return true
  } catch (error) {
    useOnlineAuth.setState({ error: { kind, message: messageOf(error) } })
    return false
  } finally {
    useOnlineAuth.setState({ busy: false, migrating: null })
  }
}

export const loginOnline = (username: string, password: string) =>
  submitCredentials('login', username, password)

export const registerOnline = (username: string, password: string) =>
  submitCredentials('register', username, password)

/**
 * 启动时校验当前账号的令牌：网络不可用时保留令牌并继续使用缓存；
 * 令牌失效（401）由 setUnauthorizedHandler 统一处理。
 */
export const restoreOnlineSession = async () => {
  const account = getActiveAccount()
  if (!account) {
    return
  }
  try {
    const { user } = await api.me({ serverUrl: account.serverUrl, token: account.token })
    const state = useOnlineAuth.getState()
    const accounts = state.accounts.map((item) =>
      item.userId === account.userId ? { ...item, username: user.username } : item
    )
    writeAccounts(accounts, state.activeUserId)
    useOnlineAuth.setState({ accounts })
  } catch {
    // 网络不可用时保留令牌，读取自动回退到本机缓存
  }
}

/** 令牌失效：移除该账号（服务器数据保留）并回到离线模式。 */
const handleUnauthorized = () => {
  const account = getActiveAccount()
  if (!account) {
    return
  }
  removeAccount(account.userId)
  notify()
  showToast({ key: 'onlineSessionExpired' })
}

setUnauthorizedHandler(handleUnauthorized)
