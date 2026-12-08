import { formatDate } from '../../utils/format.js'
import { isOnlineMode } from '../online/auth.js'
import * as db from './storage.js'
import { reloadFolders, useFolderStore } from './folders.js'
import type { ImportProgressCallback, ImportSink } from './history/importArchive.js'
import { clearOnlineHistory, replaceHistory, replaceHistoryOnline, useChatStore } from './store.js'
import type { Session } from './types.js'

export { BackupError } from './history/errors.js'

/** 离线导入写入本地暂存；在线导入由 replaceHistoryOnline 提供服务器端暂存。 */
const localImportSink: ImportSink = {
  addSessions: db.addStagingSessions,
  saveFiles: db.saveStagingFiles,
  saveFolders: db.saveStagingFolders,
  updateSessionFolders: db.updateStagingSessionFolders,
  updateFileTypes: db.updateStagingFileTypes,
}

// 导入、导出与全部删除串行处理，避免读取归档时数据被清空或两个替换事务交错。
let backupQueue: Promise<unknown> = Promise.resolve()

const enqueueBackup = <T>(run: () => Promise<T>): Promise<T> => {
  const task = backupQueue.then(run)
  backupQueue = task.catch(() => {})
  return task
}

const backupFileName = (date: Date) => `deepseek_data-${formatDate(date)}.zip`

/** 导出为历史会话导出格式的 ZIP，可再次导入。 */
export const exportHistory = (): Promise<{ name: string; blob: Blob }> =>
  enqueueBackup(async () => {
    // 列表和已加载内容保留导出开始时的快照；未打开的会话逐条读取，不填满详情缓存。
    const { sessions, sessionCache } = useChatStore.getState()
    const { folders } = useFolderStore.getState()
    async function* readSessions(): AsyncGenerator<Session> {
      for (const summary of sessions) {
        const session = Object.hasOwn(sessionCache, summary.id)
          ? sessionCache[summary.id]
          : await db.loadSession(summary.id)
        if (!session) {
          throw new Error(`History session disappeared during export: ${summary.id}`)
        }
        // 详情读取期间可能重命名，归档标题与开始时的列表保持一致。
        yield { ...session, ...summary }
      }
    }
    const { exportArchive } = await import('./history/exportArchive.js')
    const now = new Date()
    const blob = await exportArchive(readSessions(), folders)
    return { name: backupFileName(now), blob }
  })

/**
 * 确认覆盖后调用：先检查 ZIP 格式与版本，校验失败时保留正在生成的回答；
 * 通过后从 ZIP 流式写入暂存，成功才替换原有会话与图片原件。返回导入的会话数。
 */
export const importHistory = (file: File, onProgress?: ImportProgressCallback): Promise<number> =>
  enqueueBackup(async () => {
    const { checkArchiveFormat, importArchive } = await import('./history/importArchive.js')
    await checkArchiveFormat(file)
    const count = isOnlineMode()
      ? await replaceHistoryOnline((sink) => importArchive(file, sink, onProgress))
      : await replaceHistory(() => importArchive(file, localImportSink, onProgress))
    await reloadFolders()
    return count
  })

/** 确认删除后调用：在线模式清空服务器数据，离线模式原子替换全部本地会话与附件；保留 API Key 和其他设置。 */
export const clearHistory = (): Promise<void> =>
  enqueueBackup(async () => {
    if (isOnlineMode()) {
      await clearOnlineHistory()
      await reloadFolders()
      return
    }
    await replaceHistory(async () => {})
    await reloadFolders()
  })
