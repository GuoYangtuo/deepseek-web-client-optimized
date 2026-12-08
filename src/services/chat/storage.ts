import { showToast } from '../../components/base/toastState.js'
import { api, isOfflineError, OnlineError, type ApiContext } from '../online/api.js'
import { getApiContext, isOnlineMode } from '../online/auth.js'
import * as cache from '../online/cache.js'
import * as local from './db.js'
import { DEFAULT_FOLDER_ID } from './folderTypes.js'
import type { ChatFolder } from './folderTypes.js'
import type { Session, SessionSearchMatch, SessionSummary } from './types.js'

export type { StoredFile } from './db.js'
export { reportStorageError } from './db.js'

/**
 * 会话存储的统一入口：
 * - 离线模式：全部读写本机 IndexedDB（db.ts）。
 * - 在线模式：写入请求后端成功后才更新本机缓存；读取优先后端，连不上时回退缓存。
 */
const context = (): ApiContext => getApiContext()

/** 连接失败后的冷却期：期间读取直接走缓存，避免每次读都等请求超时。 */
const OFFLINE_COOLDOWN_MS = 15_000
let offlineUntil = 0

const coolingDown = () => Date.now() < offlineUntil

const markOffline = () => {
  offlineUntil = Date.now() + OFFLINE_COOLDOWN_MS
}

const markOnline = () => {
  offlineUntil = 0
}

/** 登录/退出后重置连接冷却，避免上一个账号的失败影响新的会话。 */
export const resetOnlineConnection = () => {
  markOnline()
}

const offlineError = () =>
  new OnlineError('无法连接服务器，请检查服务器地址和网络', { offline: true })

let lastOfflineNotice = 0

/** 断网回退缓存时提示一次，避免每个请求都弹。 */
const noticeOfflineCache = () => {
  const now = Date.now()
  if (now - lastOfflineNotice < 60_000) {
    return
  }
  lastOfflineNotice = now
  showToast({ key: 'onlineCacheNotice' })
}

/** 读取：优先后端；刚失败过或连接不可用时直接读缓存。 */
const readWithCache = async <T>(
  remote: () => Promise<T>,
  cached: () => Promise<T | null>
): Promise<T> => {
  const readCache = async (): Promise<T> => {
    const value = await cached().catch(() => null)
    if (value === null) {
      throw offlineError()
    }
    noticeOfflineCache()
    return value
  }
  if (coolingDown()) {
    return readCache()
  }
  try {
    const value = await remote()
    markOnline()
    return value
  } catch (error) {
    if (!isOfflineError(error)) {
      throw error
    }
    markOffline()
    return readCache()
  }
}

/** 写入必须到达后端；连接失败时进入冷却期，让后续读取直接使用缓存。 */
const remoteWrite = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    const value = await run()
    markOnline()
    return value
  } catch (error) {
    if (isOfflineError(error)) {
      markOffline()
    }
    throw error
  }
}

export const loadSessionSummaries = async (): Promise<SessionSummary[]> => {
  if (!isOnlineMode()) {
    return local.loadSessionSummaries()
  }
  return readWithCache(
    async () => {
      const sessions = await api.listSessions(context())
      await cache
        .replaceSummaries(sessions)
        .catch(local.reportStorageError('cache session list'))
      return sessions
    },
    async () => {
      const cached = await cache.loadSummaries()
      return cached.length > 0 ? cached : null
    }
  )
}

export const loadSession = async (id: string): Promise<Session | undefined> => {
  if (!isOnlineMode()) {
    return local.loadSession(id)
  }
  return readWithCache(
    async () => {
      const session = await api.getSession(context(), id)
      if (session) {
        await cache.saveSession(session).catch(local.reportStorageError('cache session'))
      }
      return session ?? undefined
    },
    async () => (await cache.loadSession(id)) ?? null
  )
}

export const searchSessions = async (query: string): Promise<SessionSearchMatch[]> => {
  if (!isOnlineMode()) {
    return local.searchSessions(query)
  }
  return readWithCache(
    () => api.search(context(), query),
    () => cache.search(query)
  )
}

export const loadFolders = async (): Promise<ChatFolder[]> => {
  if (!isOnlineMode()) {
    return local.loadFolders()
  }
  return readWithCache(
    async () => {
      const folders = await api.listFolders(context())
      await cache.replaceFolders(folders).catch(local.reportStorageError('cache folders'))
      return folders
    },
    async () => {
      const cached = await cache.loadFolders()
      return cached.length > 0 ? cached : null
    }
  )
}

/** 在线导入提交后刷新本机缓存列表，保证断网时能看到导入的会话。 */
export const cacheSessionSummaries = async (summaries: SessionSummary[]): Promise<void> => {
  if (!isOnlineMode()) {
    return
  }
  await cache.replaceSummaries(summaries).catch(local.reportStorageError('cache session list'))
}

export const saveFolders = async (folders: ChatFolder[]): Promise<void> => {
  if (folders.length === 0) {
    return
  }
  if (!isOnlineMode()) {
    return local.saveFolders(folders)
  }
  await remoteWrite(() => api.putFolders(context(), folders))
  await cache.saveFolders(folders).catch(local.reportStorageError('cache folders'))
}

export const saveFolder = (folder: ChatFolder): Promise<void> => saveFolders([folder])

export const deleteFolder = async (id: string): Promise<void> => {
  if (id === DEFAULT_FOLDER_ID) {
    return
  }
  if (!isOnlineMode()) {
    return local.deleteFolder(id)
  }
  await remoteWrite(() => api.deleteFolder(context(), id))
  await cache.deleteFolder(id).catch(local.reportStorageError('cache folder deletion'))
}

export const moveSessions = async (ids: readonly string[], folderId: string): Promise<void> => {
  if (ids.length === 0) {
    return
  }
  if (!isOnlineMode()) {
    return local.moveSessions(ids, folderId)
  }
  await remoteWrite(() => api.moveSessions(context(), ids, folderId))
  for (const id of ids) {
    await cache.patchSession(id, { folderId }).catch(local.reportStorageError('cache session'))
  }
}

export const saveSession = async (
  session: Session,
  files: { id: string; blob: Blob }[] = []
): Promise<void> => {
  if (!isOnlineMode()) {
    return local.saveSession(session, files)
  }
  await remoteWrite(async () => {
    const current = context()
    for (const file of files) {
      await api.uploadFile(current, file.id, file.blob)
    }
    await api.putSession(current, session)
  })
  await cache.saveSession(session).catch(local.reportStorageError('cache session'))
  await cache.saveFiles(files).catch(local.reportStorageError('cache files'))
}

export const renameSession = async (id: string, title: string): Promise<void> => {
  if (!isOnlineMode()) {
    return local.renameSession(id, title)
  }
  await remoteWrite(() => api.patchSession(context(), id, { title }))
  await cache.patchSession(id, { title }).catch(local.reportStorageError('cache session'))
}

export const deleteSession = async (sessionId: string): Promise<void> => {
  if (!isOnlineMode()) {
    return local.deleteSession(sessionId)
  }
  await remoteWrite(() => api.deleteSession(context(), sessionId))
  await cache.deleteSession(sessionId).catch(local.reportStorageError('cache session deletion'))
}

export const saveFiles = async (files: { id: string; blob: Blob }[]): Promise<void> => {
  if (files.length === 0) {
    return
  }
  if (!isOnlineMode()) {
    return local.saveFiles(files)
  }
  await remoteWrite(async () => {
    const current = context()
    for (const file of files) {
      await api.uploadFile(current, file.id, file.blob)
    }
  })
  await cache.saveFiles(files).catch(local.reportStorageError('cache files'))
}

export const loadFile = async (id: string): Promise<Blob | undefined> => {  if (!isOnlineMode()) {
    return local.loadFile(id)
  }
  const readCache = () => cache.loadFile(id).catch(() => undefined)
  if (coolingDown()) {
    return readCache()
  }
  try {
    const blob = await api.downloadFile(context(), id)
    markOnline()
    if (blob) {
      await cache.saveFile({ id, blob }).catch(local.reportStorageError('cache file'))
      return blob
    }
    return undefined
  } catch (error) {
    if (!isOfflineError(error)) {
      throw error
    }
    markOffline()
    return readCache()
  }
}

/** 在线模式清空服务器数据；离线模式走暂存替换，不经过这里。 */
export const clearAllData = async (): Promise<void> => {
  if (!isOnlineMode()) {
    throw new Error('clearAllData is only available in online mode')
  }
  await remoteWrite(() => api.clearHistory(context()))
  await cache.clearAll().catch(local.reportStorageError('clear cache'))
}

// 历史导入依赖本地暂存事务，在线模式不支持；界面会在在线模式下隐藏导入入口。
const unsupportedImport = (): never => {
  throw new Error('Online mode does not support history import')
}

export const clearStaging = async (): Promise<void> => {
  if (!isOnlineMode()) {
    await local.clearStaging()
  }
}

export const addStagingSessions = async (sessions: Session[]): Promise<void> => {
  if (isOnlineMode()) {
    unsupportedImport()
  }
  await local.addStagingSessions(sessions)
}

export const saveStagingFiles = async (files: { id: string; blob: Blob }[]): Promise<void> => {
  if (isOnlineMode()) {
    unsupportedImport()
  }
  await local.saveStagingFiles(files)
}

export const saveStagingFolders = async (folders: ChatFolder[]): Promise<void> => {
  if (isOnlineMode()) {
    unsupportedImport()
  }
  await local.saveStagingFolders(folders)
}

export const updateStagingSessionFolders = async (
  mapping: ReadonlyMap<string, string>
): Promise<void> => {
  if (isOnlineMode()) {
    unsupportedImport()
  }
  await local.updateStagingSessionFolders(mapping)
}

export const updateStagingFileTypes = async (
  types: ReadonlyMap<string, string>,
  sessionIds: ReadonlySet<string>
): Promise<void> => {
  if (isOnlineMode()) {
    unsupportedImport()
  }
  await local.updateStagingFileTypes(types, sessionIds)
}

export const commitStaging = async (): Promise<SessionSummary[]> => {
  if (isOnlineMode()) {
    unsupportedImport()
  }
  return local.commitStaging()
}
